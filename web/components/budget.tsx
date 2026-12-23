import Link from "next/link";

import type { BudgetSummary, SavingBar } from "@/lib/budget";
import { euroFromCents as eur, monthLabel, monthName, monthShort } from "@/lib/format";

import { LinkPending } from "./link-pending";
import { button, Card } from "./ui";

/** One row of the money overview: "Einkommen 2.500,00 €". */
function Row({ label, cents, sign, strong = false }: { label: string; cents: number; sign?: "−" | "="; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-1 ${strong ? "border-t border-line pt-2 font-semibold" : ""}`}>
      <span>
        {sign && <span className="mr-1.5 inline-block w-3 text-muted">{sign}</span>}
        {label}
      </span>
      <span className="tabular">{eur(cents)}</span>
    </div>
  );
}

/**
 * The month against its plan: how much is left to spend, per day, the forecast, and what is (or will be) saved.
 * `compact` (on the Spending page) links to the plan; the plan page shows it without that link.
 */
export function BudgetCard({ summary, compact = false }: { summary: BudgetSummary; compact?: boolean }) {
  const { running } = summary;
  const name = monthName(summary.month);
  const usedShare = summary.budgetCents > 0 ? Math.min(summary.spentCents / summary.budgetCents, 1) : 1;
  const over = summary.leftCents < 0;
  const planBroken = summary.budgetCents < 0;

  // The saving that matters: final for a finished month, the forecast for the running one (once there is one).
  const savingNow = running ? running.forecastSavedCents : summary.future ? null : summary.savedCents;
  const reached = savingNow !== null && savingNow >= summary.savingGoalCents;

  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-medium text-muted">
          Budget {monthLabel(summary.month)}
          {running ? " (läuft noch)" : ""}
        </h2>
        {compact && (
          <Link href={`/plan?month=${summary.month}`} className="relative rounded-lg px-2 py-1 text-sm font-semibold text-brand hover:bg-surface-2">
            <LinkPending />
            Plan ändern
          </Link>
        )}
      </div>

      {planBroken ? (
        <p className="mt-1 text-lg">
          Sparziel und Fixkosten sind zusammen <strong className="text-danger">{eur(-summary.budgetCents)} höher</strong> als dein Einkommen. Bitte
          prüfe deinen Plan.
        </p>
      ) : summary.future ? (
        <>
          <p className="tabular mt-0.5 text-4xl font-bold tracking-tight">{eur(summary.budgetCents)}</p>
          <p className="mt-2 text-lg">Das kannst du im {name} zum Einkaufen ausgeben.</p>
        </>
      ) : (
        <>
          <p className={`tabular mt-0.5 text-4xl font-bold tracking-tight ${over ? "text-danger" : ""}`}>{eur(Math.abs(summary.leftCents))}</p>
          <p className="mt-1 text-lg">
            {over ? (
              <>über dem Budget von {eur(summary.budgetCents)}.</>
            ) : running ? (
              <>übrig von {eur(summary.budgetCents)} zum Einkaufen.</>
            ) : (
              <>vom Budget ({eur(summary.budgetCents)}) übrig geblieben.</>
            )}
          </p>
          <div
            className="mt-3 h-3 overflow-hidden rounded-full bg-surface-2"
            role="img"
            aria-label={`${Math.round(usedShare * 100)} Prozent des Budgets ausgegeben`}
          >
            <div className={`h-full rounded-full ${over ? "bg-danger" : usedShare > 0.85 ? "bg-warn" : "bg-brand"}`} style={{ width: `${usedShare * 100}%` }} />
          </div>
          <p className="mt-1 text-sm text-muted">
            {eur(summary.spentCents)} ausgegeben{running ? ` bis heute (Tag ${running.day} von ${running.day + running.daysLeft - 1})` : ""}.
          </p>

          {running && (
            <div className="mt-3 space-y-1 text-lg">
              {running.perDayCents !== null && (
                <p>
                  Du kannst noch <strong>{eur(running.perDayCents)} pro Tag</strong> ausgeben ({running.daysLeft} {running.daysLeft === 1 ? "Tag" : "Tage"} inkl.
                  heute).
                </p>
              )}
              {running.forecastCents !== null ? (
                <p>
                  Wenn es so weitergeht, gibst du im {name} etwa <strong>{eur(running.forecastCents)}</strong> aus
                  {running.forecastCents > summary.budgetCents ? (
                    <>
                      , also <strong className="text-warn">{eur(running.forecastCents - summary.budgetCents)} mehr</strong> als geplant.
                    </>
                  ) : (
                    <>. Das passt ins Budget.</>
                  )}
                </p>
              ) : (
                <p className="text-base text-muted">Eine Vorhersage für den Monat gibt es ab dem 7. Tag.</p>
              )}
            </div>
          )}
        </>
      )}

      <div className="mt-4 rounded-xl bg-surface-2 px-4 py-3 text-base">
        <Row label="Einkommen" cents={summary.incomeCents} />
        <Row label="Fixkosten" cents={summary.fixedCents} sign="−" />
        <Row label="Sparziel" cents={summary.savingGoalCents} sign="−" />
        <Row label="Budget zum Einkaufen" cents={summary.budgetCents} sign="=" strong />
      </div>

      {!summary.future && (
        <div className={`mt-3 rounded-xl px-4 py-3 text-base ${savingNow === null ? "bg-surface-2" : reached ? "bg-ok-soft" : "bg-warn-soft"}`}>
          <p className="font-semibold">
            {running ? "Gespart am Monatsende (Vorhersage)" : "Wirklich gespart"}:{" "}
            <span className={`tabular ${savingNow === null ? "" : reached ? "text-ok" : "text-warn"}`}>
              {savingNow === null ? "noch offen" : eur(savingNow)}
            </span>
          </p>
          <p className="mt-0.5 text-ink/80">
            Einkommen − Fixkosten − Einkäufe. Ziel: {eur(summary.savingGoalCents)}
            {savingNow !== null && (reached ? " – geschafft." : ` – ${eur(summary.savingGoalCents - savingNow)} fehlen.`)}
          </p>
          {running && <p className="mt-0.5 text-sm text-muted">Bis heute übrig: {eur(summary.savedCents)}.</p>}
        </div>
      )}
    </Card>
  );
}

/** Shown on the Spending page for a month without a plan. */
export function PlanPrompt({ month }: { month: string }) {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold">Kein Monatsplan für {monthName(month)}</h2>
        <p className="text-base text-muted">Trage Einkommen, Sparziel und Fixkosten ein. Dann siehst du, wie viel du noch ausgeben kannst.</p>
      </div>
      <Link href={`/plan?month=${month}`} className={button.secondary}>
        Monatsplan anlegen
      </Link>
    </Card>
  );
}

/** Saving goal (outline) and real saving (bar) per planned month. */
export function SavingChart({ bars }: { bars: SavingBar[] }) {
  if (!bars.length) return null;
  const max = Math.max(...bars.flatMap((b) => [b.goalCents, b.savedCents]), 1);
  const height = (cents: number) => `${(Math.max(cents, 0) / max) * 100}%`;
  return (
    <Card>
      <h2 className="text-lg font-semibold">Sparen pro Monat</h2>
      <p className="mb-3 flex flex-wrap gap-x-4 text-sm text-muted">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-sm bg-brand" aria-hidden="true" /> gespart
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-sm border-2 border-dashed border-muted" aria-hidden="true" /> Ziel
        </span>
      </p>
      <div className="flex h-40 items-end gap-2 sm:gap-4">
        {bars.map((b) => {
          const reached = b.savedCents >= b.goalCents;
          return (
            <Link
              key={b.month}
              href={`/plan?month=${b.month}`}
              className="relative flex h-full min-w-0 flex-1 items-end justify-center"
              aria-label={`${monthLabel(b.month)}${b.running ? " (läuft noch, bisher)" : ""}: ${eur(b.savedCents)} gespart, Ziel ${eur(b.goalCents)}`}
            >
              <LinkPending />
              <span className="relative block h-full w-full max-w-16">
                <span
                  className="absolute inset-x-0 bottom-0 rounded-t-lg border-2 border-dashed border-muted/70"
                  style={{ height: height(b.goalCents), minHeight: 2 }}
                />
                <span
                  className={`absolute inset-x-1.5 bottom-0 rounded-t-md ${b.savedCents < 0 ? "bg-danger" : reached ? "bg-brand" : "bg-warn"} ${b.running ? "opacity-60" : ""}`}
                  style={{ height: height(b.savedCents), minHeight: 4 }}
                />
              </span>
            </Link>
          );
        })}
      </div>
      <div className="mt-2 flex gap-2 sm:gap-4">
        {bars.map((b) => (
          <span key={b.month} className="min-w-0 flex-1 text-center text-xs sm:text-sm">
            <span className="block whitespace-nowrap text-muted">{monthShort(b.month)}</span>
            <span className={`tabular block font-semibold ${b.savedCents < 0 ? "text-danger" : ""}`}>{Math.round(b.savedCents / 100)} €</span>
            {b.running && <span className="block text-xs text-muted">bisher</span>}
          </span>
        ))}
      </div>
    </Card>
  );
}
