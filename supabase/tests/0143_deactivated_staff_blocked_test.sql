-- ============================================================================
-- REGRESSION TEST for 0143 — a deactivated account is refused by every table.
--
--   psql "$SUPABASE_DB_URL" -f supabase/tests/0143_deactivated_staff_blocked_test.sql
--   or paste the whole file into the Supabase SQL editor.
--
-- Same shape as 0073's test: one DO block, fixture changes rolled back by a
-- private SQLSTATE, results reported afterwards. Success prints a notice; a
-- failure raises and names each failing check.
--
-- Both halves: the deactivated technician is refused, AND the same technician
-- while active still sees their job (or every check would pass on a database
-- where the technician could never see anything).
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'check|expected|actual'
  tech uuid;
  job uuid;
  n int;
  outcome text;
  missing text;
  line text;
  parts text[];
  failures text := '';
  n_fail int := 0;
begin
  -- 1. Coverage: every RLS table in public (profiles excepted) and
  --    storage.objects carries the restrictive policy. A new table that
  --    forgot `select apply_deactivated_guard();` fails here.
  select string_agg(c.relname, ', ' order by c.relname) into missing
  from pg_class c
  join pg_namespace ns on ns.oid = c.relnamespace
  where ns.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
    and c.relname <> 'profiles'
    and not exists (
      select 1 from pg_policy p
      where p.polrelid = c.oid and p.polname = 'deactivated_staff_blocked' and not p.polpermissive
    );
  res := res || format('public RLS tables without the restrictive guard|none|%s', coalesce(missing, 'none'));
  res := res || format('storage.objects has the restrictive guard|true|%s', exists (
    select 1 from pg_policy p
    where p.polrelid = 'storage.objects'::regclass and p.polname = 'deactivated_staff_blocked' and not p.polpermissive));
  res := res || format('profiles left readable for the deactivated screen|false|%s', exists (
    select 1 from pg_policy p
    where p.polrelid = 'public.profiles'::regclass and p.polname = 'deactivated_staff_blocked'));

  -- Security-definer RPCs bypass RLS, so each one that acts for the caller
  -- (reads auth.uid()) must check the account is active itself — or be an
  -- office/admin-only RPC, whose is_admin / is_office_or_admin already do.
  -- is_limited_account and licence_caller_ok are yes/no helpers, not actions.
  select string_agg(p.proname, ', ' order by p.proname) into missing
  from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
  where ns.nspname = 'public' and p.prosecdef
    and p.prorettype <> 'trigger'::regtype
    and has_function_privilege('authenticated', p.oid, 'execute')
    and p.prosrc ~ 'auth\.uid'
    and p.prosrc !~ 'is_not_deactivated|is_active|is_office_or_admin|is_admin'
    and p.proname not in ('is_limited_account', 'licence_caller_ok');
  res := res || format('caller-acting RPCs with no active check|none|%s', coalesce(missing, 'none'));

  begin
    -- A technician on at least one job.
    select ja.staff_id, ja.job_id into tech, job
    from job_assignments ja join profiles p on p.id = ja.staff_id
    where p.role = 'technician' limit 1;
    if tech is null then
      select j.assigned_to, j.id into tech, job
      from jobs j join profiles p on p.id = j.assigned_to
      where p.role = 'technician' limit 1;
    end if;
    if tech is null then
      raise exception 'fixture missing: need a technician assigned to a job';
    end if;

    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    update profiles set is_active = true where id = tech;

    -- 2. Positive control: active, they see their job.
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', tech::text, true);
    perform set_config('role', 'authenticated', true);
    select count(*) into n from jobs where id = job;
    perform set_config('role', 'postgres', true);
    res := res || format('active technician sees their job|1|%s', n);

    -- Deactivate (service role, as /api/staff/set-active does).
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    update profiles set is_active = false where id = tech;
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);

    -- 3. Deactivated: reads come back empty.
    perform set_config('role', 'authenticated', true);
    select count(*) into n from jobs where id = job;
    perform set_config('role', 'postgres', true);
    res := res || format('deactivated technician sees their job|0|%s', n);

    perform set_config('role', 'authenticated', true);
    select count(*) into n from time_entries where staff_id = tech;
    perform set_config('role', 'postgres', true);
    res := res || format('deactivated technician sees own time entries|0|%s', n);

    perform set_config('role', 'authenticated', true);
    select count(*) into n from customers;
    perform set_config('role', 'postgres', true);
    res := res || format('deactivated technician sees customers|0|%s', n);

    -- 4. Their own profile stays readable (the phone's "Account deactivated").
    perform set_config('role', 'authenticated', true);
    select count(*) into n from profiles where id = tech;
    perform set_config('role', 'postgres', true);
    res := res || format('deactivated technician reads own profile|1|%s', n);

    -- 5. Writes refused: clocking on to their job.
    begin
      perform set_config('role', 'authenticated', true);
      insert into time_entries (job_id, staff_id, clock_in, entry_type)
      values (job, tech, now(), 'work');
      perform set_config('role', 'postgres', true);
      outcome := 'ALLOWED';
    exception when others then
      perform set_config('role', 'postgres', true);
      outcome := case when sqlstate = '42501' then 'BLOCKED' else 'ERROR ' || sqlstate || ': ' || sqlerrm end;
    end;
    res := res || format('deactivated technician clocks on|BLOCKED|%s', outcome);

    -- Undo every change above. Only `res` survives.
    raise exception using errcode = 'ZX001', message = 'undo test changes';
  exception when sqlstate 'ZX001' then
    null;
  end;

  foreach line in array res loop
    parts := string_to_array(line, '|');
    parts[3] := case parts[3] when 't' then 'true' when 'f' then 'false' else parts[3] end;
    if parts[2] is distinct from parts[3] then
      n_fail := n_fail + 1;
      failures := failures || format(E'\n  - %s: expected %s, got %s', parts[1], parts[2], parts[3]);
    end if;
  end loop;
  if n_fail > 0 then
    raise exception E'% of % check(s) FAILED — deactivated accounts not refused:%',
      n_fail, array_length(res, 1), failures;
  end if;
  raise notice '0143: all % checks passed', array_length(res, 1);
end;
$$;
