-- ============================================================================
-- GATE TEST for 0128 — job templates.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0128_job_templates_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0128.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Reads and writes
-- run as a real technician, then a real office/admin user, under the
-- `authenticated` role, as the app does. Trust only the final "0128 PASSED"
-- row: any failure raises, the editor shows a red error, and nothing is kept.
--
-- Needs an active technician and an active office/admin profile.
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  office uuid;
  cc uuid := gen_random_uuid();
  tpl uuid := gen_random_uuid();
  saved uuid;
  n int;
  v text;
  who uuid;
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
    insert into cost_centres (id, name, sort_order) values (cc, 'Gate 0128 centre ' || cc::text, 999);
    insert into job_templates (id, name, job_type) values (tpl, 'Gate 0128 seeded ' || tpl::text, 'project');
    insert into job_template_lines (template_id, cost_centre_id, allocated_hours, allocated_amount) values (tpl, cc, 16, 4200);

    res := res || format('anon may read templates|false|%s', has_table_privilege('anon', 'public.job_templates', 'select'));
    res := res || format('anon may read template lines|false|%s', has_table_privilege('anon', 'public.job_template_lines', 'select'));
    res := res || format('anon may save a template|false|%s', has_function_privilege('anon', 'public.save_job_template(jsonb, jsonb)', 'execute'));
    res := res || format('templates in a publication|false|%s',
      exists (select 1 from pg_publication_tables where tablename in ('job_templates', 'job_template_lines')));

    -- ---------------------------------------------------------------- technician
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);

    select count(*) into n from job_templates where id = tpl;
    res := res || format('technician reads a template|0|%s', n);
    select count(*) into n from job_template_lines where template_id = tpl;
    res := res || format('technician reads template lines (money)|0|%s', n);

    begin
      insert into job_templates (name) values ('Gate 0128 tech');
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician adds a template|BLOCKED|%s', outcome);

    begin
      perform save_job_template(jsonb_build_object('name', 'Gate 0128 tech rpc'), '[]'::jsonb);
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician saves through the function|BLOCKED|%s', outcome);

    begin
      update job_templates set name = 'hijacked' where id = tpl;
      get diagnostics n = row_count;
      outcome := case when n = 0 then 'BLOCKED' else 'ALLOWED' end;
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician renames a template|BLOCKED|%s', outcome);

    begin
      delete from job_template_lines where template_id = tpl;
      get diagnostics n = row_count;
      outcome := case when n = 0 then 'BLOCKED' else 'ALLOWED' end;
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician deletes template lines|BLOCKED|%s', outcome);

    -- ---------------------------------------------------------------- office/admin
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);

    select count(*) into n from job_template_lines where template_id = tpl;
    res := res || format('office reads template lines|1|%s', n);

    saved := save_job_template(
      jsonb_build_object('name', '  Gate 0128 Luxton  ', 'job_type', 'project', 'priority', 'normal',
                         'title_pattern', '{site} — Sewer & Stormwater', 'created_by', tech::text),
      jsonb_build_array(
        jsonb_build_object('cost_centre_id', cc::text, 'stage', 'Sewer', 'allocated_hours', 16, 'allocated_amount', 5000),
        jsonb_build_object('cost_centre_id', cc::text, 'allocated_hours', '4')));
    select name, created_by into v, who from job_templates where id = saved;
    res := res || format('office saves a template (name trimmed)|Gate 0128 Luxton|%s', v);
    res := res || format('created_by is the caller|%s|%s', office, who);
    select count(*) into n from job_template_lines where template_id = saved;
    res := res || format('its two lines are saved|2|%s', n);
    select string_agg(coalesce(stage, '-') || ':' || allocated_hours::text, ',' order by sort_order) into v
      from job_template_lines where template_id = saved;
    res := res || format('lines in order|Sewer:16.00,-:4.00|%s', v);

    perform save_job_template(
      jsonb_build_object('id', saved::text, 'name', 'Gate 0128 Luxton', 'job_type', 'project'),
      jsonb_build_array(jsonb_build_object('cost_centre_id', cc::text, 'allocated_hours', 8)));
    select count(*) into n from job_template_lines where template_id = saved;
    res := res || format('saving again replaces the lines|1|%s', n);
    select count(*) into n from job_templates where id = saved;
    res := res || format('saving again keeps one template|1|%s', n);

    begin
      perform save_job_template(jsonb_build_object('name', 'gate 0128 luxton'), '[]'::jsonb);
      outcome := 'ALLOWED';
    exception when unique_violation then outcome := 'REFUSED';
    end;
    res := res || format('a second template with the same name|REFUSED|%s', outcome);

    begin
      perform save_job_template(jsonb_build_object('name', 'Gate 0128 bad type', 'job_type', 'party'), '[]'::jsonb);
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('an unknown job type|REFUSED|%s', outcome);

    begin
      perform save_job_template(jsonb_build_object('name', 'Gate 0128 neg'),
        jsonb_build_array(jsonb_build_object('cost_centre_id', cc::text, 'allocated_hours', -1)));
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('negative hours|REFUSED|%s', outcome);

    begin
      perform save_job_template(jsonb_build_object('name', '   '), '[]'::jsonb);
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('a blank name|REFUSED|%s', outcome);

    delete from job_templates where id = saved;
    select count(*) into n from job_template_lines where template_id = saved;
    res := res || format('deleting a template deletes its lines|0|%s', n);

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
    raise exception E'0128 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0128 PASSED' as result;
