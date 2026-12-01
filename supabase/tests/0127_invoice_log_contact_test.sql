-- ============================================================================
-- GATE TEST for 0127 — invoice contact / site columns and the invoice log.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0127_invoice_log_contact_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0127.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Reads and writes
-- run as a real technician, then a real office/admin user, under the
-- `authenticated` role, as the app does. Builds its own fixture (a customer,
-- a site, an invoice with no job). Trust only the final "0127 PASSED" row:
-- any failure raises, the editor shows a red error, and nothing is kept.
--
-- Needs an active technician and an active office/admin profile.
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  office uuid;
  cust uuid := gen_random_uuid();
  site uuid := gen_random_uuid();
  inv uuid := gen_random_uuid();
  ev uuid;
  n int;
  who uuid;
  txt text;
  outcome text;
  r text;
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
    insert into customers (id, name) values (cust, 'Gate 0127 customer');
    insert into sites (id, customer_id, name, address_line1, suburb, state, postcode) values (site, cust, 'Gate 0127 site', '1 Gate St', 'Epping', 'VIC', '3076');

    res := res || format('anon may read the log|false|%s', has_table_privilege('anon', 'public.invoice_events', 'select'));
    res := res || format('in a publication|false|%s',
      exists (select 1 from pg_publication_tables where tablename = 'invoice_events'));

    -- ---------------------------------------------------------------- office: a manual invoice
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);

    insert into invoices (id, customer_id, title, site_id, contact_name, status)
    values (inv, cust, 'Gate 0127 manual invoice', site, 'Sam Supervisor', 'draft');
    select count(*) into n from invoices where id = inv and job_id is null and site_id = site and contact_name = 'Sam Supervisor';
    res := res || format('office saves a manual invoice with a site and contact|1|%s', n);

    select actor_id, detail ->> 'manual' into who, txt from invoice_events where invoice_id = inv and kind = 'created';
    res := res || format('creating it is logged, by the office user|%s|%s', office, who);
    res := res || format('the created row says manual|true|%s', txt);

    begin
      update invoices set contact_name = repeat('x', 201) where id = inv;
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    when others then outcome := 'OTHER ERROR: ' || sqlstate;
    end;
    res := res || format('a 201-character contact|REFUSED|%s', outcome);

    update invoices set contact_name = 'Pat Supervisor', due_date = current_date + 14 where id = inv;
    select detail -> 'fields' ->> 0 || ',' || (detail -> 'fields' ->> 1) into txt
      from invoice_events where invoice_id = inv and kind = 'edited';
    res := res || format('an edit is logged with its fields|contact,due_date|%s', txt);

    update invoices set status = 'sent' where id = inv;
    select count(*) into n from invoice_events where invoice_id = inv and kind = 'edited';
    res := res || format('a status change alone is not an edit|1|%s', n);

    insert into invoice_events (invoice_id, kind, actor_id, detail, created_at)
    values (inv, 'emailed', tech, '{"to":["a@b.com"]}', now() - interval '1 year')
    returning id into ev;
    select count(*) into n from invoice_events where id = ev and actor_id = office and created_at > now() - interval '1 minute';
    res := res || format('office adds a log row; who and when are forced|1|%s', n);

    begin
      insert into invoice_events (invoice_id, kind) values (inv, 'deleted');
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    when others then outcome := 'OTHER ERROR: ' || sqlstate;
    end;
    res := res || format('an unknown kind|REFUSED|%s', outcome);

    begin
      update invoice_events set detail = '{}' where id = ev;
      outcome := 'ALLOWED';
    exception when insufficient_privilege then outcome := 'BLOCKED';
    when others then outcome := 'OTHER ERROR: ' || sqlstate;
    end;
    res := res || format('office changes a log row|BLOCKED|%s', outcome);

    begin
      delete from invoice_events where id = ev;
      outcome := 'ALLOWED';
    exception when insufficient_privilege then outcome := 'BLOCKED';
    when others then outcome := 'OTHER ERROR: ' || sqlstate;
    end;
    res := res || format('office deletes a log row|BLOCKED|%s', outcome);

    -- ---------------------------------------------------------------- technician
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);

    select count(*) into n from invoice_events where invoice_id = inv;
    res := res || format('technician reads the log|0|%s', n);

    begin
      insert into invoice_events (invoice_id, kind) values (inv, 'emailed');
      outcome := 'ALLOWED';
    exception when insufficient_privilege then outcome := 'BLOCKED';
    when others then outcome := 'OTHER ERROR: ' || sqlstate;
    end;
    res := res || format('technician adds a log row|BLOCKED|%s', outcome);

    select count(*) into n from invoices where id = inv;
    res := res || format('technician reads the invoice|0|%s', n);

    -- ---------------------------------------------------------------- cascade
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);
    delete from invoices where id = inv;
    perform set_config('role', 'postgres', true);
    select count(*) into n from invoice_events where invoice_id = inv;
    res := res || format('deleting the invoice removes its log|0|%s', n);

    raise exception using errcode = 'ZX001', message = 'undo test changes';
  exception when sqlstate 'ZX001' then
    null;
  end;

  if coalesce(array_length(res, 1), 0) = 0 then
    raise exception 'test recorded no scenarios';
  end if;
  foreach r in array res loop
    parts := string_to_array(r, '|');
    parts[3] := case parts[3] when 't' then 'true' when 'f' then 'false' else parts[3] end;
    if parts[2] is distinct from parts[3] then
      n_fail := n_fail + 1;
      failures := failures || format(E'\n  - %s: expected %s, got %s', parts[1], parts[2], parts[3]);
    end if;
  end loop;
  if n_fail > 0 then
    raise exception E'0127 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0127 PASSED' as result;
