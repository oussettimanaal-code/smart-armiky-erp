-- =====================================================================
-- Smart Armiky ERP v2 — 004 : achats et approvisionnement
-- =====================================================================

create table if not exists public.purchase_requests (
  id                   bigint generated always as identity primary key,
  number               text unique,
  product_id           bigint not null references public.products (id) on delete restrict,
  quantity             numeric(14,3) not null check (quantity > 0),
  needed_date          date,
  suggested_supplier_id bigint references public.suppliers (id) on delete set null,
  status               text not null default 'soumise'
                         check (status in ('brouillon','soumise','approuvee','rejetee','commandee','annulee')),
  source               text not null default 'manuel' check (source in ('manuel','mrp','seuil','maintenance')),
  production_order_id  bigint,          -- FK ajoutée dans 006
  purchase_order_id    bigint,          -- FK ajoutée plus bas
  requested_by         uuid default auth.uid() references public.profiles (id) on delete set null,
  notes                text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists idx_pr_status  on public.purchase_requests (status);
create index if not exists idx_pr_product on public.purchase_requests (product_id);

create table if not exists public.purchase_orders (
  id             bigint generated always as identity primary key,
  number         text unique,
  supplier_id    bigint not null references public.suppliers (id) on delete restrict,
  order_date     date not null default current_date,
  expected_date  date,
  received_date  date,
  status         text not null default 'brouillon'
                   check (status in ('brouillon','envoyee','partielle','recue','annulee')),
  total_amount   numeric(14,2) not null default 0,
  currency       text not null default 'MAD',
  cost_center_id bigint references public.cost_centers (id) on delete set null,
  notes          text,
  created_by     uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (expected_date is null or expected_date >= order_date)
);
create index if not exists idx_po_supplier on public.purchase_orders (supplier_id);
create index if not exists idx_po_status   on public.purchase_orders (status);
create index if not exists idx_po_date     on public.purchase_orders (order_date);

create table if not exists public.purchase_order_items (
  id                 bigint generated always as identity primary key,
  purchase_order_id  bigint not null references public.purchase_orders (id) on delete cascade,
  product_id         bigint not null references public.products (id) on delete restrict,
  quantity           numeric(14,3) not null check (quantity > 0),
  unit_price         numeric(14,4) not null default 0 check (unit_price >= 0),
  received_qty       numeric(14,3) not null default 0 check (received_qty >= 0),
  line_total         numeric(14,2) generated always as (round(quantity * unit_price, 2)) stored,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (received_qty <= quantity * 1.10)      -- tolérance de 10 % de sur-livraison
);
create index if not exists idx_poi_po      on public.purchase_order_items (purchase_order_id);
create index if not exists idx_poi_product on public.purchase_order_items (product_id);

alter table public.purchase_requests drop constraint if exists purchase_requests_po_fkey;
alter table public.purchase_requests add constraint purchase_requests_po_fkey
  foreign key (purchase_order_id) references public.purchase_orders (id) on delete set null;

-- Évaluations fournisseurs (qualité / délai / prix / service sur 5)
create table if not exists public.supplier_evaluations (
  id             bigint generated always as identity primary key,
  supplier_id    bigint not null references public.suppliers (id) on delete cascade,
  eval_date      date not null default current_date,
  quality_score  int not null check (quality_score between 1 and 5),
  delay_score    int not null check (delay_score between 1 and 5),
  price_score    int not null check (price_score between 1 and 5),
  service_score  int not null check (service_score between 1 and 5),
  comment        text,
  evaluated_by   uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- Total de commande recalculé à chaque modification des lignes
create or replace function public.tg_po_total()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_po bigint := coalesce(new.purchase_order_id, old.purchase_order_id);
begin
  update public.purchase_orders
     set total_amount = coalesce((select sum(line_total) from public.purchase_order_items where purchase_order_id = v_po), 0)
   where id = v_po;
  return null;
end;
$$;
drop trigger if exists trg_po_total on public.purchase_order_items;
create trigger trg_po_total after insert or update or delete on public.purchase_order_items
  for each row execute function public.tg_po_total();

-- Interdit de modifier les lignes d'une commande déjà reçue ou annulée
create or replace function public.tg_po_items_lock()
returns trigger language plpgsql as $$
declare v_status text;
begin
  select status into v_status from public.purchase_orders
   where id = coalesce(new.purchase_order_id, old.purchase_order_id);
  if v_status in ('recue','annulee') and current_setting('erp.bypass_lock', true) is distinct from 'on' then
    raise exception 'Commande % : lignes non modifiables', v_status;
  end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists trg_poi_lock on public.purchase_order_items;
create trigger trg_poi_lock before insert or update or delete on public.purchase_order_items
  for each row execute function public.tg_po_items_lock();

select public.setup_table('purchase_requests', 'DA');
select public.setup_table('purchase_orders', 'BC');
select public.setup_table('purchase_order_items');
select public.setup_table('supplier_evaluations');

select public.apply_rls('purchase_requests',    array['achats','production','stocks','finance','maintenance'], array['achats','production','stocks','maintenance']);
select public.apply_rls('purchase_orders',      array['achats','stocks','finance','qualite'], array['achats']);
select public.apply_rls('purchase_order_items', array['achats','stocks','finance','qualite'], array['achats']);
select public.apply_rls('supplier_evaluations', array['achats','qualite','finance'], array['achats','qualite']);

-- ---------------------------------------------------------------------
-- Fonctions métier achats
-- ---------------------------------------------------------------------

-- Transforme des demandes d'achat approuvées en une commande fournisseur
create or replace function public.create_po_from_requests(p_request_ids bigint[], p_supplier_id bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_po bigint; v_lead int; v_n int;
begin
  perform public.require_write('achats');
  select lead_time_days into v_lead from public.suppliers where id = p_supplier_id and active;
  if v_lead is null then raise exception 'Fournisseur introuvable ou inactif'; end if;

  select count(*) into v_n from public.purchase_requests
   where id = any (p_request_ids) and status in ('soumise','approuvee');
  if v_n = 0 then raise exception 'Aucune demande d''achat valide sélectionnée'; end if;

  insert into public.purchase_orders (supplier_id, expected_date, status, notes)
  values (p_supplier_id, current_date + v_lead, 'brouillon', 'Créée depuis ' || v_n || ' demande(s) d''achat')
  returning id into v_po;

  -- Regroupe les demandes par article ; prix = dernier prix connu sinon coût standard
  insert into public.purchase_order_items (purchase_order_id, product_id, quantity, unit_price)
  select v_po, pr.product_id, sum(pr.quantity),
         coalesce((select poi.unit_price from public.purchase_order_items poi
                   join public.purchase_orders po on po.id = poi.purchase_order_id
                   where poi.product_id = pr.product_id and po.supplier_id = p_supplier_id
                   order by po.order_date desc limit 1),
                  (select unit_cost from public.products where id = pr.product_id))
  from public.purchase_requests pr
  where pr.id = any (p_request_ids) and pr.status in ('soumise','approuvee')
  group by pr.product_id;

  update public.purchase_requests set status = 'commandee', purchase_order_id = v_po
   where id = any (p_request_ids) and status in ('soumise','approuvee');
  return v_po;
end;
$$;

-- Réception fournisseur : met à jour le stock + crée un contrôle qualité réception
-- p_lines : [{"item_id": 12, "quantity": 50, "lot_number": "L2026-01"}]
-- Si p_lines est null : réception du reste à recevoir de toutes les lignes.
create or replace function public.receive_purchase_order(
  p_po_id bigint, p_warehouse_id bigint, p_lines jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_po public.purchase_orders%rowtype;
  r record;
  v_qty numeric;
  v_lot text;
  v_n int := 0;
  v_insp int := 0;
begin
  if not public.can_write_any(array['achats','stocks']) then
    raise exception 'Accès refusé : réception réservée aux achats ou au magasin' using errcode = '42501';
  end if;
  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_po.status not in ('envoyee','partielle') then
    raise exception 'La commande doit être envoyée avant réception (statut actuel : %)', v_po.status;
  end if;

  for r in select poi.*, p.lot_tracked from public.purchase_order_items poi
           join public.products p on p.id = poi.product_id
           where poi.purchase_order_id = p_po_id loop
    if p_lines is null then
      v_qty := r.quantity - r.received_qty;
      v_lot := null;
    else
      select (l ->> 'quantity')::numeric, l ->> 'lot_number' into v_qty, v_lot
      from jsonb_array_elements(p_lines) l where (l ->> 'item_id')::bigint = r.id;
    end if;
    continue when v_qty is null or v_qty <= 0;

    if r.lot_tracked and v_lot is null then
      v_lot := 'L' || to_char(now(), 'YYMMDD') || '-' || v_po.number;
    end if;

    insert into public.stock_movements (product_id, warehouse_id, movement_type, quantity, unit_cost,
                                        lot_number, reference_type, reference_id, notes)
    values (r.product_id, p_warehouse_id, 'reception', v_qty, r.unit_price, v_lot,
            'purchase_order', p_po_id, 'Réception ' || v_po.number);

    perform set_config('erp.bypass_lock', 'on', true);
    update public.purchase_order_items set received_qty = received_qty + v_qty where id = r.id;

    -- Mise à jour du coût moyen pondéré de l'article
    update public.products p
       set unit_cost = round(((p.unit_cost * greatest(public.stock_available(p.id) - v_qty, 0))
                             + r.unit_price * v_qty)
                             / nullif(public.stock_available(p.id), 0), 4)
     where p.id = r.product_id and public.stock_available(p.id) > 0;

    -- Contrôle qualité à la réception
    insert into public.quality_inspections (type, product_id, purchase_order_id, supplier_id, lot_number,
                                            quantity_inspected, warehouse_id, status)
    values ('reception', r.product_id, p_po_id, v_po.supplier_id, v_lot, v_qty, p_warehouse_id, 'a_faire');
    v_insp := v_insp + 1;
    v_n := v_n + 1;
  end loop;
  perform set_config('erp.bypass_lock', 'off', true);

  if v_n = 0 then raise exception 'Aucune quantité à réceptionner'; end if;

  update public.purchase_orders
     set status = case when exists (select 1 from public.purchase_order_items
                                    where purchase_order_id = p_po_id and received_qty < quantity)
                       then 'partielle' else 'recue' end,
         received_date = current_date
   where id = p_po_id;

  perform public.notify_roles(array['resp_qualite'], 'Contrôle réception à réaliser',
    v_insp || ' article(s) reçu(s) sur la commande ' || v_po.number, 'info', 'qualite', '#/qualite/inspections');
  perform public.notify_roles(array['resp_magasin','resp_achats'], 'Réception enregistrée',
    'Commande ' || v_po.number || ' : ' || v_n || ' ligne(s) entrée(s) en stock', 'success', 'stocks', '#/achats/commandes');

  return jsonb_build_object('lines', v_n, 'inspections', v_insp);
end;
$$;
