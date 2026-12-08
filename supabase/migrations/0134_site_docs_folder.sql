-- ============================================================================
-- One more job folder, for documents AND photos: Site Docs.
--
-- STATUS: applied 2026-12-08 (gate test passed). Was: Paste this file into the Supabase SQL editor,
-- then supabase/tests/0134_site_docs_folder_test.sql, and trust only its final
-- "0134 PASSED" row. Then change this line to applied, add the ledger row
--   insert into supabase_migrations.schema_migrations (version,name)
--   values ('0134','site_docs_folder') on conflict do nothing;
-- No PowerSync redeploy: tech_job_photos already lists `folder` (0116); only
-- the allowed values change. No new grants: the column exists (0114/0116).
--
-- Safe to merge the app before this is applied, exactly as 0126 was: a
-- document or photo filed in Site Docs that 0126's check refuses is saved
-- under Other (isFolderNotSwitchedOn, lib/document-folders.ts; the phone's
-- outbox drops job_photos.folder on that refusal), and a move into it answers
-- "folders aren't switched on yet".
--
-- WHY (office, 3 Dec 2026): "Doc folders — add Site Docs, Repairs". Repairs
-- came with 0126. The key is NEW (`site_docs`), not 0114's `site_documents`:
-- 0116 moved every site_documents row to Other, and lib/document-folders.ts
-- still reads that old key as Other, so reusing it would pull those rows back
-- out of Other with no one deciding to.
--
-- Keys (0126's plus one, right after Plans):
--   plans | site_docs | drains | soil_rock | r1 | r2 | rough_in | fit_off |
--   camera_inspections | repairs            (NULL = Other)
--
-- Each check is dropped BY DEFINITION (pg_constraint), re-added with the full
-- list, and the end state asserted. Idempotent; no temp tables (SQL editor).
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
  check (folder is null or folder in ('plans', 'site_docs', 'drains', 'soil_rock', 'r1', 'r2', 'rough_in', 'fit_off', 'camera_inspections', 'repairs'));

alter table job_photos
  add constraint job_photos_folder_check
  check (folder is null or folder in ('plans', 'site_docs', 'drains', 'soil_rock', 'r1', 'r2', 'rough_in', 'fit_off', 'camera_inspections', 'repairs'));

comment on column job_documents.folder is
  'Folder: plans | drains | soil_rock | r1 | r2 | rough_in | fit_off | camera_inspections | repairs; NULL = Other. 0114, keys 0116, 0126, 0134.';
comment on column job_photos.folder is
  'Folder: plans | drains | soil_rock | r1 | r2 | rough_in | fit_off | camera_inspections | repairs; NULL = Other. 0116, 0126, 0134.';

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
      raise exception '0134: % has % folder checks, expected exactly 1', t, n;
    end if;

    select pg_get_constraintdef(oid) into def from pg_constraint
     where conrelid = ('public.' || t)::regclass and conname = t || '_folder_check';
    if def is null then
      raise exception '0134: %_folder_check is missing', t;
    end if;
    foreach k in array array['plans', 'site_docs', 'drains', 'soil_rock', 'r1', 'r2', 'rough_in', 'fit_off', 'camera_inspections', 'repairs'] loop
      if def not like '%''' || k || '''%' then
        raise exception '0134: %_folder_check lacks %: %', t, k, def;
      end if;
    end loop;

    if not has_column_privilege('authenticated', 'public.' || t, 'folder', 'SELECT')
       or not has_column_privilege('authenticated', 'public.' || t, 'folder', 'INSERT')
       or not has_column_privilege('authenticated', 'public.' || t, 'folder', 'UPDATE') then
      raise exception '0134: authenticated cannot read/insert/update %.folder', t;
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

select '0134 applied' as result;
