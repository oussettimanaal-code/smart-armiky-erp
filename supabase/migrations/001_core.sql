-- =====================================================================
-- Smart Armiky ERP v2 — 001 : socle (rôles, permissions, audit, notifications)
-- À exécuter en premier dans Supabase > SQL Editor.
-- Compatible avec l'ancienne table public.profiles de Smart Armiky v1.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Rôles applicatifs
-- ---------------------------------------------------------------------
create table if not exists public.roles (
  code        text primary key,
  label       text not null,
  description text
);

insert into public.roles (code, label, description) values
  ('admin',              'Administrateur',           'Accès complet'),
  ('resp_finance',       'Responsable financier',    'Finance et comptabilité'),
  ('resp_rh',            'Responsable RH',           'Ressources humaines'),
  ('resp_achats',        'Responsable achats',       'Achats et approvisionnement'),
  ('resp_magasin',       'Responsable magasin',      'Stocks et entrepôts'),
  ('resp_production',    'Responsable production',   'Production et planification'),
  ('resp_maintenance',   'Responsable maintenance',  'Maintenance et GMAO'),
  ('resp_qualite',       'Responsable qualité',      'Gestion de la qualité'),
  ('commercial',         'Commercial',               'Ventes et CRM')
on conflict (code) do update set label = excluded.label, description = excluded.description;

-- ---------------------------------------------------------------------
-- 2. Profils utilisateurs (= table "users" du cahier des charges)
--    Relie chaque compte Supabase Auth à un nom d'utilisateur et un rôle.
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text unique not null check (username = lower(username)),
  email       text not null,
  full_name   text,
  role        text not null default 'commercial',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

alter table public.profiles add column if not exists updated_at timestamptz not null default now();
alter table public.profiles add column if not exists phone text;
alter table public.profiles add column if not exists avatar_url text;

-- Migration des anciens rôles v1 vers les rôles v2
alter table public.profiles drop constraint if exists profiles_role_check;
update public.profiles set role = case role
  when 'responsable_production' then 'resp_production'
  when 'magasinier'             then 'resp_magasin'
  when 'acheteur'               then 'resp_achats'
  when 'operateur'              then 'resp_production'
  else role end;
alter table public.profiles drop constraint if exists profiles_role_fkey;
alter table public.profiles
  add constraint profiles_role_fkey foreign key (role) references public.roles (code);

-- ---------------------------------------------------------------------
-- 3. Matrice des permissions (modifiable par l'administrateur)
-- ---------------------------------------------------------------------
create table if not exists public.role_permissions (
  role       text not null references public.roles (code) on delete cascade,
  module     text not null check (module in
               ('finance','rh','achats','stocks','production','ventes','maintenance','qualite','admin')),
  can_read   boolean not null default false,
  can_write  boolean not null default false,
  primary key (role, module)
);

-- Valeurs par défaut : chaque responsable écrit dans son module et lit
-- les modules voisins dont il a besoin pour travailler.
insert into public.role_permissions (role, module, can_read, can_write)
select r.role, m.module,
       (r.role = 'admin') or m.module = any (r.reads) or m.module = any (r.writes),
       (r.role = 'admin') or m.module = any (r.writes)
from (values
  ('admin',            array[]::text[],                                   array[]::text[]),
  ('resp_finance',     array['achats','ventes','rh','stocks'],             array['finance']),
  ('resp_rh',          array['production','maintenance'],                  array['rh']),
  ('resp_achats',      array['stocks','production','qualite','finance'],   array['achats']),
  ('resp_magasin',     array['achats','production','ventes','qualite'],    array['stocks']),
  ('resp_production',  array['stocks','achats','ventes','qualite','maintenance'], array['production']),
  ('resp_maintenance', array['stocks','production'],                       array['maintenance']),
  ('resp_qualite',     array['stocks','production','achats'],              array['qualite']),
  ('commercial',       array['stocks','production'],                       array['ventes'])
) as r(role, reads, writes)
cross join (values ('finance'),('rh'),('achats'),('stocks'),('production'),
                   ('ventes'),('maintenance'),('qualite'),('admin')) as m(module)
on conflict (role, module) do nothing;

-- ---------------------------------------------------------------------
-- 4. Fonctions de droits (SECURITY DEFINER : pas de boucle RLS)
-- ---------------------------------------------------------------------
create or replace function public.my_role()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active;
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'admin', false);
$$;

