export const dynamic = "force-dynamic";

import { createClient } from "@/lib/supabase/server";
import { notFound } from "next/navigation";
import { QuoteDetail } from "@/components/quote/quote-detail";
import { QuoteCheck, type QuoteCheckLine } from "@/components/quote/quote-check";
import { loadBillingAddress } from "@/lib/customer-address-load";
import { getViewer } from "@/lib/auth/viewer";
import { loadCostModel } from "@/lib/overhead-data";
import { loadedCostByTrade } from "@/lib/overhead";

export default async function QuoteDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();

  const { data: quote } = await supabase
    .from("quotes")
    .select("*, customers(name, company, email, phone), quote_items(*)")
    .eq("id", id)
    .single();

  if (!quote) notFound();
  const [billingAddress, check] = await Promise.all([
    loadBillingAddress(supabase, quote.customer_id),
    quoteCheck(supabase, quote.quote_items ?? []),
  ]);

  return (
    <>
      <QuoteDetail quote={quote} billingAddress={billingAddress} />
      {check && (
        <div className="px-6 pb-6 max-w-3xl">
          <QuoteCheck {...check} />
        </div>
      )}
    </>
  );
}

type Item = { pricing_item_id?: string | null; name: string; quantity: number | string | null; unit_price: number | string | null };

// Quote check (overhead calculator): admins only, and only once the
// calculator's tables exist (0142, a draft, not applied yet). Anything else —
// or any failure — shows nothing rather than breaking the quote.
async function quoteCheck(supabase: Awaited<ReturnType<typeof createClient>>, items: Item[]) {
  const viewer = await getViewer();
  if (viewer?.profile?.role !== "admin") return null;
  try {
    const res = await loadCostModel(supabase);
    if (!res.ready) return null;
    const pricingIds = [...new Set(items.map((i) => i.pricing_item_id).filter((x): x is string => !!x))];
    const hourly = new Set<string>();
    if (pricingIds.length) {
      const { data } = await supabase.from("pricing_items").select("id, pricing_type").in("id", pricingIds);
      for (const p of data ?? []) if (p.pricing_type === "hourly") hourly.add(p.id as string);
    }
    const lines: QuoteCheckLine[] = items
      .filter((i) => i.pricing_item_id && hourly.has(i.pricing_item_id) && Number(i.unit_price) > 0)
      .map((i) => ({ name: i.name, quantity: Number(i.quantity) || 0, unitPrice: Number(i.unit_price) }));
    return {
      lines,
      trades: loadedCostByTrade(res.model.sheets),
      marginFloorPct: res.model.settings.margin_floor_pct,
      estimated: res.model.estimated,
    };
  } catch (err) {
    console.error("quote check failed:", err instanceof Error ? err.message : err);
    return null;
  }
}
