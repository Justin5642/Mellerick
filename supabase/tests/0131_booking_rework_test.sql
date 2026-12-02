-- ============================================================================
-- GATE TEST for 0131 — rework bookings: time on them is the mistake's cost.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0131_booking_rework_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0131.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Builds its own
-- fixtures as the service role, then acts as a real technician and a real
-- office/admin user under the `authenticated` role. Trust only the final
-- "0131 PASSED" row.
--
-- Needs an active technician and an active office/admin profile.
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  office uuid;
  cat uuid;
  cust uuid := gen_random_uuid();
  job_a uuid := gen_random_uuid();
  job_b uuid := gen_random_uuid();
  m_a uuid := gen_random_uuid();
  m_b uuid := gen_random_uuid();
  m_closed uuid := gen_random_uuid();
  b_rework uuid := gen_random_uuid();   -- today, rework for m_a
  b_plain uuid := gen_random_uuid();    -- two days ago, ordinary
  b_late uuid := gen_random_uuid();     -- four days ago, marked rework afterwards
  b_closed uuid := gen_random_uuid();   -- six days ago, rework for a closed mistake
  te_today uuid := gen_random_uuid();
  te_travel uuid := gen_random_uuid();
  te_plain uuid := gen_random_uuid();
  te_late uuid := gen_random_uuid();
  te_late2 uuid := gen_random_uuid();
  te_closed uuid := gen_random_uuid();
  today date := (now() at time zone 'Australia/Melbourne')::date;
  at7 timestamptz;
  before_upd timestamptz;
  after_upd timestamptz;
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
    select id into cat from mistake_categories where is_active order by sort_order limit 1;
    if tech is null or office is null then
      raise exception 'fixture missing: need an active technician and an active office/admin user';
    end if;
    at7 := (today::timestamp + interval '7 hours') at time zone 'Australia/Melbourne';

    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    insert into customers (id, name) values (cust, '0131 Customer');
    insert into jobs (id, customer_id, title, status) values (job_a, cust, '0131 job A', 'in_progress');
    insert into jobs (id, customer_id, title, status) values (job_b, cust, '0131 job B', 'in_progress');
    insert into job_mistakes (id, job_id, description, category_id) values
      (m_a, job_a, '0131 drain laid at wrong fall', cat),
      (m_b, job_b, '0131 other job', cat),
      (m_closed, job_a, '0131 closed one', cat);
    update job_mistakes set status = 'closed' where id = m_closed;
    insert into job_bookings (id, job_id, staff_id, starts_at, ends_at, mistake_id) values
      (b_rework, job_a, tech, at7, at7 + interval '8 hours', m_a),
      (b_closed, job_a, tech, at7 - interval '6 days', at7 - interval '6 days' + interval '8 hours', m_closed);
    insert into job_bookings (id, job_id, staff_id, starts_at, ends_at) values
      (b_plain, job_a, tech, at7 - interval '2 days', at7 - interval '2 days' + interval '8 hours'),
      (b_late, job_a, tech, at7 - interval '4 days', at7 - interval '4 days' + interval '8 hours');
    insert into time_entries (id, job_id, staff_id, clock_in, clock_out, entry_type, hours) values
      (te_plain, job_a, tech, at7 - interval '2 days', at7 - interval '2 days' + interval '3 hours', 'work', 3),
      (te_late, job_a, tech, at7 - interval '4 days', at7 - interval '4 days' + interval '2 hours', 'work', 2),
      (te_late2, job_a, tech, at7 - interval '4 days' + interval '3 hours', at7 - interval '4 days' + interval '4 hours', 'work', 1),
      (te_closed, job_a, tech, at7 - interval '6 days', at7 - interval '6 days' + interval '2 hours', 'work', 2);

    -- ---------------------------------------------------------------- clients can't run the doors
    res := res || format('authenticated may run link_entry_to_rework|false|%s',
      has_function_privilege('authenticated', 'public.link_entry_to_rework(uuid)', 'execute'));
    res := res || format('anon may run link_entry_to_rework|false|%s',
      has_function_privilege('anon', 'public.link_entry_to_rework(uuid)', 'execute'));

    -- ---------------------------------------------------------------- the technician clocks on
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    begin
      insert into time_entries (id, job_id, staff_id, clock_in, clock_out, entry_type, hours)
        values (te_today, job_a, tech, at7 + interval '10 minutes', at7 + interval '4 hours 10 minutes', 'work', 4);
      insert into time_entries (id, job_id, staff_id, clock_in, clock_out, entry_type, hours)
        values (te_travel, job_a, tech, at7 - interval '40 minutes', at7, 'travel', 0.67);
      outcome := 'ok';
    exception when others then outcome := 'BLOCKED: ' || sqlstate || ' ' || sqlerrm;
    end;
    res := res || format('technician clocks on to a rework booking|ok|%s', outcome);
    select count(*) into n from mistake_cost_lines;
    res := res || format('technician reads no mistake cost lines|0|%s', n);

    perform set_config('request.jwt.claims', '', true);
    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

    select count(*) into n from mistake_cost_lines
     where source = 'time_entry' and source_id = te_today and mistake_id = m_a and booking_id = b_rework and kind = 'labour';
    res := res || format('work on the rework booking is linked to its mistake|1|%s', n);
    select count(*) into n from mistake_cost_lines where source = 'time_entry' and source_id = te_travel;
    res := res || format('travel is never linked|0|%s', n);
    select count(*) into n from mistake_cost_lines where source = 'time_entry' and source_id = te_plain;
    res := res || format('work on an ordinary booking is not linked|0|%s', n);
    select count(*) into n from mistake_cost_lines where source = 'time_entry' and source_id = te_closed;
    res := res || format('work for a closed mistake is not linked|0|%s', n);
    select count(*) into n from mistake_cost_lines where source = 'time_entry' and source_id = te_late;
    res := res || format('before the booking is marked, its time is not linked|0|%s', n);

    -- ---------------------------------------------------------------- the office marks / unmarks
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);

    begin
      update job_bookings set mistake_id = m_b where id = b_plain;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('a mistake from another job refused|23514|%s', outcome);

    select updated_at into before_upd from job_bookings where id = b_late;
    update job_bookings set mistake_id = m_a where id = b_late;
    select updated_at into after_upd from job_bookings where id = b_late;
    res := res || format('marking rework is not a schedule edit (updated_at kept)|true|%s', before_upd is not distinct from after_upd);
    select count(*) into n from mistake_cost_lines where booking_id = b_late and mistake_id = m_a;
    res := res || format('marking afterwards links the time already clocked|2|%s', n);

    -- A hand-made link stays when the booking is unmarked.
    delete from mistake_cost_lines where source = 'time_entry' and source_id = te_late2;
    insert into mistake_cost_lines (mistake_id, kind, source, source_id) values (m_a, 'labour', 'time_entry', te_late2);
    update job_bookings set mistake_id = null where id = b_late;
    select count(*) into n from mistake_cost_lines where source = 'time_entry' and source_id = te_late;
    res := res || format('unmarking takes back the booking''s links|0|%s', n);
    select count(*) into n from mistake_cost_lines where source = 'time_entry' and source_id = te_late2;
    res := res || format('unmarking keeps a link made by hand|1|%s', n);

    -- Re-marking doesn't double-link the hand-linked entry.
    begin
      update job_bookings set mistake_id = m_a where id = b_late;
      outcome := 'ok';
    exception when others then outcome := 'BLOCKED: ' || sqlstate || ' ' || sqlerrm;
    end;
    res := res || format('re-marking with a hand link present is fine|ok|%s', outcome);
    select count(*) into n from mistake_cost_lines where source = 'time_entry' and source_id in (te_late, te_late2);
    res := res || format('each entry is part of one mistake once|2|%s', n);

    -- Deleting the booking leaves the cost where it is (the time still happened).
    delete from job_bookings where id = b_rework;
    select count(*) into n from mistake_cost_lines where source = 'time_entry' and source_id = te_today and booking_id is null;
    res := res || format('deleting the booking keeps the link|1|%s', n);

    perform set_config('request.jwt.claims', '', true);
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
    raise exception E'0131 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0131 PASSED' as result;
