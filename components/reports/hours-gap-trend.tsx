"use client";

import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from "recharts";

// Reports → Hours gap: the team's gap % per pay week for the last 8 weeks.
// A percentage of hours — no money.

export function HoursGapTrend({ data, flagPct }: { data: { week: string; gapPct: number | null }[]; flagPct: number }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis dataKey="week" tick={{ fontSize: 12 }} />
        <YAxis tick={{ fontSize: 12 }} tickFormatter={(v: number) => `${v}%`} width={48} />
        <Tooltip formatter={(value: unknown) => (value === null ? "—" : `${value}%`)} />
        <ReferenceLine y={flagPct} stroke="#f59e0b" strokeDasharray="4 4" />
        <ReferenceLine y={-flagPct} stroke="#f59e0b" strokeDasharray="4 4" />
        <Line dataKey="gapPct" name="Team gap" stroke="#2563eb" strokeWidth={2} dot={{ r: 3 }} connectNulls={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}
