-- =====================================================================
-- Smart Armiky ERP v2 — 010 : ressources humaines
-- Les données de rémunération ne sont lisibles que par RH (et finance pour la paie).
-- =====================================================================

create table if not exists public.employment_contracts (
  id            bigint generated always as identity primary key,
  employee_id   bigint not null references public.employees (id) on delete cascade,
  type          text not null check (type in ('CDI','CDD','interim','stage','alternance','anapec')),
  start_date    date not null,
  end_date      date,
  trial_end     date,
  base_salary   numeric(12,2) not null check (base_salary >= 0),   -- brut mensuel
  weekly_hours  numeric(5,2) not null default 44,
  status        text not null default 'actif' check (status in ('actif','termine','suspendu')),
  notes         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (end_date is null or end_date >= start_date),
  check (type = 'CDI' or end_date is not null)
);
create index if not exists idx_contracts_emp on public.employment_contracts (employee_id);
-- Un seul contrat actif par employé
create unique index if not exists uq_contract_active on public.employment_contracts (employee_id) where status = 'actif';

create table if not exists public.leave_requests (
  id           bigint generated always as identity primary key,
  employee_id  bigint not null references public.employees (id) on delete cascade,
  type         text not null check (type in ('conge_paye','maladie','sans_solde','rtt','maternite','paternite','absence_injustifiee','formation')),
  start_date   date not null,
  end_date     date not null,
  days         numeric(5,1) generated always as
                 ((end_date - start_date + 1)::numeric) stored,
  status       text not null default 'demandee' check (status in ('demandee','approuvee','refusee','annulee')),
  reason       text,
  approved_by  uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists idx_leaves_emp on public.leave_requests (employee_id, start_date);

-- Pas de chevauchement de deux absences approuvées/demandées pour un même employé
create or replace function public.tg_leave_overlap()
returns trigger language plpgsql as $$
begin
  if new.status in ('demandee','approuvee') and exists (
      select 1 from public.leave_requests l
      where l.employee_id = new.employee_id and l.id is distinct from new.id
        and l.status in ('demandee','approuvee')
        and daterange(l.start_date, l.end_date, '[]') && daterange(new.start_date, new.end_date, '[]')) then
    raise exception 'Cette période chevauche une autre absence du même employé';
  end if;
  if new.status = 'approuvee' and (tg_op = 'INSERT' or old.status <> 'approuvee') then
    new.approved_by := auth.uid();
  end if;
  return new;
end;
$$;
drop trigger if exists trg_leave_overlap on public.leave_requests;
create trigger trg_leave_overlap before insert or update on public.leave_requests
  for each row execute function public.tg_leave_overlap();

create table if not exists public.payrolls (
  id            bigint generated always as identity primary key,
  employee_id   bigint not null references public.employees (id) on delete cascade,
  period        date not null check (extract(day from period) = 1),   -- 1er jour du mois
  gross_salary  numeric(12,2) not null check (gross_salary >= 0),
  bonuses       numeric(12,2) not null default 0 check (bonuses >= 0),
  overtime      numeric(12,2) not null default 0 check (overtime >= 0),
  deductions    numeric(12,2) not null default 0 check (deductions >= 0),   -- CNSS, AMO, IR…
  net_salary    numeric(12,2) generated always as (gross_salary + bonuses + overtime - deductions) stored,
  status        text not null default 'brouillon' check (status in ('brouillon','valide','paye')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (employee_id, period)
);

create table if not exists public.trainings (
  id          bigint generated always as identity primary key,
  title       text not null,
  provider    text,
  category    text check (category in ('securite','qualite','technique','management','informatique','langues','autre')),
  start_date  date not null,
  end_date    date,
  hours       numeric(6,1) not null default 7 check (hours > 0),
  cost        numeric(12,2) not null default 0 check (cost >= 0),
  status      text not null default 'planifiee' check (status in ('planifiee','en_cours','realisee','annulee')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);

create table if not exists public.training_participants (
  id           bigint generated always as identity primary key,
  training_id  bigint not null references public.trainings (id) on delete cascade,
  employee_id  bigint not null references public.employees (id) on delete cascade,
  status       text not null default 'inscrit' check (status in ('inscrit','present','absent','certifie')),
  score        numeric(5,2),
  created_at   timestamptz not null default now(),
  unique (training_id, employee_id)
);

-- Génère les bulletins brouillons du mois depuis les contrats actifs
create or replace function public.generate_payroll(p_period date)
returns int language plpgsql security definer set search_path = public as $$
declare v_period date := date_trunc('month', p_period)::date; v_n int;
begin
  perform public.require_write('rh');
  insert into public.payrolls (employee_id, period, gross_salary, deductions)
  -- Retenues indicatives : CNSS 4,48 % (plafond 6 000) + AMO 2,26 %. L'IR est à saisir par RH.
  select c.employee_id, v_period, c.base_salary,
         round(least(c.base_salary, 6000) * 0.0448 + c.base_salary * 0.0226, 2)
  from public.employment_contracts c
  join public.employees e on e.id = c.employee_id and e.status = 'actif'
  where c.status = 'actif' and c.start_date <= (v_period + interval '1 month - 1 day')::date
  on conflict (employee_id, period) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

select public.setup_table('employment_contracts');
select public.setup_table('leave_requests');
select public.setup_table('payrolls');
select public.setup_table('trainings');

select public.apply_rls('employment_contracts',  array['rh'], array['rh']);
select public.apply_rls('leave_requests',        array['rh','production','maintenance'], array['rh']);
select public.apply_rls('payrolls',              array['rh','finance'], array['rh']);
select public.apply_rls('trainings',             null, array['rh']);
select public.apply_rls('training_participants', null, array['rh']);
