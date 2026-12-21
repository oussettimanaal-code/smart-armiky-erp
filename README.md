# Smart Armiky ERP v2 — ERP industriel modulaire

ERP web complet pour une entreprise industrielle : **8 modules interconnectés** (Finance, RH, Achats, Stocks, Production/MRP, Ventes/CRM, Maintenance/GMAO, Qualité), un tableau de bord général, la gestion des rôles et un historique des opérations.

**Technologies :** HTML5, CSS3, JavaScript (sans framework) et Supabase (PostgreSQL, Auth, Edge Functions, RLS), via le client officiel `@supabase/supabase-js`. Aucun serveur Node, Python ou PHP. Les graphiques sont dessinés en SVG natif, sans bibliothèque.

---

## 1. Architecture

```
erp/
├── index.html                  Connexion (nom d'utilisateur + mot de passe)
├── app.html                    Application (barre latérale, barre du haut, pages)
├── assets/                     Logos Armiky / RIMA
├── css/
│   ├── base.css                Variables (bleu marine, blanc, gris, bleu), typographie
│   ├── layout.css              Barre latérale rétractable, barre du haut, responsive
│   ├── components.css          Boutons, cartes KPI, tableaux, modales, volets, badges, graphiques
│   └── login.css
├── js/
│   ├── config.js               URL Supabase + clé publique (anon)
│   ├── app.js                  Démarrage
│   ├── pages/login.js
│   ├── core/                   Socle réutilisable
│   │   ├── supabase.js         Client + « Rester connecté »
│   │   ├── api.js              Accès aux données (filtres, tri, pagination, RPC)
│   │   ├── errors.js           Gestion centralisée des erreurs (messages en français)
│   │   ├── auth.js             Session, profil, permissions
│   │   ├── router.js           Navigation #/module/page
│   │   ├── shell.js            Menu, recherche globale, notifications, profil
│   │   ├── crud.js             Page CRUD générique (liste, recherche, filtres, export CSV, formulaires)
│   │   ├── form.js             Formulaires + validation
│   │   ├── table.js            Tableaux interactifs
│   │   ├── charts.js           Graphiques SVG (barres, courbes, classements)
│   │   ├── ui.js               Notifications, modales, volet de détail, confirmations
│   │   ├── format.js           Formats (MAD, dates, %) et libellés de statuts
│   │   ├── icons.js, shared.js
│   └── modules/                Un dossier par module
│       ├── dashboard/  ventes/  production/  stocks/  achats/
│       ├── qualite/  maintenance/  finance/  rh/  admin/
└── supabase/
    ├── migrations/             Scripts SQL à exécuter dans l'ordre (001 → 014)
    ├── seed/                   Données de démonstration + script de purge
    └── functions/              Edge Functions : login-username, admin-users
```

**Principe :** l'interface ne fait qu'afficher et saisir. Les règles métier, les calculs (stocks, MRP, KPI) et la sécurité sont dans PostgreSQL. Un utilisateur qui contournerait l'interface se heurte aux mêmes règles.

## 2. Base de données

| Fichier | Contenu |
|---|---|
| `001_core.sql` | Rôles, profils (= table *users*), matrice des permissions, numérotation des documents, `audit_logs`, `notifications`, outils RLS |
| `002_referentiels.sql` | `departments`, `cost_centers`, `employees`, `customers`, `suppliers`, `products`, `warehouses`, `machines`, `work_centers` |
| `003_stocks.sql` | `stock_movements` (journal inaltérable), `stock_levels` (mis à jour par trigger, jamais négatif), inventaires |
| `004_achats.sql` | `purchase_requests`, `purchase_orders`, `purchase_order_items`, évaluations ; **réception → stock + contrôle qualité** |
| `005_ventes.sql` | `sales_orders`, `sales_order_items`, livraisons, suivi client (CRM) |
| `006_production.sql` | `bills_of_materials`, `bom_items` (multi-niveaux, anti-boucle), gammes, `production_orders`, `production_operations`, calcul MRP |
| `007_maintenance.sql` | Plans préventifs, `maintenance_orders`, `maintenance_interventions`, pièces consommées |
| `008_qualite.sql` | `quality_inspections`, `non_conformities`, `corrective_actions`, documents qualité |
| `009_finance.sql` | `invoices`, `invoice_items`, `payments`, dépenses, budgets, comptes bancaires |
| `010_rh.sql` | Contrats, congés/absences (sans chevauchement), paie, formations |
| `011_workflows.sql` | **Interconnexion des modules** (fonctions transactionnelles) |
| `012_kpi.sql` | Indicateurs de chaque module + séries du tableau de bord (calculés en direct) |
| `013_import_v1.sql` | Reprise de tes données Smart Armiky v1 (articles, fournisseurs, nomenclatures) |
| `014_realtime.sql` | Notifications en temps réel |

Clés primaires, clés étrangères, contraintes `check`, index, `created_at` / `updated_at` sur toutes les tables.

## 3. Interconnexion des modules (scénarios couverts)

