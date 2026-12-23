import { describe, expect, it } from "vitest";

import { budgetSummary, centsToInput, type MonthPlan, parseEuroCents, planFrom, planInputSchema, savingHistory } from "@/lib/budget";

// The example from the planning discussion: 2.500 € income, 500 € saving goal, 900 € fixed costs.
const JAN: MonthPlan = {
  month: "2027-01",
  savingGoalCents: 50_000,
  income: [{ label: "Gehalt", amountCents: 250_000 }],
  fixed: [
    { label: "Miete", amountCents: 70_000 },
    { label: "Strom", amountCents: 6_000 },
    { label: "Handy", amountCents: 2_000 },
    { label: "Versicherung", amountCents: 7_000 },
    { label: "Netflix", amountCents: 5_000 },
  ],
};

describe("budgetSummary", () => {
  it("budget = income − saving goal − fixed costs", () => {
    const s = budgetSummary(JAN, 0, "2027-01-01");
    expect(s).toMatchObject({ incomeCents: 250_000, fixedCents: 90_000, savingGoalCents: 50_000, budgetCents: 110_000, leftCents: 110_000 });
  });

  it("mid-month: what is left, per day, and the forecast", () => {
    const s = budgetSummary(JAN, 60_000, "2027-01-15");
    expect(s.leftCents).toBe(50_000);
    expect(s.running).toEqual({
      day: 15,
      daysLeft: 17, // 15. to 31., today included
      perDayCents: Math.floor(50_000 / 17),
      forecastCents: 124_000, // 600 € in 15 days → 1.240 € in 31
      forecastSavedCents: 250_000 - 90_000 - 124_000, // 360 € instead of 500 €
    });
    expect(s.savedCents).toBe(100_000); // so far: income − fixed − spent
  });

  it("no forecast in the first days, no per-day amount once the budget is gone", () => {
    expect(budgetSummary(JAN, 20_000, "2027-01-06").running?.forecastCents).toBeNull();
    expect(budgetSummary(JAN, 20_000, "2027-01-07").running?.forecastCents).not.toBeNull();
    const over = budgetSummary(JAN, 120_000, "2027-01-20");
    expect(over.leftCents).toBe(-10_000);
    expect(over.running?.perDayCents).toBeNull();
  });

  it("a finished month shows what was really saved", () => {
    const s = budgetSummary(JAN, 105_000, "2027-02-03");
    expect(s.running).toBeNull();
    expect(s.future).toBe(false);
    expect(s.savedCents).toBe(55_000); // 2.500 − 900 − 1.050
  });

  it("a future month is only planned", () => {
    expect(budgetSummary(JAN, 0, "2026-12-20")).toMatchObject({ future: true, running: null });
  });

  it("shows when the plan does not add up", () => {
    expect(budgetSummary({ ...JAN, savingGoalCents: 200_000 }, 0, "2027-01-01").budgetCents).toBe(-40_000);
  });
});

describe("savingHistory", () => {
  it("goal vs real saving per planned month, future months left out", () => {
    const plans = [
      { month: "2027-02", savingGoalCents: 50_000, incomeCents: 250_000, fixedCents: 90_000 },
      { month: "2026-12", savingGoalCents: 30_000, incomeCents: 200_000, fixedCents: 90_000 },
      { month: "2027-01", savingGoalCents: 50_000, incomeCents: 250_000, fixedCents: 90_000 },
    ];
    const spent = [
      { month: "2026-12", totalCents: 80_000 },
      { month: "2027-01", totalCents: 40_000 },
    ];
    expect(savingHistory(plans, spent, "2027-01-10")).toEqual([
      { month: "2026-12", goalCents: 30_000, savedCents: 30_000, running: false },
      { month: "2027-01", goalCents: 50_000, savedCents: 120_000, running: true },
    ]);
  });
});

describe("planFrom", () => {
  it("copies the latest plan into a new month, or starts empty", () => {
    const copy = planFrom(JAN, "2027-02");
    expect(copy).toEqual({ ...JAN, month: "2027-02" });
    expect(copy.fixed).not.toBe(JAN.fixed);
    expect(planFrom(null, "2027-02")).toEqual({ month: "2027-02", savingGoalCents: 0, income: [], fixed: [] });
  });
});

describe("amounts", () => {
  it("reads German amounts: dots in groups of three are thousands", () => {
    expect(parseEuroCents("2500")).toBe(250_000);
    expect(parseEuroCents("2.500")).toBe(250_000);
    expect(parseEuroCents("2.500,50 €")).toBe(250_050);
    expect(parseEuroCents("49,99")).toBe(4_999);
    expect(parseEuroCents("12.49")).toBe(1_249);
    expect(parseEuroCents("")).toBeNull();
    for (const bad of ["abc", "-5", "1,234", "12.5.0"]) expect(parseEuroCents(bad)).toBeUndefined();
  });

  it("writes cents back for input fields", () => {
    expect(centsToInput(250_000)).toBe("2500");
    expect(centsToInput(4_999)).toBe("49,99");
    expect(centsToInput(1_250)).toBe("12,50");
  });

  it("validates what the browser sends", () => {
    expect(planInputSchema.safeParse({ savingGoalCents: 0, income: [{ label: "Gehalt", amountCents: 1 }], fixed: [] }).success).toBe(true);
    expect(planInputSchema.safeParse({ savingGoalCents: -1, income: [], fixed: [] }).success).toBe(false);
    expect(planInputSchema.safeParse({ savingGoalCents: 0, income: [{ label: "x", amountCents: 0 }], fixed: [] }).success).toBe(false);
    expect(planInputSchema.safeParse({ savingGoalCents: 1.5, income: [], fixed: [] }).success).toBe(false);
  });
});
