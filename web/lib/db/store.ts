import "server-only";

import { and, asc, desc, eq, inArray, type SQL, sql } from "drizzle-orm";

import type { BudgetLine, MonthPlan, PlanInput } from "../budget";
import { categoryById, categoryBySlug, type CategorySlug, type CategorySource } from "../categories";
import type { LineItem, Receipt, SavedLineItem, SavedReceipt } from "../receipt";
import { type Db, getDb } from "./client";
import { budgetLines, categoryMemory, monthPlans, receiptItems, receipts, storeAliases, stores, users } from "./schema";

export { StoreError } from "./client";

export type SaveMeta = { issues: string[]; model: string | null; imageName: string | null; rawExtraction?: unknown };
export type MonthTotal = { month: string; totalCents: number; trips: number };
export type PlanTotals = { month: string; savingGoalCents: number; incomeCents: number; fixedCents: number };
export type DeletedReceipt = { receipt: SavedReceipt; rawExtraction: unknown };

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Conn = Db | Tx;

export const toCents = (euros: number) => Math.round(euros * 100);
const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const fromCents = (cents: number | null) => (cents === null ? null : cents / 100);

/** "Lidl  Dienstleistung" -> "LIDL DIENSTLEISTUNG": how printed names and products are compared. */
export const normalizeKey = (text: string) => text.trim().replace(/\s+/g, " ").toUpperCase();

const CHAINS: [RegExp, string][] = [
  [/^LIDL\b/, "LIDL"],
  [/^ALDI\s*(SÜD|SUED|SUD)\b/, "ALDI SÜD"],
  [/^ALDI\s*NORD\b/, "ALDI NORD"],
  [/^ALDI\b/, "ALDI"],
  [/^REWE\b/, "REWE"],
  [/^EDEKA\b/, "EDEKA"],
  [/^NETTO\b/, "NETTO"],
  [/^PENNY\b/, "PENNY"],
  [/^KAUFLAND\b/, "KAUFLAND"],
  [/^NORMA\b/, "NORMA"],
  [/^GLOBUS\b/, "GLOBUS"],
  [/^TEGUT\b/, "TEGUT"],
  [/^DM\b|^DM-DROGERIE/, "dm"],
  [/^ROSSMANN\b/, "ROSSMANN"],
  [/^M(Ü|UE)LLER\b/, "MÜLLER"],
];

/** The display name for a printed store name: known chains are unified, anything else is kept as printed. */
export function canonicalStoreName(printed: string): string {
  const key = normalizeKey(printed);
  return CHAINS.find(([pattern]) => pattern.test(key))?.[1] ?? printed.trim().replace(/\s+/g, " ");
}

export class ReceiptStore {
  /** `connect` defaults to the app database; tests pass their own PGlite database. */
  constructor(private readonly connect: () => Promise<Db> = getDb) {}

  private db() {
    return this.connect();
  }

