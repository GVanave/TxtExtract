import path from "node:path";

import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";

const RECEIPT = path.join(__dirname, "fixtures", "receipt.jpg");

async function scan(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Kassenbon scannen" })).toBeVisible();
  await page.getByTestId("file-input").setInputFiles(RECEIPT);
  await expect(page.getByText(/^Alles stimmt/)).toBeVisible({ timeout: 20_000 });
}

async function clickVisible(page: Page, name: RegExp) {
  // Desktop shows the inline buttons, phones the sticky bar: click whichever is visible.
  await page.getByRole("button", { name }).filter({ visible: true }).first().click();
}

/** Both projects (desktop, phone) share one dev server and database: start every project from empty. */
async function deleteEverything(request: APIRequestContext) {
  const { receipts } = await (await request.get("/api/receipts")).json();
  for (const r of receipts) expect((await request.delete(`/api/receipts/${r.id}`)).status()).toBe(200);
}

const line = (raw_text: string, total_price: number, extra: Record<string, unknown> = {}) => ({
  raw_text,
  name: raw_text,
  line_type: "product",
  quantity: null,
  unit: null,
  unit_price: null,
  total_price,
  vat_code: "B",
  category: null,
  ...extra,
});

async function seed(request: APIRequestContext, store_name: string, date: string, items: ReturnType<typeof line>[]) {
  const total = Math.round(items.reduce((s, i) => s + (i.total_price as number), 0) * 100) / 100;
  const receipt = { store_name, store_address: null, date, time: "12:00", currency: "EUR", line_items: items, total, payment_method: null, vat_summary: [] };
  const response = await request.post("/api/receipts", { data: { receipt, model: "seed", allowDuplicate: true } });
  expect(response.status()).toBe(201);
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => deleteEverything(request));

test("scan, pick categories, save, view, re-categorise, delete and undo", async ({ page }, info) => {
  await scan(page);
  await expect(page.getByTestId("item-row")).toHaveCount(7);
  await expect(page.getByLabel("Zeile 1 Kategorie")).toHaveValue("dairy"); // Gemini's guess
  await expect(page.getByLabel("Zeile 4 Kategorie")).toHaveCount(0); // Pfand has no category

  // Editing the total breaks the check; fixing it restores it.
  const total = page.getByLabel("Summe", { exact: true });
  await total.fill("8,04");
  await expect(page.getByText("Bitte prüfen", { exact: true })).toBeVisible();
  await total.fill("7,04");
  await expect(page.getByText(/^Alles stimmt/)).toBeVisible();

  await page.getByLabel("Zeile 7 Kategorie").selectOption("snacks");
  await page.screenshot({ path: info.outputPath("review.png"), fullPage: true });
  await clickVisible(page, /^(Trotzdem )?[Ss]peichern$/);
  await expect(page.getByRole("heading", { name: "Gespeichert" })).toBeVisible();

  await page.getByRole("link", { name: "Einkauf ansehen" }).click();
  await expect(page.getByRole("heading", { name: "LIDL" })).toBeVisible();
  await expect(page.getByLabel("Zeile 7 Kategorie")).toHaveValue("snacks");
  await expect(page.getByLabel("Zeile 6 Kategorie")).toHaveCount(0); // the discount follows its product
  const saved = page.waitForResponse((r) => r.url().includes("/api/items/") && r.request().method() === "PATCH");
  await page.getByLabel("Zeile 2 Kategorie").selectOption("other");
  expect((await saved).status()).toBe(204);
  await page.reload();
  await expect(page.getByLabel("Zeile 2 Kategorie")).toHaveValue("other");

  // The next scan of the same products remembers both corrections.
  await scan(page);
  await expect(page.getByLabel("Zeile 7 Kategorie")).toHaveValue("snacks");
  await expect(page.getByLabel("Zeile 2 Kategorie")).toHaveValue("other");
  await expect(page.getByText("gemerkt").first()).toBeVisible();
  await clickVisible(page, /^Verwerfen$/);
  // Discarding can be undone.
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(page.getByLabel("Zeile 7 Kategorie")).toHaveValue("snacks");
  await clickVisible(page, /^Verwerfen$/);

  await page.goto("/receipts");
  await page.getByRole("link", { name: /LIDL/ }).first().click();
  // Deleting needs no confirmation; it can be undone instead.
  await page.getByRole("button", { name: "Einkauf löschen" }).click();
  await expect(page.getByText("Einkauf gelöscht.")).toBeVisible();
  await expect(page.getByText("Noch keine Einkäufe")).toBeVisible();
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(page.getByRole("heading", { name: "LIDL" })).toBeVisible();
  await expect(page.getByLabel("Zeile 7 Kategorie")).toHaveValue("snacks");

  await page.getByRole("button", { name: "Einkauf löschen" }).click();
  await expect(page.getByText("Einkauf gelöscht.")).toBeVisible();
  await expect(page.getByText("Noch keine Einkäufe")).toBeVisible();
});

