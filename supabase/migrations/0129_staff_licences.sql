-- ============================================================================
-- Staff licences (2 Dec 2026, the operations manager: "staff load their own
-- licences and tickets; admins see everyone's and get warned before expiry").
--
-- STATUS: applied 2026-12-02 (gate test passed). Was: Apply (SQL editor), then run
-- supabase/tests/0129_staff_licences_test.sql and trust only "0129 PASSED".
--
--   staff_licences      one row per licence / ticket a person holds: type
--                       (fixed list), name for "other", classes, number,
--                       expiry, photo (path in the private staff-licences
--                       bucket), admin "checked" mark, and which expiry
--                       reminder (60 / 30 / 7 days) was last sent.
--   staff_departures    when a profile was deactivated (left). The daily
--                       licences cron deletes a leaver's licences and photos
--                       12 months after this date. Stamped by a trigger on
--                       profiles.is_active: nothing recorded the date before
--                       (0073 only flips the flag). Reactivating removes the
--                       row. People already inactive when this runs are
--                       stamped with today, so they are kept 12 months from now.
--   staff-licences      private storage bucket, photos only (JPEG/PNG/WebP,
--                       ≤ 10 MB), each person's files under "<their id>/…".
--
-- WHO SEES WHAT (RLS):
--   • an active, non-limited-access (0110) user: their OWN rows only
--     (staff_id = auth.uid()) — read, add, change, delete — and their own
--     folder in the bucket;
--   • an active admin (is_admin(), 0073 — NOT office): every row and file;
--   • office: like any staff member, their own only; inactive or limited
--     accounts and anon: nothing.
-- Trigger staff_licences_guard: a non-admin can't set the "checked" mark, and
-- their own change to number / expiry / photo / type clears it; a non-admin
-- insert is forced to their own staff_id; created_by is the caller; the
-- reminder columns are the service role's alone (an expiry change resets
-- them); no photo on a driver's or heavy vehicle licence; a photo path must
-- start with "<staff_id>/".
--
-- No money. In no publication / PowerSync stream (sync-streams.yaml
-- untouched). Idempotent, no temp tables, policies dropped by enumeration,
-- end state asserted, other buckets' storage policies asserted unchanged.
-- ============================================================================

-- 1. Who may use their own licences ------------------------------------------------
create or replace function licence_caller_ok()
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and coalesce(p.is_active, true) and not coalesce(p.limited_access, false)
  );
$$;
comment on function licence_caller_ok() is
  'Staff licences (0129): the caller is an active, non-limited-access user. SECURITY DEFINER so '
  'policies can use it without depending on profiles'' own RLS.';
revoke all on function licence_caller_ok() from public, anon;
grant execute on function licence_caller_ok() to authenticated, service_role;

