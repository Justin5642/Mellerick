// New Quote's line check (18 Dec 2026, UX review item 4). The save keeps only
// lines with a name AND a price, so a named line left without a price used to
// vanish from the quote without a word. The form now flags those lines.

export interface QuoteLineInput {
  name: string;
  unit_price: string;
}

/** Indexes of lines that have a name but no usable price ("0" counts as a price). */
export function unpricedLines(lines: QuoteLineInput[]): Set<number> {
  const out = new Set<number>();
  lines.forEach((l, i) => {
    if (!l.name.trim()) return;
    const price = l.unit_price.trim();
    if (price === "" || !Number.isFinite(Number(price))) out.add(i);
  });
  return out;
}
