import { describe, expect, it } from "vitest";

import { isYear, monthsOfYear, productStats, productTotals, searchProducts, sortProducts } from "@/lib/product-stats";

import { item, receipt, saved } from "./fixtures";

// The user's example: one 60 € item bought once, and a 2 € item bought again and again.
const RECEIPTS = [
  saved(receipt([item("WASSERKOCHER", 59.99, { category: "household" }), item("Milch", 1.09, { category: "dairy" })], { date: "2026-11-03" })),
  saved(
    receipt(
      [
        item("Brezel", 2, { category: "bakery" }),
        item("Milch", 2.18, { quantity: 2, unit: "pcs", unit_price: 1.09, category: "dairy" }),
        item("RABATT MILCH", -0.2, { line_type: "discount" }),
        item("PFAND", 0.25, { line_type: "deposit" }),
        item("Bananen", 1.44, { quantity: 0.482, unit: "kg", unit_price: 2.99, category: "produce" }),
      ],
      { date: "2026-12-01", store_name: "REWE" },
    ),
  ),
  ...Array.from({ length: 12 }, (_, i) =>
    saved(receipt([item("Brezel", 2, { category: "bakery" })], { date: `2026-12-${String(i + 2).padStart(2, "0")}`, store_name: "Bäckerei" })),
  ),
];

describe("productStats", () => {
  const rows = productStats(RECEIPTS);
  const by = (name: string) => rows.find((r) => r.name.toLowerCase() === name.toLowerCase())!;

  it("counts pieces, receipts and money per product, across shops", () => {
    expect(by("Brezel")).toMatchObject({ times: 13, trips: 13, spentCents: 2_600, maxLineCents: 200, stores: ["REWE", "Bäckerei"], lastDate: "2026-12-13" });
    expect(by("WASSERKOCHER")).toMatchObject({ times: 1, trips: 1, spentCents: 5_999, maxLineCents: 5_999 });
  });

  it("counts '2 x' as two, weighed goods once, and folds discounts into the product", () => {
    expect(by("Milch")).toMatchObject({ times: 3, trips: 2, spentCents: 109 + 218 - 20, discountCents: 20, byMonth: { "2026-11": 109, "2026-12": 198 } });
    expect(by("Bananen").times).toBe(1);
    expect(rows.find((r) => r.name === "PFAND")).toBeUndefined();
  });

  it("sorts by money or by how often", () => {
    expect(sortProducts(rows, "spent")[0].name).toBe("WASSERKOCHER");
    expect(sortProducts(rows, "times")[0].name).toBe("Brezel");
  });

  it("finds products by part of the name and adds them up", () => {
    const hits = searchProducts(rows, "  MILCH ");
    expect(hits.map((r) => r.name)).toEqual(["Milch"]);
    expect(productTotals(hits)).toMatchObject({ spentCents: 307, times: 3, averageCents: 102, lastDate: "2026-12-01" });
    expect(searchProducts(rows, "")).toHaveLength(rows.length);
    expect(searchProducts(rows, "gibtsnicht")).toEqual([]);
  });

  it("knows years and their months", () => {
    expect(isYear("2026")).toBe(true);
    expect(isYear("2026-12")).toBe(false);
    expect(monthsOfYear("2026")).toHaveLength(12);
    expect(monthsOfYear("2026")[11]).toBe("2026-12");
  });
});
