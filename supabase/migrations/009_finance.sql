-- =====================================================================
-- Smart Armiky ERP v2 — 009 : finance et comptabilité
-- =====================================================================

create table if not exists public.bank_accounts (
  id               bigint generated always as identity primary key,
  name             text not null unique,      -- ex. "Banque principale" (pas de numéro de compte stocké)
  bank_name        text,
  opening_balance  numeric(14,2) not null default 0,
  opening_date     date not null default date_trunc('year', current_date)::date,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists public.invoices (
  id                 bigint generated always as identity primary key,
  number             text unique,
  type               text not null check (type in ('client','fournisseur')),
  customer_id        bigint references public.customers (id) on delete restrict,
  supplier_id        bigint references public.suppliers (id) on delete restrict,
  sales_order_id     bigint references public.sales_orders (id) on delete set null,
  purchase_order_id  bigint references public.purchase_orders (id) on delete set null,
  supplier_ref       text,                    -- n° de facture du fournisseur
  invoice_date       date not null default current_date,
  due_date           date not null default current_date + 30,
  amount_ht          numeric(14,2) not null default 0 check (amount_ht >= 0),
  tax_rate           numeric(5,2)  not null default 20 check (tax_rate between 0 and 100),
  amount_tva         numeric(14,2) generated always as (round(amount_ht * tax_rate / 100, 2)) stored,
  amount_ttc         numeric(14,2) generated always as (round(amount_ht * (1 + tax_rate / 100), 2)) stored,
  amount_paid        numeric(14,2) not null default 0 check (amount_paid >= 0),
  status             text not null default 'emise'
                       check (status in ('brouillon','emise','partiellement_payee','payee','annulee')),
  cost_center_id     bigint references public.cost_centers (id) on delete set null,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check ((type = 'client' and customer_id is not null and supplier_id is null)
      or (type = 'fournisseur' and supplier_id is not null and customer_id is null)),
  check (due_date >= invoice_date)
);
create index if not exists idx_inv_type_date on public.invoices (type, invoice_date);
create index if not exists idx_inv_status    on public.invoices (status);
create index if not exists idx_inv_customer  on public.invoices (customer_id);
create index if not exists idx_inv_supplier  on public.invoices (supplier_id);
-- Une seule facture active par commande (évite les doublons)
create unique index if not exists uq_inv_so on public.invoices (sales_order_id) where sales_order_id is not null and status <> 'annulee';
create unique index if not exists uq_inv_po on public.invoices (purchase_order_id) where purchase_order_id is not null and status <> 'annulee';

create table if not exists public.invoice_items (
  id           bigint generated always as identity primary key,
  invoice_id   bigint not null references public.invoices (id) on delete cascade,
  product_id   bigint references public.products (id) on delete set null,
  description  text not null,
  quantity     numeric(14,3) not null check (quantity > 0),
  unit_price   numeric(14,4) not null check (unit_price >= 0),
  line_total   numeric(14,2) generated always as (round(quantity * unit_price, 2)) stored,
  created_at   timestamptz not null default now()
);
create index if not exists idx_invi_inv on public.invoice_items (invoice_id);

create or replace function public.tg_invoice_total()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_inv bigint := coalesce(new.invoice_id, old.invoice_id);
begin
  update public.invoices
     set amount_ht = coalesce((select sum(line_total) from public.invoice_items where invoice_id = v_inv), 0)
   where id = v_inv;
  return null;
end;
$$;
drop trigger if exists trg_invoice_total on public.invoice_items;
create trigger trg_invoice_total after insert or update or delete on public.invoice_items
  for each row execute function public.tg_invoice_total();

create table if not exists public.payments (
  id               bigint generated always as identity primary key,
  number           text unique,
  invoice_id       bigint not null references public.invoices (id) on delete restrict,
  bank_account_id  bigint references public.bank_accounts (id) on delete set null,
  payment_date     date not null default current_date,
  amount           numeric(14,2) not null check (amount > 0),
  method           text not null default 'virement' check (method in ('virement','cheque','especes','carte','effet')),
  reference        text,
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists idx_pay_invoice on public.payments (invoice_id);
create index if not exists idx_pay_date    on public.payments (payment_date);

-- Contrôle : pas de paiement supérieur au reste dû
create or replace function public.tg_payment_check()
returns trigger language plpgsql as $$
declare v_ttc numeric; v_paid numeric; v_status text;
begin
  select amount_ttc, status into v_ttc, v_status from public.invoices where id = new.invoice_id;
  if v_status in ('annulee','brouillon') then
    raise exception 'Impossible d''enregistrer un paiement sur une facture %', v_status;
  end if;
  select coalesce(sum(amount),0) into v_paid from public.payments
   where invoice_id = new.invoice_id and id is distinct from new.id;
  if v_paid + new.amount > v_ttc + 0.01 then
    raise exception 'Le paiement (%) dépasse le reste dû (%)', new.amount, round(v_ttc - v_paid, 2);
  end if;
  return new;
end;
$$;
drop trigger if exists trg_payment_check on public.payments;
create trigger trg_payment_check before insert or update on public.payments
  for each row execute function public.tg_payment_check();

-- Statut de facture recalculé après chaque paiement
create or replace function public.tg_payment_apply()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_inv bigint := coalesce(new.invoice_id, old.invoice_id); v_paid numeric; v_ttc numeric;
begin
  select coalesce(sum(amount),0) into v_paid from public.payments where invoice_id = v_inv;
  select amount_ttc into v_ttc from public.invoices where id = v_inv;
  update public.invoices
     set amount_paid = v_paid,
         status = case when v_paid >= v_ttc - 0.01 then 'payee'
                       when v_paid > 0 then 'partiellement_payee'
                       else 'emise' end
   where id = v_inv and status <> 'annulee';
  return null;
end;
$$;
drop trigger if exists trg_payment_apply on public.payments;
create trigger trg_payment_apply after insert or update or delete on public.payments
  for each row execute function public.tg_payment_apply();

-- Dépenses hors factures (frais généraux, énergie, loyers…)
create table if not exists public.expenses (
  id               bigint generated always as identity primary key,
  expense_date     date not null default current_date,
  category         text not null check (category in
                     ('energie','loyer','transport','sous_traitance','fournitures','informatique',
                      'assurance','taxes','salaires','maintenance','autre')),
  description      text not null,
  amount           numeric(14,2) not null check (amount > 0),
  supplier_id      bigint references public.suppliers (id) on delete set null,
  cost_center_id   bigint references public.cost_centers (id) on delete set null,
  bank_account_id  bigint references public.bank_accounts (id) on delete set null,
  is_paid          boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists idx_exp_date on public.expenses (expense_date);

-- Budgets par année, centre de coût et catégorie
create table if not exists public.budgets (
  id              bigint generated always as identity primary key,
  year            int not null check (year between 2000 and 2100),
  month           int check (month between 1 and 12),     -- null = budget annuel
  cost_center_id  bigint not null references public.cost_centers (id) on delete cascade,
  category        text not null,
  amount          numeric(14,2) not null check (amount >= 0),
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (year, month, cost_center_id, category)
);

select public.setup_table('bank_accounts');
select public.setup_table('invoices', 'FA');
select public.setup_table('payments', 'RG');
select public.setup_table('expenses');
select public.setup_table('budgets');

select public.apply_rls('bank_accounts', array['finance'], array['finance']);
select public.apply_rls('invoices',      array['finance','ventes','achats'], array['finance']);
select public.apply_rls('invoice_items', array['finance','ventes','achats'], array['finance']);
select public.apply_rls('payments',      array['finance'], array['finance']);
select public.apply_rls('expenses',      array['finance'], array['finance']);
select public.apply_rls('budgets',       array['finance'], array['finance']);

-- Factures en retard (vue calculée, pas de statut figé)
create or replace view public.v_invoices with (security_invoker = true) as
select i.*,
       i.amount_ttc - i.amount_paid as amount_due,
       (i.status in ('emise','partiellement_payee') and i.due_date < current_date) as is_overdue,
       greatest(current_date - i.due_date, 0) as days_overdue,
       coalesce(c.name, s.name) as partner_name
from public.invoices i
left join public.customers c on c.id = i.customer_id
left join public.suppliers s on s.id = i.supplier_id;
