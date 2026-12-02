-- ============================================================================
-- Rework bookings: schedule someone to fix a mistake, and their time is the
-- mistake's cost.
--
-- STATUS: applied 2026-12-02 (gate test passed). Was: Paste this file into the Supabase SQL editor,
-- then supabase/tests/0131_booking_rework_test.sql, and trust only its final
-- "0131 PASSED" row. Then change this line to applied, add the ledger row
-- ('0131','booking_rework') and regenerate types. No PowerSync redeploy:
-- office devices get the column through office_job_bookings' `job_bookings.*`;
-- tech_job_bookings lists its columns and doesn't name it.
--
-- WHY (Justin, 2 Dec 2026): "schedule a mistake so it goes against the job
-- profit to a cost centre … I still have the Below Ground cost centre, but the
-- expense is logged against the mistake so that it goes against the overall
-- profit and loss for that job, to that technician."
--
-- WHAT THIS ADDS
--   1. job_bookings.mistake_id → job_mistakes (on delete set null): this
--      booking is rework for that mistake. The booking keeps its own cost
--      centre (e.g. the job's Below Ground line), so the time stays in that
--      cost centre's cost. Guard: the mistake must be on the booking's job.
--   2. mistake_cost_lines.booking_id → job_bookings (on delete set null): the
--      booking a link was made for. Lets a changed or cleared booking take
--      back exactly the links it made, never one the office made by hand.
--   3. Work time on a rework booking links itself to the mistake:
--      * trigger time_entries_link_rework (AFTER INSERT / UPDATE OF clock_in,
--        job_id, staff_id, entry_type on time_entries): a WORK entry whose
--        technician has a rework booking on that job covering the clock-on's
--        Melbourne day (start day .. end day) gets a 'labour' link to the
--        booking's mistake — unless the entry is already part of a mistake
--        (a record belongs to at most one, 0119) or the mistake is closed.
--        Several matching bookings: the one with the entry's cost centre,
--        then the latest start.
--      * trigger job_bookings_rework_links (AFTER INSERT / UPDATE OF
--        mistake_id, staff_id): the booking's own links are removed, then its
--        technician's work entries on the job inside its days are linked
--        again — so marking a booking as rework after the time was clocked
--        still counts it, and clearing it takes it back.
--      Both SECURITY DEFINER (technicians can't read mistakes — 0119 — and
--      they clock on), not executable by clients.
--   4. 0121's job_bookings_touch / job_bookings_derive_update WHEN clauses
--      also ignore mistake_id: marking rework is not a schedule edit (no
--      updated_at bump for the calendar poll, no job re-derive).
--
-- HOW IT COUNTS (lib/job-ledger.ts, unchanged): a linked time entry is
-- already labour on its cost centre; the mistake shows it as part of that
-- cost, and the job's margin already carries it. Whose mistake stays
-- mistake_responsibility (admin only, 0119).
--
-- NO MONEY added: two ids. mistake_cost_lines is office/admin only (0119).
-- job_bookings / mistake_cost_lines have table-level grants only, so the new
-- columns are covered (asserted).
--
-- Idempotent. No temp tables. Ends by asserting the end state.
-- ============================================================================

do $$
begin
  if to_regclass('public.mistake_cost_lines') is null then
    raise exception '0131 needs 0119 (mistake tracking) applied first';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'job_bookings' and column_name = 'missed_at') then
    raise exception '0131 needs 0121 (booking missed) applied first';
  end if;
end $$;

alter table job_bookings add column if not exists mistake_id uuid references job_mistakes(id) on delete set null;
create index if not exists job_bookings_mistake_id_idx on job_bookings (mistake_id) where mistake_id is not null;
comment on column job_bookings.mistake_id is 'This booking is rework for that mistake (0131). Work clocked on it is linked to the mistake as labour.';

alter table mistake_cost_lines add column if not exists booking_id uuid references job_bookings(id) on delete set null;
create index if not exists mistake_cost_lines_booking_id_idx on mistake_cost_lines (booking_id) where booking_id is not null;
comment on column mistake_cost_lines.booking_id is 'The rework booking this link was made for (0131); null = linked by hand.';

-- ---------------------------------------------------------------------------
-- 1. Guard: the mistake is on the booking's job
-- ---------------------------------------------------------------------------
create or replace function job_bookings_mistake_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.mistake_id is not null
     and not exists (select 1 from job_mistakes m where m.id = new.mistake_id and m.job_id = new.job_id) then
    raise exception 'That mistake isn''t on this job.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function job_bookings_mistake_guard() from public, anon, authenticated;

drop trigger if exists job_bookings_mistake_guard on job_bookings;
create trigger job_bookings_mistake_guard before insert or update of mistake_id, job_id on job_bookings
  for each row execute function job_bookings_mistake_guard();

