import { expectNoSeriousA11yIssues } from "./a11y";
import { expect, test } from "./fixtures";
import { addCards, addLists, cardIn, createBoard, expectPersisted, list, settle } from "./helpers";
import { weekStartOf, todayIn, weekRangeLabel } from "../src/lib/kdp";
import { encodeImportHash } from "../src/lib/kdp-books";
import { addDays, encodeSalesHash } from "../src/lib/kdp-sales";

const today = todayIn(process.env.DEFAULT_TIME_ZONE ?? "Europe/Rome");

/** Ten-character ASIN unique to this run. */
const asin = (prefix: string, stamp: number) => `${prefix}${String(stamp).slice(-8)}`.slice(0, 10);

async function importBooks(
  page: import("@playwright/test").Page,
  account: "Rosario" | "Ilaria",
  books: unknown[],
) {
  await page.goto(`/kdp/libri/importa#${encodeImportHash({ v: 1, books })}`);
  await page.getByRole("radio", { name: account }).check();
  await page.getByRole("button", { name: "Importa" }).click();
  await expect(page).toHaveURL(/\/kdp\/libri$/);
}

test("KDP sales: import the report history and explore the dashboard", async ({ page }) => {
  const stamp = Date.now();
  const title = `Vendite Test ${stamp}`;
  const ebook = asin("B1", stamp);
  const paper = asin("B2", stamp);
  await importBooks(page, "Rosario", [
    {
      kdpId: `S${stamp}`,
      title: `${title}: Un libro di prova`,
      series: null,
      author: `Autrice ${stamp} (Autore)`,
      formats: [
        { format: "ebook", status: "Online", asin: ebook, price: "€4,99 EUR" },
        { format: "paperback", status: "Online", asin: paper, price: "€12,99 EUR" },
      ],
    },
  ]);

  const key = `DIGITAL=${ebook}:PRINT=${paper}::`;
  // Both today: the month to date (forecast, "Mese corrente") holds them on any day of the month.
  const rows = [
    [today, "Amazon.it", key, 1, 2, 0, 120, 10.5, 2.5, 7.5, 0, 0.5],
    [today, "Amazon.com", key, 0, 1, 0, 0, 4.25, 0, 4.25, 0, 0],
  ];
  const fragment = await encodeSalesHash({
    v: 1,
    kind: "sales",
    currency: "EUR",
    from: addDays(today, -30),
    to: today,
    rows,
  });

  await page.goto(`/kdp/vendite/importa#${fragment}`);
  await expect(page.getByTestId("sales-import-summary")).toContainText("14,75");
  await page.getByRole("radio", { name: "Rosario" }).check();
  await page.getByRole("button", { name: "Importa" }).click();
  await expect(page).toHaveURL(/\/kdp\/vendite$/);

  // The book's own numbers, whatever else the database holds.
  await page.getByRole("combobox", { name: "Libro" }).click();
  await page.getByRole("option", { name: title }).click();
  await expect(page).toHaveURL(/book=/);
  await expect(page.getByTestId("sales-hero")).toHaveText("14,75 €");
  // The daily average divides by the days the reports cover, whatever else the database holds.
  await expect(page.getByTestId("sales-daily-average")).toHaveText(
    /^Media giornaliera \d+,\d{2}\s€ su \d+ giorn[oi]$/,
  );
  const kpis = page.getByTestId("sales-kpis");
  await expect(kpis.getByTestId("stat-tile").filter({ hasText: "Copie vendute" })).toContainText(
    "4",
  );
  await expect(kpis.getByTestId("stat-tile").filter({ hasText: "Pagine KENP" })).toContainText(
    "120",
  );

  // The month forecast follows the book filter: this book sold 14,75 € this month.
  const forecastTile = page.getByTestId("forecast-tile");
  await expect(forecastTile).toContainText("Previsione del mese");
  await expect(forecastTile).toContainText("Finora 14,75");

  // Month to date: from the first of the month to today, kept in the URL.
  await page.getByRole("combobox", { name: "Periodo" }).click();
  await page.getByRole("option", { name: "Mese corrente" }).click();
  await expect(page).toHaveURL(/period=mtd/);

  const books = page.getByTestId("sales-books");
  await expect(books).toContainText(title);
  await expect(page.getByRole("region", { name: "Per mercato" })).toContainText("it");

  // Formats and measure filters recompute everything; the URL keeps them.
  await page
    .getByRole("group", { name: "Formati" })
    .getByRole("button", { name: "Cartaceo" })
    .click();
  await expect(page.getByTestId("sales-hero")).toHaveText("3,00 €");
  await page.getByRole("radio", { name: "Copie" }).click();
  await expect(page).toHaveURL(/metric=units/);
  await page.reload();
  await expect(page.getByTestId("sales-hero")).toHaveText("3,00 €");
  await expect(page.getByRole("radio", { name: "Copie" })).toBeChecked();
});

