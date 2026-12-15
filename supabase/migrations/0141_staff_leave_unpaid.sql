-- ============================================================================
-- Staff leave: unpaid leave (Leave Without Pay, unpaid RDOs) from Xero.
--
-- STATUS: DRAFT — not applied. Paste this file into the Supabase SQL editor,
-- then supabase/tests/0141_staff_leave_unpaid_test.sql, and trust only its
-- final "0141 PASSED" row. Then change this line to applied, add the ledger
-- row ('0141','staff_leave_unpaid') and regenerate types
-- (lib/database.types.ts has the column by hand). No PowerSync redeploy:
-- staff_leave is in no stream.
--
-- WHY (Justin, 15 Dec 2026): "leave dates & RDOs aren't showing in the
-- schedule view." Leave reached the app only when an admin ran Staff → Import
-- from Xero, and that import skipped unpaid leave. Leave now syncs from Xero
-- by itself (/api/xero/sync-leave), unpaid leave included so the person shows
-- as away — but Reports adds staff_leave hours to paid hours, so unpaid leave
-- must be told apart.
--
-- WHAT THIS ADDS
--   staff_leave.unpaid  boolean not null default false. True for leave Xero
--                       marks unpaid. Shown on the schedule like any leave;
--                       left out of paid hours in Reports. Not money.
--   staff_leave stays admin-only by RLS (0014); the schedule reads it through
--   schedule_leave() (0112), unchanged.
--
-- Idempotent. No temp tables. Ends by asserting the end state.
-- ============================================================================

alter table staff_leave add column if not exists unpaid boolean not null default false;

comment on column staff_leave.unpaid is
  'Unpaid leave from Xero (0141): on the schedule, not counted as paid hours.';

grant select, insert, update (unpaid) on staff_leave to authenticated, service_role;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'staff_leave' and column_name = 'unpaid'
       and data_type = 'boolean' and is_nullable = 'NO' and column_default = 'false'
  ) then
    raise exception '0141: staff_leave.unpaid missing or not boolean not null default false';
  end if;
  if not has_column_privilege('authenticated', 'public.staff_leave', 'unpaid', 'update')
     or not has_column_privilege('service_role', 'public.staff_leave', 'unpaid', 'insert') then
    raise exception '0141: privileges on staff_leave.unpaid missing';
  end if;
  if not exists (select 1 from pg_class where oid = 'public.staff_leave'::regclass and relrowsecurity) then
    raise exception '0141: staff_leave must keep row level security on';
  end if;
end;
$$;

select '0141 applied' as result;
