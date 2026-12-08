-- ============================================================================
-- GATE TEST for 0140 — repair bookings, bookings for a variation, a builder PO
-- on a variation, "PO needed" on a return visit, office comments on a job.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0140_repairs_variations_office_comments_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0140.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Calls run as a real
-- technician, then a real office/admin user, under the `authenticated` role.
-- Trust only the final "0140 PASSED" row.
--
-- Needs an active technician and an active office/admin profile.
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  office uuid;
  cust uuid := gen_random_uuid();
  job_on uuid := gen_random_uuid();
  job_other uuid := gen_random_uuid();
  var_ok uuid := gen_random_uuid();
  var_other uuid := gen_random_uuid();
  var_tech uuid := gen_random_uuid();
  bk uuid := gen_random_uuid();
  rr uuid := gen_random_uuid();
  cm uuid := gen_random_uuid();
  upd_before timestamptz;
  upd_after timestamptz;
  v text;
  b boolean;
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
    insert into customers (id, name) values (cust, '0140 Customer');
    insert into jobs (id, customer_id, title, status, assigned_to) values (job_on, cust, '0140 job', 'in_progress', tech);
    insert into jobs (id, customer_id, title, status) values (job_other, cust, '0140 other job', 'in_progress');
    insert into job_variations (id, job_id, custom_name, status) values (var_ok, job_on, '0140 rock', 'pending');
    insert into job_variations (id, job_id, custom_name, status) values (var_other, job_other, '0140 elsewhere', 'pending');

    res := res || format('anon may read comments|false|%s', has_table_privilege('anon', 'public.job_office_comments', 'select'));
    res := res || format('comments not in a publication|0|%s',
      (select count(*) from pg_publication_tables where tablename = 'job_office_comments'));

    -- ------------------------------------------------------------ office: bookings
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);

    begin
      insert into job_bookings (id, job_id, staff_id, starts_at, ends_at, is_repair, variation_id)
        values (bk, job_on, tech, now(), now() + interval '2 hours', true, var_ok);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('office books a repair on a variation|ALLOWED|%s', outcome);
    select is_repair into b from job_bookings where id = bk;
    res := res || format('repair flag saved|true|%s', b);

    begin
      update job_bookings set variation_id = var_other where id = bk;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('variation from another job refused|23514|%s', outcome);

    select updated_at into upd_before from job_bookings where id = bk;
    update job_bookings set is_repair = false where id = bk;
    select updated_at into upd_after from job_bookings where id = bk;
    res := res || format('repair flag is not a schedule edit|true|%s', upd_before = upd_after);

    update job_variations set builder_po_number = '  PO-7781  ' where id = var_ok;
    select builder_po_number into v from job_variations where id = var_ok;
    res := res || format('office sets the builder PO (trimmed)|PO-7781|%s', v);

    begin
      update job_variations set builder_po_number = repeat('x', 61) where id = var_ok;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('61-character PO refused|23514|%s', outcome);

    update job_variations set status = 'rejected' where id = var_ok;
    select variation_id::text into v from job_bookings where id = bk;
    res := res || format('rejecting the variation unbooks it|<null>|%s', coalesce(v, '<null>'));

    begin
      update job_bookings set variation_id = var_ok where id = bk;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('rejected variation refused|23514|%s', outcome);

    -- ------------------------------------------------------------ technician
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);

    update job_bookings set is_repair = true where id = bk;
    select is_repair into b from job_bookings where id = bk;
    res := res || format('technician cannot change a booking|false|%s', b);

    begin
      insert into job_variations (id, job_id, custom_name, status, builder_po_number, logged_by)
        values (var_tech, job_on, '0140 tech var', 'pending', 'PO-SNEAKY', tech);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician logs a variation|ALLOWED|%s', outcome);
    select coalesce(builder_po_number, '<null>') into v from job_variations where id = var_tech;
    res := res || format('technician cannot set the builder PO|<null>|%s', coalesce(v, '<null>'));

    begin
      insert into job_return_requests (id, job_id, reason, po_needed, po_received_at)
        values (rr, job_on, 'not_finished', true, now());
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician asks for a return with PO needed|ALLOWED|%s', outcome);
    select po_needed into b from job_return_requests where id = rr;
    res := res || format('PO needed saved|true|%s', b);
    select (po_received_at is null) into b from job_return_requests where id = rr;
    res := res || format('technician cannot mark the PO in|true|%s', b);

    begin
      insert into job_office_comments (id, job_id, body) values (gen_random_uuid(), job_on, 'sneaky');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician cannot comment|42501|%s', outcome);

    -- ------------------------------------------------------------ office: PO + comments
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);

    update job_return_requests set po_received_at = '2000-01-01' where id = rr;
    select (po_received_at > now() - interval '1 hour' and po_received_by = office) into b from job_return_requests where id = rr;
    res := res || format('office marks the PO in (stamped now, by them)|true|%s', b);
    update job_return_requests set po_received_at = null where id = rr;
    select (po_received_at is null and po_received_by is null) into b from job_return_requests where id = rr;
    res := res || format('un-marking clears the stamp|true|%s', b);

    insert into job_office_comments (id, job_id, body, author_id) values (cm, job_on, '  Waiting on PO from builder  ', tech);
    select (author_id = office and body = 'Waiting on PO from builder') into b from job_office_comments where id = cm;
    res := res || format('comment saved as the office user, trimmed|true|%s', b);

    begin
      insert into job_office_comments (job_id, body) values (job_on, '   ');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('blank comment refused|23514|%s', outcome);

    update job_office_comments set resolved_at = '2000-01-01', author_id = tech where id = cm;
    select (resolved_by = office and resolved_at > now() - interval '1 hour' and author_id = office) into b
      from job_office_comments where id = cm;
    res := res || format('resolving stamps who and when; author kept|true|%s', b);

    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    select count(*) into n from job_office_comments where job_id = job_on;
    res := res || format('technician reads no comments|0|%s', n);

    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);
    delete from job_office_comments where id = cm;
    select count(*) into n from job_office_comments where id = cm;
    res := res || format('office deletes a comment|0|%s', n);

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
    raise exception E'0140 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0140 PASSED' as result;
