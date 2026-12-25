-- ============================================================================
-- Hours gap report: hours paid (Xero) against hours clocked to jobs (the app),
-- per person per pay week; non-job time; a log of every time edit; the
-- director flag.
--
-- STATUS: DRAFT — a draft, not applied yet. Paste this file into the Supabase
-- SQL editor, then supabase/tests/0145_hours_gap_test.sql, and trust only its
-- final "0145 PASSED" row. Then change this line to applied, add the ledger row
-- ('0145','hours_gap'), regenerate types (lib/database.types.ts has everything
-- here by hand) and REDEPLOY THE POWERSYNC STREAMS (tech_non_job_time names
-- this migration's table, so not before it).
--
-- WHY (Justin, Dec 2026, "Hours gap report"): every week, per person, how many
-- hours we paid (Xero timesheets, leave and public holidays) against how many
-- were clocked to jobs in the app — in hours, and in dollars for the director.
-- Non-job time (yard, supplier pickups, training …) gets its own clock so it
-- explains the gap without counting as job hours.
--
-- WHAT THIS ADDS
--   profiles.is_director      boolean, default false. Settable only like role
--                             (prevent_unauthorised_role_change(): service role
--                             or an active admin). Only directors see pay rates
--                             and the gap in dollars.
--   xero_pay_calendars        Xero Payroll AU pay calendars (type, start date).
--   xero_payroll_employees    Xero employees (names, calendar) and the app staff
--                             member each is paired with (the sync's matching —
--                             office can read the pairing without reading the
--                             admin-only staff_cost_profiles).
--   xero_timesheet_hours      one row per Xero timesheet (or approved leave
--                             application, id 'leave:<id>') per day: work,
--                             leave, holiday and other HOURS, and the status.
--   xero_pay_runs             pay runs (period, DRAFT/POSTED), and whether
--                             their payslip list has been read.
--   xero_payslip_hours        one row per payslip read: the same four hour
--                             columns. HOURS ONLY — never wages, tax or super.
--   hours_gap_settings        one row: flag_pct (office/admin read, admin edit).
--   hours_gap_director_settings  one row: on_cost_pct — DIRECTORS ONLY. MONEY.
--   hours_gap_state           one row: last sync, last error (service role writes).
--   hours_gap_emails          the pay weeks whose director email has gone.
--   non_job_time              yard / travel (non-job) / supplier pickup /
--                             rework / training / vehicle maintenance clocks.
--                             staff_id forced to the caller; one open entry per
--                             person; staff read/write their own, office/admin
--                             all, delete office/admin only. No money. Into the
--                             powersync publication.
--   time_entry_edits          every change to a time_entries or non_job_time row
--                             after it was clocked (who, when, before/after of
--                             every column except rate_override — money — and
--                             the sync flags). Written by triggers only;
--                             office/admin read; append-only.
--   is_director_caller()      the caller is an active director.
--   hours_gap_costs()         SECURITY DEFINER: each staff member's hourly rate
--                             (salary ÷ 52 × weekly hours for salaried) and the
--                             on-cost %. Raises for anyone but an active director
--                             (or the service role — the directors' weekly email).
--
-- Policies dropped by enumeration, grants explicit, anon nothing, end state
-- asserted. Idempotent. No temp tables.
-- ============================================================================

-- 1. The director flag ---------------------------------------------------------
alter table profiles add column if not exists is_director boolean not null default false;

-- Body as applied by 0110 (pg_get_functiondef), with is_director added.
CREATE OR REPLACE FUNCTION public.prevent_unauthorised_role_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.role is distinct from old.role
     or new.is_active is distinct from old.is_active
     or new.auto_clock is distinct from old.auto_clock
     or new.limited_access is distinct from old.limited_access
     or new.is_director is distinct from old.is_director then
    -- service_role covers the admin-gated API routes, which authorise the
    -- caller themselves before writing. is_admin() covers an (active) admin
    -- acting directly through PostgREST with their own JWT. The SQL editor
    -- (no JWT) is refused too, so claim the service role first.
    if coalesce(auth.role(), '') <> 'service_role' and not is_admin(auth.uid()) then
      raise exception
        'profiles.role, is_active, auto_clock, limited_access and is_director are administrator-only'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function is_director_caller()
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.is_director and coalesce(p.is_active, true)
  );
$$;
revoke all on function is_director_caller() from public, anon;
grant execute on function is_director_caller() to authenticated, service_role;

-- 2. Xero hours (office/admin read, service role writes) -------------------------
create table if not exists xero_pay_calendars (
  id text primary key,
  name text,
  calendar_type text not null,
  start_date date not null,
  synced_at timestamptz not null default now()
);

create table if not exists xero_payroll_employees (
  id text primary key,
  first_name text,
  last_name text,
  email text,
  calendar_id text,
  is_current boolean not null default true,
  staff_id uuid references profiles(id) on delete set null,
  match_how text,
  synced_at timestamptz not null default now(),
  constraint xero_payroll_employees_match_check check (match_how is null or match_how in ('linked', 'email', 'name'))
);

create table if not exists xero_timesheet_hours (
  timesheet_id text not null,
  xero_employee_id text not null,
  work_date date not null,
  status text not null,
  work_hours numeric(7,2) not null default 0,
  leave_hours numeric(7,2) not null default 0,
  holiday_hours numeric(7,2) not null default 0,
  other_hours numeric(7,2) not null default 0,
  synced_at timestamptz not null default now(),
  primary key (timesheet_id, work_date)
);
create index if not exists xero_timesheet_hours_date_idx on xero_timesheet_hours (work_date);
create index if not exists xero_timesheet_hours_employee_idx on xero_timesheet_hours (xero_employee_id, work_date);

create table if not exists xero_pay_runs (
  id text primary key,
  calendar_id text,
  period_start date not null,
  period_end date not null,
  status text not null,
  payslips_listed boolean not null default false,
  synced_at timestamptz not null default now()
);

create table if not exists xero_payslip_hours (
  payslip_id text primary key,
  pay_run_id text not null references xero_pay_runs(id) on delete cascade,
  xero_employee_id text not null,
  fetched boolean not null default false,
  work_hours numeric(7,2) not null default 0,
  leave_hours numeric(7,2) not null default 0,
  holiday_hours numeric(7,2) not null default 0,
  other_hours numeric(7,2) not null default 0,
  synced_at timestamptz not null default now()
);
create index if not exists xero_payslip_hours_run_idx on xero_payslip_hours (pay_run_id);

-- 3. Settings, state, emails ------------------------------------------------------
create table if not exists hours_gap_settings (
  id boolean primary key default true,
  flag_pct numeric(5,2) not null default 5,
  updated_at timestamptz not null default now(),
  constraint hours_gap_settings_one_row check (id),
  constraint hours_gap_settings_flag_check check (flag_pct >= 0 and flag_pct <= 100)
);
insert into hours_gap_settings (id) values (true) on conflict (id) do nothing;

create table if not exists hours_gap_director_settings (
  id boolean primary key default true,
  on_cost_pct numeric(5,2) not null default 30,
  updated_at timestamptz not null default now(),
  constraint hours_gap_director_settings_one_row check (id),
  constraint hours_gap_director_settings_pct_check check (on_cost_pct >= 0 and on_cost_pct <= 200)
);
insert into hours_gap_director_settings (id) values (true) on conflict (id) do nothing;

create table if not exists hours_gap_state (
  id boolean primary key default true,
  last_sync_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  constraint hours_gap_state_one_row check (id)
);
insert into hours_gap_state (id) values (true) on conflict (id) do nothing;

create table if not exists hours_gap_emails (
  period_start date primary key,
  sent_at timestamptz not null default now()
);

-- 4. Non-job time ---------------------------------------------------------------
create table if not exists non_job_time (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references profiles(id) on delete cascade,
  code text not null,
  clock_in timestamptz not null default now(),
  clock_out timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  constraint non_job_time_code_check check (code in (
    'yard_loading', 'travel', 'supplier_pickup', 'rework_warranty', 'training_toolbox', 'vehicle_maintenance')),
  constraint non_job_time_notes_len check (notes is null or char_length(notes) <= 500),
  constraint non_job_time_duration check (
    clock_out is null or (clock_out > clock_in and clock_out <= clock_in + interval '24 hours'))
);
create unique index if not exists non_job_time_one_open on non_job_time (staff_id) where clock_out is null;
create index if not exists non_job_time_staff_idx on non_job_time (staff_id, clock_in);
create index if not exists non_job_time_clock_in_idx on non_job_time (clock_in);

create or replace function stamp_non_job_time()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      new.staff_id := auth.uid();
      new.created_at := now();
    end if;
  else
    new.staff_id := old.staff_id;
    new.created_at := old.created_at;
  end if;
  new.notes := nullif(btrim(coalesce(new.notes, '')), '');
  return new;
end;
$$;
revoke all on function stamp_non_job_time() from public, anon, authenticated;

drop trigger if exists non_job_time_stamp on non_job_time;
create trigger non_job_time_stamp
  before insert or update on non_job_time
  for each row execute function stamp_non_job_time();

-- 5. The edit log ----------------------------------------------------------------
create table if not exists time_entry_edits (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_id uuid not null,
  staff_id uuid,
  action text not null,
  edited_by uuid,
  edited_at timestamptz not null default now(),
  before jsonb not null,
  after jsonb,
  constraint time_entry_edits_table_check check (table_name in ('time_entries', 'non_job_time')),
  constraint time_entry_edits_action_check check (action in ('update', 'delete'))
);
create index if not exists time_entry_edits_row_idx on time_entry_edits (row_id);
create index if not exists time_entry_edits_staff_idx on time_entry_edits (staff_id, edited_at);

-- Every update or delete after the clock-on, except: rate_override (money) is
-- never copied, the sync flags / billing link changing alone is not an edit, and
-- an ordinary clock-off (an open entry getting its clock-off, hours and fix) is
-- not an edit.
create or replace function log_time_entry_edit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  skip text[] := array['rate_override', 'sync_office', 'sync_tech', 'invoice_id'];
  b jsonb := to_jsonb(old) - skip;
  a jsonb;
  changed text[];
begin
  if tg_op = 'UPDATE' then
    a := to_jsonb(new) - skip;
    if a = b then
      return null;
    end if;
    select coalesce(array_agg(k), '{}') into changed
      from jsonb_object_keys(a) k
     where a -> k is distinct from b -> k;
    if (b ->> 'clock_out') is null
       and changed <@ array['clock_out', 'hours', 'clock_out_lat', 'clock_out_lng', 'clock_out_accuracy'] then
      return null;
    end if;
  end if;
  insert into time_entry_edits (table_name, row_id, staff_id, action, edited_by, before, after)
  values (tg_table_name, old.id, old.staff_id, lower(tg_op), auth.uid(), b, a);
  return null;
end;
$$;
revoke all on function log_time_entry_edit() from public, anon, authenticated;

drop trigger if exists time_entries_log_edit on time_entries;
create trigger time_entries_log_edit
  after update or delete on time_entries
  for each row execute function log_time_entry_edit();

drop trigger if exists non_job_time_log_edit on non_job_time;
create trigger non_job_time_log_edit
  after update or delete on non_job_time
  for each row execute function log_time_entry_edit();

-- 6. Rates for the director ---------------------------------------------------------
create or replace function hours_gap_costs()
returns table (staff_id uuid, hourly numeric, on_cost_pct numeric)
language plpgsql
security definer
set search_path = public, pg_temp
stable
as $$
begin
  -- The service role is the weekly email to the directors (after its cron secret).
  if coalesce(auth.role(), '') <> 'service_role' and not is_director_caller() then
    raise exception 'The gap in dollars is for the director only.' using errcode = '42501';
  end if;
  return query
    select s.staff_id,
           round(case
             when s.pay_basis = 'salary' and coalesce(s.target_hours_per_week, 0) > 0
               then coalesce(s.annual_salary, 0) / (s.target_hours_per_week * 52)
             else coalesce(s.hourly_rate, 0)
           end, 4) as hourly,
           (select d.on_cost_pct from hours_gap_director_settings d where d.id) as on_cost_pct
      from staff_cost_profiles s;
end;
$$;
revoke all on function hours_gap_costs() from public, anon;
grant execute on function hours_gap_costs() to authenticated, service_role;

-- 7. RLS ---------------------------------------------------------------------------
do $$
declare
  t text;
  pol record;
begin
  foreach t in array array[
    'xero_pay_calendars', 'xero_payroll_employees', 'xero_timesheet_hours', 'xero_pay_runs',
    'xero_payslip_hours', 'hours_gap_settings', 'hours_gap_director_settings', 'hours_gap_state',
    'hours_gap_emails', 'non_job_time', 'time_entry_edits'
  ] loop
    execute format('alter table %I enable row level security', t);
    for pol in select polname from pg_policy where polrelid = format('public.%I', t)::regclass loop
      execute format('drop policy %I on %I', pol.polname, t);
    end loop;
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant all on %I to service_role', t);
  end loop;

  -- Office/admin read; only the service role (the sync, after its guard) writes.
  foreach t in array array[
    'xero_pay_calendars', 'xero_payroll_employees', 'xero_timesheet_hours', 'xero_pay_runs',
    'xero_payslip_hours', 'hours_gap_state', 'hours_gap_emails', 'time_entry_edits'
  ] loop
    execute format(
      'create policy "Office reads %s" on %I for select to authenticated using ((select is_office_or_admin((select auth.uid()))))',
      t, t);
    execute format('grant select on %I to authenticated', t);
  end loop;
end $$;

create policy "Office reads the flag setting" on hours_gap_settings for select to authenticated
  using ((select is_office_or_admin((select auth.uid()))));
create policy "Admins change the flag setting" on hours_gap_settings for update to authenticated
  using ((select is_admin((select auth.uid())))) with check ((select is_admin((select auth.uid()))));
grant select, update (flag_pct, updated_at) on hours_gap_settings to authenticated;

create policy "Directors read the on-cost" on hours_gap_director_settings for select to authenticated
  using ((select is_director_caller()));
create policy "Directors change the on-cost" on hours_gap_director_settings for update to authenticated
  using ((select is_director_caller())) with check ((select is_director_caller()));
grant select, update (on_cost_pct, updated_at) on hours_gap_director_settings to authenticated;

create policy "Staff read their own non-job time, office all" on non_job_time for select to authenticated
  using (staff_id = (select auth.uid()) or (select is_office_or_admin((select auth.uid()))));
create policy "Staff clock their own non-job time" on non_job_time for insert to authenticated
  with check (staff_id = (select auth.uid()) and (select licence_caller_ok()));
create policy "Staff change their own non-job time, office all" on non_job_time for update to authenticated
  using (staff_id = (select auth.uid()) or (select is_office_or_admin((select auth.uid()))))
  with check (staff_id = (select auth.uid()) or (select is_office_or_admin((select auth.uid()))));
create policy "Office deletes non-job time" on non_job_time for delete to authenticated
  using ((select is_office_or_admin((select auth.uid()))));
grant select, insert, update, delete on non_job_time to authenticated;

-- 8. Replication: the phone mirrors its own non-job time ------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'powersync')
     and not exists (select 1 from pg_publication_tables where pubname = 'powersync' and tablename = 'non_job_time') then
    execute 'alter publication powersync add table non_job_time';
  end if;
