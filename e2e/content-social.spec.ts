import { expect, test } from "./fixtures";
import { expectPersisted } from "./helpers";

/** A far week of its own (Monday), away from the other content tests' weeks. */
function ownWeek(stamp: number) {
  return new Date(Date.UTC(2038, 0, 4 + 7 * (stamp % 400))).toISOString().slice(0, 10);
}

test("Social: one menu entry, a channel picker that remembers, old links redirected", async ({
  page,
}) => {
  // The old pages move under /social, with their sub-pages and query.
  await page.goto("/robotti?view=mese");
  await expect(page).toHaveURL(/\/social\/robotti\?view=mese$/);
  await page.goto("/scrittore/da-fare");
  await expect(page).toHaveURL(/\/social\/scrittore\/da-fare$/);

  const main = page.getByRole("navigation", { name: "Principale" });
  await expect(main.getByRole("link", { name: "Robotti&Robotte" })).toHaveCount(0);
  await expect(main.getByRole("link", { name: "Social" })).toHaveAttribute("aria-current", "page");

  // The picker lists every channel and keeps the tab.
  const channels = page.getByRole("navigation", { name: "Canali social" });
  await expect(channels.getByRole("link")).toHaveText([
    "Robotti & Robotte",
    "Rosario Di Leva scrittore",
    "Ufficio Relazioni",
    "Squadra Corta IT",
    "Squadra Corta EN",
  ]);
  await expect(channels.getByRole("link", { name: "Rosario Di Leva scrittore" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await channels.getByRole("link", { name: "Squadra Corta IT" }).click();
  await expect(page).toHaveURL(/\/social\/squadra-corta-it\/da-fare$/);
  await expect(page.getByRole("heading", { name: "Squadra Corta IT", level: 1 })).toBeVisible();

  // /social opens the channel last shown.
  await page.goto("/boards");
  await main.getByRole("link", { name: "Social" }).click();
  await expect(page).toHaveURL(/\/social\/squadra-corta-it$/);

  // An unknown channel is not found (streamed after the loading state, so the status is 200).
  await page.goto("/social/non-esiste");
  await expect(page.getByText("This page could not be found.")).toBeVisible();
});

test("a new channel starts empty, asks for rubrics, then works like the others", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const stamp = Date.now();
  const monday = ownWeek(stamp);
  const rubric = `sc-en-${stamp}`;
  const title = `Highlights ${stamp}`;

  // No test adds rubrics to Squadra Corta IT: it shows the first steps.
  await page.goto("/social/squadra-corta-it");
  await expect(page.getByTestId("no-rubrics")).toContainText(
    "Squadra Corta IT non ha ancora rubriche",
  );
  await expect(page.getByRole("button", { name: "Nuova scheda" })).toBeDisabled();
  await page.getByRole("button", { name: "Crea la prima rubrica" }).click();
  await expect(page.getByRole("dialog", { name: "Rubriche" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Squadra Corta EN: YouTube only, 13:00 and 19:00, A/B/C/D cycle.
  await page.goto(`/social/squadra-corta-en?view=settimana&date=${monday}`);
  const week = page.getByTestId("content-week");
  await expect(week.getByRole("rowheader")).toHaveText(["13:00 extra", "19:00 principale"]);
  await expect(page.getByTestId("platform-toggles")).toHaveCount(0);
  await expect(page.getByTestId("cycle-week")).toHaveText(/Settimana [ABCD]/);

  await page.getByRole("button", { name: "Rubriche" }).click();
  const rubrics = page.getByRole("dialog", { name: "Rubriche" });
  await rubrics.getByLabel("Nome della nuova rubrica").fill(`Highlights ${stamp}`);
  await rubrics.getByLabel("Valore della nuova rubrica").fill(rubric);
  await rubrics.getByRole("button", { name: "Aggiungi" }).click();
  await expect(rubrics.getByTestId("rubrics-list")).toContainText(rubric);
  await page.keyboard.press("Escape");
  await expect(rubrics).toBeHidden();

  const cell = week.getByRole("cell", { name: /19:00 principale/ }).first();
  await cell.getByRole("button", { name: /Aggiungi contenuto/ }).click();
  await cell.getByRole("textbox", { name: /Nuovo contenuto/ }).fill(title);
  await cell.getByRole("combobox", { name: /Rubrica del nuovo contenuto/ }).selectOption(rubric);
  await cell.getByRole("button", { name: "Aggiungi", exact: true }).click();
  const card = cell.getByTestId("content-piece").filter({ hasText: title });
  await expect(card.getByTestId("layer-badge")).toHaveAttribute("data-platform", "youtube");

  await card.getByRole("button").first().click();
  const dialog = page.getByTestId("piece-dialog");
  await expect(dialog.getByRole("tab")).toHaveText(["YouTube"]);
  await page.keyboard.press("Escape");

  // Other channels do not see it.
  await expectPersisted(page, async () => {
    await expect(page.getByTestId("content-piece").filter({ hasText: title })).toHaveCount(1);
  });
  await page.goto(`/social/squadra-corta-it?view=settimana&date=${monday}`);
  await expect(page.getByTestId("content-week")).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
});

test("Ufficio Relazioni: own rubrics, 18:00 on weekdays, three platforms", async ({ page }) => {
  const stamp = Date.now();
  // Weeks of its own: 2040, away from the other content tests.
  const monday = new Date(Date.UTC(2040, 0, 2 + 7 * (stamp % 400))).toISOString().slice(0, 10);
  const title = `Bandierina ${stamp}`;

  await page.goto(`/social/ufficio-relazioni?view=settimana&date=${monday}`);
  const week = page.getByTestId("content-week");
  await expect(week.getByRole("rowheader")).toHaveText(["18:00"]);
  await expect(page.getByTestId("cycle-week")).toHaveCount(0);
  await expect(week.getByTestId("empty-slot")).toHaveCount(5);
  await expect(week.getByTestId("empty-slot").first()).toContainText("Riavvolgi");

  // Wednesday's empty slot creates a Bandierina with its three layers.
  await week.getByTestId("empty-slot").nth(2).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Rubrica")).toHaveValue("ur-bandierina");
  await expect(dialog.getByLabel("Fascia")).toHaveValue("18:00");
  await dialog.getByLabel("Codice (es. ep002)").fill(`ur-band${stamp}`);
  await dialog.getByLabel("Titolo").fill(title);
  await dialog.getByRole("button", { name: "Crea scheda" }).click();
  await expect(dialog.getByRole("tab")).toHaveText(["TikTok", "YouTube", "Instagram"]);
  await page.keyboard.press("Escape");

  await expectPersisted(page, async () => {
    await expect(page.getByTestId("content-piece").filter({ hasText: title })).toHaveCount(1);
    await expect(week.getByTestId("empty-slot")).toHaveCount(4);
  });

  // Other channels do not see it.
  await page.goto(`/social/scrittore?view=settimana&date=${monday}`);
  await expect(page.getByTestId("content-week")).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
});
