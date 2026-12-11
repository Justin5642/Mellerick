"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ReceiptText } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatInvoiceNumber } from "@/lib/utils";
import { attachCredits } from "@/lib/credit-notes-read";
import {
  NEGATIVE_INVOICE_MESSAGE,
  NO_CREDIT_TARGET_MESSAGE,
  NO_JOB_CREDIT_MESSAGE,
  creditNoteHref,
  creditTargets,
  type CreditTarget,
  type CreditTargetRef,
} from "@/lib/negative-invoice";

// Shown on New / Edit Invoice when the lines add up to less than $0: the form
// won't save it as a tax invoice, and each of the job's issued invoices with
// something left to credit gets a "Credit note on INV-x" link that opens it
// with the credit note dialog filled in (lib/negative-invoice.ts). Office/admin
// pages; the job's invoices are read as the signed-in user (RLS).

const money = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function NegativeInvoiceNotice({
  jobId,
  subtotal,
  description,
  excludeInvoiceId,
}: {
  jobId: string | null;
  subtotal: number;
  description: string;
  excludeInvoiceId?: string;
}) {
  const [targets, setTargets] = useState<CreditTarget[] | null>(null);

  useEffect(() => {
    if (!jobId) { setTargets([]); return; }
    let live = true;
    const supabase = createClient();
    supabase
      .from("invoices")
      .select("id, invoice_number, subtotal, status")
      .eq("job_id", jobId)
      .then(async ({ data, error }) => {
        if (!live) return;
        const refs = error ? [] : await attachCredits(supabase, (data ?? []) as CreditTargetRef[]);
        if (live) setTargets(creditTargets(refs, excludeInvoiceId));
      });
    return () => { live = false; };
  }, [jobId, excludeInvoiceId]);

  const amount = Math.abs(subtotal);
  return (
    <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900 space-y-2">
      <p className="font-medium">{NEGATIVE_INVOICE_MESSAGE}</p>
      {targets === null ? (
        <p className="text-red-800">Looking for the job&apos;s invoices…</p>
      ) : !jobId ? (
        <p>{NO_JOB_CREDIT_MESSAGE}</p>
      ) : targets.length === 0 ? (
        <p>{NO_CREDIT_TARGET_MESSAGE}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {targets.map((t) => (
            <Link
              key={t.id}
              href={creditNoteHref(t.id, amount, description)}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3 py-2 font-medium text-red-800 hover:bg-red-100"
            >
              <ReceiptText className="h-4 w-4" />
              Credit note of {money(amount)} ex GST on {formatInvoiceNumber(t.invoice_number ?? "")}
              <span className="font-normal text-red-700">({money(t.room)} left to credit)</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
