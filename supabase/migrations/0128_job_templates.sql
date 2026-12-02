-- ============================================================================
-- Job templates (Justin, 1 Dec 2026: "Job template for Luxton jobs").
--
-- STATUS: applied 2026-12-02 (gate test passed). Was: Apply (SQL editor), then run
-- supabase/tests/0128_job_templates_test.sql and trust only "0128 PASSED".
--
-- A builder's lots repeat the same shape: same customer, job type, priority,
-- description and the same cost-centre split. A template holds that shape; New
-- Job (web) fills its form from one, and the office picks the site and dates.
--
--   job_templates        name, optional customer, job type, priority, title
--                        pattern ("{site} — Sewer & Stormwater"), description.
--   job_template_lines   company cost centre (+ optional stage name), allowed
--                        hours, optional allocated amount — MONEY.
--   save_job_template()  saves a template and REPLACES its lines in one
--                        transaction. SECURITY INVOKER: RLS decides, as the
--                        caller; it refuses anyone but office/admin up front.
--
-- MONEY: both tables are office/admin only by ONE FOR ALL policy on
-- is_office_or_admin(), dropped by enumeration first; granted to authenticated
-- + service_role, revoked from anon; in no publication / PowerSync stream.
-- Idempotent, no temp tables, end state asserted. The web reads them only
-- through /api/job-templates (and copes when they are missing: "Job templates
-- aren't switched on yet").
-- ============================================================================

create table if not exists job_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  customer_id uuid references customers(id) on delete set null,
  job_type text check (job_type is null or job_type in ('service', 'installation', 'maintenance', 'emergency', 'quote', 'project')),
  priority text check (priority is null or priority in ('low', 'normal', 'high', 'urgent')),
  title_pattern text check (title_pattern is null or char_length(title_pattern) <= 200),
  description text check (description is null or char_length(description) <= 5000),
  is_active boolean not null default true,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists job_templates_name_uidx on job_templates (lower(btrim(name)));

create table if not exists job_template_lines (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references job_templates(id) on delete cascade,
  cost_centre_id uuid references cost_centres(id) on delete set null,
  stage text check (stage is null or char_length(stage) <= 100),
  allocated_hours numeric(10,2) not null default 0 check (allocated_hours >= 0),
  allocated_amount numeric(12,2) check (allocated_amount is null or allocated_amount >= 0),
  sort_order integer not null default 0
);

create index if not exists job_template_lines_template_idx on job_template_lines (template_id, sort_order);

-- Who made it is the caller (the service role keeps what it set); updated_at
-- moves on every change.
create or replace function job_templates_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists job_templates_touch on job_templates;
create trigger job_templates_touch
  before insert or update on job_templates
  for each row execute function job_templates_touch();

alter table job_templates enable row level security;
alter table job_template_lines enable row level security;

do $$
declare p record;
begin
  for p in select polname, polrelid::regclass::text as rel from pg_policy
            where polrelid in ('public.job_templates'::regclass, 'public.job_template_lines'::regclass) loop
    execute format('drop policy %I on %s', p.polname, p.rel);
  end loop;
end;
$$;

create policy "Office/admin manage job templates" on job_templates for all
  to authenticated
  using (is_office_or_admin(auth.uid())) with check (is_office_or_admin(auth.uid()));
create policy "Office/admin manage job template lines" on job_template_lines for all
  to authenticated
  using (is_office_or_admin(auth.uid())) with check (is_office_or_admin(auth.uid()));

revoke all on job_templates, job_template_lines from anon, public;
grant select, insert, update, delete on job_templates, job_template_lines to authenticated;
grant all on job_templates, job_template_lines to service_role;

-- Saves one template and replaces its lines, all or nothing. p_template keys:
-- id (optional — a client uuid makes a retry update the same row), name,
-- customer_id, job_type, priority, title_pattern, description, is_active.
-- p_lines: [{cost_centre_id, stage, allocated_hours, allocated_amount}], in order.
create or replace function save_job_template(p_template jsonb, p_lines jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
  l jsonb;
  i integer := 0;
begin
  if not coalesce(is_office_or_admin(auth.uid()), false) then
    raise exception 'Only the office can save job templates.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_template) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'A template and its lines are needed.' using errcode = '22023';
  end if;

  v_id := coalesce(nullif(p_template->>'id', '')::uuid, gen_random_uuid());

  insert into job_templates (id, name, customer_id, job_type, priority, title_pattern, description, is_active)
  values (
    v_id,
    btrim(coalesce(p_template->>'name', '')),
    nullif(p_template->>'customer_id', '')::uuid,
    nullif(p_template->>'job_type', ''),
    nullif(p_template->>'priority', ''),
    nullif(p_template->>'title_pattern', ''),
    nullif(p_template->>'description', ''),
    coalesce((p_template->>'is_active')::boolean, true)
  )
  on conflict (id) do update set
    name = excluded.name,
    customer_id = excluded.customer_id,
    job_type = excluded.job_type,
    priority = excluded.priority,
    title_pattern = excluded.title_pattern,
    description = excluded.description,
    is_active = excluded.is_active;

  delete from job_template_lines where template_id = v_id;
  for l in select value from jsonb_array_elements(p_lines) loop
    insert into job_template_lines (template_id, cost_centre_id, stage, allocated_hours, allocated_amount, sort_order)
    values (
      v_id,
      nullif(l->>'cost_centre_id', '')::uuid,
      nullif(btrim(coalesce(l->>'stage', '')), ''),
      coalesce(nullif(l->>'allocated_hours', '')::numeric, 0),
      nullif(l->>'allocated_amount', '')::numeric,
      i
    );
    i := i + 1;
  end loop;
  return v_id;
end;
$$;

revoke all on function save_job_template(jsonb, jsonb) from public, anon;
grant execute on function save_job_template(jsonb, jsonb) to authenticated, service_role;

comment on table job_templates is
  'Job templates (0128): a builder''s repeat job shape for New Job. Office/admin only.';
comment on table job_template_lines is
  'Cost-centre lines of a job template (0128) — allocated_amount is money: office/admin only.';

-- ── End state ───────────────────────────────────────────────────────────────
do $$
declare
  t text;
  n int;
  q text;
  c text;
begin
  foreach t in array array['job_templates', 'job_template_lines'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception '0128: RLS is off on %', t;
    end if;
    select count(*) into n from pg_policy where polrelid = ('public.' || t)::regclass;
    if n <> 1 then raise exception '0128: % has % policies, expected 1', t, n; end if;
    select pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid) into q, c
      from pg_policy where polrelid = ('public.' || t)::regclass;
    if q is null or q not like '%is_office_or_admin%' or c is null or c not like '%is_office_or_admin%'
       or (select polcmd from pg_policy where polrelid = ('public.' || t)::regclass) <> '*'
       or not (select polpermissive from pg_policy where polrelid = ('public.' || t)::regclass) then
      raise exception '0128: the % policy is not the office/admin FOR ALL policy', t;
    end if;
    if has_table_privilege('anon', 'public.' || t, 'select') or has_table_privilege('anon', 'public.' || t, 'insert')
       or has_table_privilege('anon', 'public.' || t, 'update') or has_table_privilege('anon', 'public.' || t, 'delete') then
      raise exception '0128: anon can reach %', t;
    end if;
    if not (has_table_privilege('authenticated', 'public.' || t, 'select')
            and has_table_privilege('authenticated', 'public.' || t, 'insert')
            and has_table_privilege('authenticated', 'public.' || t, 'update')
            and has_table_privilege('authenticated', 'public.' || t, 'delete')
            and has_table_privilege('service_role', 'public.' || t, 'insert')) then
      raise exception '0128: a grant the app needs is missing on %', t;
    end if;
    if exists (select 1 from pg_publication_tables where tablename = t) then
      raise exception '0128: % is in a publication', t;
    end if;
  end loop;

  if has_function_privilege('anon', 'public.save_job_template(jsonb, jsonb)', 'execute') then
    raise exception '0128: anon can run save_job_template';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.save_job_template(jsonb, jsonb)'::regprocedure) then
    raise exception '0128: save_job_template must be SECURITY INVOKER (RLS decides)';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'job_templates_touch'
                  and tgrelid = 'public.job_templates'::regclass and tgenabled <> 'D') then
    raise exception '0128: the touch trigger is missing';
  end if;
  -- The money sweep finds money columns by name: the amount must stay named so.
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name = 'job_template_lines' and column_name = 'allocated_amount') then
    raise exception '0128: allocated_amount missing';
  end if;
end;
$$;

notify pgrst, 'reload schema';

select '0128 applied' as result;