test("warns about duplicates and can save anyway", async ({ page, request }) => {
  await scan(page);
  await clickVisible(page, /^(Trotzdem )?[Ss]peichern$/);
  await expect(page.getByRole("heading", { name: "Gespeichert" })).toBeVisible();
  await page.getByRole("button", { name: "Nächsten Kassenbon scannen" }).click();
  await page.getByTestId("file-input").setInputFiles(RECEIPT);
  await expect(page.getByText(/^Alles stimmt/)).toBeVisible({ timeout: 20_000 });
  await clickVisible(page, /^(Trotzdem )?[Ss]peichern$/);
  await expect(page.getByText("Dieser Einkauf ist schon gespeichert")).toBeVisible();
  await page.getByRole("button", { name: "Trotzdem speichern" }).first().click();
  await expect(page.getByRole("heading", { name: "Gespeichert" })).toBeVisible();
  await deleteEverything(request);
});

test("spending: 5-month chart, tap a month, open a category", async ({ page, request }, info) => {
  // Six months of receipts; the chart shows the last five.
  for (const [month, extra] of [["05", 1], ["06", 2], ["07", 3], ["08", 4], ["09", 5], ["10", 6]] as const) {
    await seed(request, "LIDL", `2026-${month}-03`, [
      line("BIO VOLLM.", 1.19 * extra, { category: "dairy" }),
      line("SCHOKOLADE", 1.29, { category: "snacks" }),
      line("RABATT SCHOKO", -0.39, { line_type: "discount" }),
      line("PFAND", 0.25, { line_type: "deposit" }),
    ]);
  }
  await seed(request, "Rewe Markt GmbH", "2026-09-20", [line("CHIPS", 1.79, { category: "snacks" }), line("BROT", 2.49)]);
  // Plus one receipt today, so the running month is always on the chart, whatever day the test runs.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
  await seed(request, "LIDL", today, [line("MILCH", 1.09, { category: "dairy" })]);

  await page.goto("/spending");
  const bars = page.locator('a[href^="/spending?month="][aria-label]');
  await expect(bars).toHaveCount(5);
  await expect(bars.first()).toHaveAttribute("href", "/spending?month=2026-07");
  await expect(bars.last()).toHaveAttribute("href", `/spending?month=${today.slice(0, 7)}`);
  await expect(page.getByText("läuft noch").first()).toBeVisible(); // the current month is still running

  await page.getByRole("link", { name: /^September 2026: / }).click();
  await expect(page).toHaveURL(/month=2026-09/);
  await expect(page.getByRole("heading", { name: "September 2026", exact: true })).toBeVisible();
  await expect(page.getByText(/bei 2 Einkäufen/)).toBeVisible();
  await expect(page.getByText("Einkäufe im September 2026")).toBeVisible();

  // Day by day: the most expensive day is shown first; tapping another day shows its amount.
  await expect(page.getByText(/^Donnerstag, 3\. September: 7,10\s€\.$/)).toBeVisible();
  await expect(page.getByText(/Eingekauft an 2 von 30 Tagen\. Am meisten: Donnerstag, 3\. September mit 7,10\s€\./)).toBeVisible();
  await page.getByRole("button", { name: "Nächster Einkaufstag" }).click();
  await expect(page.getByText(/^Sonntag, 20\. September: 4,28\s€\.$/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Nächster Einkaufstag" })).toBeDisabled();
  await page.getByRole("button", { name: /^Sonntag, 20\. September: / }).click();
  await expect(page.getByText(/^Sonntag, 20\. September: 4,28\s€\.$/)).toBeVisible();
  await page.getByRole("button", { name: /^Freitag, 4\. September: kein Einkauf/ }).click();
  await expect(page.getByText("Freitag, 4. September: kein Einkauf.")).toBeVisible();

  await page.getByRole("link", { name: /Snacks & Süßes/ }).click();
  await expect(page).toHaveURL(/category=snacks/);
  const products = page.getByRole("list", { name: "Produkte" });
  await expect(products.getByText("Schokolade")).toBeVisible();
  await expect(products.getByText(/inkl\. 0,39\s€ Rabatt/)).toBeVisible();
  await expect(products.getByText("Chips")).toBeVisible();
  await expect(page.getByText("Nicht zugeordnet")).toBeVisible(); // BROT had no category
  await page.screenshot({ path: info.outputPath("spending.png"), fullPage: true });

  // Excel export of that month.
  const response = await request.get("/api/export?month=2026-09");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("spreadsheetml");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await response.body()) as unknown as ArrayBuffer);
  expect(book.getWorksheet("Einkäufe")!.rowCount).toBe(3);
  expect(book.getWorksheet("Produkte")!.rowCount).toBe(7);

  await page.goto("/receipts");
  await expect(page.getByText(/^8 gespeichert/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Als Excel herunterladen" })).toBeVisible();
  await deleteEverything(request);
});

test("enter a purchase without a receipt, today or on an earlier day", async ({ page, request }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
  const germanToday = today.split("-").reverse().join(".");

  await page.goto("/");
  await page.getByRole("link", { name: /Kein Kassenbon\? Betrag eintippen/ }).click();
  await expect(page.getByRole("heading", { name: "Ohne Kassenbon eintragen" })).toBeVisible();
  await expect(page.getByLabel("Datum")).toHaveValue(today);
  await expect(page.getByText(/^Heute, /)).toBeVisible();

  // A wrong amount is explained, not saved.
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Bitte trage einen gültigen Betrag ein (zum Beispiel 12,49).")).toBeVisible();

  await page.getByLabel("Betrag (€)").fill("4,20");
  await page.getByLabel("Kategorie").selectOption("bakery");
  await page.getByLabel(/^Was\?/).fill("Brötchen");
  await page.getByLabel(/^Wo\?/).fill("Bäckerei Müller");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("heading", { name: "Gespeichert" })).toBeVisible();
  await expect(page.getByText(/^4,20\s€$/)).toBeVisible();

  await page.getByRole("link", { name: "Einkauf ansehen" }).click();
  await expect(page.getByRole("heading", { name: "Bäckerei Müller" })).toBeVisible();
  await expect(page.getByText("Ohne Kassenbon eingetragen")).toBeVisible();
  await expect(page.getByText(new RegExp(`^${germanToday.replace(/\./g, "\\.")} · \\d{2}:\\d{2} Uhr$`))).toBeVisible();
  await expect(page.getByLabel("Zeile 1 Kategorie")).toHaveValue("bakery");

  // A purchase from the past: pick an earlier day.
  await page.goto("/manual");
  await page.getByLabel("Betrag (€)").fill("15");
  await page.getByLabel("Datum").fill("2026-03-14");
  await expect(page.getByText("Samstag, 14. März", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("heading", { name: "Gespeichert" })).toBeVisible();
  await expect(page.getByText(/Samstag, 14\. März/)).toBeVisible();

  // Days in the future are refused on the server too, and amounts are checked there as well.
  const past = await request.post("/api/receipts/manual", { data: { amount: 2, date: "2020-01-01" } });
  expect(past.status()).toBe(201);
  expect((await past.json()).saved).toMatchObject({ date: "2020-01-01", time: null });
  const future = await request.post("/api/receipts/manual", { data: { amount: 2, date: "2999-01-01" } });
  expect(future.status()).toBe(400);
  expect((await future.json()).error).toMatch(/Zukunft/);
  expect((await request.post("/api/receipts/manual", { data: { amount: -3 } })).status()).toBe(400);
  expect((await request.post("/api/receipts/manual", { data: { amount: 1.999 } })).status()).toBe(400);

  await page.goto("/receipts");
  await expect(page.getByText("ohne Kassenbon").first()).toBeVisible();
  await deleteEverything(request);
});

test("monthly plan: income, saving goal, fixed costs and what is left", async ({ page, request }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
  const month = today.slice(0, 7);
  await seed(request, "LIDL", today, [line("WOCHENEINKAUF", 60, { category: "pantry" })]);

  await page.goto("/spending");
  await expect(page.getByText(/^Kein Monatsplan für /)).toBeVisible();
  await page.getByRole("link", { name: "Monatsplan anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Monatsplan" })).toBeVisible();

  await page.getByLabel("Einkommen Zeile 1 Betrag").fill("2.500"); // German thousands: 2.500 €
  await page.getByLabel(/^Sparziel/).fill("500");
  await expect(page.getByLabel("Fixkosten Zeile 1 Bezeichnung")).toHaveValue("Miete");
  await page.getByLabel("Fixkosten Zeile 1 Betrag").fill("700");
  await page.getByLabel("Fixkosten Zeile 2 Bezeichnung").fill("Strom");
  await page.getByLabel("Fixkosten Zeile 2 Betrag").fill("200");
  await expect(page.getByText(/^Bleibt im .* zum Einkaufen$/)).toBeVisible();
  await expect(page.getByText(/^1\.100,00\s€$/).first()).toBeVisible();

  await page.getByRole("button", { name: "Plan speichern" }).click();
  await expect(page.getByText("Plan gespeichert")).toBeVisible();
  await expect(page.getByText(/übrig von 1\.100,00\s€ zum Einkaufen\./)).toBeVisible();
  await expect(page.getByText(/Gespart am Monatsende|Eine Vorhersage/).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sparen pro Monat" })).toBeVisible();

  // The Spending page shows the budget for the month.
  await page.goto(`/spending?month=${month}`);
  await expect(page.getByText(/übrig von 1\.100,00\s€ zum Einkaufen\./)).toBeVisible();
  await expect(page.getByText(/^60,00\s€ ausgegeben bis heute/)).toBeVisible();

  // The next month starts with the same numbers, until it is saved.
  await page.getByRole("link", { name: "Plan ändern" }).click();
  await page.getByRole("link", { name: /^Nächster Monat/ }).click();
  await expect(page.getByText(/^Aus dem .* übernommen$/)).toBeVisible();
  await expect(page.getByLabel("Einkommen Zeile 1 Betrag")).toHaveValue("2500");
  await expect(page.getByLabel("Fixkosten Zeile 2 Bezeichnung")).toHaveValue("Strom");

  // The plan is part of the Excel export.
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await (await request.get("/api/export")).body()) as unknown as ArrayBuffer);
  expect(book.getWorksheet("Monatspläne")!.rowCount).toBe(5); // header, Gehalt, Sparziel, Miete, Strom

  expect((await request.put("/api/plans/2027-13", { data: { savingGoalCents: 0, income: [], fixed: [] } })).status()).toBe(400);
  expect((await request.put(`/api/plans/${month}`, { data: { savingGoalCents: -1, income: [], fixed: [] } })).status()).toBe(400);
  expect((await request.delete(`/api/plans/${month}`)).status()).toBe(200);
  await deleteEverything(request);
});

