-- ============================================================================
-- Credit notes to builders — when a builder takes something off their PO after
-- we've invoiced it.
--
-- STATUS: applied 2026-12-08 (gate test passed). Was: Paste this file into the Supabase SQL editor,
-- then supabase/tests/0139_invoice_credit_notes_test.sql, and trust only its
-- final "0139 PASSED" row. Then change this line to applied and add the ledger
-- row ('0139','invoice_credit_notes'). No PowerSync redeploy (in no stream).
--
-- WHY (Justin, 7 Dec 2026): "Sometimes we have to supply credit notes for our
-- builders when they delete something off our purchase orders … something very
-- neat and easily to track and transparent".
--
-- WHAT THIS DOES
--   1. invoice_credit_notes — one credit note against one invoice: its own
--      number (CN-1001 on…), the job, the builder PO it relates to (and that
--      PO's number at the time), why (po_item_removed / scope_reduced /
--      price_adjustment / other), what was taken off (description), the date,
--      ex-GST subtotal, GST, total; issued → void (final, with a reason);
--      the PO's value before and after when the office lowered it with the
--      credit; the Xero credit note it became. Who made it and when.
--   2. invoice_credit_note_lines — what is credited, line by line (name,
--      description, quantity, unit price, amount, optionally the PO's cost
--      centre line). Read-only to clients: written only by the function below.
--   3. issue_invoice_credit_note(note, lines, lower_po) — the one door in.
--      SECURITY DEFINER; refuses anyone but an active office/admin user. One
--      transaction: works out the amounts from the lines (GST as on the
--      invoice), writes the credit note and its lines, and — when asked —
--      lowers the builder PO's value by the credit (ex GST), recording before
--      and after. A retry with the same id answers the same credit note.
--   4. Guard trigger: the invoice exists and isn't cancelled; the PO is on the
--      invoice's job; the credits on an invoice (void ones aside) never add up
--      to more than the invoice (ex GST). Once issued nothing about the credit
--      changes — only void (with a reason, stamped who/when; final) and the
--      Xero link. A credit note is never deleted: the trail stays.
--   5. The invoice log (0127) gains credit_note_issued / _voided / _emailed /
--      _xero; issue and void are written by the database, so every path logs.
--   6. Deleting an invoice that has credit notes is refused (on delete
--      restrict) — cancel it instead.
--   MONEY TABLES → office/admin only (ONE select + ONE update policy on the
--   header, ONE select policy on the lines; policies dropped by enumeration
--   first); explicit grants; anon nothing; in no publication; end state
--   asserted. Idempotent, no temp tables.
-- ============================================================================

create sequence if not exists invoice_credit_note_number_seq start with 1001;

create table if not exists invoice_credit_notes (
  id uuid primary key default gen_random_uuid(),
  credit_number integer not null default nextval('invoice_credit_note_number_seq'),
  invoice_id uuid not null references invoices(id) on delete restrict,
  job_id uuid references jobs(id) on delete set null,
  purchase_order_id uuid references purchase_orders(id) on delete set null,
  customer_id uuid references customers(id) on delete set null,
  po_number text,
  reason text not null,
  description text not null,
  issued_on date not null default ((now() at time zone 'Australia/Melbourne')::date),
  subtotal numeric(12,2) not null,
  tax_amount numeric(12,2) not null default 0,
  total numeric(12,2) not null,
  status text not null default 'issued',
  void_reason text,
  voided_by uuid references profiles(id) on delete set null,
  voided_at timestamptz,
  po_value_before numeric(12,2),
  po_value_after numeric(12,2),
  xero_credit_note_id text,
  xero_credit_note_number text,
  xero_allocated boolean not null default false,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invoice_credit_notes_number_key unique (credit_number),
  constraint invoice_credit_notes_xero_key unique (xero_credit_note_id),
  constraint invoice_credit_notes_reason_check
    check (reason in ('po_item_removed', 'scope_reduced', 'price_adjustment', 'other')),
  constraint invoice_credit_notes_status_check check (status in ('issued', 'void')),
  constraint invoice_credit_notes_description_len
    check (char_length(btrim(description)) between 1 and 2000),
  constraint invoice_credit_notes_amounts
    check (subtotal > 0 and tax_amount >= 0 and total = subtotal + tax_amount),
  constraint invoice_credit_notes_void_reason
    check (status <> 'void' or char_length(btrim(coalesce(void_reason, ''))) > 0),
  constraint invoice_credit_notes_void_reason_len check (void_reason is null or char_length(void_reason) <= 500),
  constraint invoice_credit_notes_po_number_len check (po_number is null or char_length(po_number) <= 100)
);

