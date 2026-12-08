-- ============================================================================
-- Staff licences: PDFs and certificates (Statements of Attainment).
--
-- STATUS: applied 2026-12-08 (gate test passed). Was: Paste this file into the Supabase SQL editor, then
-- supabase/tests/0137_licence_pdf_certificates_test.sql, and trust only its
-- final "0137 PASSED" row. Then change this line to applied and add the ledger
-- row ('0137','licence_pdf_certificates'). No PowerSync change (licences are in
-- no stream).
--
-- WHY (office, 4 Dec 2026): "change it in the app so a photo or PDF can be
-- uploaded … some are just certificates too, so update to populate this type
-- of info". A Statement of Attainment has no card number or expiry, but it has
-- the date it was issued, who issued it (the training organisation) and the
-- units of competency (kept in the existing `classes` column).
--
-- WHAT THIS CHANGES
--   storage bucket staff-licences   also takes application/pdf (was photos
--                                   only). Its policies (0129) are unchanged.
--   staff_licences.issued_on        date the certificate / card was issued.
--   staff_licences.issuer           who issued it (<= 200), e.g. the RTO.
--   Not money. Who may write is 0129's RLS and guard, unchanged.
--
-- Idempotent. No temp tables. Ends by asserting the end state.
-- ============================================================================

update storage.buckets
   set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
 where id = 'staff-licences';

alter table staff_licences add column if not exists issued_on date;
alter table staff_licences add column if not exists issuer text;

alter table staff_licences drop constraint if exists staff_licences_issuer_len;
alter table staff_licences add constraint staff_licences_issuer_len
  check (issuer is null or char_length(issuer) <= 200);

comment on column staff_licences.issued_on is 'Date the licence / certificate was issued (0137).';
comment on column staff_licences.issuer is 'Who issued it, e.g. the training organisation (0137).';

grant select, insert, update (issued_on, issuer) on staff_licences to authenticated, service_role;

do $$
begin
  if not exists (select 1 from storage.buckets
                  where id = 'staff-licences' and public = false
                    and allowed_mime_types @> array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']) then
    raise exception '0137: the staff-licences bucket does not take PDFs (or is public / missing)';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'staff_licences'
         and column_name in ('issued_on', 'issuer')) <> 2 then
    raise exception '0137: issued_on / issuer missing';
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.staff_licences'::regclass and conname = 'staff_licences_issuer_len') then
    raise exception '0137: issuer length check missing';
  end if;
  if not has_column_privilege('authenticated', 'public.staff_licences', 'issuer', 'insert')
     or not has_column_privilege('authenticated', 'public.staff_licences', 'issued_on', 'update')
     or not has_column_privilege('authenticated', 'public.staff_licences', 'issued_on', 'select') then
    raise exception '0137: authenticated lacks privileges on the new columns';
  end if;
  if has_table_privilege('anon', 'public.staff_licences', 'select') then
    raise exception '0137: anon can read staff_licences';
  end if;
end;
$$;

select '0137 applied' as result;
