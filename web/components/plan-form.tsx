"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { centsToInput, MAX_PLAN_CENTS, MAX_PLAN_LINES, type MonthPlan, parseEuroCents } from "@/lib/budget";
import { euroFromCents as eur, monthName } from "@/lib/format";

import { CheckIcon, PlusIcon, Spinner, TrashIcon } from "./icons";
import { button, Card, input, Notice } from "./ui";
import { UndoBar } from "./undo-bar";

type Line = { key: string; label: string; amount: string };
let counter = 0;
const newKey = () => `line-${(counter++).toString(36)}`;
const toLines = (lines: MonthPlan["income"]): Line[] => lines.map((l) => ({ key: newKey(), label: l.label, amount: centsToInput(l.amountCents) }));
const emptyLine = (): Line => ({ key: newKey(), label: "", amount: "" });

/** Lines with a valid amount count; empty lines are ignored. */
const total = (lines: Line[]) => lines.reduce((s, l) => s + (parseEuroCents(l.amount) || 0), 0);

function LinesEditor({
  title,
  hint,
  lines,
  setLines,
  placeholder,
  addLabel,
}: {
  title: string;
  hint: string;
  lines: Line[];
  setLines: (lines: Line[]) => void;
  placeholder: string;
  addLabel: string;
}) {
  const update = (key: string, change: Partial<Line>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...change } : l)));
  return (
    <Card>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        <span className="tabular text-lg font-semibold">{eur(total(lines))}</span>
      </div>
      <p className="mb-3 text-sm text-muted">{hint}</p>
      <ul className="space-y-2">
        {lines.map((line, index) => {
          const bad = line.amount.trim() !== "" && !parseEuroCents(line.amount);
          return (
            <li key={line.key} className="flex items-center gap-2">
              <input
                className={`${input} min-w-0 flex-[3]`}
                maxLength={60}
                placeholder={placeholder}
                aria-label={`${title} Zeile ${index + 1} Bezeichnung`}
                value={line.label}
                onChange={(e) => update(line.key, { label: e.target.value })}
              />
              <input
                className={`${input} tabular min-w-0 flex-[2] text-right ${bad ? "border-danger" : ""}`}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                aria-label={`${title} Zeile ${index + 1} Betrag`}
                aria-invalid={bad}
                value={line.amount}
                onChange={(e) => update(line.key, { amount: e.target.value })}
              />
              <button
                type="button"
                className="flex h-12 w-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-danger"
                aria-label={`${title} Zeile ${index + 1} entfernen`}
                onClick={() => setLines(lines.filter((l) => l.key !== line.key))}
              >
                <TrashIcon size={18} />
              </button>
            </li>
          );
        })}
      </ul>
      {lines.length < MAX_PLAN_LINES && (
        <button type="button" className={`${button.ghost} mt-2`} onClick={() => setLines([...lines, emptyLine()])}>
          <PlusIcon size={18} /> {addLabel}
        </button>
      )}
    </Card>
  );
}

/**
 * The month's plan: income, saving goal, fixed costs. Shows live what is left for shopping. `copiedFrom` is set when
 * the numbers were taken over from an earlier month and not saved yet.
 */
