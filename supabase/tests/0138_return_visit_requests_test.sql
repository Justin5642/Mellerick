-- ============================================================================
-- GATE TEST for 0138 — return visit requests.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0138_return_visit_requests_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0138.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Calls run as a real
-- technician, then a real office/admin user, under the `authenticated` role.
-- Trust only the final "0138 PASSED" row.
--
-- Needs an active technician and an active office/admin profile.
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  office uuid;
  cust uuid := gen_random_uuid();
  job_on uuid := gen_random_uuid();    -- tech is on the crew
  job_off uuid := gen_random_uuid();   -- tech is not
  r1 uuid := gen_random_uuid();
  r2 uuid := gen_random_uuid();
  r_off uuid := gen_random_uuid();
  r_office uuid := gen_random_uuid();
  rec job_return_requests;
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
    select id into office from profiles where role in ('office', 'admin') and coalesce(is_active, true) limit 1;
    if tech is null or office is null then
      raise exception 'fixture missing: need an active technician and an active office/admin user';
    end if;

    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    insert into customers (id, name) values (cust, '0138 Customer');
    insert into jobs (id, customer_id, title, status, assigned_to) values (job_on, cust, '0138 job on', 'in_progress', tech);
    insert into jobs (id, customer_id, title, status) values (job_off, cust, '0138 job off', 'in_progress');

    res := res || format('anon may read|false|%s', has_table_privilege('anon', 'public.job_return_requests', 'select'));
    res := res || format('not in a publication|0|%s',
      (select count(*) from pg_publication_tables where tablename = 'job_return_requests'));

    -- ------------------------------------------------------------ technician
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);

    begin
      insert into job_return_requests (id, job_id, requested_by, reason, wanted_on, note, status)
        values (r1, job_on, office, 'not_finished', current_date + 1, '  Hook-up left  ', 'booked');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician asks on their job|ALLOWED|%s', outcome);
    select * into rec from job_return_requests where id = r1;
    res := res || format('requester forced to the caller|true|%s', rec.requested_by = tech);
    res := res || format('status forced open|open|%s', rec.status);
    res := res || format('note trimmed|Hook-up left|%s', rec.note);

    begin
      insert into job_return_requests (id, job_id, reason) values (r_off, job_off, 'weather');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician asks on a job they are not on|42501|%s', outcome);

    begin
      insert into job_return_requests (id, job_id, reason, note) values (r2, job_on, 'other', '   ');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('Other without a note refused|23514|%s', outcome);

    begin
      insert into job_return_requests (id, job_id, reason) values (r2, job_on, 'lunch');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('unknown reason refused|23514|%s', outcome);

    begin
      insert into job_return_requests (id, job_id, reason, note) values (r2, job_on, 'other', repeat('x', 501));
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('501-character note refused|23514|%s', outcome);

    begin
      insert into job_return_requests (id, job_id, reason) values (r1, job_on, 'weather');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('a replayed id collides on the key|23505|%s', outcome);

    update job_return_requests set status = 'dismissed' where id = r1;
    select status into outcome from job_return_requests where id = r1;
    res := res || format('technician cannot close a request|open|%s', outcome);

    delete from job_return_requests where id = r1;
    select count(*) into n from job_return_requests where id = r1;
    res := res || format('technician cannot delete|1|%s', n);

    -- ------------------------------------------------------------ office
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);
    insert into job_return_requests (id, job_id, reason, note) values (r_office, job_off, 'inspection', 'Council at 9');

    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    select count(*) into n from job_return_requests where id in (r1, r_office);
    res := res || format('technician reads only their own|1|%s', n);

    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);
    select count(*) into n from job_return_requests where id in (r1, r_office);
    res := res || format('office reads every request|2|%s', n);

    update job_return_requests set status = 'booked', reason = 'weather', requested_by = office where id = r1;
    select * into rec from job_return_requests where id = r1;
    res := res || format('office marks booked|booked|%s', rec.status);
    res := res || format('closing stamps who|true|%s', rec.handled_by = office);
    res := res || format('closing stamps when|true|%s', rec.handled_at is not null);
    res := res || format('reason kept|not_finished|%s', rec.reason);
    res := res || format('requester kept|true|%s', rec.requested_by = tech);

    update job_return_requests set status = 'open' where id = r1;
    select * into rec from job_return_requests where id = r1;
    res := res || format('reopening clears the stamp|true|%s', rec.handled_by is null and rec.handled_at is null);

    delete from job_return_requests where id = r_office;
    select count(*) into n from job_return_requests where id = r_office;
    res := res || format('office deletes|0|%s', n);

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
    raise exception E'0138 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0138 PASSED' as result;
