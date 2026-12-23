import { z } from "zod";

import { daysInMonth, monthOf } from "./dates";

/**
 * The monthly plan ("Monatsplan"): income, a saving goal and fixed costs, entered at the start of a month. What is
 * left is the budget for everyday spending, which the saved receipts (scanned or typed in) count against.
 *
 *   Budget          = income − saving goal − fixed costs
 *   Actual saving   = income − fixed costs − spent
 *
 * Fixed costs count as paid on the 1st. All amounts are whole cents so sums are exact.
 */

export type BudgetLine = { label: string; amountCents: number };
export type MonthPlan = { month: string; savingGoalCents: number; income: BudgetLine[]; fixed: BudgetLine[] };

export const MAX_PLAN_CENTS = 100_000_000; // 1 Mio. € per line: enough for anyone, stops typos like 25000000
export const MAX_PLAN_LINES = 30;

const cents = z.number().int().min(0).max(MAX_PLAN_CENTS);
const line = z.object({ label: z.string().trim().max(60), amountCents: cents.min(1) });

/** What the browser sends when saving a plan. */
export const planInputSchema = z.object({
  savingGoalCents: cents,
  income: z.array(line).max(MAX_PLAN_LINES),
  fixed: z.array(line).max(MAX_PLAN_LINES),
});
export type PlanInput = z.infer<typeof planInputSchema>;

export const sumCents = (lines: BudgetLine[]) => lines.reduce((s, l) => s + l.amountCents, 0);

/** The forecast is only shown from this day on: after a few days one big shop would distort it. */
export const FORECAST_FROM_DAY = 7;

export type BudgetSummary = {
  month: string;
  incomeCents: number;
  fixedCents: number;
  savingGoalCents: number;
  /** Income − saving goal − fixed costs. Negative when the plan does not add up. */
  budgetCents: number;
  spentCents: number;
  /** Budget − spent so far. Negative once the budget is exceeded. */
  leftCents: number;
  /** Income − fixed costs − spent: for a finished month what was really saved, for a running month the saving so far. */
  savedCents: number;
  /** Only for the running month. */
  running: {
    day: number;
    daysLeft: number;
    /** What can still be spent per day (including today) to keep the budget; null when nothing is left. */
    perDayCents: number | null;
    /** Spending at the end of the month if it goes on like this; null in the first days. */
    forecastCents: number | null;
    /** The saving at the end of the month if it goes on like this. */
    forecastSavedCents: number | null;
  } | null;
  /** Future months: planned only. */
  future: boolean;
};

export function budgetSummary(plan: MonthPlan, spentCents: number, today: string): BudgetSummary {
  const incomeCents = sumCents(plan.income);
  const fixedCents = sumCents(plan.fixed);
  const budgetCents = incomeCents - plan.savingGoalCents - fixedCents;
  const leftCents = budgetCents - spentCents;
  const current = monthOf(today);

  let running: BudgetSummary["running"] = null;
  if (plan.month === current) {
    const day = Number(today.slice(8, 10));
    const total = daysInMonth(plan.month);
    const daysLeft = total - day + 1;
    const forecastCents = day >= FORECAST_FROM_DAY ? Math.round((spentCents / day) * total) : null;
    running = {
      day,
      daysLeft,
      perDayCents: leftCents > 0 ? Math.floor(leftCents / daysLeft) : null,
      forecastCents,
      forecastSavedCents: forecastCents === null ? null : incomeCents - fixedCents - forecastCents,
    };
  }

  return {
    month: plan.month,
    incomeCents,
    fixedCents,
    savingGoalCents: plan.savingGoalCents,
    budgetCents,
    spentCents,
    leftCents,
    savedCents: incomeCents - fixedCents - spentCents,
    running,
    future: plan.month > current,
  };
}

export type SavingBar = { month: string; goalCents: number; savedCents: number; running: boolean };

/** Goal and actual saving for the months that have a plan, oldest first (future months left out). */
export function savingHistory(
  plans: { month: string; savingGoalCents: number; incomeCents: number; fixedCents: number }[],
  spent: { month: string; totalCents: number }[],
  today: string,
  count = 6,
): SavingBar[] {
  const current = monthOf(today);
  const spentBy = new Map(spent.map((s) => [s.month, s.totalCents]));
  return plans
    .filter((p) => p.month <= current)
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-count)
    .map((p) => ({
      month: p.month,
      goalCents: p.savingGoalCents,
      savedCents: p.incomeCents - p.fixedCents - (spentBy.get(p.month) ?? 0),
      running: p.month === current,
    }));
}

/** A new month starts from the latest earlier plan: same income, goal and fixed costs, so nobody retypes their rent. */
export function planFrom(previous: MonthPlan | null, month: string): MonthPlan {
  if (!previous) return { month, savingGoalCents: 0, income: [], fixed: [] };
  return { month, savingGoalCents: previous.savingGoalCents, income: previous.income.map((l) => ({ ...l })), fixed: previous.fixed.map((l) => ({ ...l })) };
}

/**
 * A typed euro amount as cents: "2500", "2.500", "2.500,50", "2500,5", "12.49". Dots in groups of three are thousands
 * separators (German), so "2.500" is 2.500 €, not 2,50 €. Empty text is null, anything unreadable undefined.
 */
export function parseEuroCents(text: string): number | null | undefined {
  const raw = text.replace(/\s|€/g, "");
  if (!raw) return null;
  let normalised: string;
  if (raw.includes(",")) normalised = raw.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) normalised = raw.replace(/\./g, "");
  else normalised = raw;
  if (!/^\d+(\.\d{1,2})?$/.test(normalised)) return undefined;
  return Math.round(Number(normalised) * 100);
}

/** Cents as text for an input field: 250000 -> "2500", 1249 -> "12,49". */
export const centsToInput = (cents: number) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace(".", ","));
