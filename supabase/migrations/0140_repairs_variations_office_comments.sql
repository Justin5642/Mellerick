-- ============================================================================
-- Repair bookings, bookings for a variation, a builder PO on a variation,
-- "PO needed" on a return visit, and office comments on a job.
--
-- STATUS: DRAFT — not applied. Paste this file into the Supabase SQL editor,
-- then supabase/tests/0140_repairs_variations_office_comments_test.sql, and
-- trust only its final "0140 PASSED" row. Then change this line to applied, add
-- the ledger row ('0140','repairs_variations_office_comments') and REDEPLOY THE
-- POWERSYNC STREAMS (tech_job_bookings now lists is_repair and variation_id).
--
-- WHY (Justin's notebook, 8 Dec 2026):
--   * "Required field added when repair has been booked, need them to write in
--     the job what was completed & add photos so we can update builder & know
--     what we're asking a P/O for" → job_bookings.is_repair (the office ticks
--     "Repair" on the booking; the app then asks for a note and a photo).
--   * "Section added for return visit required / PO needed for repair works"
--     → job_return_requests.po_needed (+ when the PO came in).
--   * "Approvals tab — a comment section for Emma & I to add under each job,
--     what we are waiting on … e.g. waiting on P/O" → job_office_comments.
--   * "Create variation & be able to schedule the guys onto it & be able to add
--     a P/O" → job_bookings.variation_id and job_variations.builder_po_number.
--
-- WHAT THIS DOES
--   1. job_bookings.is_repair boolean not null default false.
--   2. job_bookings.variation_id → job_variations (on delete set null). Guard
--      trigger: the variation is on the booking's job and isn't rejected
--      (23514). A variation the office rejects drops off its bookings.
--   3. Neither column is a schedule edit: 0131's WHEN clauses on
--      job_bookings_touch / job_bookings_derive_update widened to ignore them
--      (no calendar churn, no job re-derive). job_bookings writes stay
--      office/admin only (0079) — asserted.
--   4. job_variations.builder_po_number text (≤ 60): the builder's PO for the
--      variation. Only office/admin may set it (a technician's insert gets null,
--      their update keeps the old value) — same pattern as 0120's is_hourly.
--      job_variations has table-level grants, so no column grant is needed.
--   5. job_return_requests.po_needed boolean not null default false,
--      po_received_at / po_received_by. The stamp trigger (0138) re-created:
--      the crew may set po_needed when they ask; po_received_* is stamped when
--      the office marks the PO in (and cleared when un-marked).
--   6. job_office_comments: id, job_id (cascade), body (1–2000), author_id and
--      created_at forced, resolved_at / resolved_by. ONE FOR ALL policy on
--      is_office_or_admin() (dropped by enumeration first) — technicians read
--      and write nothing. Explicit grants, anon nothing, in no publication.
--   End state asserted. Idempotent. No temp tables.
--
-- NO MONEY: flags, ids, a PO NUMBER (text), notes and people.
-- ============================================================================

do $$
begin
  if to_regclass('public.job_bookings') is null then
    raise exception '0140 needs 0079 (job_bookings) applied first';
  end if;
  if to_regclass('public.job_return_requests') is null then
    raise exception '0140 needs 0138 (return visit requests) applied first';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'job_bookings' and column_name = 'mistake_id') then
    raise exception '0140 needs 0131 (booking rework) applied first';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1–2. Booking columns
-- ---------------------------------------------------------------------------
alter table job_bookings add column if not exists is_repair boolean not null default false;
comment on column job_bookings.is_repair is
  'A repair visit (0140): the technician must say what was done and add a photo before finishing it.';

alter table job_bookings add column if not exists variation_id uuid references job_variations(id) on delete set null;
create index if not exists job_bookings_variation_id_idx on job_bookings (variation_id) where variation_id is not null;
comment on column job_bookings.variation_id is
  'This booking is work on that variation (0140); clocking on to it suggests the variation.';

create or replace function job_bookings_variation_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.variation_id is not null and not exists (
    select 1 from job_variations v
     where v.id = new.variation_id and v.job_id = new.job_id and v.status is distinct from 'rejected'
  ) then
    raise exception 'That variation isn''t open on this job.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function job_bookings_variation_guard() from public, anon, authenticated;

drop trigger if exists job_bookings_variation_guard on job_bookings;
create trigger job_bookings_variation_guard before insert or update of variation_id, job_id on job_bookings
  for each row execute function job_bookings_variation_guard();

create or replace function job_variations_unbook_rejected()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'rejected' and old.status is distinct from 'rejected' then
    update job_bookings set variation_id = null where variation_id = new.id;
  end if;
  return null;
end;
$$;
revoke all on function job_variations_unbook_rejected() from public, anon, authenticated;

drop trigger if exists job_variations_unbook_rejected on job_variations;
create trigger job_variations_unbook_rejected after update of status on job_variations
  for each row execute function job_variations_unbook_rejected();

