-- =====================================================================
-- Smart Armiky ERP v2 — 003 : stocks et entrepôts
-- Principe : on n'écrit JAMAIS directement le stock. Chaque opération crée
-- un mouvement (stock_movements) ; un trigger met à jour stock_levels.
-- Les mouvements sont inaltérables (correction = mouvement d'ajustement).
-- =====================================================================

create table if not exists public.stock_levels (
  product_id    bigint not null references public.products (id) on delete restrict,
  warehouse_id  bigint not null references public.warehouses (id) on delete restrict,
  quantity      numeric(14,3) not null default 0 check (quantity >= 0),
  updated_at    timestamptz not null default now(),
  primary key (product_id, warehouse_id)
);
create index if not exists idx_stock_levels_wh on public.stock_levels (warehouse_id);

create table if not exists public.stock_movements (
  id              bigint generated always as identity primary key,
  movement_date   timestamptz not null default now(),
  product_id      bigint not null references public.products (id) on delete restrict,
  warehouse_id    bigint not null references public.warehouses (id) on delete restrict,
  movement_type   text not null check (movement_type in (
                    'entree','sortie','reception','livraison','consommation','production',
                    'transfert_entree','transfert_sortie','ajustement','rebut','maintenance')),
  quantity        numeric(14,3) not null check (quantity <> 0),   -- + entrée / - sortie
  unit_cost       numeric(14,4),
  lot_number      text,
  serial_number   text,
  reference_type  text,          -- ex. purchase_order, sales_order, production_order
  reference_id    bigint,
  transfer_group  uuid,          -- relie les 2 lignes d'un transfert
  notes           text,
  created_by      uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now()
);
create index if not exists idx_sm_product on public.stock_movements (product_id, movement_date desc);
create index if not exists idx_sm_wh      on public.stock_movements (warehouse_id, movement_date desc);
create index if not exists idx_sm_ref     on public.stock_movements (reference_type, reference_id);
create index if not exists idx_sm_lot     on public.stock_movements (lot_number) where lot_number is not null;

-- Cohérence du signe selon le type de mouvement
create or replace function public.tg_stock_movement_check()
returns trigger language plpgsql as $$
begin
  if new.movement_type in ('entree','reception','production','transfert_entree') and new.quantity < 0 then
    raise exception 'Un mouvement de type % doit avoir une quantité positive', new.movement_type;
  end if;
  if new.movement_type in ('sortie','livraison','consommation','transfert_sortie','rebut','maintenance')
     and new.quantity > 0 then
    raise exception 'Un mouvement de type % doit avoir une quantité négative', new.movement_type;
  end if;
  if new.unit_cost is null then
    select unit_cost into new.unit_cost from public.products where id = new.product_id;
  end if;
  return new;
end;
$$;

-- Mise à jour du stock ; refuse un stock négatif (rollback de toute la transaction)
create or replace function public.tg_stock_movement_apply()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_qty numeric;
  v_ref text;
  v_wh  text;
begin
  insert into public.stock_levels (product_id, warehouse_id, quantity)
  values (new.product_id, new.warehouse_id, 0)
  on conflict (product_id, warehouse_id) do nothing;

  -- Verrou de la ligne de stock : deux opérations simultanées ne peuvent pas
  -- consommer le même stock.
  select quantity into v_qty from public.stock_levels
   where product_id = new.product_id and warehouse_id = new.warehouse_id for update;

  if v_qty + new.quantity < 0 then
    select reference into v_ref from public.products where id = new.product_id;
    select code into v_wh from public.warehouses where id = new.warehouse_id;
    raise exception 'Stock insuffisant pour % dans l''entrepôt % (disponible : %, demandé : %)',
      v_ref, v_wh, v_qty, -new.quantity using errcode = 'P0001';
  end if;

  update public.stock_levels set quantity = v_qty + new.quantity, updated_at = now()
   where product_id = new.product_id and warehouse_id = new.warehouse_id;
  return new;
end;
$$;

drop trigger if exists trg_sm_check on public.stock_movements;
create trigger trg_sm_check before insert on public.stock_movements
  for each row execute function public.tg_stock_movement_check();
drop trigger if exists trg_sm_apply on public.stock_movements;
create trigger trg_sm_apply after insert on public.stock_movements
  for each row execute function public.tg_stock_movement_apply();

-- Alerte quand un article passe sous son seuil minimum
create or replace function public.tg_stock_alert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_total numeric; v_min numeric; v_ref text; v_des text;
begin
  if new.quantity >= 0 then return new; end if;
  select coalesce(sum(quantity),0) into v_total from public.stock_levels where product_id = new.product_id;
  select min_stock, reference, designation into v_min, v_ref, v_des from public.products where id = new.product_id;
  if v_min > 0 and v_total < v_min and v_total - new.quantity >= v_min then
    perform public.notify_roles(array['resp_magasin','resp_achats'],
      'Stock sous le seuil : ' || v_ref,
      v_des || ' — stock ' || v_total || ' pour un seuil de ' || v_min,
      'warning', 'stocks', '#/stocks/alertes');
  end if;
  return new;
end;
$$;
drop trigger if exists trg_sm_alert on public.stock_movements;
create trigger trg_sm_alert after insert on public.stock_movements
  for each row execute function public.tg_stock_alert();

-- Inventaires physiques
create table if not exists public.inventory_counts (
  id            bigint generated always as identity primary key,
  number        text unique,
  warehouse_id  bigint not null references public.warehouses (id) on delete restrict,
  count_date    date not null default current_date,
  status        text not null default 'brouillon' check (status in ('brouillon','valide','annule')),
  notes         text,
  validated_at  timestamptz,
  validated_by  uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.inventory_count_items (
  id                  bigint generated always as identity primary key,
  inventory_count_id  bigint not null references public.inventory_counts (id) on delete cascade,
  product_id          bigint not null references public.products (id) on delete restrict,
  system_qty          numeric(14,3) not null default 0,
  counted_qty         numeric(14,3) check (counted_qty >= 0),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (inventory_count_id, product_id)
);

select public.setup_table('inventory_counts', 'INV');
select public.setup_table('inventory_count_items');

-- RLS : le stock est lu par plusieurs modules ; les mouvements ne s'écrivent
-- que par les fonctions métier ou par le magasin (insert), jamais modifiés.
alter table public.stock_levels enable row level security;
drop policy if exists rls_select on public.stock_levels;
create policy rls_select on public.stock_levels for select to authenticated using (true);

alter table public.stock_movements enable row level security;
drop policy if exists rls_select on public.stock_movements;
drop policy if exists rls_insert on public.stock_movements;
create policy rls_select on public.stock_movements for select to authenticated
  using (public.can_read_any(array['stocks','production','achats','ventes','qualite','maintenance','finance']));
create policy rls_insert on public.stock_movements for insert to authenticated
  with check (public.can_write('stocks'));

select public.apply_rls('inventory_counts',      array['stocks','finance'], array['stocks']);
select public.apply_rls('inventory_count_items', array['stocks','finance'], array['stocks']);

-- ---------------------------------------------------------------------
-- Fonctions métier du stock
-- ---------------------------------------------------------------------

-- Transfert entre entrepôts (2 mouvements liés, dans une seule transaction)
create or replace function public.stock_transfer(
  p_product_id bigint, p_from bigint, p_to bigint, p_qty numeric,
  p_lot text default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_group uuid := gen_random_uuid();
begin
  perform public.require_write('stocks');
  if p_qty is null or p_qty <= 0 then raise exception 'La quantité doit être positive'; end if;
  if p_from = p_to then raise exception 'Les entrepôts de départ et d''arrivée doivent être différents'; end if;
  insert into public.stock_movements (product_id, warehouse_id, movement_type, quantity, lot_number, transfer_group, notes)
  values (p_product_id, p_from, 'transfert_sortie', -p_qty, p_lot, v_group, p_notes),
         (p_product_id, p_to,   'transfert_entree',  p_qty, p_lot, v_group, p_notes);
  return v_group;
end;
$$;

-- Prépare un inventaire : une ligne par article présent dans l'entrepôt
create or replace function public.inventory_prepare(p_inventory_id bigint)
returns int language plpgsql security definer set search_path = public as $$
declare v_wh bigint; v_n int;
begin
  perform public.require_write('stocks');
  select warehouse_id into v_wh from public.inventory_counts where id = p_inventory_id and status = 'brouillon';
  if v_wh is null then raise exception 'Inventaire introuvable ou déjà validé'; end if;
  insert into public.inventory_count_items (inventory_count_id, product_id, system_qty)
  select p_inventory_id, sl.product_id, sl.quantity
  from public.stock_levels sl where sl.warehouse_id = v_wh and sl.quantity > 0
  on conflict (inventory_count_id, product_id) do update set system_qty = excluded.system_qty;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Valide un inventaire : crée les mouvements d'ajustement des écarts
create or replace function public.inventory_validate(p_inventory_id bigint)
returns int language plpgsql security definer set search_path = public as $$
declare v_wh bigint; v_n int := 0; r record; v_cur numeric;
begin
  perform public.require_write('stocks');
  select warehouse_id into v_wh from public.inventory_counts
   where id = p_inventory_id and status = 'brouillon' for update;
  if v_wh is null then raise exception 'Inventaire introuvable ou déjà validé'; end if;

  for r in select * from public.inventory_count_items where inventory_count_id = p_inventory_id and counted_qty is not null loop
    select coalesce(quantity,0) into v_cur from public.stock_levels where product_id = r.product_id and warehouse_id = v_wh;
    v_cur := coalesce(v_cur, 0);
    if r.counted_qty <> v_cur then
      insert into public.stock_movements (product_id, warehouse_id, movement_type, quantity, reference_type, reference_id, notes)
      values (r.product_id, v_wh, 'ajustement', r.counted_qty - v_cur, 'inventory_count', p_inventory_id, 'Écart d''inventaire');
      v_n := v_n + 1;
    end if;
  end loop;

  update public.inventory_counts set status = 'valide', validated_at = now(), validated_by = auth.uid()
   where id = p_inventory_id;
  return v_n;
end;
$$;

-- Stock disponible d'un article dans les entrepôts d'un type donné
create or replace function public.stock_available(p_product_id bigint, p_wh_types text[] default null)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(sl.quantity), 0)
  from public.stock_levels sl join public.warehouses w on w.id = sl.warehouse_id
  where sl.product_id = p_product_id and (p_wh_types is null or w.type = any (p_wh_types));
$$;
