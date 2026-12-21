-- =====================================================================
-- Smart Armiky ERP v2 — 005 : ventes et CRM
-- Cycle : devis → confirmee → en_production → prete → livree → facturee
-- =====================================================================

create table if not exists public.sales_orders (
  id              bigint generated always as identity primary key,
  number          text unique,
  customer_id     bigint not null references public.customers (id) on delete restrict,
  order_date      date not null default current_date,
  requested_date  date,
  valid_until     date,                         -- validité du devis
  status          text not null default 'devis' check (status in
                    ('devis','confirmee','en_production','prete','livree','facturee','perdue','annulee')),
  total_ht        numeric(14,2) not null default 0,
  currency        text not null default 'MAD',
  sales_rep_id    uuid default auth.uid() references public.profiles (id) on delete set null,
  confirmed_at    timestamptz,
  delivered_at    timestamptz,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_so_customer on public.sales_orders (customer_id);
create index if not exists idx_so_status   on public.sales_orders (status);
create index if not exists idx_so_date     on public.sales_orders (order_date);

create table if not exists public.sales_order_items (
  id              bigint generated always as identity primary key,
  sales_order_id  bigint not null references public.sales_orders (id) on delete cascade,
  product_id      bigint not null references public.products (id) on delete restrict,
  quantity        numeric(14,3) not null check (quantity > 0),
  unit_price      numeric(14,2) not null default 0 check (unit_price >= 0),
  discount_pct    numeric(5,2) not null default 0 check (discount_pct between 0 and 100),
  delivered_qty   numeric(14,3) not null default 0 check (delivered_qty >= 0),
  line_total      numeric(14,2) generated always as
                    (round(quantity * unit_price * (1 - discount_pct / 100), 2)) stored,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (delivered_qty <= quantity)
);
create index if not exists idx_soi_so      on public.sales_order_items (sales_order_id);
create index if not exists idx_soi_product on public.sales_order_items (product_id);

-- Prix de vente par défaut = prix catalogue de l'article
create or replace function public.tg_soi_default_price()
returns trigger language plpgsql as $$
begin
  if new.unit_price is null or new.unit_price = 0 then
    select sale_price into new.unit_price from public.products where id = new.product_id;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_soi_price on public.sales_order_items;
create trigger trg_soi_price before insert on public.sales_order_items
  for each row execute function public.tg_soi_default_price();

create or replace function public.tg_so_total()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_so bigint := coalesce(new.sales_order_id, old.sales_order_id);
begin
  update public.sales_orders
     set total_ht = coalesce((select sum(line_total) from public.sales_order_items where sales_order_id = v_so), 0)
   where id = v_so;
  return null;
end;
$$;
drop trigger if exists trg_so_total on public.sales_order_items;
create trigger trg_so_total after insert or update or delete on public.sales_order_items
  for each row execute function public.tg_so_total();

-- Lignes modifiables uniquement au stade devis (sauf fonctions métier)
create or replace function public.tg_so_items_lock()
returns trigger language plpgsql as $$
declare v_status text;
begin
  select status into v_status from public.sales_orders
   where id = coalesce(new.sales_order_id, old.sales_order_id);
  if v_status <> 'devis' and current_setting('erp.bypass_lock', true) is distinct from 'on' then
    raise exception 'Commande au statut « % » : les lignes ne sont plus modifiables', v_status;
  end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists trg_soi_lock on public.sales_order_items;
create trigger trg_soi_lock before insert or update or delete on public.sales_order_items
  for each row execute function public.tg_so_items_lock();

-- Livraisons
create table if not exists public.deliveries (
  id              bigint generated always as identity primary key,
  number          text unique,
  sales_order_id  bigint not null references public.sales_orders (id) on delete restrict,
  warehouse_id    bigint not null references public.warehouses (id) on delete restrict,
  delivery_date   date not null default current_date,
  status          text not null default 'expediee' check (status in ('preparee','expediee','livree','retournee')),
  carrier         text,
  tracking_number text,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_deliveries_so on public.deliveries (sales_order_id);

create table if not exists public.delivery_items (
  id                   bigint generated always as identity primary key,
  delivery_id          bigint not null references public.deliveries (id) on delete cascade,
  sales_order_item_id  bigint not null references public.sales_order_items (id) on delete restrict,
  product_id           bigint not null references public.products (id) on delete restrict,
  quantity             numeric(14,3) not null check (quantity > 0),
  lot_number           text,
  created_at           timestamptz not null default now()
);

-- Suivi de la relation client (CRM)
create table if not exists public.customer_interactions (
  id                bigint generated always as identity primary key,
  customer_id       bigint not null references public.customers (id) on delete cascade,
  interaction_date  date not null default current_date,
  type              text not null check (type in ('appel','email','visite','reunion','reclamation','enquete')),
  subject           text not null,
  notes             text,
  satisfaction      int check (satisfaction between 1 and 5),
  next_action       text,
  next_action_date  date,
  user_id           uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists idx_ci_customer on public.customer_interactions (customer_id, interaction_date desc);

select public.setup_table('sales_orders', 'CV');
select public.setup_table('sales_order_items');
select public.setup_table('deliveries', 'BL');
select public.setup_table('customer_interactions');

select public.apply_rls('sales_orders',          array['ventes','finance','production','stocks'], array['ventes']);
select public.apply_rls('sales_order_items',     array['ventes','finance','production','stocks'], array['ventes']);
select public.apply_rls('deliveries',            array['ventes','stocks','finance'], array['ventes','stocks']);
select public.apply_rls('delivery_items',        array['ventes','stocks','finance'], array['ventes','stocks']);
select public.apply_rls('customer_interactions', array['ventes'], array['ventes']);
