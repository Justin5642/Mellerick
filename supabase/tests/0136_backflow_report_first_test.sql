-- ============================================================================
-- GATE TEST for 0136 — backflow tests logged from the report photo.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0136_backflow_report_first_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0136.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Trust only the
-- final "0136 PASSED" row. Needs an active technician and an active
-- office/admin profile.
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  office uuid;
  dev uuid := gen_random_uuid();
  dev2 uuid := gen_random_uuid();
  dev3 uuid := gen_random_uuid();
  tst uuid := gen_random_uuid();
  n int;
  v text;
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

    -- ---------------------------------------------------------------- technician
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);

    begin
      insert into backflow_devices (id, water_authority, device_type, address_line1, suburb, postcode, created_by)
      values (dev, 'yarra_valley_water', 'rpzd', '94 Willandra Drive', 'Epping', '3076', tech);
      outcome := 'ALLOWED';
    exception when others then outcome := 'REFUSED ' || sqlstate;
    end;
    res := res || format('technician adds a device with an address and no customer|ALLOWED|%s', outcome);

    begin
      insert into backflow_devices (id, water_authority, device_type, created_by)
      values (dev2, 'yarra_valley_water', 'rpzd', tech);
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('a device with no customer, site or address|REFUSED|%s', outcome);

    begin
      insert into backflow_devices (id, water_authority, device_type, address_line1, created_by)
      values (dev3, 'yarra_valley_water', 'rpzd', '   ', tech);
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('a device whose address is only spaces|REFUSED|%s', outcome);

    begin
      insert into backflow_tests (id, device_id, test_type, test_date, result, tester_name, tester_licence_number,
                                  contact_name, contact_phone, contact_email, report_photo_path, tested_by)
      values (tst, dev, 'annual', current_date, 'pass', 'Gate Tester', 'L12345',
              'Pat Owner', '0400 000 000', 'pat@example.com', dev::text || '/reports/' || tst::text || '.jpg', tech);
      outcome := 'ALLOWED';
    exception when others then outcome := 'REFUSED ' || sqlstate;
    end;
    res := res || format('technician logs a test with contact and report photo|ALLOWED|%s', outcome);

    select contact_name into v from backflow_tests where id = tst;
    res := res || format('technician reads the contact back|Pat Owner|%s', coalesce(v, '(none)'));

    begin
      update backflow_tests set contact_phone = repeat('1', 51) where id = tst;
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('a 51-character contact phone|REFUSED|%s', outcome);

    begin
      update backflow_devices set postcode = repeat('3', 11) where id = dev;
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('an 11-character postcode|REFUSED|%s', outcome);

    -- ---------------------------------------------------------------- office
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);
    select address_line1 into v from backflow_devices where id = dev;
    res := res || format('office reads the device address|94 Willandra Drive|%s', coalesce(v, '(none)'));
    select count(*) into n from backflow_tests where id = tst and report_photo_path is not null;
    res := res || format('office sees the report photo path|1|%s', n);

    perform set_config('role', 'postgres', true);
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
    raise exception E'0136 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0136 PASSED' as result;
