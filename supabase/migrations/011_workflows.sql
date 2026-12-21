-- =====================================================================
-- Smart Armiky ERP v2 — 011 : interconnexion des modules
-- Chaque fonction s'exécute dans UNE transaction : si une étape échoue
-- (ex. stock insuffisant), rien n'est enregistré.
--
--   Vente confirmée ──► besoin de production (OF)
--   OF lancé ──► calcul des besoins (MRP) ──► demandes d'achat si manque
--   Réception fournisseur ──► stock + contrôle réception      (004_achats)
--   Déclaration de production ──► consommation matières ──► contrôle final
--   Contrôle conforme ──► transfert vers stock produits finis
--   Livraison ──► sortie de stock + suivi commercial
--   Facture ──► finance ; paiements ──► trésorerie
-- =====================================================================

-- Entrepôt par défaut d'un type
create or replace function public.default_warehouse(p_type text)
returns bigint language sql stable security definer set search_path = public as $$
  select id from public.warehouses where type = p_type and active
  order by is_default desc, id limit 1;
$$;

-- ---------------------------------------------------------------------
-- 1. Confirmation d'une commande client
-- ---------------------------------------------------------------------
create or replace function public.confirm_sales_order(p_so_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_so public.sales_orders%rowtype;
  r record;
  v_short numeric;
  v_of bigint;
  v_ofs jsonb := '[]'::jsonb;
begin
  perform public.require_write('ventes');
  select * into v_so from public.sales_orders where id = p_so_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_so.status <> 'devis' then raise exception 'Seul un devis peut être confirmé (statut : %)', v_so.status; end if;
  if not exists (select 1 from public.sales_order_items where sales_order_id = p_so_id) then
    raise exception 'La commande ne contient aucune ligne';
  end if;

  -- Besoin net = quantité commandée - stock produits finis disponible
  --              - quantités déjà réservées par d'autres commandes confirmées
  for r in
    select soi.product_id, sum(soi.quantity) as qty, p.type, p.reference
    from public.sales_order_items soi join public.products p on p.id = soi.product_id
    where soi.sales_order_id = p_so_id group by soi.product_id, p.type, p.reference
  loop
    v_short := r.qty - greatest(
        public.stock_available(r.product_id, array['produits_finis'])
        - coalesce((select sum(soi.quantity - soi.delivered_qty)
                    from public.sales_order_items soi join public.sales_orders so on so.id = soi.sales_order_id
                    where soi.product_id = r.product_id and so.id <> p_so_id
                      and so.status in ('confirmee','prete')), 0), 0);

    if v_short > 0 then
      if not exists (select 1 from public.bills_of_materials where product_id = r.product_id and is_active) then
        raise exception 'Stock insuffisant pour % et aucune nomenclature active pour le fabriquer', r.reference;
      end if;
      insert into public.production_orders (product_id, bom_id, quantity_planned, planned_start,
                                            planned_end, sales_order_id, priority, notes)
      values (r.product_id,
              (select id from public.bills_of_materials where product_id = r.product_id and is_active),
              v_short, current_date,
              coalesce(v_so.requested_date, current_date + 7), p_so_id, 2,
              'Généré par la commande ' || v_so.number)
      returning id into v_of;
      v_ofs := v_ofs || jsonb_build_object('production_order_id', v_of, 'product', r.reference, 'quantity', v_short);
    end if;
  end loop;

  update public.sales_orders
     set status = case when jsonb_array_length(v_ofs) > 0 then 'en_production' else 'prete' end,
         confirmed_at = now()
   where id = p_so_id;

  -- Un prospect qui commande devient client
  update public.customers set status = 'client' where id = v_so.customer_id and status = 'prospect';

  if jsonb_array_length(v_ofs) > 0 then
    perform public.notify_roles(array['resp_production'], 'Nouveau besoin de production',
      jsonb_array_length(v_ofs) || ' OF créé(s) pour la commande ' || v_so.number,
      'info', 'production', '#/production/ordres');
  else
    perform public.notify_roles(array['resp_magasin'], 'Commande prête à livrer',
      'La commande ' || v_so.number || ' est disponible en stock', 'success', 'stocks', '#/ventes/commandes');
  end if;

  return jsonb_build_object('status', case when jsonb_array_length(v_ofs) > 0 then 'en_production' else 'prete' end,
                            'production_orders', v_ofs);
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Lancement d'un OF : calcul des besoins (MRP) et approvisionnement
-- ---------------------------------------------------------------------
create or replace function public.release_production_order(p_of_id bigint, p_material_wh bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_of public.production_orders%rowtype;
  r record;
  v_wh bigint;
  v_child bigint;
  v_pr int := 0;
  v_children int := 0;
  v_supplier bigint;
  v_lead int;
  v_sub jsonb;
begin
  perform public.require_write('production');
  select * into v_of from public.production_orders where id = p_of_id for update;
  if not found then raise exception 'Ordre de fabrication introuvable'; end if;
  if v_of.status <> 'planifie' then raise exception 'Seul un OF planifié peut être lancé (statut : %)', v_of.status; end if;
  if v_of.bom_id is null then
    select id into v_of.bom_id from public.bills_of_materials where product_id = v_of.product_id and is_active;
    if v_of.bom_id is null then raise exception 'Aucune nomenclature active pour cet article'; end if;
  end if;

  v_wh := coalesce(p_material_wh, v_of.material_warehouse_id, public.default_warehouse('matieres'));
  delete from public.production_order_materials where production_order_id = p_of_id;

  for r in select * from public.mrp_requirements(v_of.product_id, v_of.quantity_planned) loop
    insert into public.production_order_materials (production_order_id, component_id, required_qty,
                                                   available_qty, shortage_qty, action)
    values (p_of_id, r.component_id, r.required_qty, r.available_qty, r.shortage_qty,
            case when r.shortage_qty = 0 then 'stock'
                 when r.type = 'semi_fini' then 'of_semi_fini'
                 else 'demande_achat' end);

    if r.shortage_qty > 0 then
      if r.type = 'semi_fini' then
        -- Semi-fini manquant : OF enfant (sera lancé à son tour)
        insert into public.production_orders (product_id, bom_id, quantity_planned, planned_start, planned_end,
                                              parent_order_id, sales_order_id, priority, notes)
        values (r.component_id,
                (select id from public.bills_of_materials where product_id = r.component_id and is_active),
                r.shortage_qty, current_date, v_of.planned_start, p_of_id, v_of.sales_order_id,
                greatest(v_of.priority - 1, 1), 'Semi-fini pour ' || v_of.number)
        returning id into v_child;
        v_children := v_children + 1;
        -- Lancement en cascade : l'OF enfant calcule à son tour ses besoins
        v_sub := public.release_production_order(v_child, v_wh);
        v_pr := v_pr + (v_sub ->> 'purchase_requests')::int;
        v_children := v_children + (v_sub ->> 'child_orders')::int;
      elsif not exists (select 1 from public.purchase_requests
                        where production_order_id = p_of_id and product_id = r.component_id
                          and status in ('brouillon','soumise','approuvee')) then
        -- Matière achetée manquante : demande d'achat (sans doublon)
        select default_supplier_id, lead_time_days into v_supplier, v_lead from public.products where id = r.component_id;
        insert into public.purchase_requests (product_id, quantity, needed_date, suggested_supplier_id,
                                              status, source, production_order_id, notes)
        values (r.component_id,
                greatest(r.shortage_qty, (select reorder_qty from public.products where id = r.component_id)),
                v_of.planned_start, v_supplier, 'soumise', 'mrp', p_of_id,
                'Manque pour ' || v_of.number);
        v_pr := v_pr + 1;
      end if;
    end if;
  end loop;

  -- Copie de la gamme dans les opérations de l'OF
  delete from public.production_operations where production_order_id = p_of_id and status = 'a_faire';
  insert into public.production_operations (production_order_id, sequence, name, work_center_id, planned_minutes)
  select p_of_id, ro.sequence, ro.name, ro.work_center_id,
         round(ro.setup_time_min + ro.run_time_min_unit * v_of.quantity_planned, 2)
  from public.routing_operations ro where ro.product_id = v_of.product_id
  on conflict (production_order_id, sequence) do nothing;

  update public.production_orders
     set status = 'lance', bom_id = v_of.bom_id, material_warehouse_id = v_wh
   where id = p_of_id;

  if v_pr > 0 then
    perform public.notify_roles(array['resp_achats'], 'Demandes d''achat MRP',
      v_pr || ' demande(s) d''achat créée(s) pour l''OF ' || v_of.number, 'warning', 'achats', '#/achats/demandes');
  end if;

  return jsonb_build_object('purchase_requests', v_pr, 'child_orders', v_children,
                            'materials_ok', v_pr = 0 and v_children = 0);
end;
$$;

create or replace function public.start_production_order(p_of_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_write('production');
  update public.production_orders set status = 'en_cours', actual_start = coalesce(actual_start, now())
   where id = p_of_id and status = 'lance';
  if not found then raise exception 'L''OF doit être lancé avant de démarrer'; end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Déclaration de production : consommation + entrée en quarantaine
--    + contrôle qualité final
-- ---------------------------------------------------------------------
create or replace function public.declare_production(
  p_of_id bigint, p_qty_good numeric, p_qty_scrap numeric default 0, p_lot text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_of public.production_orders%rowtype;
  v_bom public.bills_of_materials%rowtype;
  r record;
  v_need numeric;
  v_quarantine bigint := public.default_warehouse('quarantaine');
  v_lot text;
  v_insp bigint;
  v_done boolean;
begin
  perform public.require_write('production');
  if coalesce(p_qty_good,0) < 0 or coalesce(p_qty_scrap,0) < 0 or coalesce(p_qty_good,0) + coalesce(p_qty_scrap,0) = 0 then
    raise exception 'Quantités invalides';
  end if;
  select * into v_of from public.production_orders where id = p_of_id for update;
  if v_of.status not in ('lance','en_cours') then
    raise exception 'L''OF doit être lancé ou en cours (statut : %)', v_of.status;
  end if;
  if v_quarantine is null then raise exception 'Créez un entrepôt de type quarantaine'; end if;
  select * into v_bom from public.bills_of_materials where id = v_of.bom_id;

  -- Consommation des composants au prorata des quantités fabriquées (bonnes + rebut)
  for r in select bi.*, p.reference from public.bom_items bi join public.products p on p.id = bi.component_id
           where bi.bom_id = v_of.bom_id loop
    v_need := round((p_qty_good + p_qty_scrap) / v_bom.base_quantity * r.quantity * (1 + r.scrap_pct / 100), 3);
    insert into public.stock_movements (product_id, warehouse_id, movement_type, quantity,
                                        reference_type, reference_id, notes)
    values (r.component_id, v_of.material_warehouse_id, 'consommation', -v_need,
            'production_order', p_of_id, 'Consommation ' || v_of.number);
    update public.production_order_materials set consumed_qty = consumed_qty + v_need
     where production_order_id = p_of_id and component_id = r.component_id;
  end loop;

  -- Entrée des produits bons en quarantaine (en attente du contrôle final)
  v_lot := coalesce(p_lot, v_of.number || '-' || to_char(now(), 'YYMMDDHH24MI'));
  if p_qty_good > 0 then
    insert into public.stock_movements (product_id, warehouse_id, movement_type, quantity,
                                        lot_number, reference_type, reference_id, notes)
    values (v_of.product_id, v_quarantine, 'production', p_qty_good, v_lot,
            'production_order', p_of_id, 'Production ' || v_of.number);

    insert into public.quality_inspections (type, product_id, production_order_id, lot_number,
                                            quantity_inspected, warehouse_id, status)
    values ('final', v_of.product_id, p_of_id, v_lot, p_qty_good, v_quarantine, 'a_faire')
    returning id into v_insp;
  end if;

  v_done := v_of.quantity_produced + p_qty_good >= v_of.quantity_planned;
  update public.production_orders
     set quantity_produced = quantity_produced + p_qty_good,
         quantity_scrapped = quantity_scrapped + p_qty_scrap,
         status = case when v_done then 'termine' else 'en_cours' end,
         actual_start = coalesce(actual_start, now()),
         actual_end = case when v_done then now() else null end
   where id = p_of_id;

  update public.production_operations set status = 'termine', finished_at = coalesce(finished_at, now()),
         quantity_done = quantity_done + p_qty_good
   where production_order_id = p_of_id and v_done and status <> 'termine';

  if p_qty_good > 0 then
    perform public.notify_roles(array['resp_qualite'], 'Contrôle final à réaliser',
      p_qty_good || ' unité(s) produites sur ' || v_of.number || ' (lot ' || v_lot || ')',
      'info', 'qualite', '#/qualite/inspections');
  end if;

  return jsonb_build_object('inspection_id', v_insp, 'lot', v_lot, 'completed', v_done);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Résultat d'un contrôle qualité
--    Conforme : réception → reste en stock ; production → transfert produits finis
--    Non conforme : sortie en rebut + non-conformité
-- ---------------------------------------------------------------------
create or replace function public.record_inspection(
  p_insp_id bigint, p_accepted numeric, p_rejected numeric,
  p_notes text default null, p_severity text default 'majeure', p_nc_title text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.quality_inspections%rowtype;
  v_fg bigint := public.default_warehouse('produits_finis');
  v_nc bigint;
  v_so bigint;
  v_status text;
begin
  perform public.require_write('qualite');
  select * into v from public.quality_inspections where id = p_insp_id for update;
  if not found then raise exception 'Contrôle introuvable'; end if;
  if v.status not in ('a_faire','en_cours') then raise exception 'Contrôle déjà enregistré'; end if;
  if p_accepted < 0 or p_rejected < 0 or p_accepted + p_rejected <> v.quantity_inspected then
    raise exception 'Acceptées + refusées doivent être égales à la quantité contrôlée (%)', v.quantity_inspected;
  end if;

  v_status := case when p_rejected = 0 then 'conforme' when p_accepted = 0 then 'non_conforme' else 'partiel' end;

  update public.quality_inspections
     set quantity_accepted = p_accepted, quantity_rejected = p_rejected, status = v_status,
         inspection_date = now(), inspector_id = auth.uid(), notes = coalesce(p_notes, notes)
   where id = p_insp_id;

  -- Produits fabriqués conformes → stock produits finis
  -- (un semi-fini retourne au magasin matières, où il sera consommé par l'OF parent)
  -- (un contrôle « en production » est un contrôle en cours de fabrication : pas de mouvement)
  if v.type = 'final' and p_accepted > 0 and v.warehouse_id is not null then
    if (select type from public.products where id = v.product_id) = 'semi_fini' then
      v_fg := public.default_warehouse('matieres');
    end if;
    if v_fg is null then raise exception 'Créez un entrepôt de type produits_finis'; end if;
    insert into public.stock_movements (product_id, warehouse_id, movement_type, quantity, lot_number,
                                        transfer_group, reference_type, reference_id, notes)
    select v.product_id, w, t, q, v.lot_number, g, 'quality_inspection', p_insp_id, 'Libération qualité ' || v.number
    from (select gen_random_uuid() as g) x,
         lateral (values (v.warehouse_id, 'transfert_sortie', -p_accepted),
                         (v_fg, 'transfert_entree', p_accepted)) as m(w, t, q);
  end if;

  -- Refusés → rebut + non-conformité
  if p_rejected > 0 then
    if v.warehouse_id is not null then
    insert into public.stock_movements (product_id, warehouse_id, movement_type, quantity, lot_number,
                                        reference_type, reference_id, notes)
    values (v.product_id, v.warehouse_id, 'rebut', -p_rejected, v.lot_number,
            'quality_inspection', p_insp_id, 'Rebut contrôle ' || v.number);
    end if;

    insert into public.non_conformities (inspection_id, product_id, supplier_id, production_order_id, source,
                                         title, description, severity, quantity, disposition, cost)
    values (p_insp_id, v.product_id, v.supplier_id, v.production_order_id, v.type,
            coalesce(p_nc_title, 'Non-conformité ' || v.type || ' ' || v.number), p_notes,
            coalesce(p_severity, 'majeure'), p_rejected,
            case when v.type = 'reception' then 'retour_fournisseur' else 'rebut' end,
            round(p_rejected * (select unit_cost from public.products where id = v.product_id), 2))
    returning id into v_nc;

    perform public.notify_roles(array['resp_qualite'] || case when v.type = 'reception' then array['resp_achats'] else array['resp_production'] end,
      'Non-conformité ouverte', p_rejected || ' unité(s) refusée(s) au contrôle ' || v.number,
      'warning', 'qualite', '#/qualite/nc');
  end if;

  -- Clôture de l'OF quand il est terminé et que tous ses contrôles sont faits
  if v.production_order_id is not null then
    update public.production_orders po set status = 'cloture'
     where po.id = v.production_order_id and po.status = 'termine'
       and not exists (select 1 from public.quality_inspections qi
                       where qi.production_order_id = po.id and qi.status in ('a_faire','en_cours'));

    -- La commande client devient « prête » quand tous ses OF sont clôturés
    select sales_order_id into v_so from public.production_orders where id = v.production_order_id;
    if v_so is not null and not exists (
         select 1 from public.production_orders
         where sales_order_id = v_so and status in ('planifie','lance','en_cours','termine')) then
      -- On vérifie que le stock produits finis couvre bien toute la commande
      -- (les rebuts du contrôle final peuvent créer un manque)
      if not exists (
           select 1 from public.sales_order_items soi
           where soi.sales_order_id = v_so
           group by soi.product_id
           having sum(soi.quantity - soi.delivered_qty)
                  > public.stock_available(soi.product_id, array['produits_finis'])) then
        update public.sales_orders set status = 'prete' where id = v_so and status = 'en_production';
        if found then
          perform public.notify_roles(array['commercial','resp_magasin'], 'Commande prête',
            'La commande ' || (select number from public.sales_orders where id = v_so) || ' peut être livrée',
            'success', 'ventes', '#/ventes/commandes');
        end if;
      else
        perform public.notify_roles(array['resp_production','commercial'], 'Manque après contrôle qualité',
          'Les rebuts ne permettent pas de servir entièrement la commande '
          || (select number from public.sales_orders where id = v_so) || ' : créez un OF complémentaire',
          'warning', 'production', '#/production/ordres');
      end if;
    end if;
  end if;

  return jsonb_build_object('status', v_status, 'non_conformity_id', v_nc);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Livraison client : sortie de stock + bon de livraison
-- ---------------------------------------------------------------------
create or replace function public.deliver_sales_order(
  p_so_id bigint, p_warehouse_id bigint default null, p_carrier text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_so public.sales_orders%rowtype;
  v_wh bigint := coalesce(p_warehouse_id, public.default_warehouse('produits_finis'));
  v_del bigint;
  r record;
  v_n int := 0;
begin
  if not public.can_write_any(array['ventes','stocks']) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  select * into v_so from public.sales_orders where id = p_so_id for update;
  if v_so.status not in ('prete','confirmee','en_production') then
    raise exception 'La commande n''est pas livrable (statut : %)', v_so.status;
  end if;

  insert into public.deliveries (sales_order_id, warehouse_id, carrier, status)
  values (p_so_id, v_wh, p_carrier, 'expediee') returning id into v_del;

  perform set_config('erp.bypass_lock', 'on', true);
  for r in select * from public.sales_order_items
           where sales_order_id = p_so_id and quantity > delivered_qty loop
    insert into public.stock_movements (product_id, warehouse_id, movement_type, quantity,
                                        reference_type, reference_id, notes)
    values (r.product_id, v_wh, 'livraison', -(r.quantity - r.delivered_qty),
            'sales_order', p_so_id, 'Livraison ' || v_so.number);
    insert into public.delivery_items (delivery_id, sales_order_item_id, product_id, quantity)
    values (v_del, r.id, r.product_id, r.quantity - r.delivered_qty);
    update public.sales_order_items set delivered_qty = quantity where id = r.id;
    v_n := v_n + 1;
  end loop;
  perform set_config('erp.bypass_lock', 'off', true);

  if v_n = 0 then raise exception 'Rien à livrer sur cette commande'; end if;

  update public.sales_orders set status = 'livree', delivered_at = now() where id = p_so_id;
  perform public.notify_roles(array['resp_finance'], 'Commande livrée — à facturer',
    'La commande ' || v_so.number || ' a été livrée', 'info', 'finance', '#/ventes/commandes');
  return jsonb_build_object('delivery_id', v_del, 'lines', v_n);
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Facturation : commande client → facture client
-- ---------------------------------------------------------------------
create or replace function public.invoice_sales_order(p_so_id bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_so public.sales_orders%rowtype; v_inv bigint; v_terms int;
begin
  if not public.can_write_any(array['finance','ventes']) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  select * into v_so from public.sales_orders where id = p_so_id for update;
  if v_so.status <> 'livree' then raise exception 'Seule une commande livrée peut être facturée'; end if;
  if exists (select 1 from public.invoices where sales_order_id = p_so_id and status <> 'annulee') then
    raise exception 'Cette commande est déjà facturée';
  end if;
  select payment_terms_days into v_terms from public.customers where id = v_so.customer_id;

  insert into public.invoices (type, customer_id, sales_order_id, invoice_date, due_date, status)
  values ('client', v_so.customer_id, p_so_id, current_date, current_date + coalesce(v_terms, 30), 'emise')
  returning id into v_inv;

  insert into public.invoice_items (invoice_id, product_id, description, quantity, unit_price)
  select v_inv, soi.product_id, p.reference || ' — ' || p.designation, soi.delivered_qty,
         round(soi.unit_price * (1 - soi.discount_pct / 100), 4)
  from public.sales_order_items soi join public.products p on p.id = soi.product_id
  where soi.sales_order_id = p_so_id and soi.delivered_qty > 0;

  update public.sales_orders set status = 'facturee' where id = p_so_id;
  return v_inv;
end;
$$;

-- Commande fournisseur reçue → facture fournisseur (sur quantités reçues)
create or replace function public.invoice_purchase_order(p_po_id bigint, p_supplier_ref text default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_po public.purchase_orders%rowtype; v_inv bigint; v_terms int;
begin
  perform public.require_write('finance');
  select * into v_po from public.purchase_orders where id = p_po_id;
  if v_po.status not in ('recue','partielle') then raise exception 'La commande doit être réceptionnée'; end if;
  if exists (select 1 from public.invoices where purchase_order_id = p_po_id and status <> 'annulee') then
    raise exception 'Cette commande fournisseur est déjà facturée';
  end if;
  select payment_terms_days into v_terms from public.suppliers where id = v_po.supplier_id;
  insert into public.invoices (type, supplier_id, purchase_order_id, supplier_ref, invoice_date, due_date,
                               status, cost_center_id)
  values ('fournisseur', v_po.supplier_id, p_po_id, p_supplier_ref, current_date,
          current_date + coalesce(v_terms, 30), 'emise', v_po.cost_center_id)
  returning id into v_inv;
  insert into public.invoice_items (invoice_id, product_id, description, quantity, unit_price)
  select v_inv, poi.product_id, p.reference || ' — ' || p.designation, poi.received_qty, poi.unit_price
  from public.purchase_order_items poi join public.products p on p.id = poi.product_id
  where poi.purchase_order_id = p_po_id and poi.received_qty > 0;
  return v_inv;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Réapprovisionnement sur seuil : une DA par article sous le minimum
-- ---------------------------------------------------------------------
create or replace function public.create_replenishment_requests()
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not public.can_write_any(array['achats','stocks']) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  insert into public.purchase_requests (product_id, quantity, suggested_supplier_id, status, source, notes, needed_date)
  select p.id, greatest(p.reorder_qty, p.min_stock - public.stock_available(p.id)),
         p.default_supplier_id, 'soumise', 'seuil', 'Réapprovisionnement automatique (seuil)', current_date + p.lead_time_days
  from public.products p
  where p.active and p.min_stock > 0
    and p.type in ('matiere_premiere','composant','piece_rechange')
    and public.stock_available(p.id) < p.min_stock
    and not exists (select 1 from public.purchase_requests pr
                    where pr.product_id = p.id and pr.status in ('brouillon','soumise','approuvee'))
    and not exists (select 1 from public.purchase_order_items poi join public.purchase_orders po on po.id = poi.purchase_order_id
                    where poi.product_id = p.id and po.status in ('brouillon','envoyee','partielle'));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Droits d'exécution : uniquement les utilisateurs connectés
do $$
declare f text;
begin
  foreach f in array array[
    'confirm_sales_order(bigint)', 'release_production_order(bigint,bigint)', 'start_production_order(bigint)',
    'declare_production(bigint,numeric,numeric,text)', 'record_inspection(bigint,numeric,numeric,text,text,text)',
    'deliver_sales_order(bigint,bigint,text)', 'invoice_sales_order(bigint)', 'invoice_purchase_order(bigint,text)',
    'create_replenishment_requests()', 'create_po_from_requests(bigint[],bigint)',
    'receive_purchase_order(bigint,bigint,jsonb)', 'stock_transfer(bigint,bigint,bigint,numeric,text,text)',
    'inventory_prepare(bigint)', 'inventory_validate(bigint)', 'generate_preventive_orders(int)',
    'maintenance_start(bigint)', 'maintenance_finish(bigint,text)', 'generate_payroll(date)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