create index if not exists invoice_credit_notes_invoice_idx on invoice_credit_notes (invoice_id);
create index if not exists invoice_credit_notes_job_idx on invoice_credit_notes (job_id);
create index if not exists invoice_credit_notes_issued_idx on invoice_credit_notes (issued_on desc, credit_number desc);

create table if not exists invoice_credit_note_lines (
  id uuid primary key default gen_random_uuid(),
  credit_note_id uuid not null references invoice_credit_notes(id) on delete cascade,
  sort_order integer not null default 0,
  name text not null,
  description text,
  quantity numeric(12,3) not null,
  unit_price numeric(12,2) not null,
  amount numeric(12,2) not null,
  po_cost_center_id uuid references po_cost_centers(id) on delete set null,
  constraint invoice_credit_note_lines_name_len check (char_length(btrim(name)) between 1 and 500),
  constraint invoice_credit_note_lines_description_len check (description is null or char_length(description) <= 2000),
  constraint invoice_credit_note_lines_amounts
    check (quantity > 0 and unit_price >= 0 and amount = round(quantity * unit_price, 2))
);

create index if not exists invoice_credit_note_lines_note_idx on invoice_credit_note_lines (credit_note_id, sort_order);

-- The invoice's own foreign key: an invoice with credit notes can't be deleted.
do $$
declare con record;
begin
  for con in
    select conname from pg_constraint
     where conrelid = 'public.invoice_credit_notes'::regclass and contype = 'f'
       and confrelid = 'public.invoices'::regclass and confdeltype <> 'r'
  loop
    execute format('alter table invoice_credit_notes drop constraint %I', con.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.invoice_credit_notes'::regclass
                  and contype = 'f' and confrelid = 'public.invoices'::regclass) then
    alter table invoice_credit_notes add constraint invoice_credit_notes_invoice_id_fkey
      foreign key (invoice_id) references invoices(id) on delete restrict;
  end if;
end $$;

