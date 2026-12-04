-- ============================================================================
-- GATE TEST for 0137 — licence PDFs and certificates.
--
-- Paste the whole file into the Supabase SQL editor AFTER 0137. One DO block,
-- self-undoing (see the 0073 test's header): runs as a real technician under
-- the `authenticated` role, as the app does. Trust only the final
-- "0137 PASSED" row. Needs an active technician.
-- ============================================================================

do $$
declare
  tech uuid;
  lic uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  n int;
  failures text := '';
begin
  begin
    select id into tech from profiles
     where role = 'technician' and coalesce(is_active, true) and not coalesce(limited_access, false) limit 1;
    if tech is null then raise exception 'fixture missing: need an active technician'; end if;

    if not coalesce((select allowed_mime_types @> array['application/pdf'] from storage.buckets where id = 'staff-licences'), false) then
      failures := failures || E'\n- the bucket does not take PDFs';
    end if;
    if coalesce((select public from storage.buckets where id = 'staff-licences'), true) then
      failures := failures || E'\n- the bucket is public';
    end if;

    perform set_config('request.jwt.claims', json_build_object('sub', tech, 'role', 'authenticated')::text, true);
    set local role authenticated;

    -- A technician files their own certificate with an issue date, issuer and units.
    insert into staff_licences (id, staff_id, licence_type, classes, licence_number, issued_on, issuer, photo_path)
    values (lic, tech, 'confined_space', array['RIIWHS202E Enter and control access to confined spaces'],
            'SOA-123', date '2025-03-03', 'ISN24 Training', tech::text || '/' || lic::text || '/1.pdf');
    select count(*) into n from staff_licences
     where id = lic and issued_on = date '2025-03-03' and issuer = 'ISN24 Training' and photo_path like '%.pdf';
    if n <> 1 then failures := failures || E'\n- own certificate with issue date / issuer / PDF not saved'; end if;

    update staff_licences set issuer = 'Changed RTO', issued_on = date '2025-04-01' where id = lic;
    select count(*) into n from staff_licences where id = lic and issuer = 'Changed RTO';
    if n <> 1 then failures := failures || E'\n- own certificate issuer not editable'; end if;

    begin
      update staff_licences set issuer = repeat('x', 201) where id = lic;
      failures := failures || E'\n- a 201-character issuer was accepted';
    exception when check_violation then null;
    end;

    -- Someone else's licence is still out of reach.
    reset role;
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    insert into staff_licences (id, staff_id, licence_type, issuer)
    select other, p.id, 'first_aid', 'Other RTO' from profiles p where p.id <> tech limit 1;
    perform set_config('request.jwt.claims', json_build_object('sub', tech, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from staff_licences where id = other;
    if n <> 0 then failures := failures || E'\n- a technician reads someone else''s licence'; end if;
    update staff_licences set issuer = 'hijack' where id = other;
    reset role;
    select count(*) into n from staff_licences where id = other and issuer = 'hijack';
    if n <> 0 then failures := failures || E'\n- a technician changed someone else''s licence'; end if;

    raise exception 'undo';
  exception when others then
    if sqlerrm <> 'undo' then raise; end if;
  end;

  if failures <> '' then raise exception '0137 FAILED:%', failures; end if;
end;
$$;

select '0137 PASSED' as result;
