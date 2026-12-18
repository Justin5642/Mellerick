-- ============================================================================
-- GATE TEST for 0142 — overhead calculator.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0142_overhead_calculator_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0142.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Trust only the
-- final "0142 PASSED" row. Needs an active technician and an active admin;
-- the office scenarios run only when an active office user exists (live has
-- none today; CI seeds one).
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  office uuid;
  admin_id uuid;
  item_id uuid;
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
    select id into office from profiles where role = 'office' and coalesce(is_active, true) limit 1;
    select id into admin_id from profiles where role = 'admin' and coalesce(is_active, true) limit 1;
    if tech is null or admin_id is null then
      raise exception 'fixture missing: need an active technician and admin';
    end if;

    select count(*) into n from overhead_items;
    res := res || format('overhead lines are seeded|true|%s', (n >= 34)::text);

    -- ---------------------------------------------------------------- admin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id::text, 'role', 'authenticated')::text, true);
    insert into overhead_items (category, name, annual_amount) values ('Gate', 'gate-0142', 1234.5) returning id into item_id;
    select annual_amount::text into v from overhead_items where id = item_id;
    res := res || format('admin adds an overhead line|1234.50|%s', coalesce(v, '(none)'));
    update overhead_items set active = false where id = item_id;
    get diagnostics n = row_count;
    res := res || format('admin archives a line|1|%s', n);
    update cost_settings set default_billable_ratio = 70 where id;
    get diagnostics n = row_count;
    res := res || format('admin changes cost settings|1|%s', n);
    insert into cost_rate_snapshots (overhead_total, productive_hours, overhead_rate) values (1, 1, 1);
    get diagnostics n = row_count;
    res := res || format('admin records a snapshot|1|%s', n);
    begin
      insert into overhead_items (category, name, annual_amount) values ('Gate', 'negative', -1);
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('a negative amount|REFUSED|%s', outcome);
    begin
      update staff_cost_profiles set pay_basis = 'weekly' where staff_id = (select staff_id from staff_cost_profiles limit 1);
      outcome := case when found then 'ALLOWED' else 'NO ROW' end;
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('an unknown pay basis|%s|%s',
      case when exists (select 1 from staff_cost_profiles) then 'REFUSED' else 'NO ROW' end, outcome);

    -- ---------------------------------------------------------------- office (no wages, no overhead)
    if office is not null then
      perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);
      select count(*) into n from overhead_items;
      res := res || format('office reads overhead lines|0|%s', n);
      select count(*) into n from cost_settings;
      res := res || format('office reads cost settings|0|%s', n);
      select count(*) into n from cost_rate_snapshots;
      res := res || format('office reads snapshots|0|%s', n);
      begin
        insert into overhead_items (category, name) values ('Gate', 'office-0142');
        outcome := 'ALLOWED';
      exception when insufficient_privilege then outcome := 'REFUSED';
      end;
      res := res || format('office adds a line|REFUSED|%s', outcome);
    end if;

    -- ---------------------------------------------------------------- technician
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    select count(*) into n from overhead_items;
    res := res || format('technician reads overhead lines|0|%s', n);
    select count(*) into n from cost_settings;
    res := res || format('technician reads cost settings|0|%s', n);
    update overhead_items set annual_amount = 0 where id = item_id;
    get diagnostics n = row_count;
    res := res || format('technician changes a line|0|%s', n);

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
    raise exception E'0142 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0142 PASSED' as result;
