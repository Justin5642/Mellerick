-- ============================================================================
-- GATE TEST for 0129 — staff licences.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0129_staff_licences_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0129.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Reads and writes
-- run as a real technician, a real admin and (when there is one) a real
-- office user, under the `authenticated` role, as the app does. Trust only the
-- final "0129 PASSED" row: any failure raises, the editor shows a red error,
-- and nothing is kept (the deactivation / limited-access checks are undone too).
--
-- Needs an active technician and an active admin. Office checks are skipped
-- when there is no active office user.
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  adm uuid;
  office uuid;
  admin_lic uuid := gen_random_uuid();
  tech_lic uuid := gen_random_uuid();
  office_lic uuid := gen_random_uuid();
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
    select id into adm from profiles
     where role = 'admin' and coalesce(is_active, true) and not coalesce(limited_access, false) limit 1;
    select id into office from profiles
     where role = 'office' and coalesce(is_active, true) and not coalesce(limited_access, false) limit 1;
    if tech is null or adm is null then
      raise exception 'fixture missing: need an active technician and an active admin';
    end if;

    -- ------------------------------------------------------------ fixtures
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    insert into staff_licences (id, staff_id, licence_type, licence_number, expiry_date, photo_path)
    values (admin_lic, adm, 'white_card', 'WC-GATE', null, adm::text || '/' || admin_lic::text || '/1.jpg');
    insert into storage.objects (bucket_id, name) values ('staff-licences', adm::text || '/' || admin_lic::text || '/1.jpg');

    res := res || format('anon may read licences|false|%s', has_table_privilege('anon', 'public.staff_licences', 'select'));
    res := res || format('anon may add licences|false|%s', has_table_privilege('anon', 'public.staff_licences', 'insert'));
    res := res || format('anon may read departures|false|%s', has_table_privilege('anon', 'public.staff_departures', 'select'));
    res := res || format('licences in a publication|false|%s',
      exists (select 1 from pg_publication_tables where tablename in ('staff_licences', 'staff_departures')));
    res := res || format('the photo bucket is public|false|%s',
      coalesce((select public from storage.buckets where id = 'staff-licences'), true));

    -- ------------------------------------------------------------ technician
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);

    select count(*) into n from staff_licences where id = admin_lic;
    res := res || format('technician reads the admin''s licence|0|%s', n);

    -- staff_id = the admin and a verified mark: both are overridden
    insert into staff_licences (id, staff_id, licence_type, licence_number, expiry_date, verified_by, verified_at, reminder_days_sent)
    values (tech_lic, adm, 'plumbing_licence', 'PL-1', current_date + 200, adm, now(), 7);
    select staff_id into who from staff_licences where id = tech_lic;
    res := res || format('technician''s insert is filed as their own|%s|%s', tech, who);
    select count(*) into n from staff_licences where id = tech_lic and verified_at is null and verified_by is null;
    res := res || format('technician can''t mark their own licence checked|1|%s', n);
    select count(*) into n from staff_licences where id = tech_lic and reminder_days_sent is null;
    res := res || format('technician can''t set the reminder state|1|%s', n);
    select created_by into who from staff_licences where id = tech_lic;
    res := res || format('created_by is the technician|%s|%s', tech, who);

    begin
      update staff_licences set licence_number = 'hijacked' where id = admin_lic;
      get diagnostics n = row_count;
      outcome := case when n = 0 then 'BLOCKED' else 'ALLOWED' end;
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician changes the admin''s licence|BLOCKED|%s', outcome);

    begin
      delete from staff_licences where id = admin_lic;
      get diagnostics n = row_count;
      outcome := case when n = 0 then 'BLOCKED' else 'ALLOWED' end;
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician deletes the admin''s licence|BLOCKED|%s', outcome);

    begin
      insert into staff_licences (staff_id, licence_type, photo_path)
      values (tech, 'drivers_licence', tech::text || '/x/1.jpg');
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('a photo on a driver''s licence|REFUSED|%s', outcome);

    begin
      insert into staff_licences (staff_id, licence_type, photo_path)
      values (tech, 'white_card', adm::text || '/x/1.jpg');
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('a photo path in someone else''s folder|REFUSED|%s', outcome);

    begin
      insert into staff_licences (staff_id, licence_type) values (tech, 'other');
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('"other" with no name|REFUSED|%s', outcome);

    begin
      insert into staff_licences (staff_id, licence_type) values (tech, 'scuba');
      outcome := 'ALLOWED';
    exception when check_violation then outcome := 'REFUSED';
    end;
    res := res || format('an unknown licence type|REFUSED|%s', outcome);

    -- storage: own folder yes, someone else's no
    begin
      insert into storage.objects (bucket_id, name) values ('staff-licences', tech::text || '/' || tech_lic::text || '/1.jpg');
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician uploads into their own folder|ALLOWED|%s', outcome);
    begin
      insert into storage.objects (bucket_id, name) values ('staff-licences', adm::text || '/' || tech_lic::text || '/2.jpg');
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician uploads into the admin''s folder|BLOCKED|%s', outcome);
    select count(*) into n from storage.objects where bucket_id = 'staff-licences' and name like adm::text || '/%';
    res := res || format('technician reads the admin''s licence photo|0|%s', n);
    begin
      -- Supabase refuses every direct SQL DELETE on storage.objects
      -- (storage.protect_delete), so the bucket's FOR ALL policy is probed with
      -- an UPDATE of the same rows: the same USING clause decides both.
      update storage.objects set metadata = '{"probe":true}'::jsonb
        where bucket_id = 'staff-licences' and name like adm::text || '/%';
      get diagnostics n = row_count;
      outcome := case when n = 0 then 'BLOCKED' else 'ALLOWED' end;
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('technician changes the admin''s licence photo|BLOCKED|%s', outcome);

    update staff_licences set photo_path = tech::text || '/' || tech_lic::text || '/1.jpg' where id = tech_lic;
    select count(*) into n from staff_licences where id = tech_lic and photo_path is not null;
    res := res || format('technician sets their own photo|1|%s', n);

    -- ------------------------------------------------------------ admin
    perform set_config('request.jwt.claims', json_build_object('sub', adm::text, 'role', 'authenticated')::text, true);

    select count(*) into n from staff_licences where id = tech_lic;
    res := res || format('admin reads the technician''s licence|1|%s', n);
    select count(*) into n from storage.objects where bucket_id = 'staff-licences' and name like tech::text || '/%';
    res := res || format('admin reads the technician''s photo|1|%s', n);

    update staff_licences set verified_at = now(), verified_by = tech where id = tech_lic;
    select verified_by into who from staff_licences where id = tech_lic;
    res := res || format('admin marks it checked (as themselves)|%s|%s', adm, who);

    update staff_licences set staff_id = adm where id = tech_lic;
    select staff_id into who from staff_licences where id = tech_lic;
    res := res || format('a licence can''t be moved to another person|%s|%s', tech, who);

    insert into staff_licences (staff_id, licence_type, licence_number) values (tech, 'first_aid', 'FA-ADMIN')
    returning staff_id into who;
    res := res || format('admin adds a licence for the technician|%s|%s', tech, who);

    -- the service role records a reminder; the technician's edits follow
    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    update staff_licences set reminder_days_sent = 60, reminder_expiry = expiry_date where id = tech_lic;
    perform set_config('role', 'authenticated', true);

    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    update staff_licences set classes = array['Backflow'] where id = tech_lic;
    select count(*) into n from staff_licences where id = tech_lic and verified_at is not null and reminder_days_sent = 60;
    res := res || format('changing classes keeps the check and the reminder|1|%s', n);
    update staff_licences set expiry_date = current_date + 900 where id = tech_lic;
    select count(*) into n from staff_licences where id = tech_lic and verified_at is null and reminder_days_sent is null;
    res := res || format('the technician''s new expiry clears the check and the reminder|1|%s', n);

    update storage.objects set metadata = '{"probe":true}'::jsonb
      where bucket_id = 'staff-licences' and name like tech::text || '/%';
    get diagnostics n = row_count;
    res := res || format('technician changes their own photo|1|%s', n);

    -- ------------------------------------------------------------ office
    if office is not null then
      perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);
      select count(*) into n from staff_licences where staff_id <> office;
      res := res || format('office reads other people''s licences|0|%s', n);
      select count(*) into n from storage.objects where bucket_id = 'staff-licences' and name not like office::text || '/%';
      res := res || format('office reads other people''s photos|0|%s', n);
      insert into staff_licences (id, staff_id, licence_type) values (office_lic, office, 'cpr');
      select count(*) into n from staff_licences where id = office_lic;
      res := res || format('office keeps their own licence|1|%s', n);
      begin
        update staff_licences set verified_at = now() where id = office_lic;
        select count(*) into n from staff_licences where id = office_lic and verified_at is not null;
        outcome := case when n = 0 then 'BLOCKED' else 'ALLOWED' end;
      exception when others then outcome := 'BLOCKED';
      end;
      res := res || format('office marks a licence checked|BLOCKED|%s', outcome);
    end if;

    -- ------------------------------------------------------------ leavers and limited accounts
    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    update profiles set is_active = false where id = tech;
    select count(*) into n from staff_departures where staff_id = tech;
    res := res || format('deactivating stamps a departure|1|%s', n);

    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    select count(*) into n from staff_licences where staff_id = tech;
    res := res || format('a deactivated technician reads their licences|0|%s', n);
    begin
      insert into staff_licences (staff_id, licence_type) values (tech, 'cpr');
      outcome := 'ALLOWED';
    exception when others then outcome := 'BLOCKED';
    end;
    res := res || format('a deactivated technician adds a licence|BLOCKED|%s', outcome);
    select count(*) into n from staff_departures;
    res := res || format('a technician reads departures|0|%s', n);

    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    update profiles set is_active = true where id = tech;
    select count(*) into n from staff_departures where staff_id = tech;
    res := res || format('reactivating removes the departure|0|%s', n);
    update profiles set limited_access = true where id = tech;

    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    select count(*) into n from staff_licences where staff_id = tech;
    res := res || format('a limited-access account reads its licences|0|%s', n);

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
    raise exception E'0129 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
  raise notice '0129 gate: % scenarios passed', array_length(res, 1);
end;
$$;

select '0129 PASSED' as result;
