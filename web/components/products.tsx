import Link from "next/link";

import { categoryIcon, categoryName } from "@/lib/categories";
import { euroFromCents as eur, germanDate, monthShort } from "@/lib/format";
import type { ProductStat, productTotals } from "@/lib/product-stats";

import { ChevronIcon, SearchIcon } from "./icons";
import { LinkPending } from "./link-pending";
import { button, Card, input } from "./ui";

const timesText = (n: number) => `${n}× gekauft`;
const tripsText = (n: number) => `bei ${n} ${n === 1 ? "Einkauf" : "Einkäufen"}`;

/** A plain GET form, so searching works without JavaScript and the result has its own address. */
export function ProductSearch({ period, sort, query, clearHref }: { period: string; sort: string; query: string; clearHref: string }) {
  return (
    <form action="/products" method="get" role="search" className="flex gap-2">
      <input type="hidden" name="period" value={period} />
      {sort !== "spent" && <input type="hidden" name="sort" value={sort} />}
      <label className="relative min-w-0 flex-1">
        <span className="sr-only">Produkt suchen</span>
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">
          <SearchIcon size={18} />
        </span>
        <input className={`${input} pl-10`} type="search" name="q" defaultValue={query} maxLength={60} placeholder="Produkt suchen, z. B. Milch" />
      </label>
      <button type="submit" className={button.secondary}>
        Suchen
      </button>
      {query && (
        <Link href={clearHref} className={button.ghost} aria-label="Suche löschen">
          ✕
        </Link>
      )}
    </form>
  );
}

function Highlight({ title, row, value, detail }: { title: string; row: ProductStat; value: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{title}</p>
      <p className="mt-1 flex items-center gap-1.5 truncate text-lg font-semibold">
        <span aria-hidden="true">{categoryIcon(row.category)}</span>
        <span className="truncate">{row.name}</span>
      </p>
      <p className="tabular text-2xl font-bold tracking-tight">{value}</p>
      <p className="mt-0.5 text-sm text-muted">{detail}</p>
    </div>
  );
}

/** The three answers at a glance: most money, most often, most expensive single purchase. */
export function TopProducts({ rows, label }: { rows: ProductStat[]; label: string }) {
  const bySpent = rows.reduce((a, b) => (b.spentCents > a.spentCents ? b : a));
  const byTimes = rows.reduce((a, b) => (b.times > a.times || (b.times === a.times && b.spentCents > a.spentCents) ? b : a));
  const byLine = rows.reduce((a, b) => (b.maxLineCents > a.maxLineCents ? b : a));
  return (
    <section aria-label={`Auf einen Blick ${label}`} className="grid gap-3 sm:grid-cols-3">
      <Highlight title="Am meisten Geld" row={bySpent} value={eur(bySpent.spentCents)} detail={`${timesText(bySpent.times)}, ${tripsText(bySpent.trips)}`} />
      <Highlight title="Am häufigsten gekauft" row={byTimes} value={`${byTimes.times}×`} detail={`zusammen ${eur(byTimes.spentCents)}`} />
      <Highlight
        title="Teuerster Einzelkauf"
        row={byLine}
        value={eur(byLine.maxLineCents)}
        detail={byLine.times === 1 ? "nur einmal gekauft" : timesText(byLine.times)}
      />
    </section>
  );
}

/** One search: how often, how much in total, average price, and (for a year) per month. */
export function SearchSummary({
  query,
  label,
  rows,
  totals,
  yearly,
}: {
  query: string;
  label: string;
  rows: ProductStat[];
  totals: ReturnType<typeof productTotals>;
  yearly: boolean;
}) {
  if (!rows.length) {
    return (
      <Card>
        <p className="text-lg">
          Kein Produkt mit „{query}“ {label}.
        </p>
        <p className="mt-1 text-base text-muted">Versuche einen kürzeren Suchbegriff oder einen anderen Zeitraum.</p>
      </Card>
    );
  }
  const months = Object.entries(totals.byMonth).sort(([a], [b]) => a.localeCompare(b));
  const max = Math.max(...months.map(([, c]) => c), 1);
  return (
    <Card>
      <h2 className="text-base font-medium text-muted">
        „{query}“ {label}
      </h2>
      <p className="tabular mt-0.5 text-4xl font-bold tracking-tight">{eur(totals.spentCents)}</p>
      <p className="mt-2 text-lg">
        <strong>{timesText(totals.times)}</strong>, im Schnitt <strong>{eur(totals.averageCents)}</strong> pro Stück.
        {totals.lastDate && <> Zuletzt am {germanDate(totals.lastDate)}.</>}
      </p>
      {rows.length > 1 && <p className="mt-1 text-base text-muted">Zusammengezählt aus {rows.length} Produkten mit diesem Namen (unten aufgelistet).</p>}
      {yearly && months.length > 0 && (
        <ul className="mt-4 space-y-1.5" aria-label="Pro Monat">
          {months.map(([month, c]) => (
            <li key={month} className="flex items-center gap-3 text-base">
              <span className="w-16 shrink-0 text-muted">{monthShort(month)}</span>
              <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                <span className="block h-full rounded-full bg-brand" style={{ width: `${(Math.max(c, 0) / max) * 100}%` }} />
              </span>
              <span className="tabular w-20 shrink-0 text-right font-medium">{eur(c)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Ranked list; tapping a product searches for it (its months, its total). */
export function ProductRows({ rows, detailHref }: { rows: ProductStat[]; detailHref: (name: string) => string }) {
  return (
    <ol className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
      {rows.map((row, index) => (
        <li key={row.key}>
          <Link href={detailHref(row.name)} className="relative flex items-center gap-3 px-4 py-3 transition hover:bg-surface-2">
            <LinkPending />
            <span className="tabular w-6 shrink-0 text-right text-sm text-muted">{index + 1}.</span>
            <span className="shrink-0 text-xl" aria-hidden="true" title={categoryName(row.category)}>
              {categoryIcon(row.category)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-lg font-medium">{row.name}</span>
              <span className="block truncate text-sm text-muted">
                {timesText(row.times)}
                {row.trips !== row.times && `, ${tripsText(row.trips)}`}
              </span>
              <span className="block truncate text-sm text-muted">
                Ø {eur(Math.round(row.spentCents / row.times))}
                {row.discountCents > 0 && <span className="text-ok"> · {eur(row.discountCents)} Rabatt</span>} · {row.stores.join(", ")}
              </span>
            </span>
            <span className="tabular shrink-0 text-lg font-semibold">{eur(row.spentCents)}</span>
            <ChevronIcon size={18} className="shrink-0 text-muted" />
          </Link>
        </li>
      ))}
    </ol>
  );
}
