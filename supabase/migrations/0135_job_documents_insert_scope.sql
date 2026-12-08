-- ============================================================================
-- job-documents uploads: only into jobs you can manage.
--
-- STATUS: applied 2026-12-08 (gate test passed). Was: Paste this file into the Supabase SQL editor,
-- then supabase/tests/0135_job_documents_insert_scope_test.sql, and trust only
-- its final "0135 PASSED" row. Then change this line to applied, add the
-- ledger row
--   insert into supabase_migrations.schema_migrations (version,name)
--   values ('0135','job_documents_insert_scope') on conflict do nothing;
-- No PowerSync redeploy (storage is in no stream). No grants change.
--
-- WHY: 0047 left INSERT into the `job-documents` bucket open to any signed-in
-- user for any non-money path, and 0074 only scoped UPDATE and DELETE to the
-- job. So a technician (or any signed-in account) could put a file under ANY
-- job's folder — or a folder that isn't a job at all — straight through the
-- Storage API with the anon key. The app's own routes choose the path on the
-- server (lib/job-document-upload.ts) and check it again on complete, but the
-- bucket itself didn't. This closes it at the database, the same rule 0074
-- applies to update/delete: the key's first segment must be a job the caller
-- can manage (user_can_manage_job: office/admin, or on the job's crew).
--
-- Who is affected: technicians uploading to a job they are NOT on (refused),
-- and any upload whose key doesn't start with a job id (refused for
-- technicians). Office/admin pass user_can_manage_job for every job, and the
-- service role bypasses RLS, so every server route that writes with it is
-- unchanged. Every client upload path already starts with the job id:
--   {job}/{ts}_{name}                       web Documents tab, documents routes
--   {job}/expense-receipt-…                 web Expenses / PO tab (office)
--   {job}/expense-{id}.jpg                  phone expense receipts (outbox)
--   {job}/variations/…                      web variation attachments
--   {job}/day-works/signature-…             Day Works / truck-load sign-off
-- A signed upload URL (documents/upload-url) is created AS THE CALLER, so this
-- policy is checked when the URL is made; the route already requires the job.
--
-- RESTRICTIVE, so it narrows 0047's permissive insert without touching it,
-- and passes every other bucket untouched. Idempotent; end state asserted;
-- no temp tables (SQL editor).
-- ============================================================================

drop policy if exists "job documents: upload only on jobs you can manage" on storage.objects;
create policy "job documents: upload only on jobs you can manage"
  on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'job-documents' or (select user_can_manage_job(split_part(name, '/', 1))));

do $$
declare
  p record;
  n int;
begin
  select * into p from pg_policy
   where polrelid = 'storage.objects'::regclass
     and polname = 'job documents: upload only on jobs you can manage';
  if not found then
    raise exception 'ASSERTION FAILED: the job-documents upload policy is missing';
  end if;
  if p.polpermissive then
    raise exception 'ASSERTION FAILED: the job-documents upload policy must be RESTRICTIVE';
  end if;
  if p.polcmd <> 'a' then
    raise exception 'ASSERTION FAILED: the job-documents upload policy must be FOR INSERT';
  end if;
  if not (p.polroles @> array[(select oid from pg_roles where rolname = 'authenticated')]) then
    raise exception 'ASSERTION FAILED: the job-documents upload policy must apply to authenticated';
  end if;
  if position('user_can_manage_job' in coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')) = 0
     or position('job-documents' in coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')) = 0 then
    raise exception 'ASSERTION FAILED: the job-documents upload policy must check user_can_manage_job on job-documents';
  end if;

  -- 0074's update/delete scope is still there (all three writes are now job-scoped).
  select count(*) into n from pg_policy
   where polrelid = 'storage.objects'::regclass and not polpermissive
     and polname in ('job documents: delete only on jobs you can manage',
                     'job documents: replace only on jobs you can manage');
  if n <> 2 then
    raise exception 'ASSERTION FAILED: 0074''s job-documents update/delete policies are missing (found %)', n;
  end if;
end;
$$;

select '0135 applied' as result;
