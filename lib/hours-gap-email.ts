// The directors' weekly hours gap email (lib/hours-gap.ts). Sent once per pay
// week, only to active directors (profiles.is_director — 0145, a draft, not
// applied yet), so it carries the gap in dollars when the report has them.
// Every value is escaped.

import { PROBLEM_LABELS, type HoursGapReport, type ProblemKind } from "./hours-gap";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const h = (n: number) => `${n.toLocaleString("en-AU", { maximumFractionDigits: 1 })} h`;
const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-AU")}`;
const pct = (n: number | null) => (n === null ? "—" : `${n}%`);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function periodLabel(start: string, end: string): string {
  const d = (k: string) => `${Number(k.slice(8, 10))} ${MONTHS[Number(k.slice(5, 7)) - 1]}`;
  return `${d(start)} – ${d(end)} ${end.slice(0, 4)}`;
}

export const TOP_PEOPLE = 5;

export function buildHoursGapEmail(report: HoursGapReport, pageUrl: string): { subject: string; html: string; text: string } {
  const t = report.totals;
  const dollars = t.gapDollars !== null;
  const label = periodLabel(report.period.start, report.period.end);
  const subject = `Hours gap ${label}: ${h(t.gap)}${dollars ? ` (${money(t.gapDollars!)})` : ""} not clocked to jobs`;

  const top = report.people.slice(0, TOP_PEOPLE);
  const problemCounts = new Map<ProblemKind, number>();
  for (const p of report.problems) problemCounts.set(p.kind, (problemCounts.get(p.kind) ?? 0) + 1);

  const lines = [
    `Hours gap — pay week ${label}`,
    ``,
    `Paid ${h(t.paid)} (worked ${h(t.work)}, leave ${h(t.leave)}, public holidays ${h(t.holiday)})`,
    `Clocked to jobs ${h(t.job)} · non-job time ${h(t.nonJob)}`,
    `Gap ${h(t.gap)} (${pct(t.gapPct)})${dollars ? ` · ${money(t.gapDollars!)}` : ""}`,
    ``,
    `Biggest gaps:`,
    ...top.map((p) => `• ${p.name}: ${h(p.gap)} (${pct(p.gapPct)})${p.gapDollars !== null ? ` · ${money(p.gapDollars)}` : ""}${p.nonJob ? ` — ${h(p.nonJob)} non-job` : ""}`),
    ``,
    problemCounts.size ? `Data problems: ${[...problemCounts].map(([k, n]) => `${PROBLEM_LABELS[k]} ${n}`).join(", ")}` : `No data problems.`,
    report.unmatchedStaff.length ? `Not paired with Xero: ${report.unmatchedStaff.map((s) => s.full_name ?? "Unnamed").join(", ")}` : ``,
    ``,
    `Open the report: ${pageUrl}`,
  ].filter((l, i, a) => !(l === "" && a[i - 1] === ""));

  const row = (cells: string[], bold = false) =>
    `<tr>${cells.map((c, i) => `<td style="padding:4px 8px;border-bottom:1px solid #e2e8f0;${i ? "text-align:right;" : ""}${bold ? "font-weight:600;" : ""}">${c}</td>`).join("")}</tr>`;
  const head = ["Person", "Worked paid", "Job", "Non-job", "Gap", ...(dollars ? ["Gap $"] : [])];
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:14px;color:#0f172a">
<h2 style="margin:0 0 4px">Hours gap — pay week ${esc(label)}</h2>
<p style="margin:0 0 12px;color:#475569">Paid ${esc(h(t.paid))} (worked ${esc(h(t.work))}, leave ${esc(h(t.leave))}, public holidays ${esc(h(t.holiday))}). Clocked to jobs ${esc(h(t.job))}; non-job time ${esc(h(t.nonJob))}.</p>
<p style="margin:0 0 12px;font-size:18px"><strong>Gap ${esc(h(t.gap))}</strong> (${esc(pct(t.gapPct))})${dollars ? ` · <strong>${esc(money(t.gapDollars!))}</strong>` : ""}</p>
<table style="border-collapse:collapse;margin-bottom:12px">${row(head, true)}${top
    .map((p) => row([esc(p.name), esc(h(p.work)), esc(h(p.job)), esc(h(p.nonJob)), `${esc(h(p.gap))} (${esc(pct(p.gapPct))})`, ...(dollars ? [esc(p.gapDollars === null ? "—" : money(p.gapDollars))] : [])]))
    .join("")}</table>
<p style="margin:0 0 8px">${problemCounts.size ? `Data problems: ${[...problemCounts].map(([k, n]) => `${esc(PROBLEM_LABELS[k])} ${n}`).join(", ")}` : "No data problems."}</p>
${report.unmatchedStaff.length ? `<p style="margin:0 0 8px">Not paired with Xero: ${report.unmatchedStaff.map((s) => esc(s.full_name ?? "Unnamed")).join(", ")}</p>` : ""}
<p><a href="${esc(pageUrl)}">Open the hours gap report</a></p>
</div>`;
  return { subject, html, text: lines.join("\n") };
}