-- ---------------------------------------------------------------------------
-- 2. Link one work entry to its rework booking's mistake (if any)
-- ---------------------------------------------------------------------------
create or replace function link_entry_to_rework(p_entry uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  e time_entries;
  v_day date;
  b record;
begin
  select * into e from time_entries where id = p_entry;
  if not found or e.job_id is null or e.staff_id is null or e.clock_in is null
     or coalesce(e.entry_type, 'work') <> 'work' then
    return;
  end if;
  if exists (select 1 from mistake_cost_lines where source = 'time_entry' and source_id = e.id) then
    return;
  end if;
  v_day := (e.clock_in at time zone 'Australia/Melbourne')::date;

  select jb.id, jb.mistake_id into b
    from job_bookings jb
    join job_mistakes m on m.id = jb.mistake_id
   where jb.job_id = e.job_id
     and jb.staff_id = e.staff_id
     and jb.mistake_id is not null
     and m.status <> 'closed'
     and v_day between (jb.starts_at at time zone 'Australia/Melbourne')::date
                   and (coalesce(jb.ends_at, jb.starts_at) at time zone 'Australia/Melbourne')::date
   order by (jb.cost_center_id is not distinct from e.cost_center_id) desc, jb.starts_at desc
   limit 1;
  if b.id is null then
    return;
  end if;

  insert into mistake_cost_lines (mistake_id, kind, source, source_id, booking_id, note)
  values (b.mistake_id, 'labour', 'time_entry', e.id, b.id, 'Rework booking')
  on conflict do nothing;
end;
$$;
revoke all on function link_entry_to_rework(uuid) from public, anon, authenticated;

create or replace function time_entries_link_rework()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform link_entry_to_rework(new.id);
  return null;
end;
$$;
revoke all on function time_entries_link_rework() from public, anon, authenticated;

drop trigger if exists time_entries_link_rework on time_entries;
create trigger time_entries_link_rework
  after insert or update of clock_in, job_id, staff_id, entry_type on time_entries
  for each row execute function time_entries_link_rework();

-- ---------------------------------------------------------------------------
-- 3. A booking marked (or unmarked) as rework re-links its technician's time
-- ---------------------------------------------------------------------------
create or replace function job_bookings_rework_links()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t record;
begin
  if tg_op = 'UPDATE'
     and new.mistake_id is not distinct from old.mistake_id
     and new.staff_id is not distinct from old.staff_id then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    delete from mistake_cost_lines where booking_id = new.id;
  end if;
  if new.mistake_id is null or new.staff_id is null then
    return null;
  end if;
  for t in
    select te.id from time_entries te
     where te.job_id = new.job_id
       and te.staff_id = new.staff_id
       and coalesce(te.entry_type, 'work') = 'work'
       and te.clock_in is not null
       and (te.clock_in at time zone 'Australia/Melbourne')::date
           between (new.starts_at at time zone 'Australia/Melbourne')::date
               and (coalesce(new.ends_at, new.starts_at) at time zone 'Australia/Melbourne')::date
  loop
    perform link_entry_to_rework(t.id);
  end loop;
  return null;
end;
$$;
revoke all on function job_bookings_rework_links() from public, anon, authenticated;

drop trigger if exists job_bookings_rework_links on job_bookings;
create trigger job_bookings_rework_links
  after insert or update of mistake_id, staff_id on job_bookings
  for each row execute function job_bookings_rework_links();

-- ---------------------------------------------------------------------------
-- 4. Marking rework is not a schedule edit (0121's WHEN clauses, widened)
-- ---------------------------------------------------------------------------
drop trigger if exists job_bookings_touch on job_bookings;
create trigger job_bookings_touch before update on job_bookings
  for each row
  when ((to_jsonb(new) - 'sync_office' - 'missed_at' - 'missed_by' - 'missed_reason' - 'missed_note' - 'mistake_id')
        is distinct from
        (to_jsonb(old) - 'sync_office' - 'missed_at' - 'missed_by' - 'missed_reason' - 'missed_note' - 'mistake_id'))
  execute function job_bookings_touch();

drop trigger if exists job_bookings_derive_update on job_bookings;
create trigger job_bookings_derive_update after update on job_bookings
  for each row
  when ((to_jsonb(new) - 'sync_office' - 'updated_at' - 'missed_at' - 'missed_by' - 'missed_reason' - 'missed_note' - 'mistake_id')
        is distinct from
        (to_jsonb(old) - 'sync_office' - 'updated_at' - 'missed_at' - 'missed_by' - 'missed_reason' - 'missed_note' - 'mistake_id'))
  execute function job_bookings_after_change();

-- ---------------------------------------------------------------------------
-- 5. End state
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  f text;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_bookings' and column_name = 'mistake_id') then
    raise exception 'ASSERTION FAILED: job_bookings.mistake_id missing';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'mistake_cost_lines' and column_name = 'booking_id') then
    raise exception 'ASSERTION FAILED: mistake_cost_lines.booking_id missing';
  end if;
  foreach t in array array['job_bookings_mistake_guard', 'job_bookings_rework_links', 'job_bookings_touch', 'job_bookings_derive_update'] loop
    if not exists (select 1 from pg_trigger where tgrelid = 'public.job_bookings'::regclass and tgname = t and tgenabled <> 'D') then
      raise exception 'ASSERTION FAILED: trigger % on job_bookings missing or disabled', t;
    end if;
  end loop;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.time_entries'::regclass and tgname = 'time_entries_link_rework' and tgenabled <> 'D') then
    raise exception 'ASSERTION FAILED: time_entries_link_rework trigger missing or disabled';
  end if;
  foreach f in array array['link_entry_to_rework(uuid)', 'time_entries_link_rework()', 'job_bookings_rework_links()', 'job_bookings_mistake_guard()'] loop
    if has_function_privilege('authenticated', 'public.' || f, 'execute') or has_function_privilege('anon', 'public.' || f, 'execute') then
      raise exception 'ASSERTION FAILED: % is executable by clients', f;
    end if;
  end loop;
  if not has_column_privilege('authenticated', 'public.job_bookings', 'mistake_id', 'select')
     or not has_column_privilege('authenticated', 'public.job_bookings', 'mistake_id', 'update') then
    raise exception 'ASSERTION FAILED: authenticated can''t read/write job_bookings.mistake_id';
  end if;
  -- job_bookings writes still office/admin only (0079): no new permissive write policy.
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'job_bookings'
              and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL') and permissive = 'PERMISSIVE'
              and coalesce(qual, '') || coalesce(with_check, '') !~ 'is_office_or_admin') then
    raise exception 'ASSERTION FAILED: a job_bookings write policy is not office/admin only';
  end if;
end $$;

select '0131 applied' as result;