create or replace function public.can_read(p_module text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.role_permissions rp
    where rp.role = public.my_role() and rp.module = p_module and rp.can_read);
$$;

create or replace function public.can_write(p_module text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.role_permissions rp
    where rp.role = public.my_role() and rp.module = p_module and rp.can_write);
$$;

create or replace function public.can_read_any(p_modules text[])
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.role_permissions rp
    where rp.role = public.my_role() and rp.module = any (p_modules) and rp.can_read);
$$;

create or replace function public.can_write_any(p_modules text[])
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.role_permissions rp
    where rp.role = public.my_role() and rp.module = any (p_modules) and rp.can_write);
$$;

-- Lève une erreur claire si l'utilisateur n'a pas le droit d'écriture
create or replace function public.require_write(p_module text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_write(p_module) then
    raise exception 'Accès refusé : droit d''écriture requis sur le module %', p_module
      using errcode = '42501';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Numérotation automatique des documents (FC-2026-00001, ...)
-- ---------------------------------------------------------------------
create table if not exists public.document_sequences (
  prefix     text not null,
  year       int  not null,
  last_value int  not null default 0,
  primary key (prefix, year)
);

create or replace function public.next_number(p_prefix text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_year int := extract(year from now())::int;
  v_val  int;
begin
  insert into public.document_sequences (prefix, year, last_value)
  values (p_prefix, v_year, 1)
  on conflict (prefix, year) do update set last_value = document_sequences.last_value + 1
  returning last_value into v_val;
  return p_prefix || '-' || v_year || '-' || lpad(v_val::text, 5, '0');
end;
$$;

-- Trigger générique : remplit la colonne "number" si elle est vide.
-- Le préfixe est passé en argument du trigger.
create or replace function public.tg_set_number()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.number is null or new.number = '' then
    new.number := public.next_number(tg_argv[0]);
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Dates de modification
-- ---------------------------------------------------------------------
create or replace function public.tg_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Historique des opérations (audit_logs)
-- ---------------------------------------------------------------------
create table if not exists public.audit_logs (
  id          bigint generated always as identity primary key,
  table_name  text not null,
  record_id   text,
  action      text not null check (action in ('INSERT','UPDATE','DELETE')),
  old_data    jsonb,
  new_data    jsonb,
  user_id     uuid,
  user_label  text,
  created_at  timestamptz not null default now()
);
create index if not exists idx_audit_logs_table   on public.audit_logs (table_name, created_at desc);
create index if not exists idx_audit_logs_user    on public.audit_logs (user_id, created_at desc);
create index if not exists idx_audit_logs_created on public.audit_logs (created_at desc);

create or replace function public.tg_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_id  text  := coalesce(v_new ->> 'id', v_old ->> 'id');
begin
  -- On ignore les mises à jour qui ne changent que updated_at
  if tg_op = 'UPDATE' and (v_old - 'updated_at') = (v_new - 'updated_at') then
    return new;
  end if;
  insert into public.audit_logs (table_name, record_id, action, old_data, new_data, user_id, user_label)
  values (tg_table_name, v_id, tg_op, v_old, v_new, auth.uid(),
          (select coalesce(full_name, username) from public.profiles where id = auth.uid()));
  return coalesce(new, old);
end;
$$;

alter table public.audit_logs enable row level security;
drop policy if exists "audit lecture admin" on public.audit_logs;
create policy "audit lecture admin" on public.audit_logs
  for select to authenticated using (public.is_admin());
-- Aucune politique insert/update/delete : l'historique est inaltérable
-- depuis le navigateur (seul le trigger SECURITY DEFINER écrit).

-- ---------------------------------------------------------------------
-- 8. Notifications
-- ---------------------------------------------------------------------
create table if not exists public.notifications (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  title       text not null,
  message     text,
  level       text not null default 'info' check (level in ('info','success','warning','error')),
  module      text,
  link        text,
  is_read     boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists idx_notifications_user on public.notifications (user_id, is_read, created_at desc);

alter table public.notifications enable row level security;
drop policy if exists "notif lecture" on public.notifications;
drop policy if exists "notif lu"      on public.notifications;
drop policy if exists "notif suppr"   on public.notifications;
create policy "notif lecture" on public.notifications
  for select to authenticated using (user_id = auth.uid());
create policy "notif lu" on public.notifications
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "notif suppr" on public.notifications
  for delete to authenticated using (user_id = auth.uid());

-- Envoie une notification à tous les utilisateurs actifs d'un ou plusieurs rôles
-- (les administrateurs reçoivent aussi les alertes de niveau warning/error).
create or replace function public.notify_roles(
  p_roles text[], p_title text, p_message text,
  p_level text default 'info', p_module text default null, p_link text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, title, message, level, module, link)
  select id, p_title, p_message, p_level, p_module, p_link
  from public.profiles
  where active and (role = any (p_roles) or (role = 'admin' and p_level in ('warning','error')));
$$;

-- ---------------------------------------------------------------------
-- 9. Outils d'installation : triggers standards et politiques RLS
--    (évite de répéter le même code pour chaque table)
-- ---------------------------------------------------------------------
create or replace function public.setup_table(p_table text, p_number_prefix text default null)
returns void language plpgsql as $$
begin
  execute format('drop trigger if exists trg_updated_at on public.%I', p_table);
  execute format('create trigger trg_updated_at before update on public.%I
                  for each row execute function public.tg_set_updated_at()', p_table);
  execute format('drop trigger if exists trg_audit on public.%I', p_table);
  execute format('create trigger trg_audit after insert or update or delete on public.%I
                  for each row execute function public.tg_audit()', p_table);
  if p_number_prefix is not null then
    execute format('drop trigger if exists trg_number on public.%I', p_table);
    execute format('create trigger trg_number before insert on public.%I
                    for each row execute function public.tg_set_number(%L)', p_table, p_number_prefix);
  end if;
end;
$$;

-- Lecture : utilisateurs ayant le droit de lecture sur un des modules.
-- Écriture : utilisateurs ayant le droit d'écriture sur un des modules.
-- p_read = null  → lecture ouverte à tout utilisateur connecté (référentiels).
create or replace function public.apply_rls(p_table text, p_read text[], p_write text[])
returns void language plpgsql as $$
begin
  execute format('alter table public.%I enable row level security', p_table);
  execute format('drop policy if exists rls_select on public.%I', p_table);
  execute format('drop policy if exists rls_insert on public.%I', p_table);
  execute format('drop policy if exists rls_update on public.%I', p_table);
  execute format('drop policy if exists rls_delete on public.%I', p_table);
  if p_read is null then
    execute format('create policy rls_select on public.%I for select to authenticated using (true)', p_table);
  else
    execute format('create policy rls_select on public.%I for select to authenticated using (public.can_read_any(%L))', p_table, p_read);
  end if;
  execute format('create policy rls_insert on public.%I for insert to authenticated with check (public.can_write_any(%L))', p_table, p_write);
  execute format('create policy rls_update on public.%I for update to authenticated using (public.can_write_any(%2$L)) with check (public.can_write_any(%2$L))', p_table, p_write);
  execute format('create policy rls_delete on public.%I for delete to authenticated using (public.can_write_any(%L))', p_table, p_write);
end;
$$;

-- ---------------------------------------------------------------------
-- 10. RLS des tables du socle
-- ---------------------------------------------------------------------
select public.setup_table('profiles');

alter table public.profiles enable row level security;
drop policy if exists "Lecture de son profil" on public.profiles;
drop policy if exists "Admins lisent tout"    on public.profiles;
drop policy if exists "profil lecture"        on public.profiles;
drop policy if exists "profil admin modif"    on public.profiles;
-- Tout utilisateur connecté voit l'annuaire (nom, rôle) ; seul l'admin modifie.
create policy "profil lecture" on public.profiles
  for select to authenticated using (true);
create policy "profil admin modif" on public.profiles
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

alter table public.roles enable row level security;
drop policy if exists "roles lecture" on public.roles;
create policy "roles lecture" on public.roles for select to authenticated using (true);

alter table public.role_permissions enable row level security;
drop policy if exists "perm lecture" on public.role_permissions;
drop policy if exists "perm admin"   on public.role_permissions;
create policy "perm lecture" on public.role_permissions for select to authenticated using (true);
create policy "perm admin" on public.role_permissions for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

alter table public.document_sequences enable row level security;
-- (aucune politique : uniquement via next_number())