| # | Scénario | Fonction PostgreSQL |
|---|---|---|
| 1 | Commande client confirmée → OF pour la quantité manquante | `confirm_sales_order` |
| 2-4 | OF lancé → besoins matières (MRP) → OF de semi-finis en cascade + demandes d'achat sans doublon | `release_production_order` |
| 5 | Réception fournisseur → stock + contrôle réception + coût moyen pondéré | `receive_purchase_order` |
| 6 | Déclaration de production → consommation des composants → quarantaine | `declare_production` |
| 7-8 | Contrôle final → conformes vers produits finis, refusés en rebut + NC ; commande « prête » | `record_inspection` |
| 9 | Livraison → sortie de stock + suivi commercial | `deliver_sales_order` |
| 10 | Factures → finance ; paiements → statut de facture et trésorerie | `invoice_sales_order`, `invoice_purchase_order`, triggers `payments` |
| + | Articles sous le seuil → demandes d'achat | `create_replenishment_requests` |
| + | Panne → machine « en panne » ; pièce consommée → sortie de stock + coût | triggers maintenance |

Chaque fonction s'exécute en **une seule transaction** : si une étape échoue (stock insuffisant, droits…), rien n'est enregistré.

## 4. Installation (≈ 15 minutes)

1. **Supabase > SQL Editor** : exécuter dans l'ordre `supabase/migrations/001_core.sql` → `014_realtime.sql`.
   - Projet v1 existant : les migrations sont compatibles. Ton profil `admin` est conservé, les anciens rôles sont convertis, et `013` copie articles, fournisseurs et nomenclatures. Les anciennes tables ne sont pas supprimées.
2. *(Facultatif)* exécuter `supabase/seed/100_demo_data.sql` : 12 mois d'historique réaliste (fabricant de prises, fiches, rallonges, multiprises).
3. **Edge Functions** (Supabase CLI) :
   ```bash
   supabase login
   supabase link --project-ref svlzvkbpfnlwqyxsksak
   supabase functions deploy login-username --no-verify-jwt
   supabase functions deploy admin-users
   ```
4. Vérifier `js/config.js` (URL et clé **anon** / publishable — jamais la clé `service_role`).
5. Lancer en local : extension VS Code « Live Server », ou `npx serve .` dans le dossier `erp/`.
6. Se connecter avec ton compte admin, puis créer les autres comptes dans **Administration > Utilisateurs** (la fonction `admin-users` crée le compte Auth + le profil).

> Passer aux données réelles : `seed/999_purge_business_data.sql` vide toutes les données métier (comptes et rôles conservés). Les indicateurs ne contiennent aucune valeur fictive : tout est calculé depuis les tables.

## 5. Sécurité et rôles

| Rôle | Écrit dans | Lit aussi |
|---|---|---|
| Administrateur | tout | tout |
| Responsable financier | Finance | Achats, Ventes, RH (paie), Stocks |
| Responsable RH | RH | Production, Maintenance |
| Responsable achats | Achats | Stocks, Production, Qualité, Finance |
| Responsable magasin | Stocks (+ réceptions, livraisons) | Achats, Production, Ventes, Qualité |
| Responsable production | Production | Stocks, Achats, Ventes, Qualité, Maintenance |
| Responsable maintenance | Maintenance | Stocks, Production |
| Responsable qualité | Qualité | Stocks, Production, Achats |
| Commercial | Ventes et CRM | Stocks, Production |

- **RLS activée sur toutes les tables** ; les droits viennent de `role_permissions`, modifiable dans **Administration > Rôles et permissions**.
- Les fonctions métier sont `SECURITY DEFINER` et vérifient elles-mêmes le droit d'écriture.
- Mouvements de stock et historique d'audit : **inaltérables** depuis le navigateur.
- Salaires visibles uniquement par RH (et Finance pour la paie). Aucun numéro de compte bancaire stocké.
- La clé `service_role` n'existe que dans les Edge Functions.

## 6. Tests réalisés

- **SQL** : installation sur une base vide + sur une base v1 avec reprise des données ; ré-exécution sans erreur.
- **Scénario de bout en bout avec RLS active** (un utilisateur par rôle) : devis 60 000 multiprises → confirmation → MRP sur 3 niveaux (multiprise → bloc → broches) → 2 demandes d'achat → commandes fournisseurs → réception → contrôles → production des 3 niveaux → contrôle final → commande prête → livraison → facture → 2 paiements.
- **Refus vérifiés** : écriture hors rôle, lecture de la paie par un commercial, stock négatif, double facturation, sur-paiement, modification d'une commande confirmée, congés qui se chevauchent, clôture d'une NC avec CAPA ouverte.
- **Interface** (Chrome) : les 58 pages ouvertes sans erreur en administrateur, droits vérifiés avec un compte commercial ; flux complet réalisé à la souris, y compris le cas réel « rebuts au contrôle → manque → OF complémentaire ».

## 7. Limites connues et suites possibles

- La paie est une **paie de gestion** (CNSS et AMO pré-calculées, IR à saisir) : pas un logiciel de paie légal.
- La comptabilité est une comptabilité de gestion (pas de plan comptable ni de grand livre).
- Pièces jointes (PDF de factures, documents qualité) : lien URL ; un stockage Supabase Storage peut être ajouté.
- En production, remplacer `Access-Control-Allow-Origin: *` des Edge Functions par l'URL du site.