-- ---------------------------------------------------------------------------
-- 3. Not a schedule edit (0131's WHEN clauses, widened)
-- ---------------------------------------------------------------------------
drop trigger if exists job_bookings_touch on job_bookings;
create trigger job_bookings_touch before update on job_bookings
  for each row
  when ((to_jsonb(new) - 'sync_office' - 'missed_at' - 'missed_by' - 'missed_reason' - 'missed_note' - 'mistake_id' - 'is_repair' - 'variation_id')
        is distinct from
        (to_jsonb(old) - 'sync_office' - 'missed_at' - 'missed_by' - 'missed_reason' - 'missed_note' - 'mistake_id' - 'is_repair' - 'variation_id'))
  execute function job_bookings_touch();

drop trigger if exists job_bookings_derive_update on job_bookings;
create trigger job_bookings_derive_update after update on job_bookings
  for each row
  when ((to_jsonb(new) - 'sync_office' - 'updated_at' - 'missed_at' - 'missed_by' - 'missed_reason' - 'missed_note' - 'mistake_id' - 'is_repair' - 'variation_id')
        is distinct from
        (to_jsonb(old) - 'sync_office' - 'updated_at' - 'missed_at' - 'missed_by' - 'missed_reason' - 'missed_note' - 'mistake_id' - 'is_repair' - 'variation_id'))
  execute function job_bookings_after_change();

-- ---------------------------------------------------------------------------
-- 4. The builder's PO on a variation (office only)
-- ---------------------------------------------------------------------------
alter table job_variations add column if not exists builder_po_number text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'job_variations_builder_po_len'
                  and conrelid = 'public.job_variations'::regclass) then
    alter table job_variations add constraint job_variations_builder_po_len
      check (builder_po_number is null or char_length(builder_po_number) <= 60);
  end if;
end $$;
comment on column job_variations.builder_po_number is
  'The builder''s purchase order number for this variation (0140). Office/admin only. Used as the invoice''s Customer PO.';

create or replace function job_variations_builder_po_office_only()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  new.builder_po_number := nullif(btrim(coalesce(new.builder_po_number, '')), '');
  if auth.role() is distinct from 'authenticated' or is_office_or_admin(auth.uid()) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.builder_po_number := null;
  else
    new.builder_po_number := old.builder_po_number;
  end if;
  return new;
end;
$$;
revoke all on function job_variations_builder_po_office_only() from public, anon, authenticated;

drop trigger if exists job_variations_builder_po_office_only on job_variations;
create trigger job_variations_builder_po_office_only
  before insert or update of builder_po_number on job_variations
  for each row execute function job_variations_builder_po_office_only();

-- ---------------------------------------------------------------------------
-- 5. "PO needed" on a return visit
-- ---------------------------------------------------------------------------
alter table job_return_requests add column if not exists po_needed boolean not null default false;
alter table job_return_requests add column if not exists po_received_at timestamptz;
alter table job_return_requests add column if not exists po_received_by uuid references profiles(id) on delete set null;
create index if not exists job_return_requests_po_needed_idx on job_return_requests (job_id)
  where po_needed and po_received_at is null;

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
      new.po_received_at := null;
      new.po_received_by := null;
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
  if new.po_received_at is distinct from old.po_received_at then
    if new.po_received_at is null then
      new.po_received_by := null;
    elsif caller is not null then
      new.po_received_at := now();
      new.po_received_by := caller;
    end if;
  elsif caller is not null then
    new.po_received_by := old.po_received_by;
  end if;
  return new;
end;
$$;
revoke all on function stamp_job_return_request() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Office comments on a job (Approvals: "what are we waiting on")
-- ---------------------------------------------------------------------------
create table if not exists job_office_comments (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references jobs(id) on delete cascade,
  body text not null,
  author_id uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references profiles(id) on delete set null,
  constraint job_office_comments_body_len check (char_length(btrim(body)) between 1 and 2000)
);
create index if not exists job_office_comments_job_idx on job_office_comments (job_id, created_at);

create or replace function stamp_job_office_comment()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  caller uuid := auth.uid();
begin
  new.body := btrim(new.body);
  if tg_op = 'INSERT' then
    if caller is not null then
      new.author_id := caller;
      new.created_at := now();
      new.resolved_at := null;
      new.resolved_by := null;
    end if;
    return new;
  end if;
  new.job_id := old.job_id;
  new.author_id := old.author_id;
  new.created_at := old.created_at;
  if new.resolved_at is distinct from old.resolved_at then
    if new.resolved_at is null then
      new.resolved_by := null;
    elsif caller is not null then
      new.resolved_at := now();
      new.resolved_by := caller;
    end if;
  elsif caller is not null then
    new.resolved_by := old.resolved_by;
  end if;
  return new;
end;
$$;
revoke all on function stamp_job_office_comment() from public, anon, authenticated;

drop trigger if exists job_office_comments_stamp on job_office_comments;
create trigger job_office_comments_stamp
  before insert or update on job_office_comments
  for each row execute function stamp_job_office_comment();

alter table job_office_comments enable row level security;

do $$
declare pol record;
begin
  for pol in select polname from pg_policy where polrelid = 'public.job_office_comments'::regclass loop
    execute format('drop policy %I on job_office_comments', pol.polname);
  end loop;
