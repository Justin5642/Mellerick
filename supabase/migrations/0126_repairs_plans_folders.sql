-- ============================================================================
-- Two more job folders, for documents AND photos: Plans and Repairs.
--
-- STATUS: applied 2026-12-02 (gate test passed). Was: Paste this file into the Supabase SQL editor,
-- then supabase/tests/0126_repairs_plans_folders_test.sql, and trust only its
-- final "0126 PASSED" row. Then change this line to applied, add the ledger row
--   insert into supabase_migrations.schema_migrations (version,name)
--   values ('0126','repairs_plans_folders') on conflict do nothing;
-- No PowerSync redeploy: tech_job_photos already lists `folder` (0116); only
-- the allowed values change. No new grants: the column exists (0114/0116).
--
-- Safe to merge the app before this is applied: a document or photo filed in
-- Plans or Repairs that 0116's check refuses is saved under Other instead —
-- the web's uploads and the documents routes retry without the folder
-- (isFolderNotSwitchedOn, lib/document-folders.ts), and the phone's outbox
-- drops job_photos.folder when the folder check refuses it
-- (mobile/lib/data/optionalColumns.ts). A move into them answers "folders
-- aren't switched on yet".
--
-- WHY (Justin, 1 Dec 2026): "We need a Repairs folder so we can have before
-- and after photos of repairs logged against the job", and "a Plans folder so
-- we can have all the plans and everything for that site accessible from
-- within the app". The Documents tab also lists the Plans of the OTHER jobs at
-- the same site (read as the caller, office-only documents left out).
--
-- Keys (0116's plus two):
--   plans | drains | soil_rock | r1 | r2 | rough_in | fit_off |
--   camera_inspections | repairs            (NULL = Other)
--
-- WHO MAY SET IT: unchanged (0065/0074/0117 for documents, 0074 for photos).
-- Each check is dropped BY DEFINITION (enumerated from pg_constraint, never a
-- guessed name), re-added with the full list, and the end state asserted.
-- Idempotent; no temp tables (SQL editor).
-- ============================================================================

do $$
declare
  t text;
  c record;
begin
  foreach t in array array['job_documents', 'job_photos'] loop
    for c in
      select conname from pg_constraint
       where conrelid = ('public.' || t)::regclass and contype = 'c'
         and pg_get_constraintdef(oid) ilike '%folder%'
    loop
      execute format('alter table public.%I drop constraint %I', t, c.conname);
    end loop;
  end loop;
end $$;

alter table job_documents
  add constraint job_documents_folder_check
  check (folder is null or folder in ('plans', 'drains', 'soil_rock', 'r1', 'r2', 'rough_in', 'fit_off', 'camera_inspections', 'repairs'));

alter table job_photos
  add constraint job_photos_folder_check
  check (folder is null or folder in ('plans', 'drains', 'soil_rock', 'r1', 'r2', 'rough_in', 'fit_off', 'camera_inspections', 'repairs'));

comment on column job_documents.folder is
  'Folder: plans | drains | soil_rock | r1 | r2 | rough_in | fit_off | camera_inspections | repairs; NULL = Other. 0114, keys 0116, 0126.';
comment on column job_photos.folder is
  'Folder: plans | drains | soil_rock | r1 | r2 | rough_in | fit_off | camera_inspections | repairs; NULL = Other. 0116, 0126.';

-- ---------------------------------------------------------------------------
-- End state, asserted (a paste that silently did nothing must fail loudly).
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  n int;
  def text;
  k text;
begin
  foreach t in array array['job_documents', 'job_photos'] loop
    select count(*) into n from pg_constraint
     where conrelid = ('public.' || t)::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%folder%';
    if n <> 1 then
      raise exception '0126: % has % folder checks, expected exactly 1', t, n;
    end if;

    select pg_get_constraintdef(oid) into def from pg_constraint
     where conrelid = ('public.' || t)::regclass and conname = t || '_folder_check';
    if def is null then
      raise exception '0126: %_folder_check is missing', t;
    end if;
    foreach k in array array['plans', 'drains', 'soil_rock', 'r1', 'r2', 'rough_in', 'fit_off', 'camera_inspections', 'repairs'] loop
      if def not like '%''' || k || '''%' then
        raise exception '0126: %_folder_check lacks %: %', t, k, def;
      end if;
    end loop;

    if not has_column_privilege('authenticated', 'public.' || t, 'folder', 'SELECT')
       or not has_column_privilege('authenticated', 'public.' || t, 'folder', 'INSERT')
       or not has_column_privilege('authenticated', 'public.' || t, 'folder', 'UPDATE') then
      raise exception '0126: authenticated cannot read/insert/update %.folder', t;
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

select '0126 applied' as result;