test("products: most money, most often, search, month and year", async ({ page, request }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  await seed(request, "MEDIAMARKT", today, [line("WASSERKOCHER", 59.99, { category: "household" })]);
  for (let i = 0; i < 3; i++) await seed(request, "Bäckerei", today, [line("BREZEL", 2, { category: "bakery" }), line("MILCH", 1.09, { category: "dairy" })]);

  await page.goto("/products");
  await expect(page.getByRole("heading", { name: "Produkte", exact: true })).toBeVisible();
  const glance = page.getByRole("region", { name: /^Auf einen Blick/ });
  await expect(glance.getByText("Am meisten Geld")).toBeVisible();
  await expect(glance.getByText(/^59,99\s€$/).first()).toBeVisible();
  await expect(glance.getByText("3×")).toBeVisible();
  await expect(glance.getByText("nur einmal gekauft")).toBeVisible();

  const list = page.getByRole("list").filter({ has: page.getByText("WASSERKOCHER") }).last();
  await expect(list.getByRole("listitem").first()).toContainText("WASSERKOCHER");
  await page.getByRole("link", { name: "Nach Anzahl" }).click();
  await expect(page).toHaveURL(/sort=times/);
  await expect(page.getByRole("listitem").filter({ hasText: "gekauft" }).first()).toContainText(/BREZEL|MILCH/);

  // Search by name: total, how often, average.
  await page.getByRole("searchbox", { name: "Produkt suchen" }).fill("brez");
  await page.getByRole("button", { name: "Suchen" }).click();
  await expect(page).toHaveURL(/q=brez/);
  await expect(page.getByText(/^6,00\s€$/).first()).toBeVisible();
  await expect(page.getByText(/3× gekauft/).first()).toBeVisible();

  // The year view shows the same product with a line per month.
  await page.getByRole("link", { name: "Jahr", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`period=${year}`));
  await expect(page.getByRole("heading", { name: year, exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Pro Monat" })).toBeVisible();

  await page.getByRole("link", { name: "Suche löschen" }).click();
  await expect(page.getByText("Am häufigsten gekauft")).toBeVisible();
  await page.goto(`/products?period=${month}&q=gibtsnicht`);
  await expect(page.getByText(/^Kein Produkt mit „gibtsnicht“/)).toBeVisible();
  await deleteEverything(request);
});

test("navigation fits the device", async ({ page, isMobile }) => {
  await page.goto("/");
  const bottomTabs = page.locator("nav.fixed");
  if (isMobile) {
    await expect(bottomTabs).toBeVisible();
    await bottomTabs.getByRole("link", { name: "Ausgaben" }).click();
  } else {
    await expect(bottomTabs).toBeHidden();
    await page.locator("header").getByRole("link", { name: "Ausgaben" }).click();
  }
  await expect(page.getByRole("heading", { name: "Ausgaben" })).toBeVisible();
  await expect(page.getByText("Noch keine Ausgaben")).toBeVisible();
});

test("the API rejects invalid input", async ({ request }) => {
  const upload = await request.post("/api/extract", { multipart: { image: { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("hi") } } });
  expect(upload.status()).toBe(415);
  expect((await request.post("/api/receipts", { data: { receipt: { store_name: "x" } } })).status()).toBe(400);
  const noDate = { store_name: "LIDL", store_address: null, date: null, time: null, currency: "EUR", line_items: [], total: 0, payment_method: null, vat_summary: [] };
  expect((await request.post("/api/receipts", { data: { receipt: noDate } })).status()).toBe(400);
  expect((await request.patch("/api/items/not-a-uuid", { data: { category: "snacks" } })).status()).toBe(404);
  expect((await request.patch("/api/items/00000000-0000-4000-8000-000000000000", { data: { category: "made-up" } })).status()).toBe(400);
  expect((await request.get("/api/export?month=2026-13")).status()).toBe(400);
});
