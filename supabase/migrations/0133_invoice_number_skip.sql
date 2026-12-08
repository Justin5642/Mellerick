-- ============================================================================
-- Invoice numbers: skip forward 1,000 (Justin, 2 Dec 2026).
--
-- STATUS: DRAFT — SUPERSEDED, not applied; do not paste. On 8 Dec 2026 the sequence was set
-- by hand so the next app invoice is 28000 (comment stamped '0133 skipped forward …',
-- so a paste of this file would do nothing and its test would fail). Was: Paste this file into the Supabase SQL editor,
-- then supabase/tests/0133_invoice_number_skip_test.sql, and trust only its
-- final "0133 PASSED" row. Then change this line to applied and add the ledger
-- row ('0133','invoice_number_skip'). No PowerSync redeploy, no type change.
--
-- WHY. Invoices made in the app take invoices.invoice_number from its serial
-- (0019 started it after Xero's numbers) and push that number to Xero as the
-- InvoiceNumber. Invoices typed straight into Xero use the same plain numbers,
-- so the two now overlap. Jumping the app's sequence 1,000 ahead gives clear
-- space.
--
-- WHAT. The next app invoice gets the highest number seen + 1,001, where
-- "highest" is the greatest of: the sequence's current value, the highest
-- invoices.invoice_number, and the highest plain-number sales invoice in the
-- Xero copy (xero_invoices, 0105; skipped if that table isn't there).
--
-- ONCE ONLY. A paste run twice must not jump twice: the sequence's comment is
-- stamped '0133 skipped forward …' and a second run sees it and does nothing.
-- No temp tables; ends with a select.
-- ============================================================================

do $$
declare
  seq text := pg_get_serial_sequence('public.invoices', 'invoice_number');
  cur bigint;
  app_max bigint;
  xero_max bigint := 0;
  target bigint;
  stamp text;
begin
  if seq is null then
    raise exception 'invoices.invoice_number has no sequence';
  end if;

  select obj_description(seq::regclass, 'pg_class') into stamp;
  if coalesce(stamp, '') like '0133 skipped forward%' then
    raise notice '0133: already applied (%), nothing to do', stamp;
    return;
  end if;

  execute format('select last_value from %s', seq) into cur;
  select coalesce(max(invoice_number), 0) into app_max from public.invoices;
  if to_regclass('public.xero_invoices') is not null then
    execute $q$
      select coalesce(max(invoice_number::bigint), 0)
      from public.xero_invoices
      where type = 'ACCREC' and invoice_number ~ '^[0-9]{1,12}$'
    $q$ into xero_max;
  end if;

  target := greatest(cur, app_max, xero_max) + 1000;
  perform setval(seq, target, true);  -- next invoice = target + 1
  execute format('comment on sequence %s is %L', seq,
    format('0133 skipped forward to %s on %s (was %s; app max %s; Xero max %s)',
           target, current_date, cur, app_max, xero_max));
end $$;

-- End state: the stamp is there, and the next number is past every invoice.
do $$
declare
  seq text := pg_get_serial_sequence('public.invoices', 'invoice_number');
  cur bigint;
  app_max bigint;
begin
  if coalesce(obj_description(seq::regclass, 'pg_class'), '') not like '0133 skipped forward%' then
    raise exception 'ASSERTION FAILED: 0133 stamp missing on %', seq;
  end if;
  execute format('select last_value from %s', seq) into cur;
  select coalesce(max(invoice_number), 0) into app_max from public.invoices;
  if cur < app_max + 1000 then
    raise exception 'ASSERTION FAILED: sequence at % is not 1,000 past the highest invoice %', cur, app_max;
  end if;
end $$;

select '0133 applied' as result;
