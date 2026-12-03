-- ============================================================================
-- GATE TEST for 0134 — the Site Docs folder for documents and photos.
--
--   Paste the whole file into the Supabase SQL editor AFTER 0134.
--   Trust only a final "0134 PASSED" row; anything else is a failure.
--
-- ONE DO BLOCK, SELF-UNDOING (pattern: 0116_folders_test.sql). The fixture
-- lives in an inner block that ends by raising a private SQLSTATE, which
-- rolls it back; the results survive in local variables.
--
-- Needs an active technician and an active office/admin profile.
-- ============================================================================

do $$
declare
  tech uuid;
  off  uuid;
  cid  uuid;
  jid  uuid;
  doc_open uuid;
  photo_own uuid;
  failures text := '';
  ran boolean := false;
  bad_doc_refused int := 0;
  bad_photo_refused int := 0;
  doc_ok int := 0;
  photo_ok int := 0;
  k text;
  tech_doc_folder text;
  tech_photo_folder text;
  tech_office_doc_ok boolean := false;
begin
  select id into tech from profiles where role = 'technician' and coalesce(is_active, true) order by full_name limit 1;
  select id into off  from profiles where role in ('office', 'admin') and coalesce(is_active, true) order by role desc, full_name limit 1;
  if tech is null or off is null then
    raise exception '0134 gate FAILED: needs an active technician and an active office/admin profile';
  end if;

  begin
    insert into customers (name) values ('0134 GATE customer') returning id into cid;
    insert into jobs (title, customer_id, status, assigned_to)
    values ('0134 GATE job', cid, 'pending', tech) returning id into jid;
    insert into job_documents (job_id, storage_path, file_name) values (jid, jid || '/0134-open.pdf', '0134-open.pdf') returning id into doc_open;
    insert into job_photos (job_id, storage_path, photo_type) values (jid, jid || '/0134-own.jpg', 'before') returning id into photo_own;

    -- Unknown keys still refused ----------------------------------------------------
    foreach k in array array['Site Docs', 'site_documents', 'invoices', 'drainage'] loop
      begin
        update job_documents set folder = k where id = doc_open;
      exception when check_violation then bad_doc_refused := bad_doc_refused + 1;
      end;
      begin
        update job_photos set folder = k where id = photo_own;
      exception when check_violation then bad_photo_refused := bad_photo_refused + 1;
      end;
    end loop;

    -- Every key accepted, Site Docs included ---------------------------------
    foreach k in array array['plans', 'site_docs', 'drains', 'soil_rock', 'r1', 'r2', 'rough_in', 'fit_off', 'camera_inspections', 'repairs'] loop
      begin
        update job_documents set folder = k where id = doc_open;
        doc_ok := doc_ok + 1;
      exception when check_violation then null;
      end;
      begin
        update job_photos set folder = k where id = photo_own;
        photo_ok := photo_ok + 1;
      exception when check_violation then null;
      end;
    end loop;

    -- The job's technician files straight into Site Docs -----------------------
    perform set_config('request.jwt.claims', json_build_object('sub', tech, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    insert into job_documents (job_id, uploaded_by, storage_path, file_name, folder)
    values (jid, tech, jid || '/0134-site.pdf', '0134-site.pdf', 'site_docs')
    returning folder into tech_doc_folder;
    insert into job_photos (job_id, uploaded_by, storage_path, photo_type, folder)
    values (jid, tech, jid || '/0134-site.jpg', 'general', 'site_docs')
    returning folder into tech_photo_folder;
    -- …but still never an office-only document (0065).
    begin
      insert into job_documents (job_id, uploaded_by, storage_path, file_name, folder, office_only)
      values (jid, tech, jid || '/0134-office.pdf', '0134-office.pdf', 'plans', true);
      tech_office_doc_ok := true;
    exception when insufficient_privilege then null;
    end;
    execute 'reset role';

    ran := true;
    raise exception using errcode = 'ZK134', message = '0134 undo';
  exception
    when sqlstate 'ZK134' then null;
    when others then
      failures := failures || 'scenario run failed: ' || sqlerrm || '; ';
  end;

  if ran then
    if bad_doc_refused <> 4 then failures := failures || 'documents accepted ' || (4 - bad_doc_refused) || ' unknown folder(s); '; end if;
    if bad_photo_refused <> 4 then failures := failures || 'photos accepted ' || (4 - bad_photo_refused) || ' unknown folder(s); '; end if;
    if doc_ok <> 10 then failures := failures || 'documents refused ' || (10 - doc_ok) || ' folder(s); '; end if;
    if photo_ok <> 10 then failures := failures || 'photos refused ' || (10 - photo_ok) || ' folder(s); '; end if;
    if tech_doc_folder is distinct from 'site_docs' then failures := failures || 'the job''s technician could not file a document in Site Docs; '; end if;
    if tech_photo_folder is distinct from 'site_docs' then failures := failures || 'the job''s technician could not file a photo in Site Docs; '; end if;
    if tech_office_doc_ok then failures := failures || 'a technician added an office-only document (0065 broken); '; end if;
  end if;

  if failures <> '' then raise exception '0134 gate FAILED: %', failures; end if;
end $$;
select '0134 PASSED' as result;
