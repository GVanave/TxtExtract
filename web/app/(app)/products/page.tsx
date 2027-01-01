import type { Metadata } from "next";
import Link from "next/link";

import { BackIcon, ChevronIcon, TagIcon } from "@/components/icons";
import { LinkPending } from "@/components/link-pending";
import { ProductRows, ProductSearch, SearchSummary, TopProducts } from "@/components/products";
import { button, EmptyState, PageHeader } from "@/components/ui";
import { isMonth, monthOf, shiftMonth, todayIso } from "@/lib/dates";
import { monthLabel } from "@/lib/format";
import { loadPageData } from "@/lib/page-data";
import { isYear, monthsOfYear, type ProductSort, productStats, productTotals, searchProducts, sortProducts } from "@/lib/product-stats";

export const metadata: Metadata = { title: "Produkte" };

const LIMIT = 25;

/** Which products cost the most and which were bought most often, per month or per year; and a search by name. */
export default async function ProductsPage(props: PageProps<"/products">) {
  const params = await props.searchParams;
  const today = todayIso();
  const period: string = isMonth(params.period) || isYear(params.period) ? params.period : monthOf(today);
  const yearly = period.length === 4;
  const sort: ProductSort = params.sort === "times" ? "times" : "spent";
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 60) : "";
  const showAll = params.all === "1";

  const result = await loadPageData(({ store, userId }) => store.list(userId, yearly ? { months: monthsOfYear(period) } : { month: period }));
  if (!result.ok) return result.message;

  const all = productStats(result.data);
  const matches = sortProducts(searchProducts(all, query), sort);
  const label = yearly ? `im Jahr ${period}` : `im ${monthLabel(period)}`;

  // Links keep the other choices: period, sort, search.
  const href = (change: Record<string, string | null>) => {
    const next = new URLSearchParams();
    const values = { period, sort: sort === "spent" ? null : sort, q: query || null, ...change };
    for (const [k, v] of Object.entries(values)) if (v) next.set(k, v);
    return `/products?${next}`;
  };
  const previous = yearly ? String(Number(period) - 1) : shiftMonth(period, -1);
  const next = yearly ? String(Number(period) + 1) : shiftMonth(period, 1);
  const nextAllowed = yearly ? next <= today.slice(0, 4) : next <= monthOf(today);
  const tab = (active: boolean) =>
    `relative flex-1 rounded-lg px-3 py-2 text-center text-base font-semibold transition ${active ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`;

  return (
    <>
      <PageHeader title="Produkte" subtitle="Was du am häufigsten kaufst und wofür am meisten Geld draufgeht." />
      <div className="space-y-4">
        <div className="flex rounded-xl bg-surface-2 p-1" role="group" aria-label="Zeitraum">
          <Link href={href({ period: yearly ? monthOf(today) : period })} className={tab(!yearly)} aria-current={!yearly ? "true" : undefined}>
            <LinkPending />
            Monat
          </Link>
          <Link href={href({ period: yearly ? period : period.slice(0, 4) })} className={tab(yearly)} aria-current={yearly ? "true" : undefined}>
            <LinkPending />
            Jahr
          </Link>
        </div>

        <div className="flex items-center justify-between gap-3">
          <Link
            href={href({ period: previous })}
            className="relative flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:text-ink"
            aria-label={`Zurück: ${yearly ? previous : monthLabel(previous)}`}
          >
            <LinkPending />
            <BackIcon size={20} />
          </Link>
          <h2 className="text-xl font-semibold">{yearly ? period : monthLabel(period)}</h2>
          {nextAllowed ? (
            <Link
              href={href({ period: next })}
              className="relative flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:text-ink"
              aria-label={`Weiter: ${yearly ? next : monthLabel(next)}`}
            >
              <LinkPending />
              <ChevronIcon size={20} />
            </Link>
          ) : (
            <span className="w-11" />
          )}
        </div>

        <ProductSearch key={`${period}-${query}`} period={period} sort={sort} query={query} clearHref={href({ q: null })} />

        {all.length === 0 ? (
          <EmptyState icon={<TagIcon size={28} />} title={`Keine Produkte ${label}`}>
            <p>Sobald du Kassenbons für diesen Zeitraum speicherst, siehst du hier deine Produkte.</p>
            <Link href="/" className={`${button.primary} mt-4`}>
              Kassenbon fotografieren
            </Link>
          </EmptyState>
        ) : (
          <>
            {query ? (
              <SearchSummary query={query} label={label} rows={matches} totals={productTotals(matches)} yearly={yearly} />
            ) : (
              <TopProducts rows={all} label={label} />
            )}

            {matches.length > 0 && (
              <section>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                  <h2 className="text-lg font-semibold">
                    {query ? `Treffer (${matches.length})` : `Alle Produkte ${label} (${matches.length})`}
                  </h2>
                  <div className="flex rounded-lg bg-surface-2 p-0.5 text-sm" role="group" aria-label="Sortieren">
                    <Link href={href({ sort: null })} className={`rounded-md px-3 py-1.5 font-semibold ${sort === "spent" ? "bg-surface shadow-sm" : "text-muted"}`} aria-current={sort === "spent" ? "true" : undefined}>
                      Nach Betrag
                    </Link>
                    <Link href={href({ sort: "times" })} className={`rounded-md px-3 py-1.5 font-semibold ${sort === "times" ? "bg-surface shadow-sm" : "text-muted"}`} aria-current={sort === "times" ? "true" : undefined}>
                      Nach Anzahl
                    </Link>
                  </div>
                </div>
                <ProductRows rows={showAll ? matches : matches.slice(0, LIMIT)} detailHref={(name) => href({ q: name })} />
                {!showAll && matches.length > LIMIT && (
                  <Link href={href({ all: "1" })} className={`${button.secondary} mt-3 w-full`}>
                    Alle {matches.length} Produkte anzeigen
                  </Link>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </>
  );
}
