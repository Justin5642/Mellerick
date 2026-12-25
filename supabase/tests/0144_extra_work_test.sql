-- ============================================================================
-- GATE TEST for 0144 — extra work.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0144_extra_work_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0144.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Calls run as a real
-- technician, then a real office/admin user, under the `authenticated` role.
-- Trust only the final "0144 PASSED" row.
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
  job_off uuid := gen_random_uuid();
  e1 uuid := gen_random_uuid();
  e2 uuid := gen_random_uuid();
  e3 uuid := gen_random_uuid();
  e_off uuid := gen_random_uuid();
  t1 uuid := gen_random_uuid();
  t3 uuid := gen_random_uuid();
  m1 uuid := gen_random_uuid();
  v_tech uuid := gen_random_uuid();
  rec extra_work_entries;
  var job_variations;
  mat extra_work_materials;
  decided jsonb;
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
    insert into customers (id, name) values (cust, '0144 Customer');
    insert into jobs (id, customer_id, title, status, assigned_to) values (job_on, cust, '0144 job on', 'in_progress', tech);
    insert into jobs (id, customer_id, title, status) values (job_off, cust, '0144 job off', 'in_progress');
    insert into extra_work_entries (id, job_id, raised_by, status, note) values (e_off, job_off, office, 'sent', 'Off job');

    res := res || format('anon may read entries|false|%s', has_table_privilege('anon', 'public.extra_work_entries', 'select'));
    res := res || format('anon may read materials|false|%s', has_table_privilege('anon', 'public.extra_work_materials', 'select'));

    -- ------------------------------------------------------------ technician
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);

    begin
      insert into extra_work_entries (id, job_id, raised_by, status, note, outcome)
        values (e1, job_on, office, 'draft', '  Broken junction found  ', 'absorb');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician records extra work on their job|ALLOWED|%s', outcome);
    select * into rec from extra_work_entries where id = e1;
    res := res || format('raised_by forced to the caller|true|%s', rec.raised_by = tech);
    res := res || format('outcome dropped for the crew|true|%s', rec.outcome is null);
    res := res || format('note trimmed|Broken junction found|%s', rec.note);

    begin
      insert into extra_work_entries (job_id, status) values (job_off, 'draft');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician on a job they are not on|42501|%s', outcome);

    select count(*) into n from extra_work_entries where id = e_off;
    res := res || format('technician reads another job''s extra work|0|%s', n);

    begin
      update extra_work_entries set status = 'ok_given' where id = e1;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('crew can''t give themselves the OK|MJ172|%s', outcome);

    update extra_work_entries set status = 'waiting_ok' where id = e1;
    select * into rec from extra_work_entries where id = e1;
    res := res || format('OK request stamped|true|%s', rec.ok_requested_at is not null);

    begin
      update extra_work_entries set status = 'draft' where id = e1;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('can''t carry on while waiting for the OK|MJ173|%s', outcome);

    begin
      insert into extra_work_materials (id, entry_id, name, quantity, unit, docket_photo_path)
        values (m1, e1, 'PVC pipe', 3, 'm', 'x/expense-receipt-fake.jpg');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('crew add a material|ALLOWED|%s', outcome);
    select * into mat from extra_work_materials where id = m1;
    res := res || format('material takes the entry''s job|true|%s', mat.job_id = job_on);
    res := res || format('crew can''t file a docket path|true|%s', mat.docket_photo_path is null);

    begin
      insert into time_entries (id, job_id, staff_id, clock_in, clock_out, hours, entry_type, extra_work_id)
        values (t1, job_on, tech, now() - interval '3 hours', now() - interval '2 hours', 1, 'work', e1);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('time goes against the extra work|ALLOWED|%s', outcome);

    begin
      insert into time_entries (job_id, staff_id, clock_in, clock_out, hours, entry_type, extra_work_id)
        values (job_on, tech, now() - interval '6 hours', now() - interval '5 hours', 1, 'travel', e1);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('travel can''t go against extra work|23514|%s', outcome);

    begin
      perform decide_extra_work(e1, 'charge', null, 100, null);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('crew can''t decide|MJ160|%s', outcome);

    begin
      insert into job_variations (id, job_id, custom_name, quantity, unit, logged_by, estimated_cost_ex_gst, client_approved_name)
        values (v_tech, job_on, 'Tech variation', 1, 'item', tech, 999, 'Me');
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('crew still log a variation|ALLOWED|%s', outcome);

    -- ------------------------------------------------------------ office
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);

    select * into var from job_variations where id = v_tech;
    res := res || format('crew can''t set an estimate|true|%s', var.estimated_cost_ex_gst is null);
    res := res || format('crew can''t set client approval|true|%s', var.client_approved_name is null);

    update extra_work_entries set status = 'ok_given', ok_reply_note = 'Go ahead' where id = e1;
    select * into rec from extra_work_entries where id = e1;
    res := res || format('office gives the OK|ok_given|%s', rec.status);
    res := res || format('answer stamps who|true|%s', rec.ok_answered_by = office);

    begin
      perform decide_extra_work(e1, 'charge', null, 100, null);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('can''t decide before it is sent|MJ162|%s', outcome);

    -- ------------------------------------------------------------ technician sends
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    begin
      update extra_work_entries set status = 'still_open', open_reason = '  ' where id = e1;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('still open needs a reason|23514|%s', outcome);
    update extra_work_entries set status = 'sent' where id = e1;
    select * into rec from extra_work_entries where id = e1;
    res := res || format('sending stamps the time|true|%s', rec.sent_at is not null);

    insert into extra_work_entries (id, job_id, status, note) values (e2, job_on, 'sent', 'Moved a downpipe');
    insert into extra_work_entries (id, job_id, status, note) values (e3, job_on, 'draft', 'Redid a joint');
    insert into time_entries (id, job_id, staff_id, clock_in, clock_out, hours, entry_type, extra_work_id)
      values (t3, job_on, tech, now() - interval '9 hours', now() - interval '8 hours', 1, 'work', e3);
    update extra_work_entries set status = 'sent' where id = e3;

    -- ------------------------------------------------------------ office decides
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);

    begin
      perform decide_extra_work(e1, 'charge', null, 0, null);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('charge needs an amount|MJ163|%s', outcome);

    decided := decide_extra_work(e1, 'charge', 'Replace broken junction', 150, null);
    select * into rec from extra_work_entries where id = e1;
    res := res || format('charge recorded|charge|%s', rec.outcome);
    res := res || format('decision stamps who|true|%s', rec.outcome_by = office);
    select * into var from job_variations where id = (decided ->> 'variation_id')::uuid;
    res := res || format('charge makes an approved variation|approved|%s', var.status);
    res := res || format('charge amount|150.00|%s', var.total_amount);
    res := res || format('variation links back|true|%s', var.extra_work_id = e1);
    select count(*) into n from time_entries where id = t1 and variation_id = var.id;
    res := res || format('its time moves onto the variation|1|%s', n);

    begin
      perform decide_extra_work(e1, 'absorb', 'Again', null, null);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('can''t decide twice|MJ161|%s', outcome);

    begin
      perform decide_extra_work(e2, 'absorb', '  ', null, null);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('absorb needs a reason|MJ164|%s', outcome);
    perform decide_extra_work(e2, 'absorb', 'Goodwill — builder''s regular', null, null);
    select * into rec from extra_work_entries where id = e2;
    res := res || format('absorb recorded|absorb|%s', rec.outcome);

    decided := decide_extra_work(e3, 'rework', null, null, null);
    select count(*) into n from job_mistakes where id = (decided ->> 'mistake_id')::uuid and extra_work_id = e3;
    res := res || format('rework makes a mistake|1|%s', n);
    select count(*) into n from mistake_cost_lines
     where mistake_id = (decided ->> 'mistake_id')::uuid and source = 'time_entry' and source_id = t3;
    res := res || format('rework links its time as the cost|1|%s', n);

    -- ------------------------------------------------------------ technician after
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    begin
      update extra_work_entries set note = 'changed' where id = e1;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('crew can''t change it once decided|MJ171|%s', outcome);

    res := res || format('deactivated guard on entries|true|%s', exists (
      select 1 from pg_policy where polrelid = 'public.extra_work_entries'::regclass and polname = 'deactivated_staff_blocked'));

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
    raise exception E'0144 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0144 PASSED' as result;
