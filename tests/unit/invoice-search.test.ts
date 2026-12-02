import { describe, expect, it } from "vitest";
import {
  applyInvoiceFilter,
  invoiceSearchTokens,
  isFiltered,
  numberInToken,
  parseStatusFilter,
  resolveInvoiceSearch,
  searchesCustomers,
  statusesFor,
  tokenFilter,
} from "@/lib/invoice-search";

describe("numberInToken", () => {
  it("reads invoice and job numbers in the shapes people type", () => {
    expect(numberInToken("INV-0123")).toBe(123);
    expect(numberInToken("inv123")).toBe(123);
    expect(numberInToken("#2594")).toBe(2594);
    expect(numberInToken("0042")).toBe(42);
  });
  it("ignores words and zero", () => {
    expect(numberInToken("luxton")).toBeNull();
    expect(numberInToken("827a")).toBeNull();
    expect(numberInToken("0")).toBeNull();
  });
});

describe("tokens and filters", () => {
  it("strips characters that would break a PostgREST or()", () => {
    expect(invoiceSearchTokens(' luxton, (homes) "827" ')).toEqual(["luxton", "homes", "827"]);
  });
  it("only looks up builders for real words", () => {
    expect(searchesCustomers("luxton")).toBe(true);
    expect(searchesCustomers("a")).toBe(false);
    expect(searchesCustomers("123")).toBe(false);
  });
  it("a word matches title, PO, contact and its builders", () => {
    expect(tokenFilter("luxton", ["c1", "c2"], [])).toBe(
      "title.ilike.%luxton%,customer_po.ilike.%luxton%,contact_name.ilike.%luxton%,customer_id.in.(c1,c2)",
    );
  });
  it("a number also matches the invoice number and its job", () => {
    expect(tokenFilter("INV-0123", [], ["j1"])).toBe(
      "title.ilike.%INV-0123%,customer_po.ilike.%INV-0123%,contact_name.ilike.%INV-0123%,invoice_number.eq.123,job_id.in.(j1)",
    );
  });
  it("status filters", () => {
    expect(parseStatusFilter("unpaid")).toBe("unpaid");
    expect(parseStatusFilter("bogus")).toBe("all");
    expect(parseStatusFilter(undefined)).toBe("all");
    expect(statusesFor("unpaid")).toEqual(["sent", "overdue"]);
    expect(statusesFor("all")).toBeNull();
  });
});

function fakeClient(customers: Record<string, string[]>, jobs: Record<number, string[]>) {
  const calls: string[] = [];
  return {
    calls,
    from(table: "customers" | "jobs") {
      let key = "";
      const q = {
        select: () => q,
        or: (f: string) => {
          key = /%(.+?)%/.exec(f)![1];
          calls.push(`${table}:${f}`);
          return q;
        },
        eq: (_c: string, v: number) => {
          key = String(v);
          calls.push(`${table}:eq.${v}`);
          return q;
        },
        limit: () =>
          Promise.resolve({
            data: (table === "customers" ? customers[key] ?? [] : jobs[Number(key)] ?? []).map((id) => ({ id })),
            error: null,
          }),
      };
      return q;
    },
  };
}

describe("resolveInvoiceSearch", () => {
  it("looks up builders by name or company and jobs by number", async () => {
    const client = fakeClient({ luxton: ["c1"] }, { 2594: ["j9"] });
    const { filter, error } = await resolveInvoiceSearch(client, "Luxton #2594", "paid");
    expect(error).toBe(false);
    expect(client.calls).toContain("customers:name.ilike.%Luxton%,company.ilike.%Luxton%");
    expect(client.calls).toContain("jobs:eq.2594");
    expect(filter.statuses).toEqual(["paid"]);
    expect(filter.or).toHaveLength(2);
    expect(filter.or[1]).toContain("invoice_number.eq.2594");
    expect(filter.or[1]).toContain("job_id.in.(j9)");
  });
  it("an empty box is no filter", async () => {
    const { filter } = await resolveInvoiceSearch(fakeClient({}, {}), "  ", "all");
    expect(isFiltered(filter)).toBe(false);
  });
  it("a failed lookup still searches the invoice's own fields", async () => {
    const client = {
      from: () => {
        const q = { select: () => q, or: () => q, limit: () => Promise.resolve({ data: null, error: { code: "x" } }) };
        return q;
      },
    };
    const { filter, error } = await resolveInvoiceSearch(client, "smith", "all");
    expect(error).toBe(true);
    expect(filter.or).toEqual(["title.ilike.%smith%,customer_po.ilike.%smith%,contact_name.ilike.%smith%"]);
  });
});

describe("applyInvoiceFilter", () => {
  it("ANDs each word and limits the status", () => {
    const seen: string[] = [];
    const q = {
      or(f: string) {
        seen.push(`or:${f}`);
        return q;
      },
      in(c: string, v: string[]) {
        seen.push(`in:${c}:${v.join("|")}`);
        return q;
      },
    };
    applyInvoiceFilter(q, { or: ["a", "b"], statuses: ["draft"] });
    expect(seen).toEqual(["or:a", "or:b", "in:status:draft"]);
  });
});