end $$;

create policy "Office and admin manage office comments"
  on job_office_comments for all to authenticated
  using ((select is_office_or_admin((select auth.uid()))))
  with check ((select is_office_or_admin((select auth.uid()))));

revoke all on job_office_comments from public, anon;
grant select, insert, update, delete on job_office_comments to authenticated;
grant all on job_office_comments to service_role;

-- ---------------------------------------------------------------------------
-- End state
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  f text;
  n int;
begin
  foreach t in array array['is_repair', 'variation_id'] loop
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_bookings' and column_name = t) then
      raise exception 'ASSERTION FAILED: job_bookings.% missing', t;
    end if;
    if not has_column_privilege('authenticated', 'public.job_bookings', t, 'select') then
      raise exception 'ASSERTION FAILED: authenticated can''t read job_bookings.%', t;
    end if;
  end loop;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_variations' and column_name = 'builder_po_number') then
    raise exception 'ASSERTION FAILED: job_variations.builder_po_number missing';
  end if;
  foreach t in array array['po_needed', 'po_received_at', 'po_received_by'] loop
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_return_requests' and column_name = t) then
      raise exception 'ASSERTION FAILED: job_return_requests.% missing', t;
    end if;
  end loop;
  foreach t in array array['job_bookings_variation_guard', 'job_bookings_touch', 'job_bookings_derive_update'] loop
    if not exists (select 1 from pg_trigger where tgrelid = 'public.job_bookings'::regclass and tgname = t and tgenabled <> 'D') then
      raise exception 'ASSERTION FAILED: trigger % on job_bookings missing or disabled', t;
    end if;
  end loop;
  foreach t in array array['job_variations_unbook_rejected', 'job_variations_builder_po_office_only'] loop
    if not exists (select 1 from pg_trigger where tgrelid = 'public.job_variations'::regclass and tgname = t and tgenabled <> 'D') then
      raise exception 'ASSERTION FAILED: trigger % on job_variations missing or disabled', t;
    end if;
  end loop;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.job_office_comments'::regclass and tgname = 'job_office_comments_stamp') then
    raise exception 'ASSERTION FAILED: job_office_comments stamp trigger missing';
  end if;
  foreach f in array array['job_bookings_variation_guard()', 'job_variations_unbook_rejected()',
                           'job_variations_builder_po_office_only()', 'stamp_job_return_request()', 'stamp_job_office_comment()'] loop
    if has_function_privilege('authenticated', 'public.' || f, 'execute') or has_function_privilege('anon', 'public.' || f, 'execute') then
      raise exception 'ASSERTION FAILED: % is executable by clients', f;
    end if;
  end loop;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'job_bookings'
              and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL') and permissive = 'PERMISSIVE'
              and coalesce(qual, '') || coalesce(with_check, '') !~ 'is_office_or_admin') then
    raise exception 'ASSERTION FAILED: a job_bookings write policy is not office/admin only';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.job_office_comments'::regclass) then
    raise exception 'ASSERTION FAILED: RLS is off on job_office_comments';
  end if;
  select count(*) into n from pg_policy where polrelid = 'public.job_office_comments'::regclass;
  if n <> 1 then
    raise exception 'ASSERTION FAILED: expected 1 policy on job_office_comments, found %', n;
  end if;
  if exists (select 1 from pg_policy where polrelid = 'public.job_office_comments'::regclass
              and (coalesce(pg_get_expr(polqual, polrelid), '') not like '%is_office_or_admin%'
                   or coalesce(pg_get_expr(polwithcheck, polrelid), '') not like '%is_office_or_admin%')) then
    raise exception 'ASSERTION FAILED: job_office_comments policy is not office/admin only';
  end if;
  if has_table_privilege('anon', 'public.job_office_comments', 'select') then
    raise exception 'ASSERTION FAILED: anon can read job_office_comments';
  end if;
  if not has_table_privilege('authenticated', 'public.job_office_comments', 'insert') then
    raise exception 'ASSERTION FAILED: authenticated cannot insert job_office_comments';
  end if;
  if exists (select 1 from pg_publication_tables where tablename = 'job_office_comments') then
    raise exception 'ASSERTION FAILED: job_office_comments is in a publication';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and ((table_name = 'job_office_comments')
                     or (table_name = 'job_bookings' and column_name in ('is_repair', 'variation_id'))
                     or (table_name = 'job_return_requests' and column_name like 'po_%'))
                and column_name ~* '(amount|price|rate|cost|value|total|gst|margin|revenue)') then
    raise exception 'ASSERTION FAILED: a money-named column was added';
  end if;
end $$;

-- 0143 (applied 18 Dec 2026): every RLS table refuses a deactivated account.
-- job_office_comments is new here, so it gets the same restrictive policy.
-- Guarded so this file still runs on a database built in strict order, where
-- 0143 comes later and adds it itself.
do $$
begin
  if to_regprocedure('public.apply_deactivated_guard()') is not null then
    perform public.apply_deactivated_guard();
  end if;
end $$;

select '0140 applied' as result;
