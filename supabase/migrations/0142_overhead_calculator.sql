-- ============================================================================
-- Overhead calculator: overhead line items, cost settings, a fuller employee
-- cost sheet, and dated rate snapshots.
--
-- STATUS: applied 2026-12-18 (gate test passed). Was: Paste this file into the Supabase SQL editor,
-- then supabase/tests/0142_overhead_calculator_test.sql, and trust only its
-- final "0142 PASSED" row. Then change this line to applied, add the ledger
-- row ('0142','overhead_calculator') and regenerate types
-- (lib/database.types.ts has the tables and columns by hand). No PowerSync
-- redeploy: none of these tables is in a stream or a publication.
--
-- WHY (Justin, 18 Dec 2026, "Overhead calculator build spec"): give every
-- employee a loaded cost per productive hour — wage cost per productive hour
-- plus one company overhead rate — so each job and each person can be checked
-- against it. Overhead is never a lump sum: every expense is its own line.
--
-- WHAT THIS ADDS
--   overhead_items        one row per overhead expense: category, name,
--                         annual_amount, notes, active (archive = false),
--                         sort_order. Seeded with the spec's 34 lines at $0.
--                         MONEY.
--   cost_settings         one locked row (id = true): super_rate,
--                         payroll_tax_rate, leave_loading_rate (on annual
--                         leave), annual/personal leave and public holiday
--                         hours a year at 38 h/week, lsl_accrual_rate,
--                         default_billable_ratio (used until 12 months of
--                         timesheets exist), target_billable_ratio,
--                         margin_floor_pct (quote check / margin warnings),
--                         workers_comp_classes jsonb [{key, name, rate}].
--                         MONEY.
--   staff_cost_profiles   + pay_basis ('hourly'|'salary'), annual_salary,
--   (0014, admin-only)      workers_comp_class (a key in cost_settings),
--                           tools_annual, vehicle_annual, phone_annual,
--                           training_annual (null = none; vehicle_annual null
--                           = use the assigned Fleet vehicle's cost),
--                           productive_hours_override (part-year starters,
--                           apprentices), billable (null = technicians yes,
--                           others no).
--                         The existing hourly_rate, target_hours_per_week,
--                         annual_fixed_oncosts ("other on-costs") and
--                         charge_out_rate (sell rate) are reused, not copied.
--   cost_rate_snapshots   a dated copy of the rates each time overhead or
--                         wages change (taken by /api/overhead/*), so old
--                         jobs are judged against the rates of their time.
--                         MONEY.
--
-- WHO SEES WHAT (RLS)
--   All four tables: admins only (is_admin), like staff_cost_profiles —
--   wages are payroll data. One FOR ALL policy per new table, dropped by
--   enumerating pg_policy first. Revoked from anon/public; granted to
--   authenticated + service_role. Snapshots are insert/select only (no
--   update/delete grant): history is not rewritten. cost_settings has no
--   insert/delete grant: it stays one row.
--
-- Idempotent. No temp tables. Ends by asserting the end state.
-- ============================================================================

-- ---------------------------------------------------------------- overhead_items
create table if not exists overhead_items (
  id uuid primary key default gen_random_uuid(),
  category text not null check (char_length(btrim(category)) between 1 and 60),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  annual_amount numeric(12,2) not null default 0 check (annual_amount >= 0 and annual_amount <= 100000000),
  notes text check (notes is null or char_length(notes) <= 500),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references profiles(id) on delete set null
);

create index if not exists overhead_items_order_idx on overhead_items (sort_order, category, name);

comment on table overhead_items is
  'Overhead calculator (0142): one annual overhead expense per row. Admin only. MONEY.';

-- Seed the spec's lines once, only into an empty table (re-running this file
-- never duplicates them or undoes a rename).
insert into overhead_items (category, name, notes, sort_order)
select v.category, v.name, v.notes, v.sort_order
  from (values
    ('Insurance', 'Public liability', null, 10),
    ('Insurance', 'Contract works', null, 20),
    ('Insurance', 'Professional indemnity', null, 30),
    ('Insurance', 'Commercial motor (non-job vehicles)', null, 40),
    ('Insurance', 'Factory / property', null, 50),
    ('Insurance', 'Other', null, 60),
    ('Premises', 'Factory rent', null, 110),
    ('Premises', 'Power, gas, water', null, 120),
    ('Premises', 'Rates, cleaning, waste', null, 130),
    ('Premises', 'Repairs and maintenance', null, 140),
    ('Non-revenue wages', 'Office staff', 'One line per person. Include super, workers comp, payroll tax', 210),
    ('Non-revenue wages', 'Operations manager', 'Include on-costs', 220),
    ('Non-revenue wages', 'Storeman', 'Include on-costs', 230),
    ('Non-revenue wages', 'Owner / director wage not billed to jobs', null, 240),
    ('Vehicles', 'Registration', 'Per vehicle. Non-job vehicles only — vehicles assigned to a tech are in their cost sheet', 310),
    ('Vehicles', 'Finance / lease', 'Per vehicle', 320),
    ('Vehicles', 'Fuel and tolls', null, 330),
    ('Vehicles', 'Servicing and tyres', null, 340),
    ('Plant and tools', 'Plant and equipment finance', null, 410),
    ('Plant and tools', 'Tool replacement and calibration', null, 420),
    ('Plant and tools', 'Consumables not billed to jobs', null, 430),
    ('Software and comms', 'CRM and job software', null, 510),
    ('Software and comms', 'Accounting software', null, 520),
    ('Software and comms', 'Phones and internet', null, 530),
    ('Professional fees', 'Accountant and bookkeeping', null, 610),
    ('Professional fees', 'Legal', null, 620),
    ('Professional fees', 'Licences, memberships, compliance', null, 630),
    ('Training and safety', 'Training and tickets', null, 710),
    ('Training and safety', 'PPE and uniforms', null, 720),
    ('Training and safety', 'Safety systems and audits', null, 730),
    ('Sales and admin', 'Marketing and website', null, 810),
    ('Sales and admin', 'Bank fees and merchant fees', null, 820),
    ('Sales and admin', 'Bad debts allowance', null, 830),
    ('Finance', 'Loan interest (non-vehicle)', null, 910)
  ) as v(category, name, notes, sort_order)
 where not exists (select 1 from overhead_items);

-- ---------------------------------------------------------------- cost_settings
create table if not exists cost_settings (
  id boolean primary key default true check (id),
  super_rate numeric(5,2) not null default 12 check (super_rate between 0 and 100),
  payroll_tax_rate numeric(5,2) not null default 0 check (payroll_tax_rate between 0 and 100),
  leave_loading_rate numeric(5,2) not null default 17.5 check (leave_loading_rate between 0 and 100),
  annual_leave_hours numeric(7,2) not null default 152 check (annual_leave_hours between 0 and 1000),
  personal_leave_hours numeric(7,2) not null default 76 check (personal_leave_hours between 0 and 1000),
  public_holiday_hours numeric(7,2) not null default 83.6 check (public_holiday_hours between 0 and 1000),
  lsl_accrual_rate numeric(5,2) not null default 1.67 check (lsl_accrual_rate between 0 and 100),
  default_billable_ratio numeric(5,2) not null default 65 check (default_billable_ratio > 0 and default_billable_ratio <= 100),
  target_billable_ratio numeric(5,2) not null default 75 check (target_billable_ratio > 0 and target_billable_ratio <= 100),
  margin_floor_pct numeric(5,2) not null default 15 check (margin_floor_pct between -100 and 100),
  workers_comp_classes jsonb not null default
    '[{"key":"plumber","name":"Plumbing","rate":4.5},{"key":"apprentice","name":"Apprentice plumber","rate":4.5}]'::jsonb
    check (jsonb_typeof(workers_comp_classes) = 'array'),
  updated_at timestamptz not null default now(),
  updated_by uuid references profiles(id) on delete set null
);

insert into cost_settings (id) values (true) on conflict (id) do nothing;

comment on table cost_settings is
  'Overhead calculator (0142): company-wide wage on-cost rates, billable ratios and margin floor. One row. Admin only. MONEY.';

-- ---------------------------------------------------------------- staff_cost_profiles
alter table staff_cost_profiles add column if not exists pay_basis text not null default 'hourly';
alter table staff_cost_profiles add column if not exists annual_salary numeric(12,2);
alter table staff_cost_profiles add column if not exists workers_comp_class text;
alter table staff_cost_profiles add column if not exists tools_annual numeric(12,2);
alter table staff_cost_profiles add column if not exists vehicle_annual numeric(12,2);
alter table staff_cost_profiles add column if not exists phone_annual numeric(12,2);
alter table staff_cost_profiles add column if not exists training_annual numeric(12,2);
alter table staff_cost_profiles add column if not exists productive_hours_override numeric(8,2);
alter table staff_cost_profiles add column if not exists billable boolean;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'staff_cost_profiles_pay_basis_check') then
    alter table staff_cost_profiles add constraint staff_cost_profiles_pay_basis_check
      check (pay_basis in ('hourly', 'salary'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'staff_cost_profiles_overhead_amounts_check') then
    alter table staff_cost_profiles add constraint staff_cost_profiles_overhead_amounts_check
      check (coalesce(annual_salary, 0) >= 0 and coalesce(tools_annual, 0) >= 0 and coalesce(vehicle_annual, 0) >= 0
         and coalesce(phone_annual, 0) >= 0 and coalesce(training_annual, 0) >= 0
         and (productive_hours_override is null or productive_hours_override between 0 and 5000));
  end if;
end;
$$;

comment on column staff_cost_profiles.pay_basis is 'Overhead calculator (0142): hourly (hourly_rate) or salary (annual_salary).';
comment on column staff_cost_profiles.vehicle_annual is 'Overhead calculator (0142): annual personal vehicle cost; null = use the assigned Fleet vehicle.';
comment on column staff_cost_profiles.productive_hours_override is 'Overhead calculator (0142): productive hours a year, overriding timesheets (part-year starters, apprentices).';
comment on column staff_cost_profiles.billable is 'Overhead calculator (0142): earns on jobs; null = technicians yes, others no.';

-- ---------------------------------------------------------------- cost_rate_snapshots
create table if not exists cost_rate_snapshots (
  id uuid primary key default gen_random_uuid(),
  taken_at timestamptz not null default now(),
  taken_by uuid references profiles(id) on delete set null,
  reason text check (reason is null or char_length(reason) <= 200),
  overhead_total numeric(14,2) not null,
  productive_hours numeric(12,2) not null,
  overhead_rate numeric(10,2),
  estimated boolean not null default false,
  detail jsonb not null default '{}'::jsonb
);

create index if not exists cost_rate_snapshots_taken_idx on cost_rate_snapshots (taken_at desc);

comment on table cost_rate_snapshots is
  'Overhead calculator (0142): dated copy of the overhead rate and each loaded cost, taken when overhead or wages change. Admin only. MONEY.';

-- ---------------------------------------------------------------- RLS
alter table overhead_items enable row level security;
alter table cost_settings enable row level security;
alter table cost_rate_snapshots enable row level security;

do $$
declare p record;
begin
  for p in select polname, polrelid::regclass::text as rel from pg_policy
            where polrelid in ('public.overhead_items'::regclass, 'public.cost_settings'::regclass,
                               'public.cost_rate_snapshots'::regclass) loop
    execute format('drop policy %I on %s', p.polname, p.rel);
  end loop;
end;
$$;

create policy "Admin manage overhead items" on overhead_items for all
  to authenticated
  using ((select is_admin(auth.uid()))) with check ((select is_admin(auth.uid())));
create policy "Admin manage cost settings" on cost_settings for all
  to authenticated
  using ((select is_admin(auth.uid()))) with check ((select is_admin(auth.uid())));
create policy "Admin manage cost rate snapshots" on cost_rate_snapshots for all
  to authenticated
  using ((select is_admin(auth.uid()))) with check ((select is_admin(auth.uid())));

-- Supabase's default privileges grant authenticated everything on a new
-- table, so revoke from it too, then grant exactly what is meant.
revoke all on overhead_items, cost_settings, cost_rate_snapshots from anon, authenticated, public;
grant select, insert, update, delete on overhead_items to authenticated;
grant select, update on cost_settings to authenticated;
grant select, insert on cost_rate_snapshots to authenticated;
grant all on overhead_items, cost_settings, cost_rate_snapshots to service_role;
grant select, insert, update (pay_basis, annual_salary, workers_comp_class, tools_annual, vehicle_annual,
  phone_annual, training_annual, productive_hours_override, billable) on staff_cost_profiles to authenticated, service_role;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------- end state
do $$
declare
  t text;
  c text;
begin
  foreach t in array array['overhead_items', 'cost_settings', 'cost_rate_snapshots'] loop
    if not exists (select 1 from pg_class where oid = ('public.' || t)::regclass and relrowsecurity) then
      raise exception '0142: % must have row level security on', t;
    end if;
    if (select count(*) from pg_policy where polrelid = ('public.' || t)::regclass) <> 1 then
      raise exception '0142: % must have exactly one policy', t;
    end if;
    if has_table_privilege('anon', 'public.' || t, 'select') then
      raise exception '0142: anon must not read %', t;
    end if;
  end loop;
  if (select count(*) from cost_settings) <> 1 then
    raise exception '0142: cost_settings must hold exactly one row';
  end if;
  if has_table_privilege('authenticated', 'public.cost_rate_snapshots', 'update')
     or has_table_privilege('authenticated', 'public.cost_rate_snapshots', 'delete') then
    raise exception '0142: snapshots must not be rewritable by authenticated';
  end if;
  foreach c in array array['pay_basis', 'annual_salary', 'workers_comp_class', 'tools_annual', 'vehicle_annual',
                           'phone_annual', 'training_annual', 'productive_hours_override', 'billable'] loop
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'staff_cost_profiles' and column_name = c) then
      raise exception '0142: staff_cost_profiles.% missing', c;
    end if;
  end loop;
  if not exists (select 1 from pg_class where oid = 'public.staff_cost_profiles'::regclass and relrowsecurity) then
    raise exception '0142: staff_cost_profiles must keep row level security on';
  end if;
end;
$$;

select '0142 applied' as result;
