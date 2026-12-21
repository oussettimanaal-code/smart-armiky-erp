-- =====================================================================
-- Smart Armiky ERP v2 — 002 : référentiels partagés
-- départements, centres de coût, employés, clients, fournisseurs,
-- articles, entrepôts, machines, postes de charge
-- =====================================================================

-- Départements / services
create table if not exists public.departments (
  id          bigint generated always as identity primary key,
  code        text not null unique,
  name        text not null,
  manager_id  bigint,                         -- FK ajoutée après employees
  parent_id   bigint references public.departments (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Centres de coût (comptabilité analytique)
create table if not exists public.cost_centers (
  id             bigint generated always as identity primary key,
  code           text not null unique,
  name           text not null,
  department_id  bigint references public.departments (id) on delete set null,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- Employés (données d'annuaire ; les salaires sont dans les tables RH protégées)
create table if not exists public.employees (
  id             bigint generated always as identity primary key,
  matricule      text not null unique,
  first_name     text not null,
  last_name      text not null,
  email          text,
  phone          text,
  department_id  bigint references public.departments (id) on delete set null,
  job_title      text,
  hire_date      date,
  exit_date      date,
  status         text not null default 'actif' check (status in ('actif','suspendu','sorti')),
  profile_id     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (exit_date is null or hire_date is null or exit_date >= hire_date),
  check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
create index if not exists idx_employees_department on public.employees (department_id);

alter table public.departments drop constraint if exists departments_manager_fkey;
alter table public.departments add constraint departments_manager_fkey
  foreign key (manager_id) references public.employees (id) on delete set null;

-- Clients et prospects
create table if not exists public.customers (
  id                  bigint generated always as identity primary key,
  code                text not null unique,
  name                text not null,
  status              text not null default 'client' check (status in ('prospect','client','inactif')),
  segment             text,
  contact_name        text,
  email               text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone               text,
  address             text,
  city                text,
  country             text default 'Maroc',
  payment_terms_days  int not null default 30 check (payment_terms_days between 0 and 180),
  credit_limit        numeric(14,2) default 0 check (credit_limit >= 0),
  sales_rep_id        uuid references public.profiles (id) on delete set null,
  source              text,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists idx_customers_status on public.customers (status);
create index if not exists idx_customers_name   on public.customers using gin (to_tsvector('simple', name));

-- Fournisseurs
create table if not exists public.suppliers (
  id                  bigint generated always as identity primary key,
  code                text not null unique,
  name                text not null,
  contact_name        text,
  email               text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone               text,
  address             text,
  city                text,
  country             text default 'Maroc',
  lead_time_days      int not null default 7 check (lead_time_days >= 0),
  payment_terms_days  int not null default 30 check (payment_terms_days between 0 and 180),
  category            text,
  certified_iso9001   boolean not null default false,
  active              boolean not null default true,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- Articles (matières premières, composants, semi-finis, produits finis, pièces de rechange)
create table if not exists public.products (
  id                   bigint generated always as identity primary key,
  reference            text not null unique,
  designation          text not null,
  description          text,
  type                 text not null check (type in
                         ('matiere_premiere','composant','semi_fini','produit_fini','piece_rechange')),
  family               text,
  unit                 text not null default 'pièce',
  unit_cost            numeric(14,4) not null default 0 check (unit_cost >= 0),
  sale_price           numeric(14,2) not null default 0 check (sale_price >= 0),
  min_stock            numeric(14,3) not null default 0 check (min_stock >= 0),
  reorder_qty          numeric(14,3) not null default 0 check (reorder_qty >= 0),
  lead_time_days       int not null default 0 check (lead_time_days >= 0),
  default_supplier_id  bigint references public.suppliers (id) on delete set null,
  lot_tracked          boolean not null default false,
  serial_tracked       boolean not null default false,
  image_url            text,
  active               boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists idx_products_type     on public.products (type);
create index if not exists idx_products_supplier on public.products (default_supplier_id);

-- Entrepôts
create table if not exists public.warehouses (
  id          bigint generated always as identity primary key,
  code        text not null unique,
  name        text not null,
  type        text not null check (type in
                ('matieres','production','produits_finis','quarantaine','pieces_rechange')),
  address     text,
  is_default  boolean not null default false,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
-- Un seul entrepôt par défaut pour chaque type
create unique index if not exists uq_warehouses_default_type
  on public.warehouses (type) where is_default;

-- Parc machines (utilisé par la production et la maintenance)
create table if not exists public.machines (
  id                     bigint generated always as identity primary key,
  code                   text not null unique,
  name                   text not null,
  category               text,
  manufacturer           text,
  model                  text,
  serial_number          text,
  location               text,
  commissioning_date     date,
  status                 text not null default 'en_service'
                           check (status in ('en_service','en_panne','en_maintenance','hors_service')),
  criticality            text not null default 'B' check (criticality in ('A','B','C')),
  hours_per_day          numeric(5,2) not null default 16 check (hours_per_day between 0 and 24),
  downtime_cost_per_hour numeric(12,2) not null default 0,
  technical_specs        text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

-- Postes de charge (ressources et capacités de production)
create table if not exists public.work_centers (
  id                 bigint generated always as identity primary key,
  code               text not null unique,
  name               text not null,
  machine_id         bigint references public.machines (id) on delete set null,
  capacity_hours_day numeric(5,2) not null default 8 check (capacity_hours_day > 0),
  hourly_cost        numeric(12,2) not null default 0 check (hourly_cost >= 0),
  efficiency_pct     numeric(5,2) not null default 100 check (efficiency_pct between 1 and 150),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- Triggers standards + RLS
select public.setup_table('departments');
select public.setup_table('cost_centers');
select public.setup_table('employees');
select public.setup_table('customers');
select public.setup_table('suppliers');
select public.setup_table('products');
select public.setup_table('warehouses');
select public.setup_table('machines');
select public.setup_table('work_centers');

-- Référentiels lisibles par tous les utilisateurs connectés (null),
-- modifiables seulement par les modules propriétaires.
select public.apply_rls('departments',  null, array['rh']);
select public.apply_rls('cost_centers', null, array['finance']);
select public.apply_rls('employees',    null, array['rh']);
select public.apply_rls('customers',    array['ventes','finance','stocks','production','qualite'], array['ventes']);
select public.apply_rls('suppliers',    null, array['achats']);
select public.apply_rls('products',     null, array['stocks','production','achats']);
select public.apply_rls('warehouses',   null, array['stocks']);
select public.apply_rls('machines',     null, array['maintenance']);
select public.apply_rls('work_centers', null, array['production']);
