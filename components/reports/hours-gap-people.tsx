"use client";

import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { PROBLEM_LABELS, nonJobLabel, type HoursGapPerson } from "@/lib/hours-gap";

// Reports → Hours gap: one row per person (biggest gap first); click a person
// for each day. Dollars arrive only for the director (the page asks the
// database, which refuses anyone else) — `gapDollars` is null otherwise.

const h = (n: number) => (n === 0 ? "—" : n.toLocaleString("en-AU", { maximumFractionDigits: 2 }));
const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-AU")}`;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayLabel = (k: string) => `${DAYS[new Date(`${k}T12:00:00Z`).getUTCDay()]} ${Number(k.slice(8, 10))}/${Number(k.slice(5, 7))}`;

export function HoursGapPeople({ people, withDollars }: { people: HoursGapPerson[]; withDollars: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!people.length) return <p className="text-sm text-slate-500">Nobody paired with Xero yet — press Sync from Xero.</p>;
  const th = "py-2 px-2 text-right font-medium whitespace-nowrap";
  const td = "py-1.5 px-2 text-right whitespace-nowrap";
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-slate-500">
          <tr className="border-b border-slate-200">
            <th className="py-2 px-2 text-left font-medium">Person</th>
            <th className={th}>Paid</th>
            <th className={th}>Worked paid</th>
            <th className={th}>Leave / PH</th>
            <th className={th}>Job</th>
            <th className={th}>Non-job</th>
            <th className={th}>Gap</th>
            <th className={th}>Gap %</th>
            {withDollars && <th className={th}>Gap $</th>}
          </tr>
        </thead>
        <tbody>
          {people.map((p) => {
            const isOpen = open === p.staffId;
            return (
              <Fragment key={p.staffId}>
                <tr className={`border-b border-slate-100 cursor-pointer hover:bg-slate-50 ${p.flagged ? "bg-amber-50/60" : ""}`} onClick={() => setOpen(isOpen ? null : p.staffId)}>
                  <td className="py-1.5 px-2 text-left">
                    <button type="button" className="inline-flex items-center gap-1 font-medium text-slate-800" aria-expanded={isOpen}>
                      {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      {p.name}
                    </button>
                    {p.timesheet !== "approved" && (
                      <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{p.timesheet === "none" ? "No timesheet" : "Timesheet not approved"}</span>
                    )}
                  </td>
                  <td className={td}>{h(p.paid)}</td>
                  <td className={td}>{h(p.work)}</td>
                  <td className={td}>{h(p.leave + p.holiday)}</td>
                  <td className={td}>{h(p.job)}</td>
                  <td className={td} title={Object.entries(p.nonJobByCode).map(([c, v]) => `${nonJobLabel(c)} ${v} h`).join(", ")}>{h(p.nonJob)}</td>
                  <td className={`${td} font-semibold ${p.flagged ? "text-amber-700" : ""}`}>{h(p.gap)}</td>
                  <td className={`${td} ${p.flagged ? "text-amber-700 font-semibold" : ""}`}>{p.gapPct === null ? "—" : `${p.gapPct}%`}</td>
                  {withDollars && <td className={`${td} font-semibold`}>{p.gapDollars === null ? "—" : money(p.gapDollars)}</td>}
                </tr>
                {isOpen && (
                  <tr className="border-b border-slate-100 bg-slate-50">
                    <td colSpan={withDollars ? 9 : 8} className="px-4 py-2">
                      <table className="w-full text-xs">
                        <thead className="text-slate-500">
                          <tr>
                            <th className="py-1 text-left font-medium">Day</th>
                            <th className="py-1 text-right font-medium">Paid</th>
                            <th className="py-1 text-right font-medium">Worked</th>
                            <th className="py-1 text-right font-medium">Leave / PH</th>
                            <th className="py-1 text-right font-medium">Job</th>
                            <th className="py-1 text-right font-medium">Non-job</th>
                            <th className="py-1 pl-3 text-left font-medium">Problems</th>
                          </tr>
                        </thead>
                        <tbody>
                          {p.days.map((d) => (
                            <tr key={d.date} className="border-t border-slate-200">
                              <td className="py-1">{dayLabel(d.date)}</td>
                              <td className="py-1 text-right">{h(d.paid)}</td>
                              <td className="py-1 text-right">{h(d.work)}</td>
                              <td className="py-1 text-right">{h(d.leave + d.holiday)}</td>
                              <td className="py-1 text-right">{h(d.job)}</td>
                              <td className="py-1 text-right">{h(d.nonJob)}</td>
                              <td className="py-1 pl-3 text-amber-700">{d.problems.map((k) => PROBLEM_LABELS[k]).join(" · ")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
