import Link from "next/link";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { checkQuoteRate, type TradeRate } from "@/lib/overhead";
import { pct, rate } from "@/components/overhead/format";

// Quote check (overhead calculator, build step 6): each hourly labour rate on
// the quote against the loaded cost per trade, with a warning when the margin
// falls below the floor (Overhead → Settings). Admin only — loaded cost is
// built from wages; the quote page renders this only for admins.

export interface QuoteCheckLine {
  name: string;
  quantity: number;
  unitPrice: number;
}

const TRADE_LABEL: Record<string, string> = { qualified: "Qualified", apprentice: "Apprentice" };

export function QuoteCheck({ lines, trades, marginFloorPct, estimated }: { lines: QuoteCheckLine[]; trades: TradeRate[]; marginFloorPct: number; estimated: boolean }) {
  if (trades.length === 0) {
    return (
      <Card>
        <CardContent className="p-4 text-sm text-slate-500">
          Quote check: no loaded costs yet. Fill in the{" "}
          <Link href="/dashboard/overhead/employees" className="underline">employee cost sheets</Link> to see whether this
          quote&apos;s labour rate covers cost.
        </CardContent>
      </Card>
    );
  }
  const checks = lines.map((l) => ({ line: l, results: checkQuoteRate(l.unitPrice, trades, marginFloorPct) }));
  const anyBelow = checks.some((c) => c.results.some((r) => r.belowFloor));

  return (
    <Card className={anyBelow ? "border-red-200" : undefined}>
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          {anyBelow ? <AlertTriangle className="w-4 h-4 text-red-600" /> : <CheckCircle2 className="w-4 h-4 text-green-600" />}
          Quote check — labour rate against loaded cost
          <span className="text-xs font-normal text-slate-400">(admins only · floor {pct(marginFloorPct)}{estimated ? " · hours estimated" : ""})</span>
        </div>
        {lines.length === 0 ? (
          <p className="text-sm text-slate-600">
            No hourly labour lines on this quote. Loaded cost:{" "}
            {trades.map((t) => `${TRADE_LABEL[t.trade] ?? t.trade} ${rate(t.loadedCostPerHour)}/h`).join(" · ")}.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs text-slate-500">
              <tr className="text-right">
                <th className="text-left font-medium py-1">Labour line</th>
                <th className="font-medium py-1">Sell rate</th>
                <th className="text-left font-medium py-1 pl-4">Trade</th>
                <th className="font-medium py-1">Loaded cost</th>
                <th className="font-medium py-1">Margin /h</th>
                <th className="font-medium py-1">Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {checks.flatMap(({ line, results }, li) =>
                results.map((r, ri) => (
                  <tr key={`${li}-${r.trade}`} className={`text-right ${r.belowFloor ? "text-red-700" : ""}`}>
                    <td className="text-left py-1.5">{ri === 0 ? `${line.name} (${line.quantity} h)` : ""}</td>
                    <td className="py-1.5">{ri === 0 ? rate(line.unitPrice) : ""}</td>
                    <td className="text-left py-1.5 pl-4 text-slate-600">{TRADE_LABEL[r.trade] ?? r.trade}</td>
                    <td className="py-1.5">{rate(r.loadedCostPerHour)}</td>
                    <td className="py-1.5 font-medium">{rate(r.marginPerHour)}</td>
                    <td className="py-1.5 font-medium">
                      {pct(r.marginPct)}
                      {r.belowFloor && <span className="ml-1 text-xs">below floor</span>}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
