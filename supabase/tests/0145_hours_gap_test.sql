-- ============================================================================
-- GATE TEST for 0145 — hours gap report, non-job time, the edit log, the
-- director flag.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0145_hours_gap_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0145.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Calls run as a real
-- technician, a real office/admin user, and that office/admin user made a
-- director inside the test, under the `authenticated` role. Trust only the
-- final "0145 PASSED" row.
--
-- Needs an active technician and an active office/admin profile.
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  office uuid;
  cust uuid := gen_random_uuid();
  job uuid := gen_random_uuid();
  te uuid := gen_random_uuid();
  nj uuid := gen_random_uuid();
  nj2 uuid := gen_random_uuid();
  nj_other uuid := gen_random_uuid();
  rec non_job_time;
  n int;
  outcome text;
  line text;
  parts text[];
  failures text := '';
  n_fail int := 0;
begin
  begin
    select id into tech from profiles
     where role = 'technician' and coalesce(is_active, true) and not coalesce(limited_access, false) limit 1;
    select id into office from profiles where role in ('office', 'admin') and coalesce(is_active, true) and id <> coalesce(tech, gen_random_uuid()) limit 1;
    if tech is null or office is null then
      raise exception 'fixture missing: need an active technician and an active office/admin user';
    end if;

    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    update profiles set is_director = false where id in (tech, office);
    insert into customers (id, name) values (cust, '0145 Customer');
    insert into jobs (id, customer_id, title, status, assigned_to) values (job, cust, '0145 job', 'in_progress', tech);
    insert into time_entries (id, job_id, staff_id, clock_in, clock_out, hours, entry_type)
      values (te, job, tech, now() - interval '3 hours', now() - interval '1 hour', 2, 'work');
    insert into xero_payroll_employees (id, first_name, last_name, staff_id) values ('0145-emp', 'Test', 'Person', tech);
    insert into xero_timesheet_hours (timesheet_id, xero_employee_id, work_date, status, work_hours)
      values ('0145-ts', '0145-emp', current_date, 'APPROVED', 7.6);
    -- Someone else's open non-job time (as the service role, so staff_id is kept).
    insert into non_job_time (id, staff_id, code) values (nj_other, office, 'training_toolbox');

    res := res || format('anon may read non_job_time|false|%s', has_table_privilege('anon', 'public.non_job_time', 'select'));
    res := res || format('anon may call the cost function|false|%s', has_function_privilege('anon', 'public.hours_gap_costs()', 'execute'));
    res := res || format('non_job_time is published|1|%s',
      (select count(*) from pg_publication_tables where tablename = 'non_job_time' and pubname = 'powersync'));

    -- ------------------------------------------------------------ technician
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);

    begin
      insert into non_job_time (id, staff_id, code, notes) values (nj, office, 'yard_loading', '  loading  ');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician clocks on non-job time|ALLOWED|%s', outcome);
    select * into rec from non_job_time where id = nj;
    res := res || format('staff forced to the caller|true|%s', rec.staff_id = tech);
    res := res || format('notes trimmed|loading|%s', rec.notes);

    begin
      insert into non_job_time (id, code) values (nj2, 'travel');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('a second open entry refused|23505|%s', outcome);

    begin
      insert into non_job_time (id, code) values (nj2, 'lunch');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('unknown code refused|23514|%s', outcome);

    select count(*) into n from non_job_time where id = nj_other;
    res := res || format('technician cannot read someone else''s non-job time|0|%s', n);

    update non_job_time set clock_out = clock_in + interval '1 hour' where id = nj_other;
    perform set_config('role', 'postgres', true);
    select count(*) into n from non_job_time where id = nj_other and clock_out is null;
    perform set_config('role', 'authenticated', true);
    res := res || format('technician cannot clock someone else off|1|%s', n);

    update non_job_time set clock_out = clock_in + interval '30 minutes', staff_id = office where id = nj;
    select * into rec from non_job_time where id = nj;
    res := res || format('technician clocks own non-job time off|true|%s', rec.clock_out is not null);
    res := res || format('staff never moves|true|%s', rec.staff_id = tech);

    update non_job_time set clock_out = clock_in + interval '45 minutes' where id = nj;

    select count(*) into n from xero_timesheet_hours where timesheet_id = '0145-ts';
    res := res || format('technician cannot read Xero hours|0|%s', n);
    select count(*) into n from xero_payroll_employees where id = '0145-emp';
    res := res || format('technician cannot read the employee pairing|0|%s', n);
    select count(*) into n from time_entry_edits;
    res := res || format('technician cannot read the edit log|0|%s', n);
    select count(*) into n from hours_gap_director_settings;
    res := res || format('technician cannot read the on-cost|0|%s', n);

    begin
      perform * from hours_gap_costs();
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician cannot call the cost function|42501|%s', outcome);

    begin
      update profiles set is_director = true where id = tech;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician cannot make themselves a director|42501|%s', outcome);

    begin
      insert into time_entry_edits (table_name, row_id, action, before) values ('time_entries', te, 'update', '{}');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician cannot write the edit log|42501|%s', outcome);

    -- ------------------------------------------------------------ the edit log
    perform set_config('role', 'postgres', true);
    select count(*) into n from time_entry_edits where row_id = nj;
    res := res || format('an ordinary clock-off is not logged, the change after it is|1|%s', n);
    select count(*) into n from time_entry_edits where row_id = nj and edited_by = tech and before ? 'clock_out' and after ? 'clock_out';
    res := res || format('the log names who and keeps before / after|1|%s', n);
    perform set_config('role', 'authenticated', true);

    -- ------------------------------------------------------------ office
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);
    update time_entries set clock_in = clock_in - interval '10 minutes' where id = te;
    perform set_config('role', 'postgres', true);
    select count(*) into n from time_entry_edits where row_id = te and edited_by = office and not (before ? 'rate_override');
    res := res || format('a time entry edit is logged without rate_override|1|%s', n);
    perform set_config('role', 'authenticated', true);

    select count(*) into n from xero_timesheet_hours where timesheet_id = '0145-ts';
    res := res || format('office reads Xero hours|1|%s', n);
    select count(*) into n from time_entry_edits where row_id = te;
    res := res || format('office reads the edit log|1|%s', n);
    select count(*) into n from non_job_time where id in (nj, nj_other);
    res := res || format('office reads everyone''s non-job time|2|%s', n);
    select count(*) into n from hours_gap_settings;
    res := res || format('office reads the flag setting|1|%s', n);
    select count(*) into n from hours_gap_director_settings;
    res := res || format('office cannot read the on-cost|0|%s', n);
    begin
      perform * from hours_gap_costs();
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('office cannot call the cost function|42501|%s', outcome);

    begin
      update time_entry_edits set action = 'delete' where row_id = te;
      get diagnostics n = row_count;
      outcome := n::text;
    exception when others then outcome := sqlstate;
    end;
    res := res || format('the edit log is append-only|42501|%s', outcome);

    -- ------------------------------------------------------------ director
    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    update profiles set is_director = true where id = office;
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);

    begin
      select count(*) into n from hours_gap_costs();
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('director calls the cost function|ALLOWED|%s', outcome);
    select count(*) into n from hours_gap_director_settings;
    res := res || format('director reads the on-cost|1|%s', n);
    update hours_gap_director_settings set on_cost_pct = 35 where id;
    select on_cost_pct::int::text into outcome from hours_gap_director_settings;
    res := res || format('director changes the on-cost|35|%s', outcome);

    -- A deactivated director gets nothing.
    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    update profiles set is_active = false where id = office;
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);
    begin
      perform * from hours_gap_costs();
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('a deactivated director cannot call the cost function|42501|%s', outcome);
    perform set_config('role', 'postgres', true);

    raise exception using errcode = 'ZX001', message = 'undo test changes';
  exception when sqlstate 'ZX001' then
    null;
  end;

  if coalesce(array_length(res, 1), 0) = 0 then
    raise exception 'test recorded no scenarios';
  end if;
  foreach line in array res loop
    parts := string_to_array(line, '|');
    parts[3] := case parts[3] when 't' then 'true' when 'f' then 'false' else parts[3] end;
    if parts[2] is distinct from parts[3] then
      n_fail := n_fail + 1;
      failures := failures || format(E'\n  - %s: expected %s, got %s', parts[1], parts[2], parts[3]);
    end if;
  end loop;
  if n_fail > 0 then
    raise exception E'0145 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0145 PASSED' as result;
