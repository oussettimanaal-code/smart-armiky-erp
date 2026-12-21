-- =====================================================================
-- Smart Armiky ERP v2 — 008 : gestion de la qualité
-- =====================================================================

create table if not exists public.quality_inspections (
  id                   bigint generated always as identity primary key,
  number               text unique,
  type                 text not null check (type in ('reception','production','final')),
  product_id           bigint not null references public.products (id) on delete restrict,
  purchase_order_id    bigint references public.purchase_orders (id) on delete set null,
  production_order_id  bigint references public.production_orders (id) on delete set null,
  supplier_id          bigint references public.suppliers (id) on delete set null,
  lot_number           text,
  quantity_inspected   numeric(14,3) not null check (quantity_inspected > 0),
  quantity_accepted    numeric(14,3) not null default 0 check (quantity_accepted >= 0),
  quantity_rejected    numeric(14,3) not null default 0 check (quantity_rejected >= 0),
  warehouse_id         bigint references public.warehouses (id) on delete set null,  -- où se trouve le lot
  status               text not null default 'a_faire'
                         check (status in ('a_faire','en_cours','conforme','non_conforme','partiel')),
  inspection_date      timestamptz,
  inspector_id         uuid references public.profiles (id) on delete set null,
  criteria             text,
  measurements         text,
  notes                text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (quantity_accepted + quantity_rejected <= quantity_inspected)
);
create index if not exists idx_qi_status  on public.quality_inspections (status);
create index if not exists idx_qi_type    on public.quality_inspections (type, created_at desc);
create index if not exists idx_qi_product on public.quality_inspections (product_id);

create table if not exists public.non_conformities (
  id                   bigint generated always as identity primary key,
  number               text unique,
  inspection_id        bigint references public.quality_inspections (id) on delete set null,
  product_id           bigint references public.products (id) on delete set null,
  supplier_id          bigint references public.suppliers (id) on delete set null,
  customer_id          bigint references public.customers (id) on delete set null,
  production_order_id  bigint references public.production_orders (id) on delete set null,
  source               text not null check (source in ('reception','production','final','client','interne','audit')),
  title                text not null,
  description          text,
  severity             text not null default 'majeure' check (severity in ('mineure','majeure','critique')),
  quantity             numeric(14,3) not null default 0 check (quantity >= 0),
  disposition          text check (disposition in ('rebut','retouche','retour_fournisseur','derogation','tri')),
  root_cause           text,
  cost                 numeric(12,2) not null default 0 check (cost >= 0),
  status               text not null default 'ouverte'
                         check (status in ('ouverte','en_analyse','en_traitement','cloturee')),
  detected_at          date not null default current_date,
  closed_at            date,
  owner_id             bigint references public.employees (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists idx_nc_status on public.non_conformities (status);
create index if not exists idx_nc_date   on public.non_conformities (detected_at);

create table if not exists public.corrective_actions (
  id                  bigint generated always as identity primary key,
  number              text unique,
  non_conformity_id   bigint references public.non_conformities (id) on delete cascade,
  type                text not null default 'corrective' check (type in ('curative','corrective','preventive')),
  description         text not null,
  owner_id            bigint references public.employees (id) on delete set null,
  due_date            date,
  status              text not null default 'a_faire' check (status in ('a_faire','en_cours','realisee','verifiee','annulee')),
  effectiveness       text check (effectiveness in ('efficace','partielle','inefficace')),
  completed_at        date,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists idx_ca_nc on public.corrective_actions (non_conformity_id);

create table if not exists public.quality_documents (
  id           bigint generated always as identity primary key,
  code         text not null,
  title        text not null,
  type         text not null check (type in ('manuel','procedure','instruction','formulaire','enregistrement','plan_controle')),
  version      text not null default 'A',
  status       text not null default 'brouillon' check (status in ('brouillon','en_revue','valide','obsolete')),
  owner_id     bigint references public.employees (id) on delete set null,
  file_url     text,
  approved_at  date,
  review_date  date,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (code, version)
);

-- Date de clôture automatique
create or replace function public.tg_nc_close()
returns trigger language plpgsql as $$
begin
  if new.status = 'cloturee' and new.closed_at is null then new.closed_at := current_date; end if;
  if new.status <> 'cloturee' then new.closed_at := null; end if;
  return new;
end;
$$;
drop trigger if exists trg_nc_close on public.non_conformities;
create trigger trg_nc_close before insert or update of status on public.non_conformities
  for each row execute function public.tg_nc_close();

-- Une NC ne se clôture pas tant qu'une action corrective est ouverte
create or replace function public.tg_nc_close_check()
returns trigger language plpgsql as $$
begin
  if new.status = 'cloturee' and exists (
      select 1 from public.corrective_actions
      where non_conformity_id = new.id and status in ('a_faire','en_cours')) then
    raise exception 'Clôture impossible : des actions correctives sont encore ouvertes';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_nc_close_check on public.non_conformities;
create trigger trg_nc_close_check before update of status on public.non_conformities
  for each row execute function public.tg_nc_close_check();

select public.setup_table('quality_inspections', 'CQ');
select public.setup_table('non_conformities', 'NC');
select public.setup_table('corrective_actions', 'CAPA');
select public.setup_table('quality_documents');

select public.apply_rls('quality_inspections', array['qualite','production','stocks','achats'], array['qualite']);
select public.apply_rls('non_conformities',    array['qualite','production','achats','ventes'], array['qualite']);
select public.apply_rls('corrective_actions',  array['qualite','production','achats'], array['qualite']);
select public.apply_rls('quality_documents',   null, array['qualite']);
