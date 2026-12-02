-- Gate test for 0133. Read-only: one DO block, then the PASSED row.
-- Trust only the final "0133 PASSED" row; anything else is a red error.
do $$
declare
  seq text := pg_get_serial_sequence('public.invoices', 'invoice_number');
  cur bigint;
  app_max bigint;
  xero_max bigint := 0;
  stamp text;
begin
  stamp := obj_description(seq::regclass, 'pg_class');
  if coalesce(stamp, '') not like '0133 skipped forward%' then
    raise exception '0133 FAILED: the sequence was not skipped forward (no stamp)';
  end if;
  execute format('select last_value from %s', seq) into cur;
  select coalesce(max(invoice_number), 0) into app_max from public.invoices;
  if to_regclass('public.xero_invoices') is not null then
    execute $q$ select coalesce(max(invoice_number::bigint), 0) from public.xero_invoices
                where type = 'ACCREC' and invoice_number ~ '^[0-9]{1,12}$' $q$ into xero_max;
  end if;
  -- Invoices made since the skip push app_max up with the sequence, so only
  -- check the sequence is past them all and past Xero's highest.
  if cur < app_max then
    raise exception '0133 FAILED: sequence % is behind the highest invoice %', cur, app_max;
  end if;
  if xero_max > 0 and cur < xero_max then
    raise exception '0133 FAILED: sequence % is behind Xero''s highest sales invoice %', cur, xero_max;
  end if;
  raise notice '0133: %', stamp;
end $$;

select '0133 PASSED' as result;
