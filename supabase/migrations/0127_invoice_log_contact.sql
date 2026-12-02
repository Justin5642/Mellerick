-- ============================================================================
-- Invoices: a contact / supervisor, a site for manual invoices, and a log.
--
-- STATUS: applied 2026-12-02 (gate test passed). Was: Paste this file into the Supabase SQL
-- editor, then supabase/tests/0127_invoice_log_contact_test.sql, and trust
-- only its final "0127 PASSED" row. Then change this line to applied, add the
-- ledger row ('0127','invoice_log_contact') and regenerate types. No PowerSync
-- redeploy: invoice_events is in no publication, and the two new invoices
-- columns reach office devices through office_invoices' `invoices.*` like any
-- other column (nothing on the phone reads them).
--
-- WHY (Justin, 1 Dec 2026):
--   "Invoices — Contact/Supervisor name field added."
--   "Log tab under the job (in the invoice section) so we know if an invoice
--    has been sent (like Simpro)."
--   "A manual invoice from Invoices so the office can just add a manual
--    invoice instead of it having to track through a technician."
--
-- WHAT THIS ADDS
--   invoices.contact_name  free text (<= 200): the builder's supervisor or
--                          contact. Printed as "Attn:" on the invoice in
--                          place of the customer's own contact.
--   invoices.site_id       optional site for an invoice with no job (a manual
--                          invoice). Printed as the job site. An invoice on a
--                          job keeps printing the job's site.
--   invoice_events         one row per thing that happened to an invoice:
--                          created, edited, emailed (to whom, file names, job
--                          report or not), pushed / updated in Xero, payment
--                          recorded / removed, paid in Xero. The app writes
--                          the emailed / Xero / payment rows from its routes;
--                          created and edited are written HERE by triggers on
--                          invoices, so every path (web, phone outbox,
--                          approvals, Day Works) is logged.
--     actor_id             forced to the caller (auth.uid()); the service role
--                          (Xero poll, backfill) keeps what it sets.
--     detail               jsonb: addresses, file names, changed field names;
--                          a payment's amount for payment rows only.
--   Office/admin only — invoices are office/admin by RLS, and a payment row
--   carries an amount: ONE FOR ALL policy on is_office_or_admin(), every other
--   policy dropped by enumeration first. Clients may read and add rows, never
--   change or delete them (the log is append-only; deleting the invoice
--   removes its log by cascade). Granted to authenticated + service_role,
--   revoked from anon. In no publication.
--   Backfill, once per invoice with no log yet: created (its created_at and
--   created_by), each recorded payment, and either "pushed to Xero" (an
--   xero_invoice_id) or "sent" (status sent/overdue/paid), and "paid" when
--   paid with no payment rows. Backfilled rows say so (detail.backfilled) and
--   the page shows them without a time.
--
-- Idempotent. No temp tables (the SQL editor doesn't keep them between
-- statements — see 0117). Ends by asserting the end state.
-- ============================================================================

-- ---------------------------------------------------------------- invoices
alter table invoices add column if not exists contact_name text;
alter table invoices drop constraint if exists invoices_contact_name_len;
alter table invoices add constraint invoices_contact_name_len
  check (contact_name is null or char_length(contact_name) <= 200);

alter table invoices add column if not exists site_id uuid references sites(id) on delete set null;
create index if not exists invoices_site_idx on invoices (site_id) where site_id is not null;

comment on column invoices.contact_name is
  'Contact / supervisor for this invoice (0127). Printed as Attn: in place of the customer''s own contact.';
comment on column invoices.site_id is
  'Site for an invoice with no job (0127). An invoice on a job prints the job''s site.';

-- ---------------------------------------------------------------- invoice_events
create table if not exists invoice_events (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  kind text not null,
  actor_id uuid references profiles(id) on delete set null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table invoice_events drop constraint if exists invoice_events_kind_check;
alter table invoice_events add constraint invoice_events_kind_check check (kind in (
  'created', 'edited', 'emailed', 'marked_sent', 'xero_pushed', 'xero_updated',
  'payment_recorded', 'payment_removed', 'paid_in_xero', 'marked_paid'
));
alter table invoice_events drop constraint if exists invoice_events_detail_object;
alter table invoice_events add constraint invoice_events_detail_object
  check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 8000);

create index if not exists invoice_events_invoice_idx on invoice_events (invoice_id, created_at);

-- Who did it is the caller, and when is now — never what a client sent. The
-- service role (no auth.uid()) keeps what it set, so the backfill and the
-- Xero poll can say when.
create or replace function invoice_events_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null then
    new.actor_id := auth.uid();
    new.created_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists invoice_events_stamp on invoice_events;
create trigger invoice_events_stamp
  before insert on invoice_events
  for each row execute function invoice_events_stamp();

-- ---------------------------------------------------------------- RLS
alter table invoice_events enable row level security;

