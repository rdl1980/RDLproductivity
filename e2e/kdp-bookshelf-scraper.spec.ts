import { expect, test } from "@playwright/test";

import { scraperSourceWith } from "../src/lib/kdp-bookmarklet";

/**
 * A Bookshelf like KDP's: 10 rows per page until the selector asks for 50,
 * Amazon-style pagination, rows redrawn by the page's scripts after a delay.
 */
const bookshelf = (total: number) => `<!doctype html><html><body>
<select id="refreshedbookshelftable-records-per-page-dropdown-option">
  <option value="10" selected>10</option><option value="50">50</option>
</select>
<table class="refreshedbookshelftable"><tbody></tbody></table>
<ul class="a-pagination"></ul>
<script>
  const TOTAL = ${total};
  let size = 10, page = 1;
  function draw(delay = 300) {
    setTimeout(() => {
      const rows = [];
      for (let i = (page - 1) * size; i < Math.min(page * size, TOTAL); i++) {
        rows.push('<tr id="K' + i + '"><td><div>Libro ' + i + '</div><div>by Autore</div>' +
          '<div>Kindle eBook</div><div>Live</div><div>ASIN: B0' + String(i).padStart(8, "0") + '</div></td></tr>');
      }
      document.querySelector("tbody").innerHTML = rows.join("");
      const pages = Math.ceil(TOTAL / size);
      let html = "";
      for (let p = 1; p <= pages; p++)
        html += '<li class="' + (p === page ? "a-selected" : "a-normal") + '"><a href="#' + p + '">' + p + '</a></li>';
      html += '<li class="a-last' + (page === pages ? " a-disabled" : "") + '"><a href="#next">Next</a></li>';
      document.querySelector(".a-pagination").innerHTML = html;
    }, delay);
  }
  document.querySelector("select").addEventListener("change", (e) => { size = Number(e.target.value); page = 1; draw(); });
  document.querySelector(".a-pagination").addEventListener("click", (e) => {
    const href = e.target.getAttribute("href");
    if (!href) return;
    e.preventDefault();
    page = href === "#next" ? page + 1 : Number(href.slice(1));
    draw();
  });
  draw(0);
</script></body></html>`;

test("the Bookshelf scraper reads every page quickly and reports its progress", async ({
  page,
}) => {
  await page.setContent(bookshelf(120));
  await expect(page.locator("tbody tr")).toHaveCount(10);
  const source = scraperSourceWith({
    deliver: "(hash) => { window.__done = hash; }",
    fail: "(message) => { window.__failed = message; }",
    progress: "(text) => { (window.__progress ||= []).push(text); }",
    onPage: "true",
  });
  const started = Date.now();
  await page.evaluate(source);
  await page.waitForFunction(() => "__done" in window || "__failed" in window, null, {
    timeout: 30_000,
  });
  const seconds = (Date.now() - started) / 1000;

  const { done, failed, progress } = await page.evaluate(() => ({
    done: (window as unknown as { __done?: string }).__done,
    failed: (window as unknown as { __failed?: string }).__failed,
    progress: (window as unknown as { __progress?: string[] }).__progress ?? [],
  }));
  expect(failed).toBeUndefined();
  const json = Buffer.from(done!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString();
  expect(JSON.parse(json).books).toHaveLength(120);
  expect(progress.at(-1)).toMatch(/^Pagina 3 di 3: 120 libri/);
  // 50 rows per page, 3 pages: a few seconds, not the old fixed waits.
  expect(seconds).toBeLessThan(8);
});

test("the Bookshelf scraper finds the series line above or below the title", async ({ page }) => {
  const row = (id: string, lines: string[]) =>
    `<tr id="${id}"><td>${lines.map((l) => `<div>${l}</div>`).join("")}</td></tr>`;
  await page.setContent(`<!doctype html><html><body>
<table class="refreshedbookshelftable"><tbody>
${row("A", ["Libro in saga uno", "Titolo A: sottotitolo", "by Autrice", "Kindle eBook", "Live", "ASIN: B0AAAAAAAA"])}
${row("B", ["Titolo B", "da Autrice", "Libro 2 di 5: Saga Due", "Kindle eBook", "Live", "ASIN: B0BBBBBBBB"])}
${row("C", ["Book 3 of 5 in Saga Tre", "Bozza salvata", "Titolo C", "by Autrice", "Paperback", "Draft"])}
${row("D", ["Serie A: tattiche moderne", "by Autore", "Kindle eBook", "Live", "ASIN: B0DDDDDDDD"])}
</tbody></table></body></html>`);
  await page.evaluate(
    scraperSourceWith({
      deliver: "(hash) => { window.__done = hash; }",
      fail: "(message) => { window.__failed = message; }",
      onPage: "true",
    }),
  );
  await page.waitForFunction(() => "__done" in window || "__failed" in window);
  const done = await page.evaluate(() => (window as unknown as { __done?: string }).__done);
  const json = Buffer.from(done!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString();
  const books = JSON.parse(json).books as { kdpId: string; title: string; series: string | null }[];
  const byId = Object.fromEntries(books.map((b) => [b.kdpId, b]));
  expect(byId.A).toMatchObject({ title: "Titolo A: sottotitolo", series: "Libro in saga uno" });
  expect(byId.B).toMatchObject({ title: "Titolo B", series: "Libro 2 di 5: Saga Due" });
  expect(byId.C).toMatchObject({ title: "Titolo C", series: "Book 3 of 5 in Saga Tre" });
  // A title that only looks like a series line stays the title.
  expect(byId.D).toMatchObject({ title: "Serie A: tattiche moderne", series: null });
});
