-- ============================================================================
-- A deactivated account is refused by every table, not just the office ones.
--
-- STATUS: applied 2026-12-18 (gate test passed). Was: Paste this file into the Supabase SQL editor, then
-- supabase/tests/0143_deactivated_staff_blocked_test.sql (trust only its
-- "0143: all 10 checks passed" notice; a failure raises and names each check). Then change this
-- line to applied and add the ledger row ('0143','deactivated_staff_blocked_everywhere').
-- No PowerSync redeploy and no app deploy needed.
--
-- THE GAP (18 Dec 2026 auth audit). 0073 made deactivation real for office
-- and admin: is_admin() / is_office_or_admin() check is_active, the staff
-- screen bans the auth user (no new session, no token refresh), and the web
-- middleware + API guards refuse an inactive profile. But a technician's
-- access never goes through those helpers. Their own-row policies on
-- time_entries, the crew branch of user_can_manage_job, reading their jobs —
-- dozens of policies — test auth.uid() and the assignment, never is_active.
-- So a technician deactivated at 9:00 keeps their access token until it
-- expires (up to an hour) and can, straight against the API, still read
-- their jobs and customers and edit, clock or delete their own rows.
--
-- THE FIX: one RESTRICTIVE policy on every RLS table in public (and on
-- storage.objects). Postgres ANDs a restrictive policy with whatever the
-- permissive policies allow, so nothing that works today changes for an
-- active account, and no existing policy had to be edited. Only a profile
-- explicitly marked is_active = false is refused; a NULL (always meant
-- active, see 0073) or a caller with no profile row passes, exactly as now.
-- The helper runs once per statement — `(select …)` makes it an initPlan.
--
-- NOT COVERED, ON PURPOSE:
--   * profiles — the phone reads its own row to learn it was deactivated and
--     show "Account deactivated" (mobile/app/_layout.tsx). Hiding it would
--     turn that into a "no profile" error. profiles writes are already
--     guarded (0073 trigger: is_active / role are admin-only).
--   * service_role and the security-definer RPCs: they bypass RLS by design.
--     The RPCs a technician can call are checked below with
--     is_not_deactivated() where they act for the caller.
--
-- NEW TABLES: a migration adding a table with RLS must end with
--   select apply_deactivated_guard();
-- The gate test fails on any public RLS table without the policy.
-- ============================================================================

-- True unless the user's profile says is_active = false. A missing profile
-- or NULL counts as active (0073's coalesce rule) so nobody is locked out by
-- a gap in the data.
create or replace function is_not_deactivated(uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select not exists (select 1 from profiles where id = uid and is_active = false);
$$;

revoke all on function is_not_deactivated(uuid) from public;
grant execute on function is_not_deactivated(uuid) to authenticated, anon, service_role;

comment on function is_not_deactivated(uuid) is
  'False only for a profile with is_active = false (0143). Used by the deactivated_staff_blocked restrictive policy on every table.';

-- Adds the restrictive policy to every RLS-enabled table in public that lacks
-- it (profiles excepted, see the header). Idempotent: run it again after
-- creating a table.
create or replace function apply_deactivated_guard()
returns int
language plpgsql
set search_path = public
as $$
declare
  t record;
  n int := 0;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public'
      and c.relkind in ('r', 'p')
      and c.relrowsecurity
      and c.relname <> 'profiles'
      and not exists (
        select 1 from pg_policy p
        where p.polrelid = c.oid and p.polname = 'deactivated_staff_blocked'
      )
  loop
    execute format(
      'create policy deactivated_staff_blocked on public.%I as restrictive for all to authenticated '
      'using ((select public.is_not_deactivated(auth.uid()))) '
      'with check ((select public.is_not_deactivated(auth.uid())))',
      t.relname
    );
    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function apply_deactivated_guard() from public, anon, authenticated;

select apply_deactivated_guard();

-- Photos, signatures, reports: the same rule on file storage.
drop policy if exists deactivated_staff_blocked on storage.objects;
create policy deactivated_staff_blocked on storage.objects
  as restrictive for all to authenticated
  using ((select public.is_not_deactivated(auth.uid())))
  with check ((select public.is_not_deactivated(auth.uid())));

-- ----------------------------------------------------------------------------
-- The security-definer RPCs a technician calls for themselves bypass RLS, so
-- the restrictive policy above never sees them. Each now refuses a
-- deactivated caller first. Checked all of them (a database built from
-- 0000–0142): claim_device_token, raise_job_mistake, schedule_leave and
-- self_start_job_booking already refuse an inactive profile; these two did
-- not. Bodies are otherwise exactly the applied ones
-- (pg_get_functiondef from a database built from 0000–0142); CREATE OR
-- REPLACE keeps their owners and grants.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.flag_booking_missed(p_booking uuid, p_reason text, p_note text)
 RETURNS job_bookings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_row job_bookings;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  -- 0143: refuse a deactivated account (this function bypasses RLS).
  if not is_not_deactivated(auth.uid()) then
    raise exception 'this account has been deactivated' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('out_of_time', 'previous_job_ran_over', 'site_not_ready', 'weather', 'unavailable', 'other') then
    raise exception 'Pick a reason.' using errcode = 'MJ146';
  end if;
  if p_reason = 'other' and v_note is null then
    raise exception 'Say what happened (Other needs a note).' using errcode = 'MJ147';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'Keep the note to 500 characters.' using errcode = 'MJ148';
  end if;

  v_row := booking_missed_target(p_booking);

  -- The same flag again: nothing to write (a retried request).
  if v_row.missed_reason is not distinct from p_reason and v_row.missed_note is not distinct from v_note then
    return v_row;
  end if;

  update job_bookings
     set missed_at = coalesce(case when missed_reason is not null then missed_at end, now()),
         missed_by = auth.uid(),
         missed_reason = p_reason,
         missed_note = v_note
   where id = p_booking
  returning * into v_row;
  return v_row;
end;
$function$;

CREATE OR REPLACE FUNCTION public.my_job_mistakes(p_job_id uuid)
 RETURNS TABLE(id uuid, job_id uuid, occurred_on date, category_name text, cause_code text, description text, status text, stage_id uuid, stage_name text, raised_at timestamp with time zone, photo_count integer, rework_entry_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select m.id, m.job_id, m.occurred_on, c.name, m.cause_code, m.description, m.status,
         m.cost_center_id, pcc.name, m.raised_at,
         (select count(*)::int from mistake_photos ph where ph.mistake_id = m.id),
         coalesce((select array_agg(l.source_id order by l.created_at) from mistake_cost_lines l
                    join time_entries t on t.id = l.source_id and t.staff_id = auth.uid()
                   where l.mistake_id = m.id and l.source = 'time_entry'), '{}')
    from job_mistakes m
    left join mistake_categories c on c.id = m.category_id
    left join po_cost_centers pcc on pcc.id = m.cost_center_id
   where m.job_id = p_job_id
     and m.raised_by = auth.uid()
     and auth.uid() is not null
     and is_not_deactivated(auth.uid())  -- 0143
   order by m.occurred_on desc, m.raised_at desc;
$function$;