do $$
declare p record;
begin
  for p in select polname from pg_policy where polrelid = 'public.invoice_events'::regclass loop
    execute format('drop policy %I on public.invoice_events', p.polname);
  end loop;
end;
$$;
create policy "Office/admin manage the invoice log" on invoice_events for all
  to authenticated
  using (is_office_or_admin(auth.uid())) with check (is_office_or_admin(auth.uid()));

revoke all on invoice_events from anon, public, authenticated;
grant select, insert on invoice_events to authenticated;
grant all on invoice_events to service_role;

comment on table invoice_events is
  'Invoice activity log (0127): created, edited, emailed, Xero, payments. Office/admin only. Append-only for clients.';

-- ---------------------------------------------------------------- created / edited
-- Written by the database so every path is logged. A failure to log never
-- fails the invoice write: it is reported as a warning and the write goes on.
create or replace function invoices_log_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  changed text[] := '{}';
begin
  begin
    if tg_op = 'INSERT' then
      insert into invoice_events (invoice_id, kind, actor_id, detail)
      values (new.id, 'created', coalesce(auth.uid(), new.created_by),
              jsonb_build_object('manual', new.job_id is null));
      return new;
    end if;

    -- Edits by a signed-in user only: the Xero poll and other service-role
    -- writes have their own rows, and status / amount_paid / xero id / sync
    -- flags are not edits.
    if auth.uid() is null then
      return new;
    end if;
    if new.title is distinct from old.title then changed := array_append(changed, 'title'); end if;
    if new.customer_id is distinct from old.customer_id then changed := array_append(changed, 'customer'); end if;
    if new.job_id is distinct from old.job_id then changed := array_append(changed, 'job'); end if;
    if new.site_id is distinct from old.site_id then changed := array_append(changed, 'site'); end if;
    if new.contact_name is distinct from old.contact_name then changed := array_append(changed, 'contact'); end if;
    if new.due_date is distinct from old.due_date then changed := array_append(changed, 'due_date'); end if;
    if new.customer_po is distinct from old.customer_po then changed := array_append(changed, 'customer_po'); end if;
    if new.notes is distinct from old.notes then changed := array_append(changed, 'notes'); end if;
    if new.work_description is distinct from old.work_description then changed := array_append(changed, 'work_description'); end if;
    if new.subtotal is distinct from old.subtotal or new.total is distinct from old.total then
      changed := array_append(changed, 'lines');
    end if;
    if new.is_progress_claim is distinct from old.is_progress_claim
       or new.claim_number is distinct from old.claim_number
       or new.claim_contract_value is distinct from old.claim_contract_value
       or new.claim_previous is distinct from old.claim_previous then
      changed := array_append(changed, 'progress_claim');
    end if;
    if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
      changed := array_append(changed, 'cancelled');
    end if;
    if array_length(changed, 1) > 0 then
      insert into invoice_events (invoice_id, kind, actor_id, detail)
      values (new.id, 'edited', auth.uid(), jsonb_build_object('fields', to_jsonb(changed)));
    end if;
  exception when others then
    raise warning 'invoice log: could not record % on invoice % (%)', lower(tg_op), new.id, sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function invoices_log_event() from public, anon, authenticated;

drop trigger if exists invoices_log_event on invoices;
create trigger invoices_log_event
  after insert or update on invoices
  for each row execute function invoices_log_event();

-- ---------------------------------------------------------------- backfill
-- Once per invoice: only invoices with no log at all are filled.
insert into invoice_events (invoice_id, kind, actor_id, detail, created_at)
select i.id, 'created', i.created_by,
       jsonb_build_object('manual', i.job_id is null, 'backfilled', true),
       coalesce(i.created_at, now())
  from invoices i
 where not exists (select 1 from invoice_events e where e.invoice_id = i.id);

-- Recorded payments (0081). The created row above makes these invoices "have
-- a log", so key this on backfilled-created rows instead.
do $$
begin
  if to_regclass('public.invoice_payments') is not null then
    insert into invoice_events (invoice_id, kind, actor_id, detail, created_at)
    select p.invoice_id, 'payment_recorded', p.recorded_by,
           jsonb_build_object('amount', p.amount, 'paid_on', p.paid_on, 'method', p.method,
                              'payment_id', p.id, 'backfilled', true),
           p.created_at
      from invoice_payments p
     where exists (select 1 from invoice_events e where e.invoice_id = p.invoice_id
                     and e.kind = 'created' and (e.detail ->> 'backfilled') = 'true')
       and not exists (select 1 from invoice_events e where e.invoice_id = p.invoice_id
                         and e.kind = 'payment_recorded' and (e.detail ->> 'payment_id') = p.id::text);
  end if;
end;
$$;

