import type { Metadata } from "next";
import Link from "next/link";

import { BudgetCard, SavingChart } from "@/components/budget";
import { BackIcon, ChevronIcon } from "@/components/icons";
import { LinkPending } from "@/components/link-pending";
import { PlanForm } from "@/components/plan-form";
import { PageHeader } from "@/components/ui";
import { budgetSummary, planFrom, savingHistory } from "@/lib/budget";
import { isMonth, monthOf, shiftMonth, todayIso } from "@/lib/dates";
import { monthLabel } from "@/lib/format";
import { loadPageData } from "@/lib/page-data";

export const metadata: Metadata = { title: "Monatsplan" };

function MonthLink({ month, direction }: { month: string; direction: "back" | "forward" }) {
  return (
    <Link
      href={`/plan?month=${month}`}
      className="relative flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-surface-2 hover:text-ink"
      aria-label={`${direction === "back" ? "Voriger" : "Nächster"} Monat: ${monthLabel(month)}`}
    >
      <LinkPending />
      {direction === "back" ? <BackIcon size={20} /> : <ChevronIcon size={20} />}
    </Link>
  );
}

/**
 * Income, saving goal and fixed costs for one month (any month: past ones can be filled in afterwards), the budget
 * status for it, and saving goal vs. real saving over the last months.
 */
export default async function PlanPage(props: PageProps<"/plan">) {
  const params = await props.searchParams;
  const today = todayIso();
  const month = isMonth(params.month) ? params.month : monthOf(today);

  const result = await loadPageData(async ({ store, userId }) => {
    const [plan, previous, totals, spent] = await Promise.all([
      store.getPlan(userId, month),
      store.previousPlan(userId, month),
      store.planTotals(userId),
      store.monthTotals(userId),
    ]);
    return { plan, previous, totals, spent };
  });
  if (!result.ok) return result.message;
  const { plan, previous, totals, spent } = result.data;

  const spentCents = spent.find((s) => s.month === month)?.totalCents ?? 0;
  const history = savingHistory(totals, spent, today);
  const nextAllowed = month < shiftMonth(monthOf(today), 1); // plan up to next month ahead

  return (
    <>
      <PageHeader title="Monatsplan" subtitle="Einkommen, Sparziel und Fixkosten. Was übrig bleibt, ist dein Budget zum Einkaufen." />
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <MonthLink month={shiftMonth(month, -1)} direction="back" />
          <h2 className="text-xl font-semibold">{monthLabel(month)}</h2>
          {nextAllowed ? <MonthLink month={shiftMonth(month, 1)} direction="forward" /> : <span className="w-11" />}
        </div>

        {plan && <BudgetCard summary={budgetSummary(plan, spentCents, today)} />}

        <PlanForm key={month} plan={plan ?? planFrom(previous, month)} saved={plan !== null} copiedFrom={plan ? null : (previous?.month ?? null)} />

        <SavingChart bars={history} />
      </div>
    </>
  );
}
