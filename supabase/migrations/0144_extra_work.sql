-- 0144_extra_work.sql
-- STATUS: DRAFT — a draft, not applied yet.
--
-- Extra work (Justin's "extra work and variations" spec, 18 Dec 2026). The crew
-- record anything that isn't what they were sent to do with one button, Extra
-- work, and never decide what to call it. The office decides: Charge,
-- Variation, Warranty / rework, or Absorb.
--
--   extra_work_entries           one per piece of extra work. NO money column, so
--                                the crew's own entries can sync to their phones
--                                (outcome fields are left out of their stream).
--   extra_work_materials         what was used: name + quantity (no price). A
--                                docket photo is stored by the server as a money
--                                document (hidden from technicians).
--   extra_work_material_options  the short pick list (Settings), names only.
--   time_entries.extra_work_id   the time the crew spent on it — taken OUT of the
--                                job clock by switching the clock, so never counted
--                                twice. Extra-work time never counts toward a
--                                stage's allowed hours or "hours to invoice".
--   job_photos.extra_work_id     its before / after photos (photo_type).
--   job_variations.extra_work_id + estimated cost + the client's written approval
--                                (who, when, how, document) — office only.
--   job_mistakes.extra_work_id   the mistake a Warranty / rework decision made.
--   decide_extra_work()          the office's decision in one transaction.
--
-- Push (0077's pg_net + Vault mechanism): an "OK first" request alerts every
-- active office/admin at once; the office's reply alerts the person who asked.
--
-- Idempotent. No temp tables. Ends with select '0144 applied'.

-- ---------------------------------------------------------------------------
-- 1. extra_work_entries
-- ---------------------------------------------------------------------------
create table if not exists extra_work_entries (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references jobs(id) on delete cascade,
  raised_by uuid references profiles(id) on delete set null default auth.uid(),
  status text not null default 'draft',
  note text,
  started_at timestamptz,
  finished_at timestamptz,
  open_reason text,
  ok_requested_at timestamptz,
  ok_answered_by uuid references profiles(id) on delete set null,
  ok_answered_at timestamptz,
  ok_reply_note text,
  sent_at timestamptz,
  outcome text,
  outcome_note text,
  outcome_by uuid references profiles(id) on delete set null,
  outcome_at timestamptz,
  variation_id uuid references job_variations(id) on delete set null,
  mistake_id uuid references job_mistakes(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.extra_work_entries'::regclass and conname = 'extra_work_entries_status_check') then
    alter table extra_work_entries add constraint extra_work_entries_status_check
      check (status in ('draft', 'waiting_ok', 'ok_given', 'ok_refused', 'sent', 'still_open'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.extra_work_entries'::regclass and conname = 'extra_work_entries_outcome_check') then
    alter table extra_work_entries add constraint extra_work_entries_outcome_check
      check (outcome is null or outcome in ('charge', 'variation', 'rework', 'absorb'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.extra_work_entries'::regclass and conname = 'extra_work_entries_lengths') then
    alter table extra_work_entries add constraint extra_work_entries_lengths check (
      (note is null or char_length(note) <= 2000)
      and (open_reason is null or char_length(open_reason) <= 500)
      and (ok_reply_note is null or char_length(ok_reply_note) <= 500)
      and (outcome_note is null or char_length(outcome_note) <= 2000));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.extra_work_entries'::regclass and conname = 'extra_work_entries_still_open_reason') then
    alter table extra_work_entries add constraint extra_work_entries_still_open_reason
      check (status <> 'still_open' or char_length(btrim(coalesce(open_reason, ''))) > 0);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.extra_work_entries'::regclass and conname = 'extra_work_entries_absorb_reason') then
    alter table extra_work_entries add constraint extra_work_entries_absorb_reason
      check (outcome is distinct from 'absorb' or char_length(btrim(coalesce(outcome_note, ''))) > 0);
  end if;
end $$;

create index if not exists extra_work_entries_job_idx on extra_work_entries (job_id);
create index if not exists extra_work_entries_raised_by_idx on extra_work_entries (raised_by);
create index if not exists extra_work_entries_undecided_idx on extra_work_entries (created_at) where outcome is null;

comment on table extra_work_entries is
  'Extra work the crew recorded (0144). The office decides charge / variation / rework / absorb. No money column.';

-- The guard: who may change what, and the stamps.
create or replace function extra_work_entries_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  caller uuid := auth.uid();
  is_office boolean := caller is not null and is_office_or_admin(caller);
begin
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  new.open_reason := nullif(btrim(coalesce(new.open_reason, '')), '');
  new.ok_reply_note := nullif(btrim(coalesce(new.ok_reply_note, '')), '');
  new.outcome_note := nullif(btrim(coalesce(new.outcome_note, '')), '');

  if tg_op = 'INSERT' then
    if caller is not null then
      new.raised_by := caller;
      new.created_at := now();
      if new.status not in ('draft', 'waiting_ok', 'sent', 'still_open') then
        raise exception 'A new extra work entry starts as a draft.' using errcode = 'MJ170';
      end if;
      new.ok_answered_by := null;
      new.ok_answered_at := null;
      new.ok_reply_note := null;
      new.outcome := null;
      new.outcome_note := null;
      new.outcome_by := null;
      new.outcome_at := null;
      new.variation_id := null;
      new.mistake_id := null;
    end if;
    if new.status = 'waiting_ok' then new.ok_requested_at := now(); end if;
    if new.status in ('sent', 'still_open') then new.sent_at := now(); end if;
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE
  new.job_id := old.job_id;
  new.raised_by := old.raised_by;
  new.created_at := old.created_at;
  new.updated_at := now();

  if caller is not null and not is_office then
    if old.outcome is not null then
      raise exception 'The office has already dealt with this extra work.' using errcode = 'MJ171';
    end if;
    -- Office-only fields stay as they were.
    new.ok_answered_by := old.ok_answered_by;
    new.ok_answered_at := old.ok_answered_at;
    new.ok_reply_note := old.ok_reply_note;
    new.outcome := old.outcome;
    new.outcome_note := old.outcome_note;
    new.outcome_by := old.outcome_by;
    new.outcome_at := old.outcome_at;
    new.variation_id := old.variation_id;
    new.mistake_id := old.mistake_id;
    if new.status is distinct from old.status then
      if new.status in ('ok_given', 'ok_refused') then
        raise exception 'Only the office can answer an OK request.' using errcode = 'MJ172';
      end if;
      if old.status = 'waiting_ok' then
        raise exception 'Wait for the office to answer before carrying on.' using errcode = 'MJ173';
      end if;
    end if;
  elsif caller is not null and is_office then
    if old.status = 'waiting_ok' and new.status in ('ok_given', 'ok_refused') then
      new.ok_answered_by := caller;
      new.ok_answered_at := now();
    elsif new.ok_answered_by is distinct from old.ok_answered_by
       or new.ok_answered_at is distinct from old.ok_answered_at then
      new.ok_answered_by := old.ok_answered_by;
      new.ok_answered_at := old.ok_answered_at;
    end if;
    if new.outcome is distinct from old.outcome then
      if new.outcome is null then
        new.outcome_by := null;
        new.outcome_at := null;
      else
        new.outcome_by := caller;
        new.outcome_at := now();
      end if;
    else
      new.outcome_by := old.outcome_by;
      new.outcome_at := old.outcome_at;
    end if;
  end if;

  if new.status is distinct from old.status then
    if new.status = 'waiting_ok' then new.ok_requested_at := now(); end if;
    if new.status in ('sent', 'still_open') then new.sent_at := now(); end if;
  end if;
  return new;
end;
$$;
revoke all on function extra_work_entries_guard() from public, anon, authenticated;

drop trigger if exists extra_work_entries_guard on extra_work_entries;
create trigger extra_work_entries_guard
  before insert or update on extra_work_entries
  for each row execute function extra_work_entries_guard();

-- May the caller still change this entry's details (materials, photos)?
create or replace function extra_work_entry_editable(p_entry uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from extra_work_entries e
     where e.id = p_entry
       and (
         is_office_or_admin(auth.uid())
         or (e.raised_by = auth.uid() and e.outcome is null and user_can_manage_job(e.job_id::text))
       )
  );
$$;
revoke all on function extra_work_entry_editable(uuid) from public, anon;
grant execute on function extra_work_entry_editable(uuid) to authenticated;

alter table extra_work_entries enable row level security;

do $$
declare pol record;
begin
  for pol in select polname from pg_policy where polrelid = 'public.extra_work_entries'::regclass and polpermissive loop
    execute format('drop policy %I on extra_work_entries', pol.polname);
  end loop;
end $$;

create policy "Office and the job's crew read extra work"
  on extra_work_entries for select to authenticated
  using ((select is_office_or_admin((select auth.uid()))) or user_can_manage_job(job_id::text));

create policy "The crew record extra work on their jobs"
  on extra_work_entries for insert to authenticated
  with check (
    (select is_office_or_admin((select auth.uid())))
    or (raised_by = (select auth.uid()) and (select licence_caller_ok()) and user_can_manage_job(job_id::text))
  );

create policy "Office, or whoever recorded it, changes extra work"
  on extra_work_entries for update to authenticated
  using ((select is_office_or_admin((select auth.uid())))
         or (raised_by = (select auth.uid()) and user_can_manage_job(job_id::text)))
  with check ((select is_office_or_admin((select auth.uid())))
              or (raised_by = (select auth.uid()) and user_can_manage_job(job_id::text)));

create policy "Office, or whoever recorded it while a draft, deletes extra work"
  on extra_work_entries for delete to authenticated
  using ((select is_office_or_admin((select auth.uid())))
         or (raised_by = (select auth.uid()) and status = 'draft' and outcome is null));

revoke all on extra_work_entries from public, anon;
grant select, insert, update, delete on extra_work_entries to authenticated;
grant all on extra_work_entries to service_role;

-- ---------------------------------------------------------------------------
-- 2. extra_work_material_options (Settings → Extra work materials)
-- ---------------------------------------------------------------------------
create table if not exists extra_work_material_options (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  unit text not null default 'each',
  sort_order int not null default 100,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.extra_work_material_options'::regclass and conname = 'extra_work_material_options_lengths') then
    alter table extra_work_material_options add constraint extra_work_material_options_lengths
      check (char_length(btrim(name)) between 1 and 120 and char_length(btrim(unit)) between 1 and 20);
  end if;
end $$;
create unique index if not exists extra_work_material_options_name_key on extra_work_material_options (lower(btrim(name)));

insert into extra_work_material_options (name, unit, sort_order)
select v.name, v.unit, v.ord
  from (values
    ('PVC pipe', 'm', 10),
    ('Fittings', 'each', 20),
    ('Glue / primer', 'each', 30),
    ('Aggregate / gravel', 'm3', 40),
    ('Concrete', 'bag', 50),
    ('Other', 'each', 100)
  ) as v(name, unit, ord)
 where not exists (select 1 from extra_work_material_options);

alter table extra_work_material_options enable row level security;

do $$
declare pol record;
begin
  for pol in select polname from pg_policy where polrelid = 'public.extra_work_material_options'::regclass and polpermissive loop
    execute format('drop policy %I on extra_work_material_options', pol.polname);
  end loop;
end $$;

create policy "Everyone signed in reads the extra work materials list"
  on extra_work_material_options for select to authenticated using (true);
create policy "Office keeps the extra work materials list"
  on extra_work_material_options for all to authenticated
  using ((select is_office_or_admin((select auth.uid()))))
  with check ((select is_office_or_admin((select auth.uid()))));

revoke all on extra_work_material_options from public, anon;
grant select, insert, update, delete on extra_work_material_options to authenticated;
grant all on extra_work_material_options to service_role;

-- ---------------------------------------------------------------------------
-- 3. extra_work_materials
-- ---------------------------------------------------------------------------
create table if not exists extra_work_materials (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references extra_work_entries(id) on delete cascade,
  job_id uuid references jobs(id) on delete cascade,
  option_id uuid references extra_work_material_options(id) on delete set null,
  name text not null,
  quantity numeric(10,2),
  unit text,
  docket_photo_path text,
  created_by uuid references profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.extra_work_materials'::regclass and conname = 'extra_work_materials_shape') then
    alter table extra_work_materials add constraint extra_work_materials_shape check (
      char_length(btrim(name)) between 1 and 200
      and (unit is null or char_length(unit) <= 20)
      and (quantity is null or quantity > 0)
      and (quantity is not null or docket_photo_path is not null));
  end if;
end $$;
create index if not exists extra_work_materials_entry_idx on extra_work_materials (entry_id);
create index if not exists extra_work_materials_job_idx on extra_work_materials (job_id);

create or replace function extra_work_materials_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  select job_id into new.job_id from extra_work_entries where id = new.entry_id;
  if new.job_id is null then
    raise exception 'That extra work entry doesn''t exist.' using errcode = 'foreign_key_violation';
  end if;
  if auth.uid() is not null then
    -- A docket photo is a money document: only the server (service role) files it.
    if tg_op = 'INSERT' then
      new.created_by := auth.uid();
      new.created_at := now();
      new.docket_photo_path := null;
    else
      new.entry_id := old.entry_id;
      new.created_by := old.created_by;
      new.created_at := old.created_at;
      new.docket_photo_path := old.docket_photo_path;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function extra_work_materials_guard() from public, anon, authenticated;

drop trigger if exists extra_work_materials_guard on extra_work_materials;
create trigger extra_work_materials_guard
  before insert or update on extra_work_materials
  for each row execute function extra_work_materials_guard();

alter table extra_work_materials enable row level security;

do $$
declare pol record;
begin
  for pol in select polname from pg_policy where polrelid = 'public.extra_work_materials'::regclass and polpermissive loop
    execute format('drop policy %I on extra_work_materials', pol.polname);
  end loop;
end $$;

create policy "Office and the job's crew read extra work materials"
  on extra_work_materials for select to authenticated
  using ((select is_office_or_admin((select auth.uid()))) or user_can_manage_job(job_id::text));
create policy "Extra work materials change while the entry can"
  on extra_work_materials for all to authenticated
  using (extra_work_entry_editable(entry_id))
  with check (extra_work_entry_editable(entry_id));

revoke all on extra_work_materials from public, anon;
grant select, insert, update, delete on extra_work_materials to authenticated;
grant all on extra_work_materials to service_role;

-- ---------------------------------------------------------------------------
-- 4. Links on existing tables
-- ---------------------------------------------------------------------------
alter table time_entries add column if not exists extra_work_id uuid references extra_work_entries(id) on delete set null;
create index if not exists time_entries_extra_work_id_idx on time_entries (extra_work_id) where extra_work_id is not null;
grant select (extra_work_id) on time_entries to authenticated;
comment on column time_entries.extra_work_id is
  'The extra work this time is for (0144). Not counted toward a stage''s allowed hours nor hours to invoice. Not money.';

alter table job_photos add column if not exists extra_work_id uuid references extra_work_entries(id) on delete set null;
create index if not exists job_photos_extra_work_id_idx on job_photos (extra_work_id) where extra_work_id is not null;

alter table job_variations add column if not exists extra_work_id uuid references extra_work_entries(id) on delete set null;
alter table job_variations add column if not exists estimated_cost_ex_gst numeric(12,2);
alter table job_variations add column if not exists client_approved_name text;
alter table job_variations add column if not exists client_approved_at date;
alter table job_variations add column if not exists client_approval_method text;
alter table job_variations add column if not exists client_approval_doc_path text;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.job_variations'::regclass and conname = 'job_variations_client_approval_check') then
    alter table job_variations add constraint job_variations_client_approval_check check (
      (client_approval_method is null or client_approval_method in ('email', 'signed', 'text_message', 'other'))
      and (client_approved_name is null or char_length(client_approved_name) <= 200)
      and (estimated_cost_ex_gst is null or estimated_cost_ex_gst >= 0));
  end if;
end $$;

alter table job_mistakes add column if not exists extra_work_id uuid references extra_work_entries(id) on delete set null;

-- Same job, work only.
create or replace function extra_work_link_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job uuid;
begin
  if new.extra_work_id is null then
    return new;
  end if;
  select job_id into v_job from extra_work_entries where id = new.extra_work_id;
  if not found then
    raise exception 'That extra work entry doesn''t exist.' using errcode = 'foreign_key_violation';
  end if;
  if v_job is distinct from new.job_id then
    raise exception 'That extra work is on another job.' using errcode = 'check_violation';
  end if;
  if tg_table_name = 'time_entries' then
    if to_jsonb(new) ->> 'entry_type' = 'travel' then
      raise exception 'Travel time can''t go against extra work.' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function extra_work_link_guard() from public, anon, authenticated;

drop trigger if exists time_entries_extra_work_guard on time_entries;
create trigger time_entries_extra_work_guard
  before insert or update of extra_work_id, job_id, entry_type on time_entries
  for each row execute function extra_work_link_guard();

drop trigger if exists job_photos_extra_work_guard on job_photos;
create trigger job_photos_extra_work_guard
  before insert or update of extra_work_id, job_id on job_photos
  for each row execute function extra_work_link_guard();

-- The variation's office-only columns: a technician's insert or update never sets them.
create or replace function job_variations_office_fields_0144()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or is_office_or_admin(auth.uid()) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.extra_work_id := null;
    new.estimated_cost_ex_gst := null;
    new.client_approved_name := null;
    new.client_approved_at := null;
    new.client_approval_method := null;
    new.client_approval_doc_path := null;
  else
    new.extra_work_id := old.extra_work_id;
    new.estimated_cost_ex_gst := old.estimated_cost_ex_gst;
    new.client_approved_name := old.client_approved_name;
    new.client_approved_at := old.client_approved_at;
    new.client_approval_method := old.client_approval_method;
    new.client_approval_doc_path := old.client_approval_doc_path;
  end if;
  return new;
end;
$$;
revoke all on function job_variations_office_fields_0144() from public, anon, authenticated;

drop trigger if exists job_variations_office_fields_0144 on job_variations;
create trigger job_variations_office_fields_0144
  before insert or update on job_variations
  for each row execute function job_variations_office_fields_0144();

-- ---------------------------------------------------------------------------
-- 5. The office's decision
-- ---------------------------------------------------------------------------
-- Errors: MJ160 not office, MJ161 already decided, MJ162 not sent yet,
-- MJ163 amount needed, MJ164 reason needed, MJ165 unknown outcome,
-- MJ166 description needed, MJ167 not found.
create or replace function decide_extra_work(
  p_entry uuid,
  p_outcome text,
  p_note text default null,
  p_amount numeric default null,
  p_estimate numeric default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  e extra_work_entries%rowtype;
  v_desc text;
  v_variation uuid;
  v_mistake uuid;
  v_category uuid;
begin
  if not is_office_or_admin(auth.uid()) then
    raise exception 'Only the office can decide what happens to extra work.' using errcode = 'MJ160';
  end if;
  select * into e from extra_work_entries where id = p_entry for update;
  if not found then
    raise exception 'That extra work entry wasn''t found.' using errcode = 'MJ167';
  end if;
  if e.outcome is not null then
    raise exception 'This extra work has already been dealt with.' using errcode = 'MJ161';
  end if;
  if e.status not in ('sent', 'still_open') then
    raise exception 'The crew haven''t sent this extra work yet.' using errcode = 'MJ162';
  end if;

  v_desc := nullif(btrim(coalesce(p_note, '')), '');
  if v_desc is null then v_desc := e.note; end if;

  if p_outcome = 'charge' then
    if p_amount is null or p_amount <= 0 then
      raise exception 'Enter the amount to charge.' using errcode = 'MJ163';
    end if;
    if v_desc is null then
      raise exception 'Describe what is being charged.' using errcode = 'MJ166';
    end if;
    insert into job_variations (job_id, custom_name, description, quantity, unit, logged_by, logged_at, extra_work_id)
    values (e.job_id, left(v_desc, 200), v_desc, 1, 'item', auth.uid(), e.created_at, e.id)
    returning id into v_variation;
    update job_variations
       set rate = round(p_amount, 2), total_amount = round(p_amount, 2),
           status = 'approved', approved_by = auth.uid(), approved_at = now()
     where id = v_variation;
    update time_entries set variation_id = v_variation where extra_work_id = e.id and entry_type = 'work';
  elsif p_outcome = 'variation' then
    if v_desc is null then
      raise exception 'Describe the variation.' using errcode = 'MJ166';
    end if;
    insert into job_variations (job_id, custom_name, description, quantity, unit, logged_by, logged_at,
                                extra_work_id, estimated_cost_ex_gst)
    values (e.job_id, left(v_desc, 200), v_desc, 1, 'item', auth.uid(), e.created_at,
            e.id, case when p_estimate is not null and p_estimate >= 0 then round(p_estimate, 2) end)
    returning id into v_variation;
    update time_entries set variation_id = v_variation where extra_work_id = e.id and entry_type = 'work';
  elsif p_outcome = 'rework' then
    select id into v_category from mistake_categories where lower(btrim(name)) = lower('Install error (rework)') limit 1;
    insert into job_mistakes (job_id, description, category_id, status, occurred_on, extra_work_id)
    values (e.job_id, coalesce(v_desc, 'Rework'), v_category, 'open',
            (e.created_at at time zone 'Australia/Melbourne')::date, e.id)
    returning id into v_mistake;
    insert into mistake_cost_lines (mistake_id, kind, source, source_id)
    select v_mistake, 'labour', 'time_entry', t.id
      from time_entries t
     where t.extra_work_id = e.id and t.entry_type = 'work'
       and not exists (select 1 from mistake_cost_lines l where l.source = 'time_entry' and l.source_id = t.id);
  elsif p_outcome = 'absorb' then
    if nullif(btrim(coalesce(p_note, '')), '') is null then
      raise exception 'Say why this isn''t being charged.' using errcode = 'MJ164';
    end if;
  else
    raise exception 'Pick Charge, Variation, Warranty / rework or Absorb.' using errcode = 'MJ165';
  end if;

  update extra_work_entries
     set outcome = p_outcome,
         outcome_note = case when p_outcome = 'absorb' then btrim(p_note) else v_desc end,
         variation_id = v_variation,
         mistake_id = v_mistake
   where id = e.id;

  return jsonb_build_object('variation_id', v_variation, 'mistake_id', v_mistake);
end;
$$;
revoke all on function decide_extra_work(uuid, text, text, numeric, numeric) from public, anon;
grant execute on function decide_extra_work(uuid, text, text, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Push: OK-first requests to the office, the office's reply to the crew
-- ---------------------------------------------------------------------------
create or replace function notify_extra_work()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_url text;
  v_secret text;
  v_job record;
  v_name text;
  v_body text;
  v_staff uuid;
  v_title text;
begin
  if auth.role() is distinct from 'authenticated' then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;
  if new.status not in ('waiting_ok', 'ok_given', 'ok_refused') then
    return new;
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_function_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_internal_secret';
  if v_url is null or v_secret is null then
    return new;
  end if;

  select job_number, title into v_job from jobs where id = new.job_id;

  if new.status = 'waiting_ok' then
    select full_name into v_name from profiles where id = new.raised_by;
    v_body := regexp_replace(coalesce(new.note, 'Extra work needs an OK before they start.'), '\s+', ' ', 'g');
    if length(v_body) > 140 then v_body := rtrim(left(v_body, 139)) || '…'; end if;
    v_body := concat(coalesce(v_name, 'The crew'), ': ', v_body);
    v_title := concat('OK needed — #', v_job.job_number, ' ', coalesce(v_job.title, ''));
    for v_staff in
      select id from profiles where role in ('office', 'admin') and is_active is not false
    loop
      continue when v_staff = auth.uid();
      perform net.http_post(
        url := v_url,
        body := jsonb_build_object('userId', v_staff, 'notification', jsonb_build_object(
          'title', v_title, 'body', v_body,
          'data', jsonb_build_object('type', 'extra_work_ok', 'jobId', new.job_id, 'entryId', new.id))),
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', v_secret),
        timeout_milliseconds := 5000);
    end loop;
  elsif tg_op = 'UPDATE' and old.status = 'waiting_ok' and new.raised_by is not null
        and new.raised_by is distinct from auth.uid() then
    v_title := case when new.status = 'ok_given'
                    then concat('OK to go ahead — #', v_job.job_number)
                    else concat('Don''t go ahead — #', v_job.job_number) end;
    v_body := coalesce(new.ok_reply_note,
                case when new.status = 'ok_given' then 'The office said go ahead with the extra work.'
                     else 'The office said not to do the extra work.' end);
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object('userId', new.raised_by, 'notification', jsonb_build_object(
        'title', v_title, 'body', left(v_body, 150),
        'data', jsonb_build_object('type', 'extra_work_reply', 'jobId', new.job_id, 'entryId', new.id))),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', v_secret),
      timeout_milliseconds := 5000);
  end if;
  return new;
exception when others then
  raise warning 'extra work push not queued (entry %): %', new.id, sqlerrm;
  return new;
end;
$$;
revoke execute on function notify_extra_work() from public, anon, authenticated;

drop trigger if exists extra_work_entries_notify on extra_work_entries;
create trigger extra_work_entries_notify
  after insert or update of status on extra_work_entries
  for each row execute function notify_extra_work();

-- ---------------------------------------------------------------------------
-- 7. Replication: the crew's entries sync to their phones (named columns only)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'powersync') then
    if not exists (select 1 from pg_publication_tables where pubname = 'powersync' and tablename = 'extra_work_entries') then
      execute 'alter publication powersync add table extra_work_entries';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'powersync' and tablename = 'extra_work_materials') then
      execute 'alter publication powersync add table extra_work_materials';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'powersync' and tablename = 'extra_work_material_options') then
      execute 'alter publication powersync add table extra_work_material_options';
    end if;
  end if;
end $$;

select apply_deactivated_guard();

-- ---------------------------------------------------------------------------
-- 8. End state
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  n int;
begin
  foreach t in array array['extra_work_entries', 'extra_work_materials', 'extra_work_material_options'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception '0144: RLS is off on %', t;
    end if;
    if has_table_privilege('anon', 'public.' || t, 'select') then
      raise exception '0144: anon can read %', t;
    end if;
    if not has_table_privilege('authenticated', 'public.' || t, 'select') then
      raise exception '0144: authenticated cannot read %', t;
    end if;
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t
                and column_name ~* '(rate|cost|price|amount|total|sell|margin|charge|fee|value|paid|gst|invoice)'
                and column_name !~* '(_id$)') then
      raise exception '0144: a money-named column on %', t;
    end if;
    if exists (select 1 from pg_policy where polrelid = ('public.' || t)::regclass and polpermissive
                and polcmd in ('w', 'd', '*')
                and coalesce(pg_get_expr(polqual, polrelid), '') in ('true', '')) then
      raise exception '0144: an open write policy on %', t;
    end if;
  end loop;

  select count(*) into n from pg_policy where polrelid = 'public.extra_work_entries'::regclass and polpermissive;
  if n <> 4 then
    raise exception '0144: expected 4 permissive policies on extra_work_entries, found %', n;
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'extra_work_entries_guard') then
    raise exception '0144: entries guard missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'extra_work_materials_guard') then
    raise exception '0144: materials guard missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'time_entries_extra_work_guard') then
    raise exception '0144: time entries guard missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'job_variations_office_fields_0144') then
    raise exception '0144: variation office-fields trigger missing';
  end if;
  if not has_column_privilege('authenticated', 'public.time_entries', 'extra_work_id', 'select') then
    raise exception '0144: time_entries.extra_work_id not granted';
  end if;
  if has_function_privilege('anon', 'public.decide_extra_work(uuid, text, text, numeric, numeric)', 'execute') then
    raise exception '0144: anon can run decide_extra_work';
  end if;
  if (select prosecdef from pg_proc where proname = 'decide_extra_work') then
    raise exception '0144: decide_extra_work must run as the caller';
  end if;
  if exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace
              where s.nspname = 'public' and c.relname = 'extra_work_entries')
     and not exists (select 1 from pg_policy where polrelid = 'public.extra_work_entries'::regclass
                      and polname = 'deactivated_staff_blocked') then
    raise exception '0144: deactivated-staff guard missing on extra_work_entries';
  end if;
end $$;

select '0144 applied' as result;