insert into invoice_events (invoice_id, kind, actor_id, detail, created_at)
select i.id,
       case when i.xero_invoice_id is not null then 'xero_pushed' else 'marked_sent' end,
       null, jsonb_build_object('backfilled', true),
       coalesce(i.updated_at, i.created_at, now())
  from invoices i
 where (i.xero_invoice_id is not null or i.status in ('sent', 'overdue', 'paid'))
   and exists (select 1 from invoice_events e where e.invoice_id = i.id
                 and e.kind = 'created' and (e.detail ->> 'backfilled') = 'true')
   and not exists (select 1 from invoice_events e where e.invoice_id = i.id
                     and e.kind in ('xero_pushed', 'marked_sent'));

insert into invoice_events (invoice_id, kind, actor_id, detail, created_at)
select i.id, 'marked_paid', null, jsonb_build_object('backfilled', true),
       coalesce(i.paid_at, i.updated_at, now())
  from invoices i
 where i.status = 'paid'
   and exists (select 1 from invoice_events e where e.invoice_id = i.id
                 and e.kind = 'created' and (e.detail ->> 'backfilled') = 'true')
   and not exists (select 1 from invoice_events e where e.invoice_id = i.id
                     and e.kind in ('payment_recorded', 'marked_paid', 'paid_in_xero'));

-- ---------------------------------------------------------------- end state
do $$
declare
  n int;
  q text;
  c text;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name = 'invoices' and column_name = 'contact_name') then
    raise exception '0127: invoices.contact_name missing';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name = 'invoices' and column_name = 'site_id') then
    raise exception '0127: invoices.site_id missing';
  end if;
  if not (has_column_privilege('authenticated', 'public.invoices', 'contact_name', 'select')
          and has_column_privilege('authenticated', 'public.invoices', 'contact_name', 'insert')
          and has_column_privilege('authenticated', 'public.invoices', 'contact_name', 'update')
          and has_column_privilege('authenticated', 'public.invoices', 'site_id', 'select')
          and has_column_privilege('authenticated', 'public.invoices', 'site_id', 'insert')
          and has_column_privilege('authenticated', 'public.invoices', 'site_id', 'update')) then
    raise exception '0127: signed-in users cannot read/write the new invoices columns';
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.invoice_events'::regclass) then
    raise exception '0127: RLS is off on invoice_events';
  end if;
  select count(*) into n from pg_policy where polrelid = 'public.invoice_events'::regclass;
  if n <> 1 then raise exception '0127: invoice_events has % policies, expected 1', n; end if;
  select pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid) into q, c
    from pg_policy where polrelid = 'public.invoice_events'::regclass;
  if q is null or q not like '%is_office_or_admin%' or c is null or c not like '%is_office_or_admin%'
     or (select polcmd from pg_policy where polrelid = 'public.invoice_events'::regclass) <> '*'
     or not (select polpermissive from pg_policy where polrelid = 'public.invoice_events'::regclass) then
    raise exception '0127: the invoice_events policy is not the office/admin FOR ALL policy';
  end if;

  if has_table_privilege('anon', 'public.invoice_events', 'select')
     or has_table_privilege('anon', 'public.invoice_events', 'insert')
     or has_table_privilege('anon', 'public.invoice_events', 'update')
     or has_table_privilege('anon', 'public.invoice_events', 'delete') then
    raise exception '0127: anon can reach invoice_events';
  end if;
  if has_table_privilege('authenticated', 'public.invoice_events', 'update')
     or has_table_privilege('authenticated', 'public.invoice_events', 'delete') then
    raise exception '0127: signed-in users can change or delete the invoice log';
  end if;
  if not (has_table_privilege('authenticated', 'public.invoice_events', 'select')
          and has_table_privilege('authenticated', 'public.invoice_events', 'insert')
          and has_table_privilege('service_role', 'public.invoice_events', 'insert')) then
    raise exception '0127: a grant the app needs is missing';
  end if;
  if exists (select 1 from pg_publication_tables where tablename = 'invoice_events') then
    raise exception '0127: invoice_events is in a publication';
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'invoice_events_stamp'
                  and tgrelid = 'public.invoice_events'::regclass and tgenabled <> 'D') then
    raise exception '0127: the stamp trigger is missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'invoices_log_event'
                  and tgrelid = 'public.invoices'::regclass and tgenabled <> 'D') then
    raise exception '0127: the invoices log trigger is missing';
  end if;
  if not (select prosecdef from pg_proc where oid = 'public.invoices_log_event()'::regprocedure) then
    raise exception '0127: invoices_log_event is not SECURITY DEFINER';
  end if;
  if has_function_privilege('authenticated', 'public.invoices_log_event()', 'execute')
     or has_function_privilege('anon', 'public.invoices_log_event()', 'execute') then
    raise exception '0127: clients can call invoices_log_event';
  end if;
  if exists (select 1 from invoices i where not exists (select 1 from invoice_events e where e.invoice_id = i.id)) then
    raise exception '0127: an invoice has no log after the backfill';
  end if;
end;
$$;

notify pgrst, 'reload schema';

select '0127 applied' as result;
