-- =====================================================================
-- Smart Armiky ERP v2 — données de démonstration
-- Entreprise fictive : fabricant d'accessoires électriques (prises, fiches,
-- rallonges, multiprises) — 12 mois d'historique cohérent.
-- À exécuter UNE fois, après toutes les migrations, dans le SQL Editor
-- (rôle postgres : les politiques RLS ne s'appliquent pas ici).
-- Pour repartir de zéro : seed/999_purge_business_data.sql
-- =====================================================================
select setseed(0.42);

-- ---------- Référentiels ----------
insert into departments (code, name) values
  ('DIR','Direction générale'), ('FIN','Finance'), ('RH','Ressources humaines'),
  ('ACH','Achats'), ('LOG','Logistique et magasin'), ('PROD','Production'),
  ('MAINT','Maintenance'), ('QUAL','Qualité'), ('COM','Commercial')
on conflict (code) do nothing;

insert into cost_centers (code, name, department_id)
select 'CC-' || d.code, 'Centre ' || d.name, d.id from departments d
on conflict (code) do nothing;

insert into employees (matricule, first_name, last_name, email, department_id, job_title, hire_date)
select v.m, v.fn, v.ln, regexp_replace(lower(v.fn || '.' || v.ln), '[^a-z.]', '', 'g') || '@armiky-demo.ma',
       (select id from departments where code = v.d), v.j, v.h::date
from (values
  ('E001','Karim','Benali','DIR','Directeur général','2015-03-01'),
  ('E002','Salma','Idrissi','FIN','Responsable financière','2017-09-01'),
  ('E003','Youssef','Amrani','FIN','Comptable','2020-01-15'),
  ('E004','Nadia','El Fassi','RH','Responsable RH','2018-05-02'),
  ('E005','Omar','Tazi','ACH','Responsable achats','2016-11-07'),
  ('E006','Hind','Berrada','ACH','Acheteuse','2022-02-01'),
  ('E007','Rachid','Ouazzani','LOG','Responsable magasin','2014-06-16'),
  ('E008','Mehdi','Chraibi','LOG','Magasinier','2021-04-12'),
  ('E009','Khadija','Alaoui','LOG','Cariste','2023-01-09'),
  ('E010','Hamza','Lahlou','PROD','Responsable production','2016-02-22'),
  ('E011','Fatima','Zahraoui','PROD','Cheffe d''équipe injection','2018-08-20'),
  ('E012','Ayoub','Kettani','PROD','Opérateur injection','2021-10-04'),
  ('E013','Imane','Bennis','PROD','Opératrice assemblage','2022-03-14'),
  ('E014','Soufiane','Mansouri','PROD','Opérateur assemblage','2020-07-01'),
  ('E015','Zineb','Rami','PROD','Opératrice câblage','2023-05-02'),
  ('E016','Adil','Sebti','PROD','Opérateur sertissage','2019-09-16'),
  ('E017','Anas','Belkadi','MAINT','Responsable maintenance','2017-01-03'),
  ('E018','Yassine','Ghazali','MAINT','Technicien électromécanicien','2019-11-18'),
  ('E019','Reda','Hajji','MAINT','Technicien','2022-06-06'),
  ('E020','Meryem','Squalli','QUAL','Responsable qualité','2018-03-12'),
  ('E021','Ilham','Naciri','QUAL','Contrôleuse qualité','2021-09-01'),
  ('E022','Samir','Filali','COM','Responsable commercial','2016-04-04'),
  ('E023','Leila','Bouzid','COM','Commerciale','2020-10-19'),
  ('E024','Tarik','Jaidi','COM','Technico-commercial','2023-09-04')
) as v(m, fn, ln, d, j, h)
on conflict (matricule) do nothing;

update departments d set manager_id = e.id
from employees e where e.matricule = case d.code
  when 'DIR' then 'E001' when 'FIN' then 'E002' when 'RH' then 'E004' when 'ACH' then 'E005'
  when 'LOG' then 'E007' when 'PROD' then 'E010' when 'MAINT' then 'E017'
  when 'QUAL' then 'E020' when 'COM' then 'E022' end;

insert into employment_contracts (employee_id, type, start_date, end_date, base_salary)
select e.id, case when e.hire_date > '2023-01-01' then 'CDD' else 'CDI' end, e.hire_date,
       case when e.hire_date > '2023-01-01' then (current_date + 180) end,
       case when e.job_title ilike 'respons%' or e.job_title ilike 'direct%' then 18000 + (random()::numeric*12000)::int
            when e.job_title ilike 'technic%' or e.job_title ilike 'compt%' then 9000 + (random()::numeric*3000)::int
            else 4500 + (random()::numeric*2500)::int end
from employees e
where not exists (select 1 from employment_contracts c where c.employee_id = e.id);

insert into customers (code, name, status, segment, contact_name, email, phone, city, payment_terms_days, credit_limit) values
  ('C001','Marjane Holding','client','Grande distribution','M. Alami','achats@marjane-demo.ma','0522000001','Casablanca',60,500000),
  ('C002','Bricoma','client','Bricolage','Mme Fassi','achat@bricoma-demo.ma','0522000002','Casablanca',45,300000),
  ('C003','Electro Atlas','client','Grossiste électrique','M. Hilali','contact@electroatlas-demo.ma','0537000003','Rabat',30,200000),
  ('C004','Sonelec Distribution','client','Grossiste électrique','M. Daoudi','commandes@sonelec-demo.ma','0524000004','Marrakech',30,150000),
  ('C005','Mr Bricolage Maroc','client','Bricolage','Mme Rifi','achats@mrbrico-demo.ma','0522000005','Casablanca',45,250000),
  ('C006','Comptoir Électrique du Nord','client','Grossiste électrique','M. Akhannouch','cen@cen-demo.ma','0539000006','Tanger',30,120000),
  ('C007','Lumelec Fès','client','Installateur','M. Bennani','lumelec@lumelec-demo.ma','0535000007','Fès',30,80000),
  ('C008','Groupe Addoha (chantiers)','client','BTP','Service achats','achats@addoha-demo.ma','0522000008','Casablanca',60,400000),
  ('C009','Souss Electric','client','Grossiste électrique','M. Agoumi','contact@soussel-demo.ma','0528000009','Agadir',30,100000),
  ('C010','Hôtel Atlas Resorts','prospect','Hôtellerie','Mme Kabbaj','technique@atlasresorts-demo.ma','0524000010','Marrakech',30,0),
  ('C011','Oriental Distribution','prospect','Grossiste électrique','M. Ziani','od@oriental-demo.ma','0536000011','Oujda',30,0),
  ('C012','Promo Immo Kénitra','prospect','BTP','M. Sefrioui','achats@promoimmo-demo.ma','0537000012','Kénitra',45,0)
on conflict (code) do nothing;

insert into suppliers (code, name, contact_name, email, phone, city, country, lead_time_days, category, certified_iso9001) values
  ('S001','Cuivre du Maghreb','M. Lazrak','ventes@cuivremaghreb-demo.ma','0522100001','Mohammedia','Maroc',10,'Métaux',true),
  ('S002','Polymères Atlas','Mme Chami','commercial@polyatlas-demo.ma','0522100002','Casablanca','Maroc',7,'Plastiques',true),
  ('S003','Visserie Industrielle SA','M. Roussel','export@visserie-demo.fr','+33140000003','Lyon','France',21,'Visserie',true),
  ('S004','Câblerie de Tanger','M. Ouali','commandes@cabletanger-demo.ma','0539100004','Tanger','Maroc',12,'Câbles',false),
  ('S005','Laiton Pro','M. Mernissi','contact@laitonpro-demo.ma','0522100005','Casablanca','Maroc',8,'Métaux',false),
  ('S006','Emballages du Souss','Mme Tahiri','vente@embsouss-demo.ma','0528100006','Agadir','Maroc',5,'Emballages',false),
  ('S007','Hydrau Pièces Industrie','M. Sabri','pieces@hydraupieces-demo.ma','0522100007','Casablanca','Maroc',4,'Pièces de rechange',true),
  ('S008','Shenzhen Switch Co.','Ms. Li','sales@szswitch-demo.cn','+8675500008','Shenzhen','Chine',45,'Composants électriques',true)
on conflict (code) do nothing;

insert into warehouses (code, name, type, is_default) values
  ('MAG-MP',   'Magasin matières et composants', 'matieres',       true),
  ('MAG-ATL',  'Stock bord de ligne atelier',    'production',     true),
  ('QUAR',     'Zone de quarantaine qualité',    'quarantaine',    true),
  ('MAG-PF',   'Magasin produits finis',         'produits_finis', true),
  ('MAG-PR',   'Magasin pièces de rechange',     'pieces_rechange',true)
on conflict (code) do nothing;

insert into products (reference, designation, type, family, unit, unit_cost, sale_price, min_stock, reorder_qty, lead_time_days, default_supplier_id, lot_tracked)
select v.r, v.d, v.t, v.f, v.u, v.c, v.p, v.mn, v.ro, v.lt, (select id from suppliers where code = v.s), v.lot
from (values
  -- Matières premières
  ('MP-CU-15',  'Fil de cuivre 1,5 mm²',          'matiere_premiere','Métaux',     'm',   1.80, 0, 5000,  5000, 10, 'S001', true),
  ('MP-PVC-GR', 'Granulés PVC ignifugé blanc',    'matiere_premiere','Plastiques', 'kg',  14.50,0, 2000,  3400,  7,  'S002', true),
  ('MP-PC-GR',  'Granulés polycarbonate',         'matiere_premiere','Plastiques', 'kg',  32.00,0, 1500,  2500,   7,  'S002', true),
  ('MP-LAI-BR', 'Barre de laiton Ø6',             'matiere_premiere','Métaux',     'kg',  68.00,0, 1000,  1800,   8,  'S005', true),
  -- Composants achetés
  ('CP-VIS-M3', 'Vis M3x10 inox',                 'composant','Visserie',  'pièce', 0.12, 0, 120000, 235000, 21, 'S003', false),
  ('CP-RES-01', 'Ressort de contact',             'composant','Visserie',  'pièce', 0.25, 0, 110000, 225000, 21, 'S003', false),
  ('CP-CAB-3G', 'Câble H05VV-F 3G1,5',            'composant','Câbles',    'm',     4.20, 0, 60000, 125000,  12, 'S004', true),
  ('CP-INT-01', 'Interrupteur lumineux 16A',      'composant','Électrique','pièce', 3.80, 0, 8000,  25000,  45, 'S008', false),
  ('CP-EMB-01', 'Boîte carton individuelle',      'composant','Emballage', 'pièce', 0.90, 0, 30000, 65000,  5,  'S006', false),
  -- Semi-finis fabriqués
  ('SF-BRO-16', 'Broche laiton 16A usinée',       'semi_fini','Semi-finis','pièce', 0.95, 0, 4000, 0, 0, null, true),
  ('SF-CORPS-P','Corps de prise injecté',         'semi_fini','Semi-finis','pièce', 1.60, 0, 2000, 0, 0, null, true),
  ('SF-FICHE-M','Fiche mâle 16A assemblée',       'semi_fini','Semi-finis','pièce', 4.10, 0, 1000, 0, 0, null, true),
  ('SF-BLOC-4', 'Bloc multiprise 4 postes',       'semi_fini','Semi-finis','pièce', 9.50, 0, 500,  0, 0, null, true),
  -- Produits finis
  ('PF-PRISE-16','Prise murale 2P+T 16A',          'produit_fini','Prises',      'pièce', 6.20,  18.50, 1500, 0, 0, null, true),
  ('PF-FICHE-16','Fiche mâle 16A sous blister',    'produit_fini','Fiches',      'pièce', 5.40,  14.90, 1500, 0, 0, null, true),
  ('PF-RAL-3M',  'Rallonge 3 m 16A',               'produit_fini','Rallonges',   'pièce', 22.00, 59.00, 600,  0, 0, null, true),
  ('PF-RAL-5M',  'Rallonge 5 m 16A',               'produit_fini','Rallonges',   'pièce', 31.00, 79.00, 400,  0, 0, null, true),
  ('PF-MULTI-4', 'Multiprise 4 postes avec interrupteur','produit_fini','Multiprises','pièce', 29.50, 89.00, 500, 0, 0, null, true),
  -- Pièces de rechange
  ('PR-BUSE-INJ','Buse d''injection Ø3',           'piece_rechange','Injection', 'pièce', 450.00, 0, 4, 6, 4, 'S007', false),
  ('PR-RES-CH',  'Collier chauffant 450 W',        'piece_rechange','Injection', 'pièce', 780.00, 0, 3, 4, 4, 'S007', false),
  ('PR-COUR-A40','Courroie trapézoïdale A40',      'piece_rechange','Transmission','pièce', 95.00, 0, 6, 10, 4, 'S007', false),
  ('PR-LAME-SER','Jeu de lames de sertissage',     'piece_rechange','Sertissage', 'jeu',   1200.00,0, 2, 2, 4, 'S007', false),
  ('PR-HUILE-46','Huile hydraulique HLP 46',       'piece_rechange','Lubrifiants', 'l',     38.00, 0, 60, 200, 4, 'S007', false)
) as v(r, d, t, f, u, c, p, mn, ro, lt, s, lot)
on conflict (reference) do nothing;

-- Liste des articles de démonstration (les filtres ci-dessous ne touchent
-- jamais les articles repris de la v1 ou saisis à la main)
create temp table demo_products on commit preserve rows as
select id from products where reference = any (array[
  'MP-CU-15','MP-PVC-GR','MP-PC-GR','MP-LAI-BR','CP-VIS-M3','CP-RES-01','CP-CAB-3G','CP-INT-01','CP-EMB-01',
  'SF-BRO-16','SF-CORPS-P','SF-FICHE-M','SF-BLOC-4','PF-PRISE-16','PF-FICHE-16','PF-RAL-3M','PF-RAL-5M','PF-MULTI-4',
  'PR-BUSE-INJ','PR-RES-CH','PR-COUR-A40','PR-LAME-SER','PR-HUILE-46']);

insert into machines (code, name, category, manufacturer, model, serial_number, location, commissioning_date, criticality, hours_per_day, downtime_cost_per_hour, technical_specs) values
  ('INJ-01','Presse à injecter 120 t','Injection','Engel','Victory 120','EV120-2019-0441','Atelier A','2019-04-15','A',16,1800,'Force de fermeture 120 t, vis Ø35, 2 empreintes'),
  ('INJ-02','Presse à injecter 80 t','Injection','Arburg','Allrounder 470','AR470-2021-1187','Atelier A','2021-02-01','A',16,1500,'Force de fermeture 80 t, robot de démoulage'),
  ('USI-01','Tour automatique à barre','Usinage','Tornos','Deco 13','TD13-2017-0098','Atelier B','2017-06-20','B',16,900,'Capacité barre Ø13, 10 outils'),
  ('SER-01','Sertisseuse semi-automatique','Câblage','Schleuniger','CrimpCenter','SCC-2020-5512','Atelier C','2020-09-10','B',8,600,'Sertissage + dénudage, 2 stations'),
  ('ASS-01','Ligne d''assemblage prises','Assemblage','Interne','LA-3','LA3-2018','Atelier C','2018-01-08','A',16,1200,'6 postes manuels + vissage automatique'),
  ('TST-01','Banc de test diélectrique','Contrôle','Chauvin Arnoux','C.A 6505','CA6505-2022-031','Atelier C','2022-03-01','B',16,400,'Test 2 500 V, continuité terre')
on conflict (code) do nothing;

insert into work_centers (code, name, machine_id, capacity_hours_day, hourly_cost)
select v.c, v.n, (select id from machines where code = v.m), v.h, v.k
from (values ('WC-INJ','Injection plastique','INJ-01',32,220), ('WC-USI','Usinage broches','USI-01',16,180),
             ('WC-SER','Coupe et sertissage câble','SER-01',8,150), ('WC-ASS','Assemblage et vissage','ASS-01',32,120),
             ('WC-TST','Test électrique et emballage','TST-01',16,90)) as v(c, n, m, h, k)
on conflict (code) do nothing;

-- ---------- Nomenclatures ----------
insert into bills_of_materials (product_id, version, base_quantity)
select id, 'V1', 1 from products where type in ('semi_fini','produit_fini') and id in (select id from demo_products)
on conflict (product_id, version) do nothing;

insert into bom_items (bom_id, component_id, quantity, scrap_pct)
select b.id, c.id, v.q, v.s
from (values
  ('SF-BRO-16','MP-LAI-BR',0.008,2), ('SF-CORPS-P','MP-PVC-GR',0.045,3),
  ('SF-FICHE-M','SF-BRO-16',2,0), ('SF-FICHE-M','MP-PVC-GR',0.030,3), ('SF-FICHE-M','CP-VIS-M3',2,1),
  ('SF-BLOC-4','MP-PC-GR',0.180,3), ('SF-BLOC-4','SF-BRO-16',8,0), ('SF-BLOC-4','CP-RES-01',8,1), ('SF-BLOC-4','CP-VIS-M3',6,1),
  ('PF-PRISE-16','SF-CORPS-P',1,0), ('PF-PRISE-16','CP-RES-01',3,1), ('PF-PRISE-16','CP-VIS-M3',4,1), ('PF-PRISE-16','CP-EMB-01',1,0),
  ('PF-FICHE-16','SF-FICHE-M',1,0), ('PF-FICHE-16','CP-EMB-01',1,0),
  ('PF-RAL-3M','SF-FICHE-M',1,0), ('PF-RAL-3M','SF-CORPS-P',1,0), ('PF-RAL-3M','CP-CAB-3G',3,2), ('PF-RAL-3M','CP-RES-01',3,1), ('PF-RAL-3M','CP-EMB-01',1,0),
  ('PF-RAL-5M','SF-FICHE-M',1,0), ('PF-RAL-5M','SF-CORPS-P',1,0), ('PF-RAL-5M','CP-CAB-3G',5,2), ('PF-RAL-5M','CP-RES-01',3,1), ('PF-RAL-5M','CP-EMB-01',1,0),
  ('PF-MULTI-4','SF-BLOC-4',1,0), ('PF-MULTI-4','SF-FICHE-M',1,0), ('PF-MULTI-4','CP-CAB-3G',1.5,2), ('PF-MULTI-4','CP-INT-01',1,0), ('PF-MULTI-4','CP-EMB-01',1,0)
) as v(p, c, q, s)
join products pp on pp.reference = v.p
join bills_of_materials b on b.product_id = pp.id and b.is_active
join products c on c.reference = v.c
on conflict (bom_id, component_id) do nothing;

insert into routing_operations (product_id, sequence, name, work_center_id, setup_time_min, run_time_min_unit)
select p.id, v.s, v.n, wc.id, v.st, v.rt
from (values
  ('SF-BRO-16',10,'Décolletage broche','WC-USI',45,0.15),
  ('SF-CORPS-P',10,'Injection corps','WC-INJ',60,0.08),
  ('SF-FICHE-M',10,'Assemblage fiche','WC-ASS',15,0.35),
  ('SF-BLOC-4',10,'Injection bloc','WC-INJ',60,0.25), ('SF-BLOC-4',20,'Montage contacts','WC-ASS',20,0.80),
  ('PF-PRISE-16',10,'Assemblage prise','WC-ASS',15,0.40), ('PF-PRISE-16',20,'Test et emballage','WC-TST',10,0.10),
  ('PF-FICHE-16',10,'Test et blister','WC-TST',10,0.12),
  ('PF-RAL-3M',10,'Coupe et sertissage','WC-SER',20,0.50), ('PF-RAL-3M',20,'Assemblage rallonge','WC-ASS',15,0.90), ('PF-RAL-3M',30,'Test et emballage','WC-TST',10,0.20),
  ('PF-RAL-5M',10,'Coupe et sertissage','WC-SER',20,0.60), ('PF-RAL-5M',20,'Assemblage rallonge','WC-ASS',15,0.90), ('PF-RAL-5M',30,'Test et emballage','WC-TST',10,0.20),
  ('PF-MULTI-4',10,'Coupe et sertissage','WC-SER',20,0.40), ('PF-MULTI-4',20,'Assemblage multiprise','WC-ASS',20,1.40), ('PF-MULTI-4',30,'Test diélectrique','WC-TST',10,0.30)
) as v(p, s, n, w, st, rt)
join products p on p.reference = v.p join work_centers wc on wc.code = v.w
on conflict (product_id, sequence) do nothing;

-- Plans préventifs
insert into maintenance_plans (machine_id, name, frequency_days, estimated_minutes, checklist, last_done_date, next_due_date)
select m.id, v.n, v.f, v.e, v.c, current_date - v.ago, current_date - v.ago + v.f
from (values
  ('INJ-01','Graissage et contrôle genouillère',30,90,'Graisser, contrôler jeux, vérifier niveaux',24),
  ('INJ-01','Vidange circuit hydraulique',180,240,'Vidange, filtres, analyse huile',150),
  ('INJ-02','Graissage et contrôle genouillère',30,90,'Graisser, contrôler jeux',35),
  ('USI-01','Contrôle broches et lubrification',15,60,'Niveaux, copeaux, jeux broche',10),
  ('SER-01','Contrôle hauteur de sertissage',30,45,'Mesure CCH, usure lames',31),
  ('ASS-01','Étalonnage visseuses',60,60,'Couple de serrage, étalonnage',20),
  ('TST-01','Vérification métrologique banc',90,60,'Étalonnage tension/courant',80)
) as v(mc, n, f, e, c, ago)
join machines m on m.code = v.mc;

-- ---------- Stock initial (il y a 12 mois) ----------
insert into stock_movements (movement_date, product_id, warehouse_id, movement_type, quantity, lot_number, notes)
select date_trunc('month', current_date) - interval '12 months', p.id,
       case when p.type = 'piece_rechange' then (select id from warehouses where code='MAG-PR')
            when p.type = 'produit_fini' then (select id from warehouses where code='MAG-PF')
            else (select id from warehouses where code='MAG-MP') end,
       'entree',
       case p.reference
         when 'MP-CU-15' then 20000 when 'MP-PVC-GR' then 7000 when 'MP-PC-GR' then 5000 when 'MP-LAI-BR' then 3500
         when 'CP-VIS-M3' then 450000 when 'CP-RES-01' then 450000 when 'CP-CAB-3G' then 260000
         when 'CP-INT-01' then 75000 when 'CP-EMB-01' then 130000
         when 'SF-BRO-16' then 60000 when 'SF-CORPS-P' then 15000 when 'SF-FICHE-M' then 15000 when 'SF-BLOC-4' then 4000
         when 'PF-PRISE-16' then 12000 when 'PF-FICHE-16' then 12000 when 'PF-RAL-3M' then 12000 when 'PF-RAL-5M' then 12000 when 'PF-MULTI-4' then 12000
         else 12 end,
       'INIT-' || to_char(current_date - 365, 'YYMM'), 'Stock initial'
from products p where p.id in (select id from demo_products);

-- ---------- Historique de 12 mois ----------
do $$
declare
  m int; d date; i int;
  v_po bigint; v_so bigint; v_of bigint; v_inv bigint; v_mo bigint; v_insp bigint;
  v_sup bigint; v_cust bigint; v_prod record; v_qty numeric; v_good numeric; v_scrap numeric;
  v_rej numeric; v_exp date; v_rec date;
  wh_mp bigint := (select id from warehouses where code='MAG-MP');
  wh_pf bigint := (select id from warehouses where code='MAG-PF');
  wh_pr bigint := (select id from warehouses where code='MAG-PR');
  v_bank bigint;
begin
  insert into bank_accounts (name, bank_name, opening_balance, opening_date)
  values ('Compte courant principal','Banque Populaire', 1800000, current_date - 365),
         ('Compte devises','Attijariwafa bank', 250000, current_date - 365)
  on conflict (name) do nothing;
  select id into v_bank from bank_accounts order by id limit 1;

  perform set_config('erp.bypass_lock', 'on', true);

  for m in reverse 11..1 loop
    d := (date_trunc('month', current_date) - (m || ' month')::interval)::date;

    -- Achats : 3 commandes par mois, reçues
    for i in 1..3 loop
      v_sup := (select id from suppliers where code = (array['S001','S002','S003','S004','S005','S006'])[1 + ((m + i) % 6)]);
      v_exp := d + 3 + (select lead_time_days from suppliers where id = v_sup);
      v_rec := v_exp + (floor(random()::numeric * 9) - 5)::int;
      insert into purchase_orders (supplier_id, order_date, expected_date, received_date, status, cost_center_id, created_at)
      values (v_sup, d + 3, v_exp, v_rec, 'recue', (select id from cost_centers where code='CC-ACH'), d + 3)
      returning id into v_po;
      insert into purchase_order_items (purchase_order_id, product_id, quantity, unit_price, received_qty)
      select v_po, p.id, p.reorder_qty, round(p.unit_cost * (0.95 + random()::numeric * 0.1), 4), p.reorder_qty
      from products p where p.default_supplier_id = v_sup and p.type in ('matiere_premiere','composant') and p.id in (select id from demo_products);
      insert into stock_movements (movement_date, product_id, warehouse_id, movement_type, quantity, unit_cost, lot_number, reference_type, reference_id, notes)
      select v_rec, poi.product_id, wh_mp, 'reception', poi.received_qty, poi.unit_price, 'L' || to_char(v_rec,'YYMMDD'),
             'purchase_order', v_po, 'Réception historique'
      from purchase_order_items poi where poi.purchase_order_id = v_po;
      -- Contrôle réception
      insert into quality_inspections (type, product_id, purchase_order_id, supplier_id, lot_number, quantity_inspected,
                                       quantity_accepted, quantity_rejected, warehouse_id, status, inspection_date, created_at)
      select 'reception', poi.product_id, v_po, v_sup, 'L' || to_char(v_rec,'YYMMDD'), poi.received_qty,
             poi.received_qty - r.rej, r.rej, wh_mp,
             case when r.rej = 0 then 'conforme' else 'partiel' end, v_rec + 1, v_rec
      from purchase_order_items poi,
           lateral (select case when random()::numeric < 0.12 then round(poi.received_qty * 0.01) else 0 end as rej) r
      where poi.purchase_order_id = v_po;
      -- Facture fournisseur + paiement
      insert into invoices (type, supplier_id, purchase_order_id, supplier_ref, invoice_date, due_date, status, cost_center_id, created_at)
      values ('fournisseur', v_sup, v_po, 'FF' || v_po, v_rec, v_rec + 30, 'emise', (select id from cost_centers where code='CC-ACH'), v_rec)
      returning id into v_inv;
      insert into invoice_items (invoice_id, product_id, description, quantity, unit_price)
      select v_inv, poi.product_id, 'Achat', poi.received_qty, poi.unit_price from purchase_order_items poi where poi.purchase_order_id = v_po;
      if v_rec + 30 < current_date then
        insert into payments (invoice_id, bank_account_id, payment_date, amount, method)
        select v_inv, v_bank, v_rec + 30, amount_ttc, 'virement' from invoices where id = v_inv;
      end if;
    end loop;

    -- Production : un OF par produit fini et par semi-fini
    -- Semi-finis d'abord (broches avant les ensembles qui les consomment)
    for v_prod in select p.* from products p where p.type in ('semi_fini','produit_fini') and p.id in (select id from demo_products)
                  order by p.type desc, case p.reference when 'SF-BRO-16' then 0 else 1 end, p.reference loop
      v_qty := case v_prod.reference
                 when 'SF-BRO-16'  then 97000 when 'SF-CORPS-P' then 18000
                 when 'SF-FICHE-M' then 24000 when 'SF-BLOC-4'  then 6000
                 else 4000 + floor(random()::numeric * 2000) end;
      v_scrap := round(v_qty * (0.005 + random()::numeric * 0.025));
      v_good := v_qty - v_scrap - case when random()::numeric < 0.25 then round(v_qty * 0.05) else 0 end;
      insert into production_orders (product_id, bom_id, quantity_planned, quantity_produced, quantity_scrapped,
                                     planned_start, planned_end, actual_start, actual_end, status, material_warehouse_id, created_at)
      values (v_prod.id, (select id from bills_of_materials where product_id = v_prod.id and is_active),
              v_qty, v_good, v_scrap, d + 5, d + 12, d + 5, d + 12 + (floor(random()::numeric*4) - 1)::int, 'cloture', wh_mp, d + 2)
      returning id into v_of;
      -- Consommation des composants
      insert into stock_movements (movement_date, product_id, warehouse_id, movement_type, quantity, reference_type, reference_id, notes)
      select d + 10, bi.component_id, wh_mp, 'consommation',
             -round((v_good + v_scrap) * bi.quantity * (1 + bi.scrap_pct/100), 3), 'production_order', v_of, 'Consommation historique'
      from bom_items bi join bills_of_materials b on b.id = bi.bom_id where b.product_id = v_prod.id and b.is_active;
      -- Contrôle final et entrée en stock
      v_rej := case when random()::numeric < 0.3 then round(v_good * 0.01 * random()::numeric * 2) else 0 end;
      insert into quality_inspections (type, product_id, production_order_id, lot_number, quantity_inspected,
                                       quantity_accepted, quantity_rejected, warehouse_id, status, inspection_date, created_at)
      values ('final', v_prod.id, v_of, 'OF' || v_of, v_good, v_good - v_rej, v_rej,
              (select id from warehouses where code='QUAR'), case when v_rej = 0 then 'conforme' else 'partiel' end, d + 13, d + 12)
      returning id into v_insp;
      insert into stock_movements (movement_date, product_id, warehouse_id, movement_type, quantity, lot_number, reference_type, reference_id, notes)
      values (d + 13, v_prod.id, case when v_prod.type = 'semi_fini' then wh_mp else wh_pf end, 'production',
              v_good - v_rej, 'OF' || v_of, 'production_order', v_of, 'Production historique');
      if v_rej > 0 then
        insert into non_conformities (inspection_id, product_id, production_order_id, source, title, severity, quantity,
                                      disposition, cost, status, detected_at, root_cause)
        values (v_insp, v_prod.id, v_of, 'final',
                (array['Défaut d''aspect (bavures)','Continuité de terre hors tolérance','Serrage borne insuffisant','Marquage illisible'])[1 + floor(random()::numeric*4)::int],
                (array['mineure','majeure','majeure','critique'])[1 + floor(random()::numeric*4)::int], v_rej, 'rebut',
                round(v_rej * v_prod.unit_cost, 2), case when m > 2 then 'cloturee' else 'en_traitement' end, d + 13,
                (array['Usure moule','Réglage machine','Formation opérateur','Matière non conforme'])[1 + floor(random()::numeric*4)::int]);
      end if;
    end loop;

    -- Ventes : 6 commandes par mois, livrées et facturées
    for i in 1..6 loop
      v_cust := (select id from customers where code = 'C00' || (1 + ((m * 3 + i) % 9)));
      insert into sales_orders (customer_id, order_date, requested_date, status, confirmed_at, delivered_at, created_at)
      values (v_cust, d + i * 3, d + i * 3 + 10, 'facturee', d + i * 3, d + i * 3 + 8, d + i * 3)
      returning id into v_so;
      insert into sales_order_items (sales_order_id, product_id, quantity, unit_price, discount_pct, delivered_qty)
      select v_so, p.id, q.qty, p.sale_price, case when random()::numeric < 0.3 then 5 else 0 end, q.qty
      from products p, lateral (select (600 + floor(random()::numeric * 9) * 100)::numeric as qty) q
      where p.type = 'produit_fini' and p.id in (select id from demo_products) and random()::numeric < 0.7;
      if not exists (select 1 from sales_order_items where sales_order_id = v_so) then
        insert into sales_order_items (sales_order_id, product_id, quantity, unit_price, delivered_qty)
        select v_so, id, 100, sale_price, 100 from products where reference = 'PF-PRISE-16';
      end if;
      insert into stock_movements (movement_date, product_id, warehouse_id, movement_type, quantity, reference_type, reference_id, notes)
      select d + i * 3 + 8, soi.product_id, wh_pf, 'livraison', -soi.quantity, 'sales_order', v_so, 'Livraison historique'
      from sales_order_items soi where soi.sales_order_id = v_so;
      insert into deliveries (sales_order_id, warehouse_id, delivery_date, status, carrier)
      values (v_so, wh_pf, d + i * 3 + 8, 'livree', 'CTM Messagerie');
      insert into invoices (type, customer_id, sales_order_id, invoice_date, due_date, status, cost_center_id, created_at)
      values ('client', v_cust, v_so, d + i * 3 + 8, d + i * 3 + 8 + (select payment_terms_days from customers where id = v_cust),
              'emise', (select id from cost_centers where code='CC-COM'), d + i * 3 + 8)
      returning id into v_inv;
      insert into invoice_items (invoice_id, product_id, description, quantity, unit_price)
      select v_inv, soi.product_id, p.reference || ' — ' || p.designation, soi.quantity, round(soi.unit_price * (1 - soi.discount_pct/100), 4)
      from sales_order_items soi join products p on p.id = soi.product_id where soi.sales_order_id = v_so;
      if (select due_date from invoices where id = v_inv) + 5 < current_date and random()::numeric < 0.9 then
        insert into payments (invoice_id, bank_account_id, payment_date, amount, method)
        select v_inv, v_bank, least(due_date + (floor(random()::numeric*15))::int, current_date), amount_ttc,
               (array['virement','cheque','effet'])[1 + floor(random()::numeric*3)::int]
        from invoices where id = v_inv;
      end if;
    end loop;

    -- Devis non transformés (perdus)
    insert into sales_orders (customer_id, order_date, valid_until, status, notes, created_at)
    select c.id, d + 4 + g * 6, d + 34 + g * 6, 'perdue', 'Prix jugé trop élevé', d + 4 + g * 6
    from generate_series(1, (1 + floor(random()::numeric * 2))::int) g,
         lateral (select id from customers where status = 'client' order by random() limit 1) c;
    insert into sales_order_items (sales_order_id, product_id, quantity, unit_price)
    select so.id, p.id, 1000, p.sale_price from sales_orders so, products p
    where so.status = 'perdue' and so.order_date >= d and so.order_date < d + 31
      and p.reference = 'PF-RAL-3M'
      and not exists (select 1 from sales_order_items x where x.sales_order_id = so.id);

    -- Maintenance : préventifs réalisés + 1 à 3 pannes
    insert into maintenance_orders (machine_id, type, status, title, plan_id, planned_date, reported_at, started_at, finished_at, labor_cost, created_at)
    select mp.machine_id, 'preventive', 'termine', mp.name, mp.id, d + 8, d + 8, d + 8 + interval '8 hours',
           d + 8 + interval '8 hours' + (mp.estimated_minutes || ' minutes')::interval, round(mp.estimated_minutes / 60.0 * 150, 2), d + 1
    from maintenance_plans mp where mp.frequency_days <= 60 and (mp.frequency_days >= 30 or random()::numeric < 0.9);

    for i in 1..(1 + floor(random()::numeric * 3))::int loop
      insert into maintenance_orders (machine_id, type, priority, status, title, failure_description, failure_cause,
                                      reported_at, started_at, finished_at, downtime_minutes, machine_stopped,
                                      assigned_to, labor_cost, external_cost, created_at)
      select mc.id, 'corrective', (array['normale','haute','urgente'])[1 + floor(random()::numeric*3)::int], 'termine',
             f.t, f.t, f.c,
             d + 2 + i * 7 + interval '9 hours', d + 2 + i * 7 + interval '9 hours 30 minutes',
             d + 2 + i * 7 + interval '9 hours 30 minutes' + (r.mins || ' minutes')::interval, r.mins + 30, true,
             (select id from employees where matricule = 'E018'), round(r.mins / 60.0 * 150, 2),
             case when random()::numeric < 0.15 then 2500 else 0 end, d + 2 + i * 7
      from (select * from machines order by random()::numeric limit 1) mc,
           lateral (select (60 + floor(random()::numeric * 300))::int as mins) r,
           lateral (select (array['Fuite hydraulique','Défaut capteur de position','Surchauffe collier','Rupture courroie','Bourrage alimentation','Défaut automate'])[1 + floor(random()::numeric*6)::int] as t,
                           (array['Joint usé','Capteur encrassé','Collier HS','Usure','Mauvais réglage','Coupure réseau'])[1 + floor(random()::numeric*6)::int] as c) f
      returning id into v_mo;
      if random()::numeric < 0.5 then
        insert into stock_movements (movement_date, product_id, warehouse_id, movement_type, quantity, reference_type, reference_id, notes)
        select d + 2 + i * 7, p.id, wh_pr, 'maintenance', -1, 'maintenance_order', v_mo, 'Pièce historique'
        from products p where p.reference = (array['PR-COUR-A40','PR-HUILE-46','PR-BUSE-INJ'])[1 + floor(random()::numeric*3)::int];
        update maintenance_orders set parts_cost = 450 where id = v_mo;
      end if;
    end loop;

    -- Pièces de rechange : réapprovisionnement mensuel
    insert into stock_movements (movement_date, product_id, warehouse_id, movement_type, quantity, notes)
    select d + 15, p.id, wh_pr, 'entree', 3, 'Réassort pièces' from products p where p.type = 'piece_rechange' and p.id in (select id from demo_products);

    -- Frais généraux
    insert into expenses (expense_date, category, description, amount, cost_center_id, bank_account_id)
    values (d + 5, 'energie', 'Facture électricité ONEE', 68000 + random()::numeric * 15000, (select id from cost_centers where code='CC-PROD'), v_bank),
           (d + 1, 'loyer', 'Loyer bâtiment industriel', 45000, (select id from cost_centers where code='CC-DIR'), v_bank),
           (d + 12, 'transport', 'Transport et messagerie', 12000 + random()::numeric * 8000, (select id from cost_centers where code='CC-LOG'), v_bank),
           (d + 20, 'informatique', 'Licences et hébergement', 6500, (select id from cost_centers where code='CC-DIR'), v_bank),
           (d + 18, 'fournitures', 'Consommables atelier', 4000 + random()::numeric * 5000, (select id from cost_centers where code='CC-PROD'), v_bank);

    -- Interactions CRM
    insert into customer_interactions (customer_id, interaction_date, type, subject, satisfaction)
    select c.id, d + (random()::numeric * 25)::int, (array['appel','visite','email','enquete'])[1 + floor(random()::numeric*4)::int],
           'Suivi commercial mensuel', (3 + floor(random()::numeric * 3))::int
    from customers c where c.status = 'client' and random()::numeric < 0.5;

    -- Paie du mois
    insert into payrolls (employee_id, period, gross_salary, bonuses, deductions, status)
    select c.employee_id, d, c.base_salary, case when random()::numeric < 0.2 then 1000 else 0 end,
           round(least(c.base_salary, 6000) * 0.0448 + c.base_salary * 0.0226 + c.base_salary * 0.08, 2), 'paye'
    from employment_contracts c where c.status = 'actif' and c.start_date <= d;
  end loop;

  perform set_config('erp.bypass_lock', 'off', true);

  -- Évaluations fournisseurs
  insert into supplier_evaluations (supplier_id, eval_date, quality_score, delay_score, price_score, service_score, comment)
  select s.id, current_date - 30, 3 + floor(random()::numeric*3)::int, 2 + floor(random()::numeric*4)::int, 3 + floor(random()::numeric*3)::int,
         3 + floor(random()::numeric*3)::int, 'Évaluation semestrielle'
  from suppliers s;

  -- Budgets annuels
  insert into budgets (year, cost_center_id, category, amount)
  select extract(year from current_date)::int, cc.id, 'global',
         case cc.code when 'CC-PROD' then 1500000 when 'CC-DIR' then 800000 when 'CC-ACH' then 6000000
                      when 'CC-LOG' then 300000 else 150000 end
  from cost_centers cc on conflict do nothing;

  -- Congés et absences
  insert into leave_requests (employee_id, type, start_date, end_date, status)
  select e.id, t.type, t.s, t.s + t.len, 'approuvee'
  from employees e,
       lateral (select (array['conge_paye','conge_paye','maladie','rtt'])[1 + floor(random()::numeric*4)::int] as type,
                       current_date - (40 * g + floor(random()::numeric * 30))::int as s,
                       floor(random()::numeric * 5)::int as len
                from generate_series(1, 3) g) t;

  insert into leave_requests (employee_id, type, start_date, end_date, status, reason)
  select id, 'conge_paye', current_date + 14, current_date + 20, 'demandee', 'Congé annuel'
  from employees where matricule in ('E012','E021');

  -- Formations
  insert into trainings (title, provider, category, start_date, end_date, hours, cost, status) values
    ('Habilitation électrique B1V-BR', 'Apave Maroc', 'securite', current_date - 120, current_date - 118, 21, 18000, 'realisee'),
    ('Résolution de problèmes 8D', 'Interne qualité', 'qualite', current_date - 60, current_date - 60, 7, 0, 'realisee'),
    ('SMED et changement rapide d''outil', 'Lean Institute', 'technique', current_date + 20, current_date + 21, 14, 24000, 'planifiee'),
    ('Excel avancé et Power BI', 'Formatech', 'informatique', current_date + 45, current_date + 46, 14, 9000, 'planifiee');
  insert into training_participants (training_id, employee_id, status)
  select t.id, e.id, case when t.status = 'realisee' then 'present' else 'inscrit' end
  from trainings t join employees e on (t.category = 'securite' and e.department_id in (select id from departments where code in ('MAINT','PROD')))
                                    or (t.category = 'qualite' and e.department_id in (select id from departments where code in ('QUAL','PROD')))
                                    or (t.category = 'technique' and e.department_id in (select id from departments where code = 'PROD'))
                                    or (t.category = 'informatique' and e.department_id in (select id from departments where code in ('FIN','ACH','COM')));
end $$;

-- ---------- Situation en cours (pour tester les flux) ----------
do $$
declare v_po bigint; v_so bigint; v_insp bigint; v_nc bigint;
begin
  -- Devis ouverts
  insert into sales_orders (customer_id, order_date, valid_until, requested_date, status, notes)
  values ((select id from customers where code='C010'), current_date - 3, current_date + 27, current_date + 21, 'devis', 'Équipement 120 chambres'),
         ((select id from customers where code='C002'), current_date - 1, current_date + 29, current_date + 10, 'devis', 'Réassort printemps'),
         ((select id from customers where code='C008'), current_date - 6, current_date + 24, current_date + 30, 'devis', 'Chantier résidence Les Palmiers');
  insert into sales_order_items (sales_order_id, product_id, quantity, unit_price)
  select so.id, p.id, q.qty, p.sale_price
  from sales_orders so
  join (values ('C010','PF-PRISE-16',2400), ('C010','PF-MULTI-4',600), ('C002','PF-RAL-3M',300), ('C002','PF-FICHE-16',800),
               ('C008','PF-PRISE-16',6500), ('C008','PF-RAL-5M',900)) q(c, ref, qty)
    on so.customer_id = (select id from customers where code = q.c)
  join products p on p.reference = q.ref
  where so.status = 'devis';

  -- Commandes fournisseurs envoyées (à réceptionner)
  insert into purchase_orders (supplier_id, order_date, expected_date, status, notes)
  values ((select id from suppliers where code='S008'), current_date - 40, current_date + 5, 'envoyee', 'Interrupteurs lot printemps')
  returning id into v_po;
  insert into purchase_order_items (purchase_order_id, product_id, quantity, unit_price)
  select v_po, id, 5000, 3.75 from products where reference = 'CP-INT-01';

  insert into purchase_orders (supplier_id, order_date, expected_date, status)
  values ((select id from suppliers where code='S004'), current_date - 10, current_date - 1, 'envoyee')
  returning id into v_po;
  insert into purchase_order_items (purchase_order_id, product_id, quantity, unit_price)
  select v_po, id, 6000, 4.15 from products where reference = 'CP-CAB-3G';

  -- Demande d'achat manuelle
  insert into purchase_requests (product_id, quantity, needed_date, suggested_supplier_id, status, source, notes)
  select id, 4, current_date + 7, default_supplier_id, 'soumise', 'maintenance', 'Stock de sécurité buses'
  from products where reference = 'PR-BUSE-INJ';

  -- OF planifié
  insert into production_orders (product_id, bom_id, quantity_planned, planned_start, planned_end, priority, notes)
  select p.id, b.id, 800, current_date + 2, current_date + 6, 3, 'Réassort stock'
  from products p join bills_of_materials b on b.product_id = p.id and b.is_active where p.reference = 'PF-RAL-5M';

  -- Contrôle réception en attente
  insert into quality_inspections (type, product_id, supplier_id, lot_number, quantity_inspected, warehouse_id, status)
  select 'reception', p.id, p.default_supplier_id, 'L' || to_char(current_date, 'YYMMDD'), 1500,
         (select id from warehouses where code='MAG-MP'), 'a_faire'
  from products p where p.reference = 'MP-PVC-GR';

  -- Réclamation client ouverte + CAPA
  insert into non_conformities (product_id, customer_id, source, title, description, severity, quantity, disposition, status, detected_at, cost)
  select p.id, c.id, 'client', 'Réclamation : rallonges qui chauffent', 'Échauffement anormal sur 12 rallonges du lot OF-2026',
         'critique', 12, 'tri', 'en_analyse', current_date - 4, 0
  from products p, customers c where p.reference = 'PF-RAL-3M' and c.code = 'C003'
  returning id into v_nc;
  insert into corrective_actions (non_conformity_id, type, description, owner_id, due_date, status) values
    (v_nc, 'curative', 'Tri à 100 % du stock PF-RAL-3M au test diélectrique', (select id from employees where matricule='E021'), current_date + 2, 'en_cours'),
    (v_nc, 'corrective', 'Contrôler la hauteur de sertissage (CCH) toutes les heures', (select id from employees where matricule='E016'), current_date + 10, 'a_faire'),
    (v_nc, 'preventive', 'Ajouter un test de résistance de contact au plan de contrôle', (select id from employees where matricule='E020'), current_date + 30, 'a_faire');

  -- Panne en cours
  insert into maintenance_orders (machine_id, type, priority, status, title, failure_description, machine_stopped, reported_at, assigned_to)
  select id, 'corrective', 'haute', 'ouvert', 'Fuite d''huile vérin de fermeture', 'Flaque sous la presse, pression instable',
         true, now() - interval '3 hours', (select id from employees where matricule='E018')
  from machines where code = 'INJ-02';

  -- Factures client impayées récentes (déjà créées par l'historique) ; dépense du mois en cours
  insert into expenses (expense_date, category, description, amount, cost_center_id)
  values (current_date - 2, 'energie', 'Acompte électricité', 35000, (select id from cost_centers where code='CC-PROD'));

  -- Documents qualité
  insert into quality_documents (code, title, type, version, status, approved_at, review_date) values
    ('MQ-001','Manuel qualité','manuel','C','valide', current_date - 200, current_date + 165),
    ('PR-QUA-04','Maîtrise des produits non conformes','procedure','B','valide', current_date - 300, current_date + 65),
    ('IT-PROD-12','Réglage sertisseuse SER-01','instruction','A','valide', current_date - 90, current_date + 275),
    ('PC-RAL-01','Plan de contrôle rallonges','plan_controle','D','en_revue', null, current_date + 10),
    ('FO-QUA-07','Fiche de contrôle réception','formulaire','A','valide', current_date - 400, current_date - 35);
end $$;

-- L'historique de démonstration ne doit pas encombrer le journal d'audit
truncate table audit_logs;
