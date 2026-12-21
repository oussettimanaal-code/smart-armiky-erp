-- =====================================================================
-- Smart Armiky ERP v2 — 013 : reprise des données de Smart Armiky v1
-- Copie articles / fournisseurs / nomenclatures vers le nouveau schéma.
-- Sans effet si les anciennes tables n'existent pas. Ré-exécutable.
-- Les anciennes tables ne sont PAS supprimées (à faire à la main après contrôle).
-- =====================================================================
do $$
begin
  if to_regclass('public.fournisseurs') is not null then
    insert into public.suppliers (code, name, contact_name, phone, email, city)
    select 'F' || lpad(f.id::text, 4, '0'), f.nom, f.contact, f.telephone,
           case when f.email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then f.email end, f.ville
    from public.fournisseurs f
    on conflict (code) do nothing;
    raise notice 'Fournisseurs repris';
  end if;

  if to_regclass('public.articles') is not null then
    -- Un "produit" v1 utilisé comme composant d'un autre produit devient semi-fini
    insert into public.products (reference, designation, description, type, unit, image_url, default_supplier_id)
    select a.reference, a.designation, a.description,
           case when a.type = 'composant' then 'composant'
                when to_regclass('public.nomenclatures') is not null and exists (
                  select 1 from public.nomenclatures n where n.composant_id = a.id) then 'semi_fini'
                else 'produit_fini' end,
           coalesce(a.unite, 'pièce'),
           a.image_url,
           (select s.id from public.suppliers s where s.code = 'F' || lpad(a.fournisseur_id::text, 4, '0'))
    from public.articles a
    on conflict (reference) do nothing;
    raise notice 'Articles repris';
  end if;

  if to_regclass('public.nomenclatures') is not null then
    insert into public.bills_of_materials (product_id, version, notes)
    select distinct p.id, 'V1', 'Reprise Smart Armiky v1'
    from public.nomenclatures n
    join public.articles a on a.id = n.produit_id
    join public.products p on p.reference = a.reference
    on conflict (product_id, version) do nothing;

    insert into public.bom_items (bom_id, component_id, quantity)
    select b.id, pc.id, n.quantite
    from public.nomenclatures n
    join public.articles ap on ap.id = n.produit_id
    join public.articles ac on ac.id = n.composant_id
    join public.products pp on pp.reference = ap.reference
    join public.products pc on pc.reference = ac.reference
    join public.bills_of_materials b on b.product_id = pp.id and b.version = 'V1'
    on conflict (bom_id, component_id) do nothing;
    raise notice 'Nomenclatures reprises';
  end if;
end $$;