end $$;

-- 9. Assert the end state ---------------------------------------------------------------
do $$
declare
  t text;
  n int;
begin
  if not exists (select 1 from information_schema.columns
                  where table_name = 'profiles' and column_name = 'is_director' and is_nullable = 'NO') then
    raise exception '0145: profiles.is_director missing';
  end if;
  if position('is_director' in pg_get_functiondef('public.prevent_unauthorised_role_change()'::regprocedure)) = 0 then
    raise exception '0145: prevent_unauthorised_role_change does not guard is_director';
  end if;
  foreach t in array array[
    'xero_pay_calendars', 'xero_payroll_employees', 'xero_timesheet_hours', 'xero_pay_runs',
    'xero_payslip_hours', 'hours_gap_settings', 'hours_gap_director_settings', 'hours_gap_state',
    'hours_gap_emails', 'non_job_time', 'time_entry_edits'
  ] loop
    if not (select relrowsecurity from pg_class where oid = format('public.%I', t)::regclass) then
      raise exception '0145: RLS is off on %', t;
    end if;
    if has_table_privilege('anon', format('public.%I', t), 'select') then
      raise exception '0145: anon can read %', t;
    end if;
    if exists (select 1 from pg_policy where polrelid = format('public.%I', t)::regclass and polpermissive
                and coalesce(pg_get_expr(polqual, polrelid), '') in ('true', '')
                and coalesce(pg_get_expr(polwithcheck, polrelid), '') in ('true', '')) then
      raise exception '0145: an open policy on %', t;
    end if;
  end loop;
  -- Clients never write the Xero copy or the edit log.
  foreach t in array array['xero_timesheet_hours', 'xero_payslip_hours', 'xero_payroll_employees', 'time_entry_edits', 'hours_gap_state'] loop
    if has_table_privilege('authenticated', format('public.%I', t), 'insert')
       or has_table_privilege('authenticated', format('public.%I', t), 'update')
       or has_table_privilege('authenticated', format('public.%I', t), 'delete') then
      raise exception '0145: authenticated can write %', t;
    end if;
  end loop;
  select count(*) into n from pg_policy where polrelid = 'public.hours_gap_director_settings'::regclass and polpermissive
     and coalesce(pg_get_expr(polqual, polrelid), '') not like '%is_director_caller%';
  if n > 0 then
    raise exception '0145: an on-cost policy is not director-only';
  end if;
  if has_function_privilege('anon', 'public.hours_gap_costs()', 'execute') then
    raise exception '0145: anon can call hours_gap_costs';
  end if;
  if position('is_director_caller' in pg_get_functiondef('public.hours_gap_costs()'::regprocedure)) = 0 then
    raise exception '0145: hours_gap_costs does not check the director';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'time_entries_log_edit' and tgrelid = 'public.time_entries'::regclass)
     or not exists (select 1 from pg_trigger where tgname = 'non_job_time_log_edit' and tgrelid = 'public.non_job_time'::regclass) then
    raise exception '0145: edit log trigger missing';
  end if;
  if not exists (select 1 from pg_indexes where indexname = 'non_job_time_one_open') then
    raise exception '0145: one-open-entry index missing';
  end if;
  if exists (select 1 from information_schema.columns
              where table_name in ('non_job_time', 'time_entry_edits', 'xero_timesheet_hours', 'xero_payslip_hours', 'xero_pay_runs')
                and column_name ~* ('(rate|cost|price|amount|total|sell|margin|markup|hourly|salary|wage|charge'
                                 || '|fee|value|balance|paid|owing|gst|deposit|discount|surcharge|levy)')) then
    raise exception '0145: a money-named column on an hours table';
  end if;
  if exists (select 1 from pg_publication where pubname = 'powersync')
     and not exists (select 1 from pg_publication_tables where pubname = 'powersync' and tablename = 'non_job_time') then
    raise exception '0145: non_job_time not in the powersync publication';
  end if;
end $$;

select apply_deactivated_guard();
select '0145 applied' as result;
