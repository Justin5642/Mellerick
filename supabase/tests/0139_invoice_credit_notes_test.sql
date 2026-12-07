-- ============================================================================
-- GATE TEST for 0139 — credit notes to builders.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/0139_invoice_credit_notes_test.sql
--   or paste the whole file into the Supabase SQL editor AFTER 0139.
--
-- ONE DO BLOCK, SELF-UNDOING — see the 0073 test's header. Calls run as a real
-- technician, then a real office/admin user, under the `authenticated` role.
-- Trust only the final "0139 PASSED" row.
--
-- Needs an active technician and an active office/admin profile.
-- ============================================================================

do $$
declare
  res text[] := '{}';   -- 'scenario|expected|actual'
  tech uuid;
  office uuid;
  cust uuid := gen_random_uuid();
  job1 uuid := gen_random_uuid();
  job2 uuid := gen_random_uuid();
  inv uuid := gen_random_uuid();
  inv_draft uuid := gen_random_uuid();
  inv_cancelled uuid := gen_random_uuid();
  po1 uuid := gen_random_uuid();
  po_other uuid := gen_random_uuid();
  cn1 uuid := gen_random_uuid();
  cn2 uuid := gen_random_uuid();
  cn3 uuid := gen_random_uuid();
  lines jsonb := '[{"name":"Grease trap","quantity":2,"unit_price":100},{"name":"Bollard","quantity":1,"unit_price":50.5}]';
  rec invoice_credit_notes;
  n int;
  v numeric;
  outcome text;
  line text;
  parts text[];
  failures text := '';
  n_fail int := 0;