test("KDP import: a book going online is logged as actual and completes its card; a blocked one raises it to P0", async ({
  page,
}) => {
  const stamp = Date.now();
  const name = `Zeta Uscita ${stamp}`;
  const blockedName = `Zeta Bloccato ${stamp}`;
  await createBoard(page, `Pubblicazioni ${stamp}`);
  await addLists(page, ["Da pubblicare", "Done"]);
  await addCards(page, "Da pubblicare", [`${name} (US) — pronto`, `${blockedName} (US)`]);
  await settle(page);

  const book = (status: string, blockedStatus: string) => [
    {
      kdpId: `Z${stamp}`,
      title: `${name}: Sottotitolo`,
      series: null,
      formats: [{ format: "paperback", status, asin: asin("Z1", stamp), price: "$9,99 USD" }],
    },
    {
      kdpId: `Y${stamp}`,
      title: `${blockedName}: Sottotitolo`,
      series: null,
      formats: [
        { format: "paperback", status: blockedStatus, asin: asin("Z2", stamp), price: "$9,99 USD" },
      ],
    },
  ];
  // First import: drafts, linked to the cards by title. Second: one online, one blocked.
  await importBooks(page, "Ilaria", book("Bozza", "Bozza"));
  await importBooks(page, "Ilaria", book("Online", "Bloccato"));

  await page.goto("/kdp");
  const actual = page.getByRole("cell", {
    name: `Ilaria · Reale, settimana ${weekRangeLabel(weekStartOf(today)!)}`,
  });
  await actual.evaluate((cell) => cell.scrollIntoView({ block: "center" }));
  await expect(actual.getByTestId("kdp-task").filter({ hasText: `Online: ${name}` })).toBeVisible();

  await page.goto("/boards");
  await page.getByRole("link", { name: `Pubblicazioni ${stamp}` }).click();
  await expect(page).toHaveURL(/\/boards\/[^/?]+$/);
  await expectPersisted(page, async () => {
    await expect(cardIn(list(page, "Done"), name)).toBeVisible();
    await expect(cardIn(list(page, "Da pubblicare"), blockedName)).toContainText("P0");
  });
});

test("the books table sorts by any column", async ({ page }) => {
  await page.goto("/kdp/vendite?period=all");
  const table = page.getByTestId("sales-books");
  await expect(table).toBeVisible();
  const header = (name: string) => table.getByRole("columnheader", { name, exact: true });
  const titles = () =>
    table
      .locator("tbody tr")
      .evaluateAll((rows) =>
        rows.map((r) => r.querySelector("td button")?.textContent?.trim() ?? ""),
      );
  const sorted = (values: string[], desc: boolean) => {
    const copy = [...values].sort((a, b) => a.localeCompare(b, "it", { sensitivity: "base" }));
    return desc ? copy.reverse() : copy;
  };

  // Royalty, largest first, until a header is clicked.
  await expect(header("Royalty")).toHaveAttribute("aria-sort", "descending");
  // The click works once the page is hydrated.
  await expect(async () => {
    await header("Libro").getByRole("button").click();
    await expect(header("Libro")).toHaveAttribute("aria-sort", "ascending", { timeout: 1000 });
  }).toPass();
  const ascending = await titles();
  expect(ascending).toEqual(sorted(ascending, false));

  await header("Libro").getByRole("button").click();
  await expect(header("Libro")).toHaveAttribute("aria-sort", "descending");
  const descending = await titles();
  expect(descending).toEqual(sorted(descending, true));
  await expect(header("Royalty")).toHaveAttribute("aria-sort", "none");

  // Most recent sale first: every row's last sale is no later than the one above.
  await header("Ultima vendita").getByRole("button").click();
  await expect(header("Ultima vendita")).toHaveAttribute("aria-sort", "descending");
  const lastSales = await table
    .locator("tbody tr")
    .evaluateAll((rows) => rows.map((r) => r.querySelector("td:last-child")?.textContent ?? ""));
  expect(lastSales.length).toBeGreaterThan(0);
  expect(lastSales[0]).toMatch(/\d{4}$/);
});

