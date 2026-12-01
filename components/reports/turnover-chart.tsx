"use client";

import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from "recharts";

// Reports → Turnover & profit: turnover per month as bars, net profit (from
// Xero's P&L) as a line when the P&L has been synced. Amounts ex GST.

const money = (n: number) => `$${Math.round(n).toLocaleString("en-AU")}`;
const short = (n: number) => (Math.abs(n) >= 1000 ? `$${Math.round(n / 1000)}k` : `$${Math.round(n)}`);

export function TurnoverChart({ data, showProfit }: { data: { month: string; turnover: number; netProfit: number | null }[]; showProfit: boolean }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis dataKey="month" tick={{ fontSize: 12 }} />
        <YAxis tick={{ fontSize: 12 }} tickFormatter={short} width={56} />
        <Tooltip formatter={(value: unknown) => (value === null ? "—" : money(Number(value)))} />
        <Legend />
        <Bar dataKey="turnover" name="Turnover" fill="#3b82f6" radius={[4, 4, 0, 0]} />
        {showProfit && <Line dataKey="netProfit" name="Net profit" stroke="#16a34a" strokeWidth={2} dot={{ r: 3 }} connectNulls={false} />}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