  /** The user's id, creating the user on first sign-in. */
  async userId(email: string): Promise<string> {
    const key = email.toLowerCase();
    const db = await this.db();
    // Read first: after the first sign-in the user exists, so no write is needed.
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, key));
    if (existing) return existing.id;
    const [row] = await db
      .insert(users)
      .values({ email: email.toLowerCase() })
      .onConflictDoUpdate({ target: users.email, set: { email: sql`excluded.email` } })
      .returning({ id: users.id });
    return row.id;
  }

  // --- stores -----------------------------------------------------------------------------------------

  private async findStoreId(conn: Conn, userId: string, printed: string): Promise<string | null> {
    const [alias] = await conn
      .select({ storeId: storeAliases.storeId })
      .from(storeAliases)
      .where(and(eq(storeAliases.userId, userId), eq(storeAliases.alias, normalizeKey(printed))));
    if (alias) return alias.storeId;
    const [store] = await conn
      .select({ id: stores.id })
      .from(stores)
      .where(and(eq(stores.userId, userId), sql`lower(${stores.name}) = lower(${canonicalStoreName(printed)})`));
    return store?.id ?? null;
  }

  private async resolveStoreId(conn: Conn, userId: string, printed: string): Promise<string> {
    const alias = normalizeKey(printed);
    let storeId = await this.findStoreId(conn, userId, printed);
    if (!storeId) {
      // ON CONFLICT DO NOTHING + re-read: safe if the same store is created at the same moment elsewhere.
      await conn.insert(stores).values({ userId, name: canonicalStoreName(printed) }).onConflictDoNothing();
      storeId = await this.findStoreId(conn, userId, printed);
      if (!storeId) throw new Error(`Could not create store '${printed}'.`);
    }
    await conn.insert(storeAliases).values({ userId, alias, storeId }).onConflictDoNothing();
    return storeId;
  }

  // --- categories -------------------------------------------------------------------------------------

  /** Remembered category for a printed product: same store first, then any store (most recent). */
  private async rememberedCategories(conn: Conn, userId: string, storeId: string | null, keys: string[]) {
    const result = new Map<string, number>();
    if (!keys.length) return result;
    const rows = await conn
      .select({ storeId: categoryMemory.storeId, key: categoryMemory.productKey, categoryId: categoryMemory.categoryId })
      .from(categoryMemory)
      .where(and(eq(categoryMemory.userId, userId), inArray(categoryMemory.productKey, keys)))
      .orderBy(desc(categoryMemory.updatedAt));
    for (const row of rows) if (row.storeId === storeId) result.set(row.key, row.categoryId);
    for (const row of rows) if (!result.has(row.key)) result.set(row.key, row.categoryId);
    return result;
  }

  /** Before review: replace Gemini's guesses with your earlier corrections, where you made one. */
  async applyMemory(userId: string, receipt: Receipt): Promise<Receipt> {
    const db = await this.db();
    const storeId = await this.findStoreId(db, userId, receipt.store_name);
    const products = receipt.line_items.filter((i) => i.line_type === "product");
    const memory = await this.rememberedCategories(db, userId, storeId, [...new Set(products.map((i) => productKey(i)))]);
    return {
      ...receipt,
      line_items: receipt.line_items.map((item) => {
        const remembered = item.line_type === "product" ? categoryById(memory.get(productKey(item))) : null;
        return remembered ? { ...item, category: remembered.slug, category_source: "memory" as const } : item;
      }),
    };
  }

  private async remember(conn: Conn, userId: string, storeId: string, key: string, categoryId: number) {
    await conn
      .insert(categoryMemory)
      .values({ userId, storeId, productKey: key, categoryId })
      .onConflictDoUpdate({
        target: [categoryMemory.userId, categoryMemory.storeId, categoryMemory.productKey],
        set: { categoryId, updatedAt: sql`now()` },
      });
  }

  /** Change one line's category (from the receipt page). Discounts right below a product follow it. */
  async setItemCategory(userId: string, itemId: string, slug: CategorySlug | null): Promise<boolean> {
    if (!isUuid(itemId)) return false;
    const db = await this.db();
    const category = slug ? categoryBySlug(slug) : null;
    return db.transaction(async (tx) => {
      const [item] = await tx
        .select({ receiptId: receiptItems.receiptId, position: receiptItems.position, lineType: receiptItems.lineType, rawText: receiptItems.rawText, name: receiptItems.name, storeId: receipts.storeId })
        .from(receiptItems)
        .innerJoin(receipts, eq(receipts.id, receiptItems.receiptId))
        .where(and(eq(receiptItems.id, itemId), eq(receipts.userId, userId)));
      if (!item || item.lineType !== "product") return false;

      const lines = await tx
        .select({ id: receiptItems.id, lineType: receiptItems.lineType })
        .from(receiptItems)
        .where(eq(receiptItems.receiptId, item.receiptId))
        .orderBy(asc(receiptItems.position));
      const index = lines.findIndex((l) => l.id === itemId);
      const ids = [itemId];
      for (const line of lines.slice(index + 1)) {
        if (line.lineType !== "discount") break;
        ids.push(line.id);
      }
      await tx
        .update(receiptItems)
        .set({ categoryId: category?.id ?? null, categorySource: category ? "user" : null })
        .where(inArray(receiptItems.id, ids));
      if (category) await this.remember(tx, userId, item.storeId, productKey({ raw_text: item.rawText, name: item.name }), category.id);
      return true;
    });
  }

  // --- receipts ---------------------------------------------------------------------------------------

  async save(userId: string, receipt: Receipt, meta: SaveMeta): Promise<SavedReceipt> {
    if (!receipt.date) throw new Error("A receipt needs a date.");
    const db = await this.db();
    const id = await db.transaction(async (tx) => {
      const storeId = await this.resolveStoreId(tx, userId, receipt.store_name);
      const [row] = await tx
        .insert(receipts)
        .values({
          userId,
          storeId,
          storeRaw: receipt.store_name.trim(),
          storeAddress: receipt.store_address,
          purchasedOn: receipt.date!,
          purchasedAt: receipt.time,
          totalCents: toCents(receipt.total),
          currency: receipt.currency || "EUR",
          paymentMethod: receipt.payment_method,
          needsReview: meta.issues.length > 0,
          issues: meta.issues,
          model: meta.model,
          imageName: meta.imageName,
          rawExtraction: meta.rawExtraction ?? null,
        })
        .returning({ id: receipts.id });

      let last: { categoryId: number | null; source: CategorySource | null } = { categoryId: null, source: null };
      const values = [];
      for (const [index, item] of receipt.line_items.entries()) {
        let categoryId: number | null = null;
        let source: CategorySource | null = null;
        if (item.line_type === "product") {
          categoryId = categoryBySlug(item.category)?.id ?? null;
          source = categoryId ? (item.category_source ?? "model") : null;
          if (categoryId && source === "user") await this.remember(tx, userId, storeId, productKey(item), categoryId);
          last = { categoryId, source };
        } else if (item.line_type === "discount") {
          ({ categoryId, source } = last); // a discount counts against the product above it
        }
        values.push({
          receiptId: row.id,
          position: index + 1,
          rawText: item.raw_text,
          name: item.name,
          lineType: item.line_type,
          quantity: item.quantity,
          unit: item.unit,
          unitPriceCents: item.unit_price === null ? null : toCents(item.unit_price),
          totalCents: toCents(item.total_price),
          vatCode: item.vat_code,
          categoryId,
          categorySource: source,
        });
      }
      if (values.length) await tx.insert(receiptItems).values(values);
      return row.id;
    });
    return (await this.get(userId, id))!;
  }

  /** Receipts, newest first. `month` ("2026-09") limits to one month; `months` to several. */
  async list(userId: string, filter: { month?: string; months?: string[] } = {}): Promise<SavedReceipt[]> {
    const db = await this.db();
    const months = filter.month ? [filter.month] : filter.months;
    if (months && !months.length) return [];
    const conditions = [eq(receipts.userId, userId)];
    if (months) conditions.push(inArray(sql`to_char(${receipts.purchasedOn}, 'YYYY-MM')`, months));
    return this.load(db, conditions);
  }

  async get(userId: string, id: string): Promise<SavedReceipt | null> {
    if (!isUuid(id)) return null;
    const db = await this.db();
    return (await this.load(db, [eq(receipts.userId, userId), eq(receipts.id, id)]))[0] ?? null;
  }

  /**
   * Receipts matching `conditions` with their lines. Both queries run at the same time (the lines are found through
   * the same conditions), so a page waits for one database round trip instead of two.
   */
  private async load(db: Db, conditions: SQL[]): Promise<SavedReceipt[]> {
    const where = and(...conditions);
    const [rows, lines] = await Promise.all([
      db
        .select({ receipt: receipts, storeName: stores.name })
        .from(receipts)
        .innerJoin(stores, eq(stores.id, receipts.storeId))
        .where(where)
        .orderBy(desc(receipts.purchasedOn), sql`${receipts.purchasedAt} DESC NULLS LAST`, desc(receipts.createdAt)),
      db
        .select({ item: receiptItems })
        .from(receiptItems)
        .innerJoin(receipts, eq(receipts.id, receiptItems.receiptId))
        .where(where)
        .orderBy(asc(receiptItems.receiptId), asc(receiptItems.position)),
    ]);
    const items = lines.map((l) => l.item);
    const byReceipt = new Map<string, SavedLineItem[]>();
    for (const i of items) {
      const list = byReceipt.get(i.receiptId) ?? [];
      list.push({
        id: i.id,
        raw_text: i.rawText,
        name: i.name,
        line_type: i.lineType as LineItem["line_type"],
        quantity: i.quantity === null ? null : Number(i.quantity),
        unit: i.unit,
        unit_price: fromCents(i.unitPriceCents),
        total_price: i.totalCents / 100,
        vat_code: i.vatCode,
        category: categoryById(i.categoryId)?.slug ?? null,
        category_source: (i.categorySource as CategorySource | null) ?? null,
      });
      byReceipt.set(i.receiptId, list);
    }
    return rows.map(({ receipt: r, storeName }) => ({
      id: r.id,
      store_id: r.storeId,
      store_name: storeName,
      store_raw: r.storeRaw,
      store_address: r.storeAddress,
      date: r.purchasedOn,
      time: r.purchasedAt ? r.purchasedAt.slice(0, 5) : null,
      currency: r.currency,
      total: r.totalCents / 100,
      payment_method: r.paymentMethod,
      vat_summary: [],
      needs_review: r.needsReview,
      issues: r.issues,
      model: r.model,
      image_name: r.imageName,
      saved_at: r.createdAt.toISOString(),
      line_items: byReceipt.get(r.id) ?? [],
    }));
  }

  async delete(userId: string, id: string): Promise<boolean> {
    return (await this.deleteWithSnapshot(userId, id)) !== null;
  }

  /** Deletes a receipt and returns what was deleted, so the user can undo it with `restore`. */
  async deleteWithSnapshot(userId: string, id: string): Promise<DeletedReceipt | null> {
    if (!isUuid(id)) return null;
    const db = await this.db();
    const receipt = await this.get(userId, id);
    if (!receipt) return null;
    const deleted = await db
      .delete(receipts)
      .where(and(eq(receipts.userId, userId), eq(receipts.id, id)))
      .returning({ rawExtraction: receipts.rawExtraction });
    return deleted.length ? { receipt, rawExtraction: deleted[0].rawExtraction ?? null } : null;
  }

  /** Puts a just-deleted receipt back exactly as it was (same ids, categories and save time). */
  async restore(userId: string, { receipt, rawExtraction }: DeletedReceipt): Promise<SavedReceipt | null> {
    if (!isUuid(receipt.id) || receipt.line_items.some((i) => !isUuid(i.id))) return null;
    const db = await this.db();
    const restored = await db.transaction(async (tx) => {
      const [exists] = await tx.select({ id: receipts.id }).from(receipts).where(eq(receipts.id, receipt.id));
      if (exists) return false;
      const storeId = await this.resolveStoreId(tx, userId, receipt.store_raw || receipt.store_name);
      await tx.insert(receipts).values({
        id: receipt.id,
        userId,
        storeId,
        storeRaw: receipt.store_raw,
        storeAddress: receipt.store_address,
        purchasedOn: receipt.date!,
        purchasedAt: receipt.time,
        totalCents: toCents(receipt.total),
        currency: receipt.currency || "EUR",
        paymentMethod: receipt.payment_method,
        needsReview: receipt.needs_review,
        issues: receipt.issues,
        model: receipt.model,
        imageName: receipt.image_name,
        rawExtraction: rawExtraction ?? null,
        createdAt: new Date(receipt.saved_at),
      });
      if (receipt.line_items.length) {
        await tx.insert(receiptItems).values(
          receipt.line_items.map((item, index) => ({
            id: item.id,
            receiptId: receipt.id,
            position: index + 1,
            rawText: item.raw_text,
            name: item.name,
            lineType: item.line_type,
            quantity: item.quantity,
            unit: item.unit,
            unitPriceCents: item.unit_price === null ? null : toCents(item.unit_price),
            totalCents: toCents(item.total_price),
            vatCode: item.vat_code,
            categoryId: categoryBySlug(item.category)?.id ?? null,
            categorySource: item.category ? item.category_source : null,
          })),
        );
      }
      return true;
    });
    return restored ? this.get(userId, receipt.id) : null;
  }

  /** A saved receipt from the same store, day, time and total, if any. */
  async findDuplicate(userId: string, receipt: Receipt): Promise<SavedReceipt | null> {
    if (!receipt.date) return null;
    const db = await this.db();
    const storeId = await this.findStoreId(db, userId, receipt.store_name);
    if (!storeId) return null;
    const [row] = await db
      .select({ id: receipts.id })
      .from(receipts)
      .where(
        and(
          eq(receipts.userId, userId),
          eq(receipts.storeId, storeId),
          eq(receipts.purchasedOn, receipt.date),
          receipt.time ? eq(receipts.purchasedAt, receipt.time) : sql`${receipts.purchasedAt} IS NULL`,
          eq(receipts.totalCents, toCents(receipt.total)),
        ),
      )
      .limit(1);
    return row ? this.get(userId, row.id) : null;
  }

  /** Total and number of receipts per month, oldest first. */
  async monthTotals(userId: string): Promise<MonthTotal[]> {
    const db = await this.db();
    const month = sql<string>`to_char(${receipts.purchasedOn}, 'YYYY-MM')`;
    const rows = await db
      .select({ month, totalCents: sql<number>`sum(${receipts.totalCents})::int`, trips: sql<number>`count(*)::int` })
      .from(receipts)
      .where(eq(receipts.userId, userId))
      .groupBy(month)
      .orderBy(month);
    return rows.map((r) => ({ month: r.month, totalCents: Number(r.totalCents), trips: Number(r.trips) }));
  }
  // --- monthly plans ----------------------------------------------------------------------------------

  /** The plan for `month`, or null when none was saved. */
  async getPlan(userId: string, month: string): Promise<MonthPlan | null> {
    return (await this.listPlans(userId, month))[0] ?? null;
  }

  /** All plans (or only `month`'s), oldest first: for the Excel export. */
  async listPlans(userId: string, month?: string): Promise<MonthPlan[]> {
    const db = await this.db();
    const [plans, lines] = await Promise.all([
      db
        .select()
        .from(monthPlans)
        .where(and(eq(monthPlans.userId, userId), month ? eq(monthPlans.month, month) : undefined))
        .orderBy(asc(monthPlans.month)),
      db
        .select()
        .from(budgetLines)
        .where(and(eq(budgetLines.userId, userId), month ? eq(budgetLines.month, month) : undefined))
        .orderBy(asc(budgetLines.position)),
    ]);
    const of = (m: string, kind: string): BudgetLine[] =>
      lines.filter((l) => l.month === m && l.kind === kind).map((l) => ({ label: l.label, amountCents: l.amountCents }));
    return plans.map((p) => ({ month: p.month, savingGoalCents: p.savingGoalCents, income: of(p.month, "income"), fixed: of(p.month, "fixed") }));
  }

  /** The most recent plan before `month`, used to start a new month with the same numbers. */
  async previousPlan(userId: string, month: string): Promise<MonthPlan | null> {
    const db = await this.db();
    const [row] = await db
      .select({ month: monthPlans.month })
      .from(monthPlans)
      .where(and(eq(monthPlans.userId, userId), sql`${monthPlans.month} < ${month}`))
      .orderBy(desc(monthPlans.month))
      .limit(1);
    return row ? this.getPlan(userId, row.month) : null;
  }

  /** Saves the plan for `month`, replacing an earlier one. Lines without a name get "Einkommen" / "Fixkosten". */
  async savePlan(userId: string, month: string, plan: PlanInput): Promise<MonthPlan> {
    const db = await this.db();
    await db.transaction(async (tx) => {
      await tx
        .insert(monthPlans)
        .values({ userId, month, savingGoalCents: plan.savingGoalCents })
        .onConflictDoUpdate({ target: [monthPlans.userId, monthPlans.month], set: { savingGoalCents: plan.savingGoalCents, updatedAt: sql`now()` } });
      await tx.delete(budgetLines).where(and(eq(budgetLines.userId, userId), eq(budgetLines.month, month)));
      const values = [
        ...plan.income.map((l, i) => ({ kind: "income", label: l.label.trim() || "Einkommen", amountCents: l.amountCents, position: i + 1 })),
        ...plan.fixed.map((l, i) => ({ kind: "fixed", label: l.label.trim() || "Fixkosten", amountCents: l.amountCents, position: i + 1 })),
      ].map((v) => ({ ...v, userId, month }));
      if (values.length) await tx.insert(budgetLines).values(values);
    });
    return (await this.getPlan(userId, month))!;
  }

  async deletePlan(userId: string, month: string): Promise<boolean> {
    const db = await this.db();
    const deleted = await db
      .delete(monthPlans)
      .where(and(eq(monthPlans.userId, userId), eq(monthPlans.month, month)))
      .returning({ month: monthPlans.month });
    return deleted.length > 0;
  }

  /** Income, fixed costs and saving goal per planned month, oldest first. */
  async planTotals(userId: string): Promise<PlanTotals[]> {
    const db = await this.db();
    const sumOf = (kind: string) => sql<number>`coalesce(sum(${budgetLines.amountCents}) filter (where ${budgetLines.kind} = ${kind}), 0)::int`;
    const rows = await db
      .select({ month: monthPlans.month, savingGoalCents: monthPlans.savingGoalCents, incomeCents: sumOf("income"), fixedCents: sumOf("fixed") })
      .from(monthPlans)
      .leftJoin(budgetLines, and(eq(budgetLines.userId, monthPlans.userId), eq(budgetLines.month, monthPlans.month)))
      .where(eq(monthPlans.userId, userId))
      .groupBy(monthPlans.month, monthPlans.savingGoalCents)
      .orderBy(monthPlans.month);
    return rows.map((r) => ({ ...r, incomeCents: Number(r.incomeCents), fixedCents: Number(r.fixedCents) }));
  }
}

/** How a product is recognised again: its printed text (stable per chain), or its name for hand-added lines. */
export function productKey(item: Pick<LineItem, "raw_text" | "name">): string {
  return normalizeKey(item.raw_text || item.name);
}

let defaultStore: ReceiptStore | null = null;
export function getStore(): ReceiptStore {
  defaultStore ??= new ReceiptStore();
  return defaultStore;
}