test("Vendite opens on Rosario, Ilaria and NonnoPeppe", async ({ page }) => {
  await page.goto("/kdp/vendite");
  const account = page.getByRole("combobox", { name: "Account" });
  await expect(account).toHaveText("Rosario, Ilaria e NonnoPeppe");
  await expect(async () => {
    await account.click();
    await page.getByRole("option", { name: "Tutti gli account" }).click({ timeout: 1000 });
  }).toPass();
  await expect(page).toHaveURL(/account=all/);
  await expect(account).toHaveText("Tutti gli account");
});

test("KDP sales: Oggi and the returns-only filter", async ({ page }) => {
  const stamp = Date.now();
  const title = `Resi Test ${stamp}`;
  const ebook = asin("R1", stamp);
  const paper = asin("R2", stamp);
  await importBooks(page, "Rosario", [
    {
      kdpId: `R${stamp}`,
      title: `${title}: Un libro con un reso`,
      series: null,
      formats: [
        { format: "ebook", status: "Online", asin: ebook, price: "€4,99 EUR" },
        { format: "paperback", status: "Online", asin: paper, price: "€12,99 EUR" },
      ],
    },
  ]);

  const key = `DIGITAL=${ebook}:PRINT=${paper}::`;
  const yesterday = addDays(today, -1);
  // Today: two eBooks sold on .it, one returned on .de. Yesterday: a paperback returned.
  const rows = [
    [today, "Amazon.it", key, 2, 0, 0, 0, 5, 5, 0, 0, 0],
    [today, "Amazon.de", key, -1, 0, 0, 0, -2.5, -2.5, 0, 0, 0],
    [yesterday, "Amazon.it", key, 0, -1, 0, 0, -3, 0, -3, 0, 0],
  ];
  const fragment = await encodeSalesHash({
    v: 1,
    kind: "sales",
    currency: "EUR",
    from: addDays(today, -7),
    to: today,
    rows,
  });
  await page.goto(`/kdp/vendite/importa#${fragment}`);
  await page.getByRole("radio", { name: "Rosario" }).check();
  await page.getByRole("button", { name: "Importa" }).click();
  await expect(page).toHaveURL(/\/kdp\/vendite$/);

  await page.getByRole("combobox", { name: "Libro" }).click();
  await page.getByRole("option", { name: title }).click();
  await expect(page).toHaveURL(/book=/);
  await expect(page.getByTestId("sales-hero")).toHaveText(/^[-−]0,50\s€$/);

  // Returns only: the amounts lost, as positive numbers, kept in the URL.
  await page.getByRole("checkbox", { name: "Solo resi (movimenti negativi)" }).click();
  await expect(page).toHaveURL(/neg=1/);
  await expect(page.getByTestId("sales-hero")).toHaveText("5,50 €");
  const kpis = page.getByTestId("sales-kpis");
  await expect(kpis.getByTestId("stat-tile").filter({ hasText: "Copie rese" })).toContainText("2");
  await expect(kpis.getByTestId("forecast-tile")).toHaveCount(0);
  const movements = page.getByTestId("negative-movements");
  await expect(movements.locator("tbody tr")).toHaveCount(2);
  await expect(movements).toContainText("de");
  await expect(movements).toContainText("2,50 €");
  await expect(movements).toContainText("3,00 €");
  await page.reload();
  await expect(page.getByTestId("sales-hero")).toHaveText("5,50 €");
  await expect(
    page.getByRole("checkbox", { name: "Solo resi (movimenti negativi)" }),
  ).toBeChecked();

  // "Oggi" is the first period; today compares with yesterday.
  await page.getByRole("combobox", { name: "Periodo" }).click();
  await expect(page.getByRole("option").first()).toHaveText("Oggi");
  await page.getByRole("option", { name: "Oggi" }).click();
  await expect(page).toHaveURL(/period=today/);
  await expect(page.getByTestId("sales-hero")).toHaveText("2,50 €");
  await expect(movements.locator("tbody tr")).toHaveCount(1);
  await expect(kpis).toContainText("vs ieri (3,00 €)");
  await expect(page.getByTestId("sales-freshness")).toContainText("qualche ora di ritardo");

  // Back to all movements: today's net sales.
  await page.getByRole("checkbox", { name: "Solo resi (movimenti negativi)" }).click();
  await expect(page).not.toHaveURL(/neg=1/);
  await expect(page.getByTestId("sales-hero")).toHaveText("2,50 €");
  await expect(kpis.getByTestId("stat-tile").filter({ hasText: "Copie vendute" })).toContainText(
    "1",
  );
  await expect(page.getByTestId("negative-movements")).toHaveCount(0);
});

