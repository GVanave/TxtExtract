import { UNCATEGORIZED } from "./categories";
import { monthOf } from "./dates";
import type { SavedReceipt } from "./receipt";

/**
 * Products across all receipts of a period (a month or a year): how often each was bought and how much it cost in
 * total. The same product name counts as one product, across shops. A discount right below a product is counted
 * against it. Pfand, Leergut and "other" lines are not products and are left out.
 */

const cents = (euros: number) => Math.round(euros * 100);

export type ProductStat = {
  key: string;
  name: string;
  category: string;
  /** Pieces bought: the quantity for lines like "2 x 0,79", otherwise 1 per line (also for weighed goods). */
  times: number;
  /** On how many receipts it appears. */
  trips: number;
  spentCents: number;
  discountCents: number;
  /** The most paid for it on one line, e.g. a single 60 € purchase. */
  maxLineCents: number;
  stores: string[];
  lastDate: string;
  /** Spent per month ("2026-12" → cents), for the year view. */
  byMonth: Record<string, number>;
};

/** "2 x 0,79": counts 2. Weighed goods (0,482 kg) and lines without a quantity count 1. */
function pieces(quantity: number | null, unit: string | null): number {
  if (quantity === null || !Number.isFinite(quantity) || quantity <= 0) return 1;
  const countable = unit === null || unit === "pcs" || unit === "Stk" || unit === "St";
  return countable && Number.isInteger(quantity) ? quantity : 1;
}

export const productKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export function productStats(receipts: SavedReceipt[]): ProductStat[] {
  const rows = new Map<string, ProductStat & { receiptIds: Set<string> }>();
  for (const receipt of receipts) {
    let current: (ProductStat & { receiptIds: Set<string> }) | null = null;
    for (const item of receipt.line_items) {
      if (item.line_type === "product") {
        const name = item.name.trim() || item.raw_text.trim();
        if (!name) {
          current = null;
          continue;
        }
        const key = productKey(name);
        current = rows.get(key) ?? {
          key,
          name,
          category: item.category ?? UNCATEGORIZED.slug,
          times: 0,
          trips: 0,
          spentCents: 0,
          discountCents: 0,
          maxLineCents: 0,
          stores: [],
          lastDate: "",
          byMonth: {},
          receiptIds: new Set(),
        };
        const lineCents = cents(item.total_price);
        current.times += pieces(item.quantity, item.unit);
        current.spentCents += lineCents;
        current.maxLineCents = Math.max(current.maxLineCents, lineCents);
        current.receiptIds.add(receipt.id);
        if (!current.stores.includes(receipt.store_name)) current.stores.push(receipt.store_name);
        const date = receipt.date ?? "";
        if (date >= current.lastDate) {
          current.lastDate = date;
          if (item.category) current.category = item.category; // the newest choice wins
        }
        if (date) current.byMonth[monthOf(date)] = (current.byMonth[monthOf(date)] ?? 0) + lineCents;
        rows.set(key, current);
      } else if (item.line_type === "discount" && current) {
        const discount = cents(item.total_price); // negative
        current.spentCents += discount;
        current.discountCents -= discount;
        if (receipt.date) current.byMonth[monthOf(receipt.date)] = (current.byMonth[monthOf(receipt.date)] ?? 0) + discount;
      } else if (item.line_type !== "discount") {
        current = null;
      }
    }
  }
  return [...rows.values()].map(({ receiptIds, ...row }) => ({ ...row, trips: receiptIds.size }));
}

export type ProductSort = "spent" | "times";

export function sortProducts(rows: ProductStat[], by: ProductSort): ProductStat[] {
  return [...rows].sort((a, b) =>
    by === "times"
      ? b.times - a.times || b.spentCents - a.spentCents || a.name.localeCompare(b.name, "de")
      : b.spentCents - a.spentCents || b.times - a.times || a.name.localeCompare(b.name, "de"),
  );
}

/** Products whose name contains the search text (case and spaces ignored). */
export function searchProducts(rows: ProductStat[], query: string): ProductStat[] {
  const q = productKey(query);
  return q ? rows.filter((r) => r.key.includes(q)) : rows;
}

/** Totals for a list of products (e.g. all matches of a search): spent, pieces, average price per piece. */
export function productTotals(rows: ProductStat[]) {
  const spentCents = rows.reduce((s, r) => s + r.spentCents, 0);
  const times = rows.reduce((s, r) => s + r.times, 0);
  const byMonth: Record<string, number> = {};
  for (const r of rows) for (const [m, c] of Object.entries(r.byMonth)) byMonth[m] = (byMonth[m] ?? 0) + c;
  return {
    spentCents,
    times,
    averageCents: times ? Math.round(spentCents / times) : 0,
    lastDate: rows.reduce((d, r) => (r.lastDate > d ? r.lastDate : d), ""),
    byMonth,
  };
}

/** A period in the address: "2026-12" (a month) or "2026" (a year). */
export const isYear = (value: unknown): value is string => typeof value === "string" && /^\d{4}$/.test(value);

export function monthsOfYear(year: string): string[] {
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
}