-- 2. The table ------------------------------------------------------------------
create table if not exists staff_licences (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references profiles(id) on delete cascade,
  licence_type text not null,
  custom_name text,
  classes text[] not null default '{}',
  licence_number text,
  expiry_date date,
  photo_path text,
  verified_by uuid references profiles(id) on delete set null,
  verified_at timestamptz,
  reminder_days_sent integer,
  reminder_expiry date,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Checks re-created by name each run so the list can grow in a later migration.
alter table staff_licences drop constraint if exists staff_licences_type_check;
alter table staff_licences add constraint staff_licences_type_check check (licence_type in (
  'plumbing_licence', 'white_card', 'first_aid', 'cpr', 'working_at_heights', 'confined_space',
  'traffic_control', 'plant_ticket', 'hrwl', 'drivers_licence', 'heavy_vehicle_licence', 'other'));
alter table staff_licences drop constraint if exists staff_licences_other_named;
alter table staff_licences add constraint staff_licences_other_named
  check (licence_type <> 'other' or char_length(btrim(coalesce(custom_name, ''))) > 0);
alter table staff_licences drop constraint if exists staff_licences_lengths;
alter table staff_licences add constraint staff_licences_lengths check (
  (custom_name is null or char_length(custom_name) <= 100)
  and (licence_number is null or char_length(licence_number) <= 100)
  and (photo_path is null or char_length(photo_path) <= 500)
  and cardinality(classes) <= 20
  and char_length(array_to_string(classes, '|')) <= 1000);
alter table staff_licences drop constraint if exists staff_licences_no_photo_types;
alter table staff_licences add constraint staff_licences_no_photo_types
  check (photo_path is null or licence_type not in ('drivers_licence', 'heavy_vehicle_licence'));
alter table staff_licences drop constraint if exists staff_licences_verified_pair;
alter table staff_licences add constraint staff_licences_verified_pair
  check ((verified_by is null) = (verified_at is null) or verified_by is null);
alter table staff_licences drop constraint if exists staff_licences_reminder_days;
alter table staff_licences add constraint staff_licences_reminder_days
  check (reminder_days_sent is null or reminder_days_sent in (60, 30, 7));

create index if not exists staff_licences_staff_idx on staff_licences (staff_id);
create index if not exists staff_licences_expiry_idx on staff_licences (expiry_date) where expiry_date is not null;

-- 3. The guard trigger ----------------------------------------------------------
create or replace function staff_licences_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_priv boolean := coalesce(auth.role(), '') = 'service_role';
  v_admin boolean := coalesce(is_admin(auth.uid()), false);
begin
  new.custom_name := nullif(btrim(coalesce(new.custom_name, '')), '');
  new.licence_number := nullif(btrim(coalesce(new.licence_number, '')), '');
  new.classes := coalesce(new.classes, '{}');

  if tg_op = 'INSERT' then
    if not v_priv and not v_admin then
      new.staff_id := auth.uid();
      new.verified_by := null;
      new.verified_at := null;
    end if;
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.created_at := now();
    if not v_priv then
      new.reminder_days_sent := null;
      new.reminder_expiry := null;
    end if;
    if v_admin and not v_priv and new.verified_at is not null then
      new.verified_by := auth.uid();
      new.verified_at := now();
    end if;
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    if not v_priv then
      new.staff_id := old.staff_id;
      new.reminder_days_sent := old.reminder_days_sent;
      new.reminder_expiry := old.reminder_expiry;
    end if;
    if not v_priv and not v_admin then
      new.verified_by := old.verified_by;
      new.verified_at := old.verified_at;
      if new.licence_number is distinct from old.licence_number
         or new.expiry_date is distinct from old.expiry_date
         or new.photo_path is distinct from old.photo_path
         or new.licence_type is distinct from old.licence_type then
        new.verified_by := null;
        new.verified_at := null;
      end if;
    elsif v_admin and not v_priv and new.verified_at is not null
          and old.verified_at is distinct from new.verified_at then
      new.verified_by := auth.uid();
      new.verified_at := now();
    end if;
    if new.expiry_date is distinct from old.expiry_date then
      new.reminder_days_sent := null;
      new.reminder_expiry := null;
    end if;
  end if;
  if new.verified_at is null then new.verified_by := null; end if;

  if new.photo_path is not null and new.licence_type in ('drivers_licence', 'heavy_vehicle_licence') then
    raise exception 'Driver''s and heavy vehicle licences are kept without a photo.' using errcode = '23514';
  end if;
  if new.photo_path is not null and left(new.photo_path, 37) <> new.staff_id::text || '/' then
    raise exception 'A licence photo must be in its owner''s folder.' using errcode = '23514';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists staff_licences_guard on staff_licences;
create trigger staff_licences_guard
  before insert or update on staff_licences
  for each row execute function staff_licences_guard();

-- 4. RLS ------------------------------------------------------------------------
alter table staff_licences enable row level security;

do $$
declare p record;
begin
  for p in select polname from pg_policy where polrelid = 'public.staff_licences'::regclass loop
    execute format('drop policy %I on staff_licences', p.polname);
  end loop;
end;
$$;

create policy "Staff manage their own licences" on staff_licences for all
  to authenticated
  using (staff_id = (select auth.uid()) and (select licence_caller_ok()))
  with check (staff_id = (select auth.uid()) and (select licence_caller_ok()));
create policy "Admins manage every licence" on staff_licences for all
  to authenticated
  using ((select is_admin(auth.uid())))
  with check ((select is_admin(auth.uid())));

revoke all on staff_licences from anon, public;
grant select, insert, update, delete on staff_licences to authenticated;
grant all on staff_licences to service_role;

comment on table staff_licences is
  'Staff licences and tickets (0129): each person their own, admins all. Photos in the private '
  'staff-licences bucket at <staff_id>/<licence_id>/<ts>.jpg. No money.';

-- 5. When someone left ------------------------------------------------------------
create table if not exists staff_departures (
  staff_id uuid primary key references profiles(id) on delete cascade,
  left_at timestamptz not null default now()
);
alter table staff_departures enable row level security;
do $$
declare p record;
begin
  for p in select polname from pg_policy where polrelid = 'public.staff_departures'::regclass loop
    execute format('drop policy %I on staff_departures', p.polname);
  end loop;
end;
$$;
create policy "Admins read departures" on staff_departures for select
  to authenticated using ((select is_admin(auth.uid())));
revoke all on staff_departures from anon, public, authenticated;
grant select on staff_departures to authenticated;
grant all on staff_departures to service_role;
comment on table staff_departures is
  'When a profile was deactivated (0129), stamped by trigger. Licences of a leaver are deleted 12 months after.';

create or replace function stamp_staff_departure()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(new.is_active, true) then
    delete from public.staff_departures where staff_id = new.id;
  elsif tg_op = 'INSERT' or coalesce(old.is_active, true) then
    insert into public.staff_departures (staff_id, left_at) values (new.id, now())
    on conflict (staff_id) do nothing;
  end if;
  return null;
exception when others then
  -- Never fail a profile write over this bookkeeping.
  raise warning 'stamp_staff_departure: %', sqlerrm;
  return null;
end;
$$;
revoke all on function stamp_staff_departure() from public, anon, authenticated;

drop trigger if exists profiles_stamp_departure on profiles;
create trigger profiles_stamp_departure
  after insert or update of is_active on profiles
  for each row execute function stamp_staff_departure();

insert into staff_departures (staff_id, left_at)
select id, now() from profiles where is_active = false
on conflict (staff_id) do nothing;

-- 6. Storage: the private bucket and its policies --------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('staff-licences', 'staff-licences', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

do $$
declare
  pol record;
  before_other text[];
  after_other text[];
begin
  select coalesce(array_agg(x order by x), '{}') into before_other from (
    select polname::text || '|' || polcmd::text || '|' || polpermissive::text || '|' ||
           coalesce(pg_get_expr(polqual, polrelid), '') || '|' ||
           coalesce(pg_get_expr(polwithcheck, polrelid), '') as x
      from pg_policy
     where polrelid = 'storage.objects'::regclass
       and position('staff-licences' in coalesce(pg_get_expr(polqual, polrelid), '')
                                     || coalesce(pg_get_expr(polwithcheck, polrelid), '')) = 0) s;

  for pol in
    select polname from pg_policy
     where polrelid = 'storage.objects'::regclass
       and position('staff-licences' in coalesce(pg_get_expr(polqual, polrelid), '')
                                     || coalesce(pg_get_expr(polwithcheck, polrelid), '')) > 0
  loop
    execute format('drop policy %I on storage.objects', pol.polname);
  end loop;

  execute $q$create policy "Staff licence photos: own folder" on storage.objects for all
    to authenticated
    using (bucket_id = 'staff-licences'
           and (storage.foldername(name))[1] = (select auth.uid())::text
           and (select licence_caller_ok()))
    with check (bucket_id = 'staff-licences'
           and (storage.foldername(name))[1] = (select auth.uid())::text
           and (select licence_caller_ok()))$q$;
  execute $q$create policy "Staff licence photos: admins" on storage.objects for all
    to authenticated
    using (bucket_id = 'staff-licences' and (select is_admin(auth.uid())))
    with check (bucket_id = 'staff-licences' and (select is_admin(auth.uid())))$q$;

  select coalesce(array_agg(x order by x), '{}') into after_other from (
    select polname::text || '|' || polcmd::text || '|' || polpermissive::text || '|' ||
           coalesce(pg_get_expr(polqual, polrelid), '') || '|' ||
           coalesce(pg_get_expr(polwithcheck, polrelid), '') as x
      from pg_policy
     where polrelid = 'storage.objects'::regclass
       and position('staff-licences' in coalesce(pg_get_expr(polqual, polrelid), '')
                                     || coalesce(pg_get_expr(polwithcheck, polrelid), '')) = 0) s;
  if after_other is distinct from before_other then
    raise exception '0129: storage.objects policies outside staff-licences changed';
  end if;
end;
$$;

-- 7. End state ------------------------------------------------------------------
do $$
declare
  n int;
  t text;
  bad text;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.staff_licences'::regclass) then
    raise exception '0129: RLS is off on staff_licences';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.staff_departures'::regclass) then
    raise exception '0129: RLS is off on staff_departures';
  end if;

  select count(*) into n from pg_policy where polrelid = 'public.staff_licences'::regclass;
  if n <> 2 then raise exception '0129: staff_licences has % policies, expected 2', n; end if;
  select string_agg(polname, ', ') into bad from pg_policy
   where polrelid = 'public.staff_licences'::regclass
     and not (
       (coalesce(pg_get_expr(polqual, polrelid), '') like '%staff_id = ( SELECT auth.uid()%'
        and coalesce(pg_get_expr(polqual, polrelid), '') like '%licence_caller_ok()%'
        and coalesce(pg_get_expr(polwithcheck, polrelid), '') like '%staff_id = ( SELECT auth.uid()%'
        and coalesce(pg_get_expr(polwithcheck, polrelid), '') like '%licence_caller_ok()%')
       or (coalesce(pg_get_expr(polqual, polrelid), '') like '%is_admin(auth.uid())%'
           and coalesce(pg_get_expr(polwithcheck, polrelid), '') like '%is_admin(auth.uid())%'
           and coalesce(pg_get_expr(polqual, polrelid), '') not like '%is_office_or_admin%'));
  if bad is not null then raise exception '0129: unexpected staff_licences policy: %', bad; end if;
  if exists (select 1 from pg_policy where polrelid = 'public.staff_licences'::regclass and not polpermissive) then
    raise exception '0129: staff_licences has a restrictive policy';
  end if;

  select count(*) into n from pg_policy where polrelid = 'public.staff_departures'::regclass;
  if n <> 1 or not exists (select 1 from pg_policy where polrelid = 'public.staff_departures'::regclass
                            and polcmd = 'r' and pg_get_expr(polqual, polrelid) like '%is_admin(auth.uid())%') then
    raise exception '0129: staff_departures must have exactly the admin read policy';
  end if;

  foreach t in array array['staff_licences', 'staff_departures'] loop
    if has_table_privilege('anon', 'public.' || t, 'select') or has_table_privilege('anon', 'public.' || t, 'insert')
       or has_table_privilege('anon', 'public.' || t, 'update') or has_table_privilege('anon', 'public.' || t, 'delete') then
      raise exception '0129: anon can reach %', t;
    end if;
    if not has_table_privilege('service_role', 'public.' || t, 'insert')
       or not has_table_privilege('service_role', 'public.' || t, 'delete') then
      raise exception '0129: service_role lacks a grant on %', t;
    end if;
    if exists (select 1 from pg_publication_tables where schemaname = 'public' and tablename = t) then
      raise exception '0129: % is in a publication', t;
    end if;
  end loop;
  if not (has_table_privilege('authenticated', 'public.staff_licences', 'select')
          and has_table_privilege('authenticated', 'public.staff_licences', 'insert')
          and has_table_privilege('authenticated', 'public.staff_licences', 'update')
          and has_table_privilege('authenticated', 'public.staff_licences', 'delete')) then
    raise exception '0129: a grant the app needs is missing on staff_licences';
  end if;
  if has_table_privilege('authenticated', 'public.staff_departures', 'insert')
     or has_table_privilege('authenticated', 'public.staff_departures', 'update')
     or has_table_privilege('authenticated', 'public.staff_departures', 'delete') then
    raise exception '0129: signed-in users can write staff_departures';
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'staff_licences_guard'
                  and tgrelid = 'public.staff_licences'::regclass and tgenabled <> 'D') then
    raise exception '0129: the guard trigger is missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'profiles_stamp_departure'
                  and tgrelid = 'public.profiles'::regclass and tgenabled <> 'D') then
    raise exception '0129: the departure trigger is missing';
  end if;
  if has_function_privilege('anon', 'public.licence_caller_ok()', 'execute') then
    raise exception '0129: anon can run licence_caller_ok';
  end if;

  if not exists (select 1 from storage.buckets where id = 'staff-licences' and public = false) then
    raise exception '0129: the staff-licences bucket is missing or public';
  end if;
  select count(*) into n from pg_policy
   where polrelid = 'storage.objects'::regclass
     and position('staff-licences' in coalesce(pg_get_expr(polqual, polrelid), '')
                                   || coalesce(pg_get_expr(polwithcheck, polrelid), '')) > 0;
  if n <> 2 then raise exception '0129: % storage policies name staff-licences, expected 2', n; end if;
  if exists (select 1 from pg_policy
              where polrelid = 'storage.objects'::regclass
                and position('staff-licences' in coalesce(pg_get_expr(polqual, polrelid), '')) > 0
                and not (pg_get_expr(polqual, polrelid) like '%foldername(name)%auth.uid()%licence_caller_ok()%'
                         or pg_get_expr(polqual, polrelid) like '%is_admin(auth.uid())%')) then
    raise exception '0129: a staff-licences storage policy is not own-folder or admin';
  end if;
  if exists (select 1 from profiles p where p.is_active = false
              and not exists (select 1 from staff_departures d where d.staff_id = p.id)) then
    raise exception '0129: an inactive profile has no departure date';
  end if;
end;
$$;

notify pgrst, 'reload schema';

select '0129 applied' as result;
