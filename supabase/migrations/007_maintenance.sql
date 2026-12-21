-- =====================================================================
-- Smart Armiky ERP v2 — 007 : maintenance et GMAO
-- =====================================================================

-- Plans de maintenance préventive
create table if not exists public.maintenance_plans (
  id                 bigint generated always as identity primary key,
  machine_id         bigint not null references public.machines (id) on delete cascade,
  name               text not null,
  frequency_days     int not null check (frequency_days > 0),
  estimated_minutes  int not null default 60 check (estimated_minutes > 0),
  checklist          text,
  last_done_date     date,
  next_due_date      date not null default current_date,
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists idx_mplans_due on public.maintenance_plans (next_due_date) where active;

-- Ordres de travail
create table if not exists public.maintenance_orders (
  id                   bigint generated always as identity primary key,
  number               text unique,
  machine_id           bigint not null references public.machines (id) on delete restrict,
  type                 text not null check (type in ('preventive','corrective','amelioration')),
  priority             text not null default 'normale' check (priority in ('basse','normale','haute','urgente')),
  status               text not null default 'ouvert'
                         check (status in ('ouvert','planifie','en_cours','termine','annule')),
  title                text not null,
  failure_description  text,
  failure_cause        text,
  plan_id              bigint references public.maintenance_plans (id) on delete set null,
  reported_at          timestamptz not null default now(),
  planned_date         date,
  started_at           timestamptz,
  finished_at          timestamptz,
  downtime_minutes     numeric(10,1) not null default 0 check (downtime_minutes >= 0),
  machine_stopped      boolean not null default false,
  assigned_to          bigint references public.employees (id) on delete set null,
  parts_cost           numeric(12,2) not null default 0,
  labor_cost           numeric(12,2) not null default 0,
  external_cost        numeric(12,2) not null default 0,
  created_by           uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (finished_at is null or started_at is null or finished_at >= started_at)
);
create index if not exists idx_mo_machine on public.maintenance_orders (machine_id, reported_at desc);
create index if not exists idx_mo_status  on public.maintenance_orders (status);

-- Interventions (temps passés par les techniciens)
create table if not exists public.maintenance_interventions (
  id                    bigint generated always as identity primary key,
  maintenance_order_id  bigint not null references public.maintenance_orders (id) on delete cascade,
  technician_id         bigint references public.employees (id) on delete set null,
  start_time            timestamptz not null,
  end_time              timestamptz not null,
  duration_minutes      numeric(10,1) generated always as
                          (round(extract(epoch from (end_time - start_time)) / 60, 1)) stored,
  work_done             text not null,
  hourly_rate           numeric(10,2) not null default 150,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (end_time > start_time)
);

-- Pièces de rechange consommées
create table if not exists public.maintenance_parts (
  id                    bigint generated always as identity primary key,
  maintenance_order_id  bigint not null references public.maintenance_orders (id) on delete cascade,
  product_id            bigint not null references public.products (id) on delete restrict,
  warehouse_id          bigint not null references public.warehouses (id) on delete restrict,
  quantity              numeric(14,3) not null check (quantity > 0),
  unit_cost             numeric(14,4),
  created_at            timestamptz not null default now()
);

-- Statut machine synchronisé avec les ordres correctifs
create or replace function public.tg_mo_machine_status()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.type = 'corrective' and new.machine_stopped and new.status in ('ouvert','planifie') then
    update public.machines set status = 'en_panne' where id = new.machine_id;
  elsif new.status = 'en_cours' then
    update public.machines set status = 'en_maintenance' where id = new.machine_id;
  elsif new.status in ('termine','annule') and (tg_op = 'INSERT' or old.status not in ('termine','annule')) then
    -- La machine repart si aucun autre ordre bloquant n'est ouvert
    if not exists (select 1 from public.maintenance_orders
                   where machine_id = new.machine_id and id <> new.id
                     and status in ('ouvert','planifie','en_cours') and machine_stopped) then
      update public.machines set status = 'en_service' where id = new.machine_id and status <> 'hors_service';
    end if;
  end if;

  if tg_op = 'INSERT' and new.type = 'corrective' then
    perform public.notify_roles(array['resp_maintenance'],
      'Panne déclarée : ' || (select code from public.machines where id = new.machine_id),
      new.title, case when new.priority in ('haute','urgente') then 'error' else 'warning' end,
      'maintenance', '#/maintenance/ordres');
  end if;
  return new;
end;
$$;
drop trigger if exists trg_mo_machine on public.maintenance_orders;
create trigger trg_mo_machine after insert or update of status on public.maintenance_orders
  for each row execute function public.tg_mo_machine_status();

-- Coût main-d'œuvre recalculé depuis les interventions
create or replace function public.tg_mi_cost()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_mo bigint := coalesce(new.maintenance_order_id, old.maintenance_order_id);
begin
  update public.maintenance_orders
     set labor_cost = coalesce((select round(sum(duration_minutes / 60 * hourly_rate), 2)
                                from public.maintenance_interventions where maintenance_order_id = v_mo), 0)
   where id = v_mo;
  return null;
end;
$$;
drop trigger if exists trg_mi_cost on public.maintenance_interventions;
create trigger trg_mi_cost after insert or update or delete on public.maintenance_interventions
  for each row execute function public.tg_mi_cost();

-- Consommation d'une pièce : sortie de stock + coût sur l'ordre
create or replace function public.tg_mp_consume()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.unit_cost is null then
    select unit_cost into new.unit_cost from public.products where id = new.product_id;
  end if;
  insert into public.stock_movements (product_id, warehouse_id, movement_type, quantity, unit_cost,
                                      reference_type, reference_id, notes)
  values (new.product_id, new.warehouse_id, 'maintenance', -new.quantity, new.unit_cost,
          'maintenance_order', new.maintenance_order_id, 'Pièce de rechange');
  update public.maintenance_orders
     set parts_cost = parts_cost + round(new.quantity * new.unit_cost, 2)
   where id = new.maintenance_order_id;
  return new;
end;
$$;
drop trigger if exists trg_mp_consume on public.maintenance_parts;
create trigger trg_mp_consume before insert on public.maintenance_parts
  for each row execute function public.tg_mp_consume();

select public.setup_table('maintenance_plans');
select public.setup_table('maintenance_orders', 'OT');
select public.setup_table('maintenance_interventions');

select public.apply_rls('maintenance_plans',         array['maintenance','production'], array['maintenance']);
select public.apply_rls('maintenance_orders',        array['maintenance','production','finance'], array['maintenance','production']);
select public.apply_rls('maintenance_interventions', array['maintenance'], array['maintenance']);
-- Pièces : insertion seulement (la sortie de stock est irréversible)
alter table public.maintenance_parts enable row level security;
drop policy if exists rls_select on public.maintenance_parts;
drop policy if exists rls_insert on public.maintenance_parts;
create policy rls_select on public.maintenance_parts for select to authenticated using (public.can_read_any(array['maintenance','stocks','finance']));
create policy rls_insert on public.maintenance_parts for insert to authenticated with check (public.can_write('maintenance'));

-- ---------------------------------------------------------------------
-- Fonctions métier
-- ---------------------------------------------------------------------

-- Génère les ordres préventifs dont l'échéance tombe dans les p_days jours
create or replace function public.generate_preventive_orders(p_days int default 7)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int := 0; r record;
begin
  perform public.require_write('maintenance');
  for r in select mp.* from public.maintenance_plans mp
           where mp.active and mp.next_due_date <= current_date + p_days
             and not exists (select 1 from public.maintenance_orders mo
                             where mo.plan_id = mp.id and mo.status in ('ouvert','planifie','en_cours')) loop
    insert into public.maintenance_orders (machine_id, type, status, title, plan_id, planned_date)
    values (r.machine_id, 'preventive', 'planifie', r.name, r.id, r.next_due_date);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- Démarre / termine un ordre de travail
create or replace function public.maintenance_start(p_order_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_write('maintenance');
  update public.maintenance_orders set status = 'en_cours', started_at = coalesce(started_at, now())
   where id = p_order_id and status in ('ouvert','planifie');
  if not found then raise exception 'Ordre introuvable ou déjà démarré'; end if;
end;
$$;

create or replace function public.maintenance_finish(p_order_id bigint, p_cause text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v public.maintenance_orders%rowtype;
begin
  perform public.require_write('maintenance');
  select * into v from public.maintenance_orders where id = p_order_id for update;
  if v.status not in ('en_cours','ouvert','planifie') then raise exception 'Ordre déjà clos'; end if;
  update public.maintenance_orders
     set status = 'termine',
         started_at = coalesce(started_at, now()),
         finished_at = now(),
         failure_cause = coalesce(p_cause, failure_cause),
         downtime_minutes = case when machine_stopped
                                 then round(extract(epoch from (now() - reported_at)) / 60, 1)
                                 else downtime_minutes end
   where id = p_order_id;
  -- Préventif : on décale la prochaine échéance du plan
  if v.plan_id is not null then
    update public.maintenance_plans
       set last_done_date = current_date, next_due_date = current_date + frequency_days
     where id = v.plan_id;
  end if;
end;
$$;