-- The invoice log learns the credit-note kinds (0127's check, by definition) --
do $$
declare con record;
begin
  if to_regclass('public.invoice_events') is null then return; end if;
  for con in
    select conname from pg_constraint
     where conrelid = 'public.invoice_events'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%kind%'
  loop
    execute format('alter table invoice_events drop constraint %I', con.conname);
  end loop;
  alter table invoice_events add constraint invoice_events_kind_check check (kind in (
    'created', 'edited', 'emailed', 'marked_sent', 'xero_pushed', 'xero_updated',
    'payment_recorded', 'payment_removed', 'paid_in_xero', 'marked_paid',
    'credit_note_issued', 'credit_note_voided', 'credit_note_emailed', 'credit_note_xero'
  ));
end $$;

-- Guard -----------------------------------------------------------------------
create or replace function invoice_credit_notes_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  caller uuid := auth.uid();
  inv record;
  po record;
  credited numeric;
begin
  if tg_op = 'INSERT' then
    select id, job_id, customer_id, status, subtotal, customer_po into inv from invoices where id = new.invoice_id;
    if inv.id is null then
      raise exception using errcode = 'MJ158', message = 'That invoice was not found.';
    end if;
    if inv.status = 'cancelled' then
      raise exception using errcode = 'MJ152', message = 'That invoice is cancelled.';
    end if;
    new.job_id := inv.job_id;
    new.customer_id := inv.customer_id;
    if new.purchase_order_id is not null then
      select id, job_id, po_number into po from purchase_orders where id = new.purchase_order_id;
      if po.id is null or inv.job_id is null or po.job_id is distinct from inv.job_id then
        raise exception using errcode = 'MJ153', message = 'That purchase order is not on this invoice''s job.';
      end if;
      new.po_number := po.po_number;
    else
      new.po_number := nullif(btrim(coalesce(inv.customer_po, '')), '');
    end if;
    new.description := btrim(new.description);
    new.total := new.subtotal + new.tax_amount;
    if caller is not null then
      new.created_by := caller;
      new.created_at := now();
      new.status := 'issued';
      new.void_reason := null;
      new.voided_by := null;
      new.voided_at := null;
      new.xero_credit_note_id := null;
      new.xero_credit_note_number := null;
      new.xero_allocated := false;
    end if;
    new.updated_at := now();
    if new.status = 'issued' then
      select coalesce(sum(subtotal), 0) into credited from invoice_credit_notes
       where invoice_id = new.invoice_id and status = 'issued' and id <> new.id;
      if credited + new.subtotal > coalesce(inv.subtotal, 0) then
        raise exception using errcode = 'MJ150',
          message = format('Credits on this invoice would come to more than the invoice (%s of %s ex GST).',
                           credited + new.subtotal, coalesce(inv.subtotal, 0));
      end if;
    end if;
    return new;
  end if;

  -- UPDATE: everything but void and the Xero link is fixed once issued.
  if new.id is distinct from old.id
     or new.credit_number is distinct from old.credit_number
     or new.invoice_id is distinct from old.invoice_id
     or new.purchase_order_id is distinct from old.purchase_order_id
     or new.reason is distinct from old.reason
     or new.description is distinct from old.description
     or new.issued_on is distinct from old.issued_on
     or new.subtotal is distinct from old.subtotal
     or new.tax_amount is distinct from old.tax_amount
     or new.total is distinct from old.total
     or new.po_value_before is distinct from old.po_value_before
     or new.po_value_after is distinct from old.po_value_after
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception using errcode = 'MJ157',
      message = 'A credit note can''t be changed once issued — void it and issue a new one.';
  end if;
  -- Kept as they were (a job or PO deleted since sets these null — let that through).
  if new.job_id is not null and new.job_id is distinct from old.job_id then new.job_id := old.job_id; end if;
  if new.customer_id is not null and new.customer_id is distinct from old.customer_id then new.customer_id := old.customer_id; end if;
  new.po_number := old.po_number;

  if old.status = 'void' and new.status <> 'void' then
    raise exception using errcode = 'MJ157', message = 'A void credit note stays void.';
  end if;
  if old.status = 'void' then
    new.void_reason := old.void_reason;
    new.voided_by := old.voided_by;
    new.voided_at := old.voided_at;
  elsif new.status = 'void' then
    new.void_reason := btrim(coalesce(new.void_reason, ''));
    if new.void_reason = '' then
      raise exception using errcode = 'MJ156', message = 'Say why the credit note is void.';
    end if;
    if caller is not null then
      new.voided_by := caller;
      new.voided_at := now();
    end if;
  else
    new.void_reason := null;
    new.voided_by := null;
    new.voided_at := null;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function invoice_credit_notes_guard() from public, anon, authenticated;

drop trigger if exists invoice_credit_notes_guard on invoice_credit_notes;
create trigger invoice_credit_notes_guard
  before insert or update on invoice_credit_notes
  for each row execute function invoice_credit_notes_guard();

-- The log: issue and void, whoever writes them ----------------------------------
create or replace function invoice_credit_notes_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if to_regclass('public.invoice_events') is null then return null; end if;
  begin
    if tg_op = 'INSERT' then
      insert into invoice_events (invoice_id, kind, actor_id, detail)
      values (new.invoice_id, 'credit_note_issued', new.created_by,
              jsonb_build_object('credit_note_id', new.id, 'credit_number', new.credit_number,
                                 'subtotal', new.subtotal, 'total', new.total, 'reason', new.reason,
                                 'po_number', new.po_number,
                                 'po_value_before', new.po_value_before, 'po_value_after', new.po_value_after));
    elsif new.status = 'void' and old.status <> 'void' then
      insert into invoice_events (invoice_id, kind, actor_id, detail)
      values (new.invoice_id, 'credit_note_voided', new.voided_by,
              jsonb_build_object('credit_note_id', new.id, 'credit_number', new.credit_number,
                                 'total', new.total, 'void_reason', left(new.void_reason, 500)));
    end if;
  exception when others then
    raise warning 'invoice log: credit note event not recorded (%)', sqlstate;
  end;
  return null;
end;
$$;
revoke all on function invoice_credit_notes_log() from public, anon, authenticated;

drop trigger if exists invoice_credit_notes_log on invoice_credit_notes;
create trigger invoice_credit_notes_log
  after insert or update of status on invoice_credit_notes
  for each row execute function invoice_credit_notes_log();

-- The one door in -------------------------------------------------------------
create or replace function issue_invoice_credit_note(p_note jsonb, p_lines jsonb, p_lower_po boolean default false)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  caller uuid := auth.uid();
  v_id uuid;
  v_invoice uuid;
  v_po uuid;
  inv record;
  existing record;
  line jsonb;
  i integer := 0;
  q numeric;
  p numeric;
  sub numeric := 0;
  tax numeric;
  po_before numeric;
  po_after numeric;
  v_issued date;
begin
  if caller is null or not is_office_or_admin(caller) or not licence_caller_ok() then
    raise exception using errcode = 'MJ154', message = 'Only the office can issue credit notes.';
  end if;

  begin
    v_id := (p_note ->> 'id')::uuid;
    v_invoice := (p_note ->> 'invoice_id')::uuid;
    v_po := nullif(p_note ->> 'purchase_order_id', '')::uuid;
    v_issued := coalesce(nullif(p_note ->> 'issued_on', '')::date, (now() at time zone 'Australia/Melbourne')::date);
  exception when others then
    raise exception using errcode = 'MJ155', message = 'Something was missing from the credit note.';
  end;
  if v_id is null or v_invoice is null then
    raise exception using errcode = 'MJ155', message = 'Something was missing from the credit note.';
  end if;

  select id, invoice_id into existing from invoice_credit_notes where id = v_id;
  if existing.id is not null then
    if existing.invoice_id <> v_invoice then
      raise exception using errcode = 'MJ155', message = 'Something was missing from the credit note.';
    end if;
    return v_id;  -- a retry: already issued
  end if;

  select id, status, tax_amount, tax_rate, job_id into inv from invoices where id = v_invoice;
  if inv.id is null then
    raise exception using errcode = 'MJ158', message = 'That invoice was not found.';
  end if;
  if inv.status = 'draft' then
    raise exception using errcode = 'MJ151', message = 'This invoice hasn''t been sent — change the invoice instead.';
  end if;

  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 100 then
    raise exception using errcode = 'MJ155', message = 'Add at least one line to credit.';
  end if;
  for line in select * from jsonb_array_elements(p_lines) loop
    begin
      q := (line ->> 'quantity')::numeric;
      p := (line ->> 'unit_price')::numeric;
    exception when others then
      raise exception using errcode = 'MJ155', message = 'Each line needs a quantity and a price.';
    end;
    if q is null or p is null or q <= 0 or p < 0 then
      raise exception using errcode = 'MJ155', message = 'Each line needs a quantity and a price.';
    end if;
    sub := sub + round(q * p, 2);
  end loop;
  if sub <= 0 then
    raise exception using errcode = 'MJ155', message = 'The credit must be more than $0.';
  end if;
  tax := case when coalesce(inv.tax_amount, 0) = 0 then 0 else round(sub * coalesce(inv.tax_rate, 10) / 100, 2) end;

  if p_lower_po and v_po is not null then
    select coalesce(total_value, 0) into po_before from purchase_orders where id = v_po and job_id = inv.job_id;
    if po_before is not null then
      po_after := greatest(0, po_before - sub);
    end if;
  end if;

  insert into invoice_credit_notes (id, invoice_id, purchase_order_id, reason, description, issued_on,
                                    subtotal, tax_amount, total, po_value_before, po_value_after)
  values (v_id, v_invoice, v_po, coalesce(p_note ->> 'reason', ''), coalesce(p_note ->> 'description', ''), v_issued,
          sub, tax, sub + tax, po_before, po_after);

  for line in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    q := (line ->> 'quantity')::numeric;
    p := (line ->> 'unit_price')::numeric;
    insert into invoice_credit_note_lines (credit_note_id, sort_order, name, description, quantity, unit_price, amount, po_cost_center_id)
    values (v_id, i, btrim(coalesce(line ->> 'name', '')), nullif(btrim(coalesce(line ->> 'description', '')), ''),
            q, p, round(q * p, 2),
            (select id from po_cost_centers
              where id = nullif(line ->> 'po_cost_center_id', '')::uuid and po_id = v_po));
  end loop;

  if po_after is not null then
    update purchase_orders set total_value = po_after where id = v_po;
  end if;
  return v_id;
end;
$$;
revoke all on function issue_invoice_credit_note(jsonb, jsonb, boolean) from public, anon;
grant execute on function issue_invoice_credit_note(jsonb, jsonb, boolean) to authenticated, service_role;

-- RLS -------------------------------------------------------------------------
alter table invoice_credit_notes enable row level security;
alter table invoice_credit_note_lines enable row level security;

do $$
declare pol record;
begin
  for pol in select polname, polrelid::regclass as tbl from pg_policy
              where polrelid in ('public.invoice_credit_notes'::regclass, 'public.invoice_credit_note_lines'::regclass) loop
    execute format('drop policy %I on %s', pol.polname, pol.tbl);
  end loop;
end $$;

create policy "Office reads credit notes" on invoice_credit_notes for select to authenticated
  using ((select is_office_or_admin((select auth.uid()))));
create policy "Office voids credit notes" on invoice_credit_notes for update to authenticated
  using ((select is_office_or_admin((select auth.uid()))))
  with check ((select is_office_or_admin((select auth.uid()))));
create policy "Office reads credit note lines" on invoice_credit_note_lines for select to authenticated
  using ((select is_office_or_admin((select auth.uid()))));

revoke all on invoice_credit_notes from public, anon, authenticated;
revoke all on invoice_credit_note_lines from public, anon, authenticated;
grant select, update on invoice_credit_notes to authenticated;
grant select on invoice_credit_note_lines to authenticated;
grant all on invoice_credit_notes, invoice_credit_note_lines to service_role;
revoke all on sequence invoice_credit_note_number_seq from public, anon, authenticated;
grant usage, select on sequence invoice_credit_note_number_seq to service_role;

-- Assert the end state ----------------------------------------------------------
do $$
declare n int;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.invoice_credit_notes'::regclass)
     or not (select relrowsecurity from pg_class where oid = 'public.invoice_credit_note_lines'::regclass) then
    raise exception '0139: RLS is off on a credit note table';
  end if;
  select count(*) into n from pg_policy where polrelid = 'public.invoice_credit_notes'::regclass;
  if n <> 2 then raise exception '0139: expected 2 policies on invoice_credit_notes, found %', n; end if;
  select count(*) into n from pg_policy where polrelid = 'public.invoice_credit_note_lines'::regclass;
  if n <> 1 then raise exception '0139: expected 1 policy on invoice_credit_note_lines, found %', n; end if;
  if exists (select 1 from pg_policy
              where polrelid in ('public.invoice_credit_notes'::regclass, 'public.invoice_credit_note_lines'::regclass)
                and (not polpermissive
                     or coalesce(pg_get_expr(polqual, polrelid), '') not like '%is_office_or_admin%')) then
    raise exception '0139: a credit note policy is not office/admin only';
  end if;
  if has_table_privilege('anon', 'public.invoice_credit_notes', 'select')
     or has_table_privilege('anon', 'public.invoice_credit_note_lines', 'select') then
    raise exception '0139: anon can read credit notes';
  end if;
  if has_table_privilege('authenticated', 'public.invoice_credit_notes', 'insert')
     or has_table_privilege('authenticated', 'public.invoice_credit_notes', 'delete')
     or has_table_privilege('authenticated', 'public.invoice_credit_note_lines', 'insert')
     or has_table_privilege('authenticated', 'public.invoice_credit_note_lines', 'update')
     or has_table_privilege('authenticated', 'public.invoice_credit_note_lines', 'delete') then
    raise exception '0139: clients can write credit notes other than through issue_invoice_credit_note()';
  end if;
  if not has_table_privilege('authenticated', 'public.invoice_credit_notes', 'select') then
    raise exception '0139: authenticated cannot read credit notes';
  end if;
  if exists (select 1 from pg_publication_tables
              where tablename in ('invoice_credit_notes', 'invoice_credit_note_lines')) then
    raise exception '0139: a credit note table is in a publication';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'invoice_credit_notes_guard'
                  and tgrelid = 'public.invoice_credit_notes'::regclass) then
    raise exception '0139: guard trigger missing';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.invoice_credit_notes'::regclass
                  and contype = 'f' and confrelid = 'public.invoices'::regclass and confdeltype = 'r') then
    raise exception '0139: deleting an invoice with credit notes is not refused';
  end if;
  if has_function_privilege('anon', 'issue_invoice_credit_note(jsonb, jsonb, boolean)', 'execute')
     or has_function_privilege('authenticated', 'invoice_credit_notes_guard()', 'execute') then
    raise exception '0139: function grants are wrong';
  end if;
  if to_regclass('public.invoice_events') is not null and not exists (
       select 1 from pg_constraint where conrelid = 'public.invoice_events'::regclass and contype = 'c'
          and pg_get_constraintdef(oid) like '%credit_note_issued%') then
    raise exception '0139: the invoice log does not take credit-note rows';
  end if;
end $$;

select '0139 applied' as result;