export function PlanForm({ plan, saved, copiedFrom }: { plan: MonthPlan; saved: boolean; copiedFrom: string | null }) {
  const router = useRouter();
  const [income, setIncome] = useState<Line[]>(() => (plan.income.length ? toLines(plan.income) : [{ ...emptyLine(), label: "Gehalt" }]));
  const [fixed, setFixed] = useState<Line[]>(() => (plan.fixed.length ? toLines(plan.fixed) : [{ ...emptyLine(), label: "Miete" }, emptyLine()]));
  const [saving, setSaving] = useState(plan.savingGoalCents ? centsToInput(plan.savingGoalCents) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [deleted, setDeleted] = useState<MonthPlan | null>(null);

  const incomeCents = total(income);
  const fixedCents = total(fixed);
  const savingCents = parseEuroCents(saving) || 0;
  const budgetCents = incomeCents - savingCents - fixedCents;
  const name = monthName(plan.month);

  function collect(lines: Line[], what: string): { label: string; amountCents: number }[] | string {
    const out = [];
    for (const l of lines) {
      if (!l.label.trim() && !l.amount.trim()) continue; // empty line: ignore
      const cents = parseEuroCents(l.amount);
      if (!cents || cents > MAX_PLAN_CENTS) return `Bitte trage bei „${l.label.trim() || what}“ einen Betrag ein (zum Beispiel 700 oder 49,99).`;
      out.push({ label: l.label.trim(), amountCents: cents });
    }
    return out;
  }

  async function put(body: unknown) {
    const response = await fetch(`/api/plans/${plan.month}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as { error?: string } | null;
    return response?.ok ? null : (answer?.error ?? "Speichern hat nicht geklappt. Bitte versuche es noch einmal.");
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setDone(false);
    const incomeLines = collect(income, "Einkommen");
    const fixedLines = collect(fixed, "Fixkosten");
    const goal = parseEuroCents(saving);
    if (typeof incomeLines === "string") return setError(incomeLines);
    if (typeof fixedLines === "string") return setError(fixedLines);
    if (goal === undefined || (goal ?? 0) > MAX_PLAN_CENTS) return setError("Bitte trage beim Sparziel einen gültigen Betrag ein (zum Beispiel 500).");
    if (!incomeLines.length) return setError("Bitte trage dein Einkommen ein.");

    setBusy(true);
    setError(null);
    const problem = await put({ savingGoalCents: goal ?? 0, income: incomeLines, fixed: fixedLines });
    setBusy(false);
    if (problem) return setError(problem);
    setDone(true);
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/plans/${plan.month}`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (!response?.ok) return setError("Löschen hat nicht geklappt. Bitte versuche es noch einmal.");
    setDeleted(plan);
    router.refresh();
  }

  async function undo() {
    if (!deleted) return;
    const { savingGoalCents, income, fixed } = deleted;
    setDeleted(null);
    const problem = await put({ savingGoalCents, income, fixed });
    if (problem) setError(problem);
    router.refresh();
  }

  return (
    <form onSubmit={save} className="space-y-4" noValidate>
      {copiedFrom && (
        <Notice tone="warn" title={`Aus dem ${monthName(copiedFrom)} übernommen`}>
          Bitte prüfe die Beträge und tippe auf „Plan speichern“. Erst dann gilt der Plan für den {name}.
        </Notice>
      )}

      <LinesEditor
        title="Einkommen"
        hint="Was diesen Monat reinkommt, z. B. Gehalt, Nebenjob, Kindergeld."
        lines={income}
        setLines={setIncome}
        placeholder="z. B. Gehalt"
        addLabel="Weiteres Einkommen"
      />

      <Card>
        <label className="block">
          <span className="flex items-baseline justify-between gap-3">
            <span className="text-lg font-semibold">Sparziel</span>
          </span>
          <span className="mb-3 block text-sm text-muted">So viel willst du diesen Monat zur Seite legen.</span>
          <input
            className={`${input} tabular text-right text-2xl font-bold`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={saving}
            onChange={(e) => setSaving(e.target.value)}
            aria-invalid={saving.trim() !== "" && parseEuroCents(saving) === undefined}
          />
        </label>
      </Card>

      <LinesEditor
        title="Fixkosten"
        hint="Feste Ausgaben, die jeden Monat anfallen. Sie zählen ab dem 1. als bezahlt."
        lines={fixed}
        setLines={setFixed}
        placeholder="z. B. Strom, Handy, Versicherung"
        addLabel="Weitere Fixkosten"
      />

      <Card className={budgetCents < 0 ? "border-danger" : ""}>
        <p className="text-base text-muted">Bleibt im {name} zum Einkaufen</p>
        <p className={`tabular mt-0.5 text-4xl font-bold tracking-tight ${budgetCents < 0 ? "text-danger" : ""}`}>{eur(budgetCents)}</p>
        <p className="mt-1 text-base text-muted">
          {eur(incomeCents)} Einkommen − {eur(savingCents)} Sparziel − {eur(fixedCents)} Fixkosten
        </p>
        {budgetCents < 0 && <p className="mt-1 text-base text-danger">Sparziel und Fixkosten sind höher als dein Einkommen.</p>}
      </Card>

      {error && <Notice tone="danger" title="Nicht gespeichert">{error}</Notice>}
      {done && !error && <Notice tone="ok" title="Plan gespeichert" />}

      <button type="submit" className={`${button.primary} w-full`} disabled={busy}>
        {busy ? <Spinner size={20} /> : <CheckIcon size={20} />} Plan speichern
      </button>
      {saved && (
        <button type="button" className={`${button.ghost} w-full`} disabled={busy} onClick={remove}>
          <TrashIcon size={18} /> Plan für {name} löschen
        </button>
      )}

      {deleted && <UndoBar message={`Plan für ${name} gelöscht.`} onUndo={undo} onClose={() => setDeleted(null)} />}
    </form>
  );
}
