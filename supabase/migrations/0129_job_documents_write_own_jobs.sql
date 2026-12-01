-- ============================================================================
-- job-documents bucket: writes only on jobs you can manage.
--
-- STATUS: DRAFT — not applied. Apply (SQL editor, one paste), then run
-- supabase/tests/0129_job_documents_write_own_jobs_test.sql and trust only
-- "0129 PASSED".
--
-- THE HOLE (found 1 Dec 2026, while adding phone camera-report uploads)
-- 0047's permissive INSERT and UPDATE policies on storage.objects for the
-- job-documents bucket only say "not a money document, or office/admin". They
-- never look at the job. So ANY signed-in user — a technician holding the anon
-- key — could put a file into any job's folder (`<jobId>/...`) at a non-money
-- path. UPDATE was already narrowed by 0074's RESTRICTIVE "replace only on
-- jobs you can manage"; INSERT had nothing. The app itself never did this
-- (upload-url / complete pick and re-check the path server-side), but the
-- bucket allowed it.
--
-- WHAT
--   insert / update (permissive, TO authenticated), each ONE policy with the
--   whole condition inside (0047's rule — permissive policies OR together):
--     office/admin                                    anywhere (as today), or
--     not a money document (storage_object_is_money_document, as today)
--     AND the first path segment is a job the caller can manage
--         (user_can_manage_job — any current assignee, 0059).
--   The first segment is passed as TEXT: user_can_manage_job(text) compares
--   job_assignments.job_id::text to it, so a non-uuid segment ("abc", "", a
--   key with no folder → null) simply matches nothing instead of raising on a
--   ::uuid cast. That is the guard.
--   storage.foldername(name)[1] (not split_part) so a bare `<jobId>` key with
--   no file part is refused.
--
-- WHAT IT DOES NOT TOUCH
--   Every RESTRICTIVE policy (0074's per-job update/delete, 0110's limited
--   accounts), the job-documents SELECT and DELETE policies, and every policy
--   on any other bucket — asserted unchanged, byte for byte.
--
-- Dropped by ENUMERATION (permissive, INSERT or UPDATE, naming job-documents),
-- never by name (§4 "Committed is not applied"). Idempotent: a re-run drops and
-- re-creates its own two policies. One DO block, no temp tables (they don't
-- survive between statements in the SQL editor — 0066/0117). Ends with a
-- select so a rolled-back paste shows an error, not a quiet notice.
--
-- App paths checked against it (1 Dec 2026): web Documents tab upload
-- (job-documents.tsx, browser, `<job>/<ts>_<name>`), web day-works signature
-- (job-day-works.tsx), documents upload-url / complete and hire-entry /
-- cartage-load signature routes (requireOnJob → caller is on the job, same
-- job_assignments rule), office-only routes (documents POST, PO invoice, Gmail
-- invoices: office/admin), the phone outbox's expense receipts
-- (`<job>/expense-<id>`, office/admin, already money-only), and cartage
-- dockets / supplier-invoice copies (service role, RLS bypassed).
-- ============================================================================

do $$
declare
  pol record;
  before_other text[];
  after_other text[];
  bad text;
  n int;
begin
  -- Everything on storage.objects EXCEPT what this migration replaces.
  select coalesce(array_agg(x order by x), '{}') into before_other from (
    select polname::text || '|' || polpermissive::text || '|' || polcmd::text || '|' ||
           polroles::text || '|' ||
           coalesce(pg_get_expr(polqual, polrelid), '') || '|' ||
           coalesce(pg_get_expr(polwithcheck, polrelid), '') as x
      from pg_policy
     where polrelid = 'storage.objects'::regclass
       and not (polpermissive and polcmd in ('a', 'w')
                and position('job-documents' in
                      coalesce(pg_get_expr(polqual, polrelid), '')
                   || coalesce(pg_get_expr(polwithcheck, polrelid), '')) > 0)) s;

  for pol in
    select polname
      from pg_policy
     where polrelid = 'storage.objects'::regclass
       and polpermissive and polcmd in ('a', 'w')
       and position('job-documents' in
             coalesce(pg_get_expr(polqual, polrelid), '')
          || coalesce(pg_get_expr(polwithcheck, polrelid), '')) > 0
  loop
    execute format('drop policy %I on storage.objects', pol.polname);
  end loop;

  execute $q$create policy "job documents insert: office/admin, or own-job crew non-money"
    on storage.objects for insert to authenticated
    with check (
      bucket_id = 'job-documents'
      and (
        (select is_office_or_admin(auth.uid()))
        or (not storage_object_is_money_document(name)
            and user_can_manage_job((storage.foldername(name))[1]))
      )
    )$q$;

  execute $q$create policy "job documents update: office/admin, or own-job crew non-money"
    on storage.objects for update to authenticated
    using (
      bucket_id = 'job-documents'
      and (
        (select is_office_or_admin(auth.uid()))
        or (not storage_object_is_money_document(name)
            and user_can_manage_job((storage.foldername(name))[1]))
      )
    )
    with check (
      bucket_id = 'job-documents'
      and (
        (select is_office_or_admin(auth.uid()))
        or (not storage_object_is_money_document(name)
            and user_can_manage_job((storage.foldername(name))[1]))
      )
    )$q$;

  -- ---------------------------------------------------------------- checks
  select coalesce(array_agg(x order by x), '{}') into after_other from (
    select polname::text || '|' || polpermissive::text || '|' || polcmd::text || '|' ||
           polroles::text || '|' ||
           coalesce(pg_get_expr(polqual, polrelid), '') || '|' ||
           coalesce(pg_get_expr(polwithcheck, polrelid), '') as x
      from pg_policy
     where polrelid = 'storage.objects'::regclass
       and polname not in ('job documents insert: office/admin, or own-job crew non-money',
                           'job documents update: office/admin, or own-job crew non-money')) s;
  if after_other is distinct from before_other then
    raise exception '0129: a storage.objects policy outside the job-documents insert/update ones changed (restrictive policies must not move)';
  end if;

  -- Exactly our two permissive write policies name the bucket; no FOR ALL.
  select count(*), string_agg(polname, ', ') into n, bad
    from pg_policy
   where polrelid = 'storage.objects'::regclass
     and polpermissive and polcmd in ('a', 'w', '*')
     and position('job-documents' in
           coalesce(pg_get_expr(polqual, polrelid), '')
        || coalesce(pg_get_expr(polwithcheck, polrelid), '')) > 0;
  if n <> 2 then
    raise exception '0129: expected 2 permissive job-documents write policies, found % (%)', n, bad;
  end if;

  select string_agg(polname, ', ') into bad
    from pg_policy
   where polrelid = 'storage.objects'::regclass
     and polname in ('job documents insert: office/admin, or own-job crew non-money',
                     'job documents update: office/admin, or own-job crew non-money')
     and (not polpermissive
          or polroles <> array['authenticated'::regrole::oid]
          or position('user_can_manage_job' in coalesce(pg_get_expr(polwithcheck, polrelid), '')) = 0
          or position('storage_object_is_money_document' in coalesce(pg_get_expr(polwithcheck, polrelid), '')) = 0
          or position('is_office_or_admin' in coalesce(pg_get_expr(polwithcheck, polrelid), '')) = 0
          or (polcmd = 'w' and position('user_can_manage_job' in coalesce(pg_get_expr(polqual, polrelid), '')) = 0));
  if bad is not null then
    raise exception '0129: job-documents write policies not in the intended shape: %', bad;
  end if;

  -- Another permissive write policy with no bucket test at all would OR in and
  -- let anyone write anywhere, this bucket included.
  select string_agg(polname, ', ') into bad
    from pg_policy
   where polrelid = 'storage.objects'::regclass
     and polpermissive and polcmd in ('a', 'w', '*')
     and position('bucket_id' in
           coalesce(pg_get_expr(polqual, polrelid), '')
        || coalesce(pg_get_expr(polwithcheck, polrelid), '')) = 0;
  if bad is not null then
    raise exception '0129: permissive storage write policies with no bucket test: %', bad;
  end if;

  if (select count(*) from pg_policy
       where polrelid = 'storage.objects'::regclass and not polpermissive
         and polname in ('limited accounts: job files of own jobs only',
                         'job documents: delete only on jobs you can manage',
                         'job documents: replace only on jobs you can manage')) <> 3 then
    raise exception '0129: a 0074/0110 restrictive storage policy is missing';
  end if;
end $$;

select '0129 applied' as result;
