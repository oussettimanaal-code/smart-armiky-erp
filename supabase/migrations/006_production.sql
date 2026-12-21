-- =====================================================================
-- Smart Armiky ERP v2 — 006 : production et planification (MRP)
-- =====================================================================

-- Nomenclatures (BOM), versionnées : une seule version active par article
create table if not exists public.bills_of_materials (
  id             bigint generated always as identity primary key,
  product_id     bigint not null references public.products (id) on delete cascade,
  version        text not null default 'V1',
  base_quantity  numeric(14,3) not null default 1 check (base_quantity > 0),
  is_active      boolean not null default true,
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (product_id, version)
);
create unique index if not exists uq_bom_active on public.bills_of_materials (product_id) where is_active;

create table if not exists public.bom_items (
  id            bigint generated always as identity primary key,
  bom_id        bigint not null references public.bills_of_materials (id) on delete cascade,
  component_id  bigint not null references public.products (id) on delete restrict,
  quantity      numeric(14,4) not null check (quantity > 0),     -- pour base_quantity du parent
  scrap_pct     numeric(5,2) not null default 0 check (scrap_pct between 0 and 50),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (bom_id, component_id)
);
create index if not exists idx_bom_items_component on public.bom_items (component_id);

-- Contrôles : parent fabriqué, pas d'auto-référence, pas de boucle (multi-niveaux)
create or replace function public.tg_bom_item_check()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_parent bigint; v_parent_type text; v_child_type text;
begin
  select b.product_id, p.type into v_parent, v_parent_type
    from public.bills_of_materials b join public.products p on p.id = b.product_id where b.id = new.bom_id;
  select type into v_child_type from public.products where id = new.component_id;

  if v_parent_type not in ('produit_fini','semi_fini') then
    raise exception 'Une nomenclature appartient à un produit fini ou semi-fini' using errcode = '23514';
  end if;
  if v_child_type in ('produit_fini','piece_rechange') then
    raise exception 'Composant non autorisé (produit fini ou pièce de rechange)' using errcode = '23514';
  end if;
  if new.component_id = v_parent then
    raise exception 'Un article ne peut pas se contenir lui-même' using errcode = '23514';
  end if;
  if v_child_type = 'semi_fini' and exists (
      with recursive tree as (
        select bi.component_id from public.bom_items bi
          join public.bills_of_materials b on b.id = bi.bom_id and b.is_active
         where b.product_id = new.component_id
        union
        select bi.component_id from public.bom_items bi
          join public.bills_of_materials b on b.id = bi.bom_id and b.is_active
          join tree t on b.product_id = t.component_id)
      select 1 from tree where component_id = v_parent) then
    raise exception 'Boucle de nomenclature : ce semi-fini contient déjà l''article parent' using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_bom_item_check on public.bom_items;
create trigger trg_bom_item_check before insert or update on public.bom_items
  for each row execute function public.tg_bom_item_check();

-- Gammes de fabrication : suite d'opérations sur des postes de charge
create table if not exists public.routing_operations (
  id                   bigint generated always as identity primary key,
  product_id           bigint not null references public.products (id) on delete cascade,
  sequence             int not null check (sequence > 0),
  name                 text not null,
  work_center_id       bigint not null references public.work_centers (id) on delete restrict,
  setup_time_min       numeric(10,2) not null default 0 check (setup_time_min >= 0),
  run_time_min_unit    numeric(10,4) not null default 0 check (run_time_min_unit >= 0),
  instructions         text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (product_id, sequence)
);

-- Ordres de fabrication (OF)
create table if not exists public.production_orders (
  id                  bigint generated always as identity primary key,
  number              text unique,
  product_id          bigint not null references public.products (id) on delete restrict,
  bom_id              bigint references public.bills_of_materials (id) on delete set null,
  quantity_planned    numeric(14,3) not null check (quantity_planned > 0),
  quantity_produced   numeric(14,3) not null default 0 check (quantity_produced >= 0),
  quantity_scrapped   numeric(14,3) not null default 0 check (quantity_scrapped >= 0),
  planned_start       date not null default current_date,
  planned_end         date,
  actual_start        timestamptz,
  actual_end          timestamptz,
  status              text not null default 'planifie' check (status in
                        ('planifie','lance','en_cours','termine','cloture','annule')),
  priority            int not null default 3 check (priority between 1 and 5),
  sales_order_id      bigint references public.sales_orders (id) on delete set null,
  parent_order_id     bigint references public.production_orders (id) on delete set null,
  material_warehouse_id bigint references public.warehouses (id) on delete set null,
  notes               text,
  created_by          uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (planned_end is null or planned_end >= planned_start)
);
create index if not exists idx_prod_status  on public.production_orders (status);
create index if not exists idx_prod_product on public.production_orders (product_id);
create index if not exists idx_prod_so      on public.production_orders (sales_order_id);
create index if not exists idx_prod_dates   on public.production_orders (planned_start);

