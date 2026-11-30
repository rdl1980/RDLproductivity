import { expect, test } from "./fixtures";
import { expectPersisted } from "./helpers";

/** A far week of its own (Monday), away from the other calendars' tests. */
function ownWeek(stamp: number) {
  return new Date(Date.UTC(2040, 0, 2 + 7 * (stamp % 400))).toISOString().slice(0, 10);
}

test("the Ufficio Relazioni calendar: own rubrics, 18:00 on weekdays, three platforms", async ({
  page,
}) => {
  const stamp = Date.now();
  const monday = ownWeek(stamp);
  const title = `Bandierina ${stamp}`;

  await page.goto("/robotti");
  await page
    .getByRole("navigation", { name: "Principale" })
    .getByRole("link", { name: "Ufficio Relazioni" })
    .click();
  await expect(page).toHaveURL(/\/ufficio$/);
  await expect(page.getByRole("heading", { name: "Ufficio Relazioni" })).toBeVisible();

  await page.goto(`/ufficio?view=settimana&date=${monday}`);
  const week = page.getByTestId("content-week");
  await expect(week.getByRole("rowheader")).toHaveText(["18:00"]);
  await expect(page.getByTestId("cycle-week")).toHaveCount(0);
  // Monday to Friday, none of the other calendars' rubrics.
  await expect(week.getByTestId("empty-slot")).toHaveCount(5);
  await expect(week.getByTestId("empty-slot").first()).toContainText("Riavvolgi");
  await expect(week.getByText(/Il Trono|Notizia AI/)).toHaveCount(0);

  // Wednesday's empty slot creates a Bandierina with TikTok, Instagram Reel and YouTube Short.
  await week.getByTestId("empty-slot").nth(2).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Rubrica")).toHaveValue("band");
  await expect(dialog.getByLabel("Fascia")).toHaveValue("18:00");
  await dialog.getByLabel("Codice (es. ep002)").fill(`band${stamp}`);
  await dialog.getByLabel("Titolo").fill(title);
  await dialog.getByRole("button", { name: "Crea scheda" }).click();
  await expect(dialog.getByRole("tab", { name: "TikTok" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Instagram" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "YouTube" })).toBeVisible();
  await page.keyboard.press("Escape");

  await expectPersisted(page, async () => {
    const card = page.getByTestId("content-piece").filter({ hasText: title });
    await expect(card).toHaveAttribute("data-code", /^band\d{3,}$/);
    await expect(week.getByTestId("empty-slot")).toHaveCount(4);
  });

  // Neither Robotti nor the writer calendar sees it.
  await page.goto(`/robotti?view=settimana&date=${monday}`);
  await expect(page.getByText(title)).toHaveCount(0);
  await page.goto(`/scrittore?view=settimana&date=${monday}`);
  await expect(page.getByText(title)).toHaveCount(0);
});
