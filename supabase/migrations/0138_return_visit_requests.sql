-- ============================================================================
-- Return visit requests — a technician tells the office someone needs to go
-- back to the site.
--
-- STATUS: applied 2026-12-08 (gate test passed). Was: Paste this file into the Supabase SQL editor,
-- then supabase/tests/0138_return_visit_requests_test.sql, and trust only its
-- final "0138 PASSED" row. Then change this line to applied and add the ledger
-- row ('0138','return_visit_requests'). No PowerSync redeploy (in no stream).
--
-- WHY (Justin, 4 Dec 2026): "a function so the technicians can let the office
-- know that someone needs to return to that site the next day, maybe are not
-- finished, need to return or similar". Finish for today on the phone gets
-- "Someone needs to come back": a reason, the day wanted (or not sure) and a
-- note. The office sees the open requests on the web schedule, gets a push,
-- books the return and marks it booked (or dismisses it).
--
-- WHAT THIS DOES
--   1. job_return_requests: id (the phone's client id — a retry is a replay),
--      job_id (cascade), requested_by (forced to the caller), reason (check
--      list: not_finished, waiting_materials, inspection, weather, other —
--      other needs a note), wanted_on (date; null = not sure), note (≤ 500),
--      status open / booked / dismissed, handled_by / handled_at (stamped by
--      the trigger when the office closes it), created_at (forced now()).
--   2. RLS (policies dropped by enumeration first):
--        * read: office/admin every row; anyone their own rows.
--        * insert: an active, non-limited caller (0129's licence_caller_ok())
--          on a job they can manage (user_can_manage_job — the crew, or
--          office/admin), as themselves.
--        * update / delete: office/admin only.
--   3. Trigger return_requests_stamp: on insert the row is the caller's, open,
--      unhandled, created now (the service role keeps what it sets); on update
--      job, requester, reason and created_at never change, and closing
--      (booked / dismissed) stamps who and when, reopening clears them.
--   Explicit grants; anon nothing; in no publication; end state asserted.
--
-- NO MONEY: reasons, a date, a note and people.
-- ============================================================================

create table if not exists job_return_requests (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references jobs(id) on delete cascade,
  requested_by uuid references profiles(id) on delete set null,
  reason text not null,
  wanted_on date,
  note text,
  status text not null default 'open',
  handled_by uuid references profiles(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  constraint job_return_requests_reason_check
    check (reason in ('not_finished', 'waiting_materials', 'inspection', 'weather', 'other')),
  constraint job_return_requests_status_check check (status in ('open', 'booked', 'dismissed')),
  constraint job_return_requests_note_len check (note is null or char_length(note) <= 500),
  constraint job_return_requests_other_note
    check (reason <> 'other' or char_length(btrim(coalesce(note, ''))) > 0)
);

create index if not exists job_return_requests_open_idx on job_return_requests (created_at) where status = 'open';
create index if not exists job_return_requests_job_idx on job_return_requests (job_id);

-- Trigger ---------------------------------------------------------------------
create or replace function stamp_job_return_request()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  caller uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if caller is not null then
      new.requested_by := caller;
      new.created_at := now();
      new.status := 'open';
      new.handled_by := null;
      new.handled_at := null;
    end if;
    new.note := nullif(btrim(coalesce(new.note, '')), '');
    return new;
  end if;

  new.job_id := old.job_id;
  new.requested_by := old.requested_by;
  new.reason := old.reason;
  new.created_at := old.created_at;
  if new.status is distinct from old.status then
    if new.status = 'open' then
      new.handled_by := null;
      new.handled_at := null;
    elsif caller is not null then
      new.handled_by := caller;
      new.handled_at := now();
    end if;
  end if;
  return new;
end;
$$;
revoke all on function stamp_job_return_request() from public, anon, authenticated;

drop trigger if exists return_requests_stamp on job_return_requests;
create trigger return_requests_stamp
  before insert or update on job_return_requests
  for each row execute function stamp_job_return_request();

-- RLS -------------------------------------------------------------------------
alter table job_return_requests enable row level security;

do $$
declare pol record;
begin
  for pol in select polname from pg_policy where polrelid = 'public.job_return_requests'::regclass loop
    execute format('drop policy %I on job_return_requests', pol.polname);
  end loop;
end $$;

create policy "Office reads every return request, staff their own"
  on job_return_requests for select to authenticated
  using ((select is_office_or_admin((select auth.uid()))) or requested_by = (select auth.uid()));

create policy "Crew ask for a return visit on their jobs"
  on job_return_requests for insert to authenticated
  with check (
    requested_by = (select auth.uid())
    and (select licence_caller_ok())
    and user_can_manage_job(job_id::text)
  );

create policy "Office handles return requests"
  on job_return_requests for update to authenticated
  using ((select is_office_or_admin((select auth.uid()))))
  with check ((select is_office_or_admin((select auth.uid()))));

create policy "Office deletes return requests"
  on job_return_requests for delete to authenticated
  using ((select is_office_or_admin((select auth.uid()))));

revoke all on job_return_requests from public, anon;
grant select, insert, update, delete on job_return_requests to authenticated;
grant all on job_return_requests to service_role;

-- Assert the end state ----------------------------------------------------------
do $$
declare n int;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.job_return_requests'::regclass) then
    raise exception '0138: RLS is off on job_return_requests';
  end if;
  select count(*) into n from pg_policy where polrelid = 'public.job_return_requests'::regclass;
  if n <> 4 then
    raise exception '0138: expected 4 policies on job_return_requests, found %', n;
  end if;
  if exists (select 1 from pg_policy where polrelid = 'public.job_return_requests'::regclass
              and polcmd in ('w', 'd')
              and coalesce(pg_get_expr(polqual, polrelid), '') not like '%is_office_or_admin%') then
    raise exception '0138: an update/delete policy is not office-only';
  end if;
  if has_table_privilege('anon', 'public.job_return_requests', 'select') then
    raise exception '0138: anon can read job_return_requests';
  end if;
  if not has_table_privilege('authenticated', 'public.job_return_requests', 'insert') then
    raise exception '0138: authenticated cannot insert job_return_requests';
  end if;
  if exists (select 1 from pg_publication_tables where tablename = 'job_return_requests') then
    raise exception '0138: job_return_requests is in a publication';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'return_requests_stamp'
                  and tgrelid = 'public.job_return_requests'::regclass) then
    raise exception '0138: stamp trigger missing';
  end if;
  if exists (select 1 from information_schema.columns where table_name = 'job_return_requests'
              and column_name ~* '(amount|price|rate|cost|value|total|gst|margin|revenue|invoice)') then
    raise exception '0138: a money-named column on job_return_requests';
  end if;
end $$;

select '0138 applied' as result;