alter table public.purchase_requests drop constraint if exists purchase_requests_prod_fkey;
alter table public.purchase_requests add constraint purchase_requests_prod_fkey
  foreign key (production_order_id) references public.production_orders (id) on delete set null;

-- Opérations réelles d'un OF (copiées de la gamme au lancement)
create table if not exists public.production_operations (
  id                   bigint generated always as identity primary key,
  production_order_id  bigint not null references public.production_orders (id) on delete cascade,
  sequence             int not null,
  name                 text not null,
  work_center_id       bigint references public.work_centers (id) on delete set null,
  planned_minutes      numeric(10,2) not null default 0,
  actual_minutes       numeric(10,2),
  quantity_done        numeric(14,3) not null default 0,
  status               text not null default 'a_faire' check (status in ('a_faire','en_cours','termine')),
  operator_id          bigint references public.employees (id) on delete set null,
  started_at           timestamptz,
  finished_at          timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (production_order_id, sequence)
);

-- Besoins matières calculés au lancement de l'OF (trace du calcul MRP)
create table if not exists public.production_order_materials (
  id                   bigint generated always as identity primary key,
  production_order_id  bigint not null references public.production_orders (id) on delete cascade,
  component_id         bigint not null references public.products (id) on delete restrict,
  required_qty         numeric(14,3) not null,
  available_qty        numeric(14,3) not null default 0,
  shortage_qty         numeric(14,3) not null default 0,
  consumed_qty         numeric(14,3) not null default 0,
  action               text,             -- 'stock', 'demande_achat', 'of_semi_fini'
  created_at           timestamptz not null default now(),
  unique (production_order_id, component_id)
);

select public.setup_table('bills_of_materials');
select public.setup_table('bom_items');
select public.setup_table('routing_operations');
select public.setup_table('production_orders', 'OF');
select public.setup_table('production_operations');

select public.apply_rls('bills_of_materials',         null, array['production']);
select public.apply_rls('bom_items',                  null, array['production']);
select public.apply_rls('routing_operations',         null, array['production']);
select public.apply_rls('production_orders',          array['production','stocks','ventes','qualite','achats','maintenance','finance'], array['production']);
select public.apply_rls('production_operations',      array['production','qualite','maintenance'], array['production']);
select public.apply_rls('production_order_materials', array['production','stocks','achats'], array['production']);

-- ---------------------------------------------------------------------
-- MRP : explosion de nomenclature (un niveau) avec rebut prévu
-- ---------------------------------------------------------------------
create or replace function public.mrp_requirements(p_product_id bigint, p_qty numeric)
returns table (component_id bigint, reference text, designation text, type text,
               required_qty numeric, available_qty numeric, shortage_qty numeric)
language sql stable security definer set search_path = public as $$
  select bi.component_id, p.reference, p.designation, p.type,
         round(p_qty / b.base_quantity * bi.quantity * (1 + bi.scrap_pct / 100), 3) as required_qty,
         public.stock_available(bi.component_id, array['matieres','production']) as available_qty,
         greatest(round(p_qty / b.base_quantity * bi.quantity * (1 + bi.scrap_pct / 100), 3)
                  - public.stock_available(bi.component_id, array['matieres','production']), 0) as shortage_qty
  from public.bills_of_materials b
  join public.bom_items bi on bi.bom_id = b.id
  join public.products p on p.id = bi.component_id
  where b.product_id = p_product_id and b.is_active
  order by p.type, p.reference;
$$;

-- Explosion complète multi-niveaux (besoins bruts en matières de base)
create or replace function public.mrp_explode(p_product_id bigint, p_qty numeric)
returns table (component_id bigint, reference text, designation text, level int, gross_qty numeric)
language sql stable security definer set search_path = public as $$
  with recursive tree as (
    select bi.component_id, 1 as level,
           p_qty / b.base_quantity * bi.quantity * (1 + bi.scrap_pct / 100) as qty
    from public.bills_of_materials b join public.bom_items bi on bi.bom_id = b.id
    where b.product_id = p_product_id and b.is_active
    union all
    select bi.component_id, t.level + 1,
           t.qty / b.base_quantity * bi.quantity * (1 + bi.scrap_pct / 100)
    from tree t
    join public.bills_of_materials b on b.product_id = t.component_id and b.is_active
    join public.bom_items bi on bi.bom_id = b.id
    where t.level < 10
  )
  select t.component_id, p.reference, p.designation, min(t.level), round(sum(t.qty), 3)
  from tree t join public.products p on p.id = t.component_id
  group by t.component_id, p.reference, p.designation
  order by min(t.level), p.reference;
$$;