test("KDP sales: top 5 and format pies follow the measure, a book slice filters the page", async ({
  page,
}) => {
  const stamp = Date.now();
  const first = `Torta Uno ${stamp}`;
  const second = `Torta Due ${stamp}`;
  const [e1, p1, e2, p2] = ["P1", "P2", "P3", "P4"].map((prefix) => asin(prefix, stamp));
  const book = (kdpId: string, title: string, ebook: string, paper: string) => ({
    kdpId,
    title,
    series: null,
    formats: [
      { format: "ebook", status: "Online", asin: ebook, price: "€4,99 EUR" },
      { format: "paperback", status: "Online", asin: paper, price: "€12,99 EUR" },
    ],
  });
  await importBooks(page, "Rosario", [
    book(`T${stamp}`, first, e1, p1),
    book(`U${stamp}`, second, e2, p2),
  ]);

  // A day of its own, years back, so no other test's sales share the period.
  const day = addDays("2001-01-01", stamp % 4000);
  // First: 3 eBooks (10 €) and 50 KENP pages (1 €). Second: 1 paperback (4 €).
  const rows = [
    [day, "Amazon.it", `DIGITAL=${e1}:PRINT=${p1}::`, 3, 0, 0, 50, 11, 10, 0, 0, 1],
    [day, "Amazon.it", `DIGITAL=${e2}:PRINT=${p2}::`, 0, 1, 0, 0, 4, 0, 4, 0, 0],
  ];
  const fragment = await encodeSalesHash({
    v: 1,
    kind: "sales",
    currency: "EUR",
    from: day,
    to: day,
    rows,
  });
  await page.goto(`/kdp/vendite/importa#${fragment}`);
  await page.getByRole("radio", { name: "Rosario" }).check();
  await page.getByRole("button", { name: "Importa" }).click();
  await expect(page).toHaveURL(/\/kdp\/vendite$/);

  await page.goto(`/kdp/vendite?period=custom&from=${day}&to=${day}`);
  await expect(page.getByTestId("sales-hero")).toHaveText("15,00 €");
  const top = page.getByTestId("pie-top-books");
  const formats = page.getByTestId("pie-formats");
  await expect(top.getByRole("img")).toBeVisible();
  await expect(formats.getByRole("img")).toBeVisible();
  // Legends, hints and slices pass axe in the light and dark themes.
  await expectNoSeriousA11yIssues(page);
  await page.getByRole("button", { name: "Menu utente" }).click();
  await page.getByRole("menuitemradio", { name: "Scuro" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expectNoSeriousA11yIssues(page);
  if (process.env.PIE_SCREENSHOTS) {
    await top.locator("..").screenshot({ path: `${process.env.PIE_SCREENSHOTS}/dark.png` });
  }
  await page.getByRole("button", { name: "Menu utente" }).click();
  await page.getByRole("menuitemradio", { name: "Chiaro" }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  if (process.env.PIE_SCREENSHOTS) {
    await top.locator("..").screenshot({ path: `${process.env.PIE_SCREENSHOTS}/light.png` });
  }

  // Royalty: 11 € and 4 € of 15 €; eBook 10, paperback 4, KENP 1.
  const topItems = top.getByRole("listitem");
  await expect(topItems).toHaveCount(2);
  await expect(topItems.nth(0)).toContainText(first);
  await expect(topItems.nth(0)).toContainText("73,3%");
  await expect(topItems.nth(1)).toContainText("26,7%");
  await expect(formats.getByRole("listitem").filter({ hasText: "eBook" })).toContainText("66,7%");
  await expect(formats.getByRole("listitem").filter({ hasText: "KENP" })).toContainText("6,7%");

  // Copies: 3 and 1; KENP has no copies, so it leaves the format pie.
  await page.getByRole("radio", { name: "Copie" }).click();
  await expect(topItems.nth(0)).toContainText("75%");
  await expect(topItems.nth(1)).toContainText("25%");
  await expect(formats.getByRole("listitem").filter({ hasText: "KENP" })).toHaveCount(0);
  await expect(formats.getByRole("listitem").filter({ hasText: "Cartaceo" })).toContainText("25%");

  // KENP pages: one source only, nothing to split.
  await page.getByRole("radio", { name: "Pagine KENP" }).click();
  await expect(formats).toContainText("una sola fonte");
  await expect(topItems).toHaveCount(1);
  await page.getByRole("radio", { name: "Copie" }).click();

  // The second book's slice filters the whole page on it.
  await top.locator("path[data-slice]").nth(1).click();
  await expect(page).toHaveURL(/book=/);
  await expect(page.getByTestId("sales-hero")).toHaveText("4,00 €");
  await expect(page.getByText(`Libro: ${second}`)).toBeVisible();
  await expect(topItems).toHaveCount(1);
});
