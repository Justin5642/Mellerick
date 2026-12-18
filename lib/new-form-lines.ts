import { moneyTotals } from "@/lib/replace-line-items";

// The lines New Invoice and New Quote actually save, and the header totals
// worked out FROM THOSE LINES (18 Dec 2026 money audit).
//
// Both pages used to total every row on screen (blank quantity = 0) but save
// only rows with a name and a price (blank quantity = 1). A blank-quantity
// "Labour $100" plus a nameless "$50" row stored a $55 header over a $110 line:
// the PDF printed one, Xero (built from the lines) said the other, and the
// payment logic used the header. The edit pages already total what they save.

export interface NewFormLine {
  name: string;
  description: string;
  quantity: string;
  unit_price: string;
}

export interface SavedLine {
  name: string;
  description: string | null;
  quantity: number;
  unit_price: number;
}

/** True for a row that will be saved: it has a name and a price ("0" is a price). */
export function isSavedLine(l: Pick<NewFormLine, "name" | "unit_price">): boolean {
  return !!l.name && !!l.unit_price;
}

/** Rows with a name and a price, as saved: a blank or unreadable quantity is 1. */
export function savedLines(lines: NewFormLine[]): SavedLine[] {
  return lines
    .filter(isSavedLine)
    .map((l) => ({
      name: l.name,
      description: l.description || null,
      quantity: parseFloat(l.quantity) || 1,
      unit_price: parseFloat(l.unit_price),
    }));
}

/** Header subtotal / GST / total of exactly the lines that will be saved. */
export function savedLineTotals(lines: NewFormLine[]): { subtotal: number; tax: number; total: number } {
  return moneyTotals(savedLines(lines));
}
