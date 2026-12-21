-- =====================================================================
-- Smart Armiky ERP v2 — 012 : indicateurs et graphiques
-- Tous les chiffres sont calculés à la volée depuis les tables (aucune
-- donnée fictive). Chaque bloc ne renvoie des valeurs que si l'utilisateur
-- a le droit de lecture sur le module (sinon null).
-- =====================================================================

-- 12 derniers mois (1er jour de chaque mois)
create or replace function public.last_months(p_n int default 12)
returns table (month date) language sql immutable as $$
  select (date_trunc('month', current_date) - (g || ' month')::interval)::date
  from generate_series(p_n - 1, 0, -1) g;
$$;

-- ---------------------------------------------------------------------
-- Indicateurs par module
-- ---------------------------------------------------------------------
create or replace function public.kpi_module(p_module text, p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_from date := coalesce(p_from, date_trunc('year', current_date)::date);
  v_to   date := coalesce(p_to, current_date);
  v jsonb;
  v_days numeric := greatest(v_to - v_from + 1, 1);
begin
  if not public.can_read(p_module) then return null; end if;

  if p_module = 'finance' then
    with ca as (select coalesce(sum(amount_ht),0) v from invoices
                where type = 'client' and status not in ('annulee','brouillon') and invoice_date between v_from and v_to),
         achats as (select coalesce(sum(amount_ht),0) v from invoices
                where type = 'fournisseur' and status not in ('annulee','brouillon') and invoice_date between v_from and v_to),
         frais as (select coalesce(sum(amount),0) v from expenses where expense_date between v_from and v_to),
         paie as (select coalesce(sum(gross_salary + bonuses + overtime),0) v from payrolls
                where period between date_trunc('month', v_from) and v_to and status in ('valide','paye')),
         impayes as (select count(*) n, coalesce(sum(amount_ttc - amount_paid),0) v,
                            count(*) filter (where due_date < current_date) n_retard
                     from invoices where type = 'client' and status in ('emise','partiellement_payee')),
         treso as (select coalesce((select sum(opening_balance) from bank_accounts where active),0)
                        + coalesce((select sum(p.amount) from payments p join invoices i on i.id = p.invoice_id where i.type = 'client'),0)
                        - coalesce((select sum(p.amount) from payments p join invoices i on i.id = p.invoice_id where i.type = 'fournisseur'),0)
                        - coalesce((select sum(amount) from expenses where is_paid),0)
                        - coalesce((select sum(net_salary + deductions) from payrolls where status = 'paye'),0) v)
    select jsonb_build_object(
      'chiffre_affaires', ca.v,
      'depenses_totales', achats.v + frais.v + paie.v,
      'resultat', ca.v - achats.v - frais.v - paie.v,
      'factures_impayees', impayes.n, 'montant_impaye', impayes.v, 'factures_en_retard', impayes.n_retard,
      'tresorerie', treso.v,
      'depenses_mensuelles', (select jsonb_agg(jsonb_build_object('mois', m.month,
            'achats', coalesce((select sum(amount_ht) from invoices where type='fournisseur' and status <> 'annulee'
                                and date_trunc('month', invoice_date) = m.month),0),
            'frais', coalesce((select sum(amount) from expenses where date_trunc('month', expense_date) = m.month),0),
            'recettes', coalesce((select sum(p.amount) from payments p join invoices i on i.id = p.invoice_id
                                  where i.type='client' and date_trunc('month', p.payment_date) = m.month),0)) order by m.month)
          from last_months() m),
      'analytique', (select coalesce(jsonb_agg(x order by x->>'code'), '[]') from (
            select jsonb_build_object('code', cc.code, 'centre', cc.name,
              'budget', coalesce((select sum(amount) from budgets b where b.cost_center_id = cc.id and b.year = extract(year from v_to)),0),
              'realise', coalesce((select sum(amount) from expenses e where e.cost_center_id = cc.id and e.expense_date between v_from and v_to),0)
                       + coalesce((select sum(amount_ht) from invoices i where i.cost_center_id = cc.id and i.type='fournisseur'
                                   and i.status <> 'annulee' and i.invoice_date between v_from and v_to),0)) x
            from cost_centers cc where cc.active) t)
    ) into v from ca, achats, frais, paie, impayes, treso;

  elsif p_module = 'rh' then
    with eff as (select count(*) n from employees where status = 'actif'),
         abs as (select coalesce(sum(least(end_date, v_to) - greatest(start_date, v_from) + 1),0) d
                 from leave_requests where status = 'approuvee'
                   and type in ('maladie','absence_injustifiee','sans_solde')
                   and start_date <= v_to and end_date >= v_from)
    select jsonb_build_object(
      'effectif', eff.n,
      'taux_absenteisme', round(abs.d / nullif(eff.n * v_days * 5 / 7, 0) * 100, 2),
      'nombre_conges', (select count(*) from leave_requests where status = 'approuvee'
                         and type in ('conge_paye','rtt') and start_date between v_from and v_to),
      'conges_en_attente', (select count(*) from leave_requests where status = 'demandee'),
      'heures_formation', (select coalesce(sum(t.hours),0) from trainings t join training_participants tp on tp.training_id = t.id
                           where t.status = 'realisee' and t.start_date between v_from and v_to),
      'par_departement', (select coalesce(jsonb_agg(jsonb_build_object('departement', coalesce(d.name,'Non affecté'), 'effectif', x.n) order by x.n desc), '[]')
                          from (select department_id, count(*) n from employees where status = 'actif' group by department_id) x
                          left join departments d on d.id = x.department_id)
    ) into v from eff, abs;

  elsif p_module = 'achats' then
    select jsonb_build_object(
      'commandes_en_cours', (select count(*) from purchase_orders where status in ('envoyee','partielle')),
      'demandes_a_traiter', (select count(*) from purchase_requests where status in ('soumise','approuvee')),
      'depenses_achat', (select coalesce(sum(total_amount),0) from purchase_orders
                         where status <> 'annulee' and order_date between v_from and v_to),
      'delai_moyen_jours', (select round(avg(received_date - order_date), 1) from purchase_orders
                            where received_date is not null and order_date between v_from and v_to),
      'taux_livraison_a_temps', (select round(100.0 * count(*) filter (where received_date <= expected_date) / nullif(count(*),0), 1)
                                 from purchase_orders where received_date is not null and expected_date is not null
                                   and order_date between v_from and v_to),
      'fournisseurs', (select coalesce(jsonb_agg(x order by (x->>'score')::numeric desc nulls last), '[]') from (
            select jsonb_build_object('fournisseur', s.name, 'commandes', count(po.id),
              'a_temps_pct', round(100.0 * count(*) filter (where po.received_date <= po.expected_date)
                                   / nullif(count(*) filter (where po.received_date is not null), 0), 1),
              'note', (select round(avg((quality_score + delay_score + price_score + service_score) / 4.0), 2)
                       from supplier_evaluations e where e.supplier_id = s.id),
              'taux_nc', (select round(100.0 * sum(quantity_rejected) / nullif(sum(quantity_inspected),0), 2)
                          from quality_inspections qi where qi.supplier_id = s.id and qi.status in ('conforme','non_conforme','partiel')),
              'score', round(coalesce(100.0 * count(*) filter (where po.received_date <= po.expected_date)
                                   / nullif(count(*) filter (where po.received_date is not null), 0), 70) * 0.5
                       + coalesce((select avg((quality_score + delay_score + price_score + service_score) / 4.0)
                                   from supplier_evaluations e where e.supplier_id = s.id), 3) * 10, 1)) x
            from suppliers s left join purchase_orders po on po.supplier_id = s.id and po.status <> 'annulee'
            where s.active group by s.id, s.name) t)
    ) into v;

  elsif p_module = 'stocks' then
    with tot as (select p.id, p.type, p.min_stock, p.unit_cost, coalesce(sum(sl.quantity),0) q
                 from products p left join stock_levels sl on sl.product_id = p.id
                 where p.active group by p.id),
         sorties as (select coalesce(sum(-m.quantity * coalesce(m.unit_cost,0)),0) v from stock_movements m
                     where m.movement_type in ('consommation','livraison') and m.movement_date >= current_date - 365)
    select jsonb_build_object(
      'stock_disponible', (select coalesce(sum(q),0) from tot),
      'valeur_stock', (select round(coalesce(sum(q * unit_cost),0), 2) from tot),
      'articles_en_rupture', (select count(*) from tot where q = 0 and (min_stock > 0 or type in ('matiere_premiere','composant'))),
      'articles_sous_seuil', (select count(*) from tot where q > 0 and q < min_stock),
      'rotation_stocks', (select round(sorties.v / nullif(sum(q * unit_cost),0), 2) from tot),
      'par_entrepot', (select coalesce(jsonb_agg(jsonb_build_object('entrepot', w.name, 'valeur', x.v) order by x.v desc), '[]')
                       from (select sl.warehouse_id, round(sum(sl.quantity * p.unit_cost),2) v
                             from stock_levels sl join products p on p.id = sl.product_id group by sl.warehouse_id) x
                       join warehouses w on w.id = x.warehouse_id)
    ) into v from sorties;

  elsif p_module = 'production' then
    with ofs as (select * from production_orders where status <> 'annulee' and planned_start between v_from and v_to)
    select jsonb_build_object(
      'quantite_produite', (select coalesce(sum(quantity_produced),0) from ofs),
      'of_en_cours', (select count(*) from production_orders where status in ('lance','en_cours')),
      'of_planifies', (select count(*) from production_orders where status = 'planifie'),
      'taux_realisation', (select round(100.0 * sum(least(quantity_produced, quantity_planned)) / nullif(sum(quantity_planned),0), 1) from ofs),
      'taux_rendement', (select round(100.0 * sum(quantity_produced) / nullif(sum(quantity_produced + quantity_scrapped),0), 1) from ofs),
      'taux_rebut', (select round(100.0 * sum(quantity_scrapped) / nullif(sum(quantity_produced + quantity_scrapped),0), 2) from ofs),
      'respect_delais', (select round(100.0 * count(*) filter (where actual_end::date <= coalesce(planned_end, planned_start))
                                  / nullif(count(*),0), 1) from ofs where actual_end is not null),
      'charge_postes', (select coalesce(jsonb_agg(jsonb_build_object('poste', wc.name,
                          'charge_h', round(coalesce(x.m,0) / 60, 1),
                          'capacite_h_semaine', wc.capacity_hours_day * 5) order by wc.code), '[]')
                        from work_centers wc left join (
                          select op.work_center_id, sum(op.planned_minutes) m from production_operations op
                          join production_orders po on po.id = op.production_order_id
                          where op.status <> 'termine' and po.status in ('lance','en_cours') group by op.work_center_id) x
                        on x.work_center_id = wc.id)
    ) into v;

  elsif p_module = 'ventes' then
    with so as (select * from sales_orders where order_date between v_from and v_to)
    select jsonb_build_object(
      'chiffre_affaires', (select coalesce(sum(amount_ht),0) from invoices where type = 'client'
                           and status not in ('annulee','brouillon') and invoice_date between v_from and v_to),
      'commandes_livrees_ht', (select coalesce(sum(total_ht),0) from so where status in ('livree','facturee')),
      'nombre_commandes', (select count(*) from so where status not in ('devis','perdue','annulee')),
      'commandes_en_attente', (select count(*) from sales_orders where status in ('confirmee','en_production','prete')),
      'devis_ouverts', (select count(*) from sales_orders where status = 'devis'),
      'taux_conversion', (select round(100.0 * count(*) filter (where status not in ('devis','perdue','annulee'))
                                   / nullif(count(*) filter (where status <> 'annulee'),0), 1) from so),
      'satisfaction', (select round(avg(satisfaction), 2) from customer_interactions
                       where satisfaction is not null and interaction_date >= current_date - 365),
      'prospects', (select count(*) from customers where status = 'prospect'),
      'top_clients', (select coalesce(jsonb_agg(x order by (x->>'ca')::numeric desc), '[]') from (
                        select jsonb_build_object('client', c.name, 'ca', sum(s.total_ht)) x
                        from so s join customers c on c.id = s.customer_id
                        where s.status in ('livree','facturee','confirmee','en_production','prete')
                        group by c.name order by sum(s.total_ht) desc limit 5) t)
    ) into v;

  elsif p_module = 'maintenance' then
    with pannes as (select * from maintenance_orders where type = 'corrective' and status <> 'annulee'
                    and reported_at::date between v_from and v_to),
         ops as (select coalesce(sum(hours_per_day),0) * v_days * 60 as minutes from machines where status <> 'hors_service'),
         down as (select coalesce(sum(downtime_minutes),0) m from pannes),
         rep as (select avg(extract(epoch from (finished_at - coalesce(started_at, reported_at))) / 60) m
                 from pannes where finished_at is not null)
    select jsonb_build_object(
      'nombre_pannes', (select count(*) from pannes),
      'mtbf_heures', round((ops.minutes - down.m) / nullif((select count(*) from pannes),0) / 60, 1),
      'mttr_heures', round(rep.m / 60, 2),
      'disponibilite', round(100.0 * (ops.minutes - down.m) / nullif(ops.minutes,0), 2),
      'cout_maintenance', (select coalesce(sum(parts_cost + labor_cost + external_cost),0) from maintenance_orders
                           where status <> 'annulee' and reported_at::date between v_from and v_to),
      'taux_preventif', (select round(100.0 * count(*) filter (where type = 'preventive') / nullif(count(*),0), 1)
                         from maintenance_orders where status = 'termine' and reported_at::date between v_from and v_to),
      'ordres_ouverts', (select count(*) from maintenance_orders where status in ('ouvert','planifie','en_cours')),
      'machines_arretees', (select count(*) from machines where status in ('en_panne','en_maintenance')),
      'preventifs_en_retard', (select count(*) from maintenance_plans where active and next_due_date < current_date)
    ) into v from ops, down, rep;

  elsif p_module = 'qualite' then
    with qi as (select * from quality_inspections where status in ('conforme','non_conforme','partiel')
                and inspection_date::date between v_from and v_to),
         nc as (select * from non_conformities where detected_at between v_from and v_to)
    select jsonb_build_object(
      'taux_non_conformite', (select round(100.0 * sum(quantity_rejected) / nullif(sum(quantity_inspected),0), 2) from qi),
      'taux_rebut', (select round(100.0 * sum(quantity_scrapped) / nullif(sum(quantity_produced + quantity_scrapped),0), 2)
                     from production_orders where planned_start between v_from and v_to and status <> 'annulee'),
      'nc_ouvertes', (select count(*) from non_conformities where status <> 'cloturee'),
      'taux_resolution', (select round(100.0 * count(*) filter (where status = 'cloturee') / nullif(count(*),0), 1) from nc),
      'cout_non_qualite', (select coalesce(sum(cost),0) from nc)
                          + (select coalesce(sum(-m.quantity * coalesce(m.unit_cost,0)),0) from stock_movements m
                             where m.movement_type = 'rebut' and m.movement_date::date between v_from and v_to
                               and not exists (select 1 from non_conformities n where n.inspection_id = m.reference_id
                                               and m.reference_type = 'quality_inspection')),
      'controles_a_faire', (select count(*) from quality_inspections where status in ('a_faire','en_cours')),
      'capa_en_retard', (select count(*) from corrective_actions where status in ('a_faire','en_cours') and due_date < current_date),
      'nc_par_gravite', (select coalesce(jsonb_object_agg(severity, n), '{}') from (select severity, count(*) n from nc group by severity) x)
    ) into v;
  else
    raise exception 'Module inconnu : %', p_module;
  end if;

  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- Tableau de bord général : indicateurs clés + séries pour les graphiques
-- ---------------------------------------------------------------------
create or replace function public.dashboard_data()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb := '{}'::jsonb;
begin
  if auth.uid() is null then raise exception 'Non connecté' using errcode = '42501'; end if;

  v := jsonb_build_object(
    'finance', public.kpi_module('finance'), 'achats', public.kpi_module('achats'),
    'stocks', public.kpi_module('stocks'), 'production', public.kpi_module('production'),
    'ventes', public.kpi_module('ventes'), 'maintenance', public.kpi_module('maintenance'),
    'qualite', public.kpi_module('qualite'), 'rh', public.kpi_module('rh'));

  -- Séries mensuelles (12 mois)
  v := v || jsonb_build_object('series', jsonb_build_object(
    'ca', case when public.can_read_any(array['finance','ventes']) then
      (select jsonb_agg(jsonb_build_object('mois', m.month, 'valeur',
          coalesce((select sum(amount_ht) from invoices where type='client' and status not in ('annulee','brouillon')
                    and date_trunc('month', invoice_date) = m.month),0)) order by m.month) from last_months() m) end,

    -- Valeur du stock en fin de mois = valeur actuelle - mouvements postérieurs
    'stock', case when public.can_read('stocks') then
      (select jsonb_agg(jsonb_build_object('mois', m.month, 'valeur', round(
          (select coalesce(sum(sl.quantity * p.unit_cost),0) from stock_levels sl join products p on p.id = sl.product_id)
          - coalesce((select sum(sm.quantity * coalesce(sm.unit_cost,0)) from stock_movements sm
                      where sm.movement_date >= (m.month + interval '1 month')),0), 2)) order by m.month)
       from last_months() m) end,

    'production', case when public.can_read('production') then
      (select jsonb_agg(jsonb_build_object('mois', m.month,
          'planifie', coalesce((select sum(quantity_planned) from production_orders where status <> 'annulee'
                                and date_trunc('month', planned_start) = m.month),0),
          'produit',  coalesce((select sum(quantity_produced) from production_orders where status <> 'annulee'
                                and date_trunc('month', planned_start) = m.month),0),
          'rebut',    coalesce((select sum(quantity_scrapped) from production_orders where status <> 'annulee'
                                and date_trunc('month', planned_start) = m.month),0)) order by m.month)
       from last_months() m) end,

    'qualite', case when public.can_read('qualite') then
      (select jsonb_agg(jsonb_build_object('mois', m.month,
          'nc', (select count(*) from non_conformities where date_trunc('month', detected_at) = m.month),
          'taux_nc', (select round(100.0 * sum(quantity_rejected) / nullif(sum(quantity_inspected),0), 2)
                      from quality_inspections where status in ('conforme','non_conforme','partiel')
                        and date_trunc('month', inspection_date) = m.month)) order by m.month)
       from last_months() m) end,

    'maintenance', case when public.can_read('maintenance') then
      (select jsonb_agg(jsonb_build_object('mois', m.month,
          'pannes', (select count(*) from maintenance_orders where type = 'corrective' and status <> 'annulee'
                     and date_trunc('month', reported_at) = m.month),
          'preventif', (select count(*) from maintenance_orders where type = 'preventive' and status = 'termine'
                        and date_trunc('month', reported_at) = m.month),
          'mttr_h', (select round(avg(extract(epoch from (finished_at - coalesce(started_at, reported_at))) / 3600)::numeric, 2)
                     from maintenance_orders where type = 'corrective' and finished_at is not null
                       and date_trunc('month', reported_at) = m.month)) order by m.month)
       from last_months() m) end
  ));
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- Vues pratiques pour l'interface (RLS appliquée via security_invoker)
-- ---------------------------------------------------------------------
create or replace view public.v_stock with (security_invoker = true) as
select p.id as product_id, p.reference, p.designation, p.type, p.unit, p.min_stock, p.reorder_qty,
       p.unit_cost, p.default_supplier_id,
       coalesce(sum(sl.quantity), 0) as quantity,
       round(coalesce(sum(sl.quantity), 0) * p.unit_cost, 2) as stock_value,
       case when coalesce(sum(sl.quantity), 0) = 0 then 'rupture'
            when coalesce(sum(sl.quantity), 0) < p.min_stock then 'sous_seuil'
            else 'ok' end as stock_status
from public.products p
left join public.stock_levels sl on sl.product_id = p.id
where p.active
group by p.id;

create or replace view public.v_stock_by_warehouse with (security_invoker = true) as
select sl.product_id, sl.warehouse_id, p.reference, p.designation, p.type, p.unit,
       w.code as warehouse_code, w.name as warehouse_name, w.type as warehouse_type,
       sl.quantity, round(sl.quantity * p.unit_cost, 2) as stock_value, sl.updated_at
from public.stock_levels sl
join public.products p on p.id = sl.product_id
join public.warehouses w on w.id = sl.warehouse_id
where sl.quantity <> 0;

create or replace view public.v_machine_kpi with (security_invoker = true) as
select m.id as machine_id, m.code, m.name, m.status, m.criticality,
       count(mo.id) filter (where mo.type = 'corrective') as pannes_12m,
       round(avg(extract(epoch from (mo.finished_at - coalesce(mo.started_at, mo.reported_at))) / 3600)
             filter (where mo.type = 'corrective' and mo.finished_at is not null)::numeric, 2) as mttr_h,
       round((m.hours_per_day * 365 - coalesce(sum(mo.downtime_minutes) / 60, 0))
             / nullif(count(mo.id) filter (where mo.type = 'corrective'), 0), 1) as mtbf_h,
       coalesce(sum(mo.parts_cost + mo.labor_cost + mo.external_cost), 0) as cout_12m
from public.machines m
left join public.maintenance_orders mo on mo.machine_id = m.id and mo.status <> 'annulee'
      and mo.reported_at >= now() - interval '12 months'
group by m.id;

grant execute on function public.kpi_module(text, date, date) to authenticated;
grant execute on function public.dashboard_data() to authenticated;
grant execute on function public.mrp_requirements(bigint, numeric) to authenticated;
grant execute on function public.mrp_explode(bigint, numeric) to authenticated;