begin
  begin
    select id into tech from profiles
     where role = 'technician' and coalesce(is_active, true) and not coalesce(limited_access, false) limit 1;
    select id into office from profiles
     where role in ('office', 'admin') and coalesce(is_active, true) and not coalesce(limited_access, false) limit 1;
    if tech is null or office is null then
      raise exception 'fixture missing: need an active technician and an active office/admin user';
    end if;

    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    insert into customers (id, name) values (cust, '0139 Builder');
    insert into jobs (id, customer_id, title, status) values (job1, cust, '0139 job', 'completed');
    insert into jobs (id, customer_id, title, status) values (job2, cust, '0139 other job', 'completed');
    insert into purchase_orders (id, job_id, po_number, total_value) values (po1, job1, '0139-PO-1', 5000);
    insert into purchase_orders (id, job_id, po_number, total_value) values (po_other, job2, '0139-PO-2', 900);
    insert into invoices (id, customer_id, job_id, title, subtotal, tax_amount, total, tax_rate, status, customer_po)
      values (inv, cust, job1, '0139 invoice', 1000, 100, 1100, 10, 'sent', '0139-PO-1');
    insert into invoices (id, customer_id, job_id, title, subtotal, tax_amount, total, status)
      values (inv_draft, cust, job1, '0139 draft', 1000, 100, 1100, 'draft');
    insert into invoices (id, customer_id, job_id, title, subtotal, tax_amount, total, status)
      values (inv_cancelled, cust, job1, '0139 cancelled', 1000, 100, 1100, 'cancelled');

    res := res || format('anon may read|false|%s', has_table_privilege('anon', 'public.invoice_credit_notes', 'select'));
    res := res || format('anon may issue|false|%s',
      has_function_privilege('anon', 'issue_invoice_credit_note(jsonb, jsonb, boolean)', 'execute'));
    res := res || format('not in a publication|0|%s',
      (select count(*) from pg_publication_tables where tablename in ('invoice_credit_notes', 'invoice_credit_note_lines')));

    -- ------------------------------------------------------------ technician
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    begin
      perform issue_invoice_credit_note(jsonb_build_object('id', cn1, 'invoice_id', inv, 'reason', 'po_item_removed',
                                                           'description', 'x'), lines, false);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('technician cannot issue|MJ154|%s', outcome);

    -- ------------------------------------------------------------ office
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);

    begin
      perform issue_invoice_credit_note(jsonb_build_object('id', cn1, 'invoice_id', inv_draft, 'reason', 'po_item_removed',
                                                           'description', 'x'), lines, false);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('draft invoice refused|MJ151|%s', outcome);

    begin
      perform issue_invoice_credit_note(jsonb_build_object('id', cn1, 'invoice_id', inv_cancelled, 'reason', 'po_item_removed',
                                                           'description', 'x'), lines, false);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('cancelled invoice refused|MJ152|%s', outcome);

    begin
      perform issue_invoice_credit_note(jsonb_build_object('id', cn1, 'invoice_id', inv, 'purchase_order_id', po_other,
                                                           'reason', 'po_item_removed', 'description', 'x'), lines, false);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('another job''s PO refused|MJ153|%s', outcome);

    begin
      perform issue_invoice_credit_note(jsonb_build_object('id', cn1, 'invoice_id', inv, 'reason', 'po_item_removed',
                                                           'description', 'x'), '[]'::jsonb, false);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('no lines refused|MJ155|%s', outcome);

    begin
      perform issue_invoice_credit_note(jsonb_build_object('id', cn1, 'invoice_id', inv, 'reason', 'because',
                                                           'description', 'x'), lines, false);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('unknown reason refused|23514|%s', outcome);

    perform issue_invoice_credit_note(jsonb_build_object('id', cn1, 'invoice_id', inv, 'purchase_order_id', po1,
                                                         'reason', 'po_item_removed',
                                                         'description', '  Builder took the grease trap off PO 0139-PO-1  '),
                                      lines, true);
    select * into rec from invoice_credit_notes where id = cn1;
    res := res || format('issued|issued|%s', rec.status);
    res := res || format('subtotal from the lines|250.50|%s', rec.subtotal);
    res := res || format('GST as on the invoice|25.05|%s', rec.tax_amount);
    res := res || format('total|275.55|%s', rec.total);
    res := res || format('made by the caller|true|%s', rec.created_by = office);
    res := res || format('numbered from 1001|true|%s', rec.credit_number >= 1001);
    res := res || format('job and customer from the invoice|true|%s', rec.job_id = job1 and rec.customer_id = cust);
    res := res || format('PO number kept|0139-PO-1|%s', rec.po_number);
    res := res || format('description trimmed|Builder took the grease trap off PO 0139-PO-1|%s', rec.description);
    res := res || format('PO value before|5000.00|%s', rec.po_value_before);
    res := res || format('PO value after|4749.50|%s', rec.po_value_after);
    select total_value into v from purchase_orders where id = po1;
    res := res || format('PO lowered by the credit|4749.50|%s', v);
    select count(*) into n from invoice_credit_note_lines where credit_note_id = cn1;
    res := res || format('two lines|2|%s', n);
    select count(*) into n from invoice_events where invoice_id = inv and kind = 'credit_note_issued';
    res := res || format('issue logged|1|%s', n);

    perform issue_invoice_credit_note(jsonb_build_object('id', cn1, 'invoice_id', inv, 'purchase_order_id', po1,
                                                         'reason', 'po_item_removed', 'description', 'again'), lines, true);
    select count(*) into n from invoice_credit_notes where invoice_id = inv;
    res := res || format('a retry adds nothing|1|%s', n);
    select total_value into v from purchase_orders where id = po1;
    res := res || format('a retry does not lower the PO again|4749.50|%s', v);

    begin
      perform issue_invoice_credit_note(jsonb_build_object('id', cn2, 'invoice_id', inv, 'reason', 'scope_reduced',
                                                           'description', 'too much'),
                                        '[{"name":"Rest","quantity":1,"unit_price":800}]'::jsonb, false);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('credits beyond the invoice refused|MJ150|%s', outcome);

    begin
      insert into invoice_credit_notes (invoice_id, reason, description, subtotal, tax_amount, total)
        values (inv, 'other', 'direct', 10, 1, 11);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('direct insert refused|42501|%s', outcome);

    begin
      insert into invoice_credit_note_lines (credit_note_id, name, quantity, unit_price, amount)
        values (cn1, 'sneaky', 1, 5, 5);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('direct line insert refused|42501|%s', outcome);

    begin
      update invoice_credit_notes set subtotal = 10, tax_amount = 1, total = 11 where id = cn1;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('amounts locked once issued|MJ157|%s', outcome);

    begin
      update invoice_credit_notes set status = 'void', void_reason = '  ' where id = cn1;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('void needs a reason|MJ156|%s', outcome);

    begin
      delete from invoice_credit_notes where id = cn1;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('never deleted|42501|%s', outcome);

    -- technician sees and changes nothing
    perform set_config('request.jwt.claims', json_build_object('sub', tech::text, 'role', 'authenticated')::text, true);
    select count(*) into n from invoice_credit_notes where id = cn1;
    res := res || format('technician reads no credit note|0|%s', n);
    select count(*) into n from invoice_credit_note_lines where credit_note_id = cn1;
    res := res || format('technician reads no lines|0|%s', n);
    update invoice_credit_notes set status = 'void', void_reason = 'tech' where id = cn1;
    perform set_config('request.jwt.claims', json_build_object('sub', office::text, 'role', 'authenticated')::text, true);
    select status into outcome from invoice_credit_notes where id = cn1;
    res := res || format('technician cannot void|issued|%s', outcome);

    update invoice_credit_notes set status = 'void', void_reason = 'Wrong invoice', xero_credit_note_id = 'X-1' where id = cn1;
    select * into rec from invoice_credit_notes where id = cn1;
    res := res || format('office voids|void|%s', rec.status);
    res := res || format('void stamps who|true|%s', rec.voided_by = office and rec.voided_at is not null);
    res := res || format('Xero link may be recorded|X-1|%s', rec.xero_credit_note_id);
    select count(*) into n from invoice_events where invoice_id = inv and kind = 'credit_note_voided';
    res := res || format('void logged|1|%s', n);

    begin
      update invoice_credit_notes set status = 'issued' where id = cn1;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('void is final|MJ157|%s', outcome);

    begin
      perform issue_invoice_credit_note(jsonb_build_object('id', cn3, 'invoice_id', inv, 'reason', 'price_adjustment',
                                                           'description', 'reissue'),
                                        '[{"name":"Rest","quantity":1,"unit_price":800}]'::jsonb, false);
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('a void credit frees the room|ALLOWED|%s', outcome);

    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    begin
      delete from invoices where id = inv;
      outcome := 'ALLOWED';
    exception when others then outcome := sqlstate;
    end;
    res := res || format('an invoice with credits is not deleted|23503|%s', outcome);

    raise exception using errcode = 'ZX001', message = 'undo test changes';
  exception when sqlstate 'ZX001' then
    null;
  end;

  if coalesce(array_length(res, 1), 0) = 0 then
    raise exception 'test recorded no scenarios';
  end if;
  foreach line in array res loop
    parts := string_to_array(line, '|');
    parts[3] := case parts[3] when 't' then 'true' when 'f' then 'false' else parts[3] end;
    if parts[2] is distinct from parts[3] then
      n_fail := n_fail + 1;
      failures := failures || format(E'\n  - %s: expected %s, got %s', parts[1], parts[2], parts[3]);
    end if;
  end loop;
  if n_fail > 0 then
    raise exception E'0139 gate FAILED — % of % scenario(s):%', n_fail, array_length(res, 1), failures;
  end if;
end;
$$;

select '0139 PASSED' as result;
