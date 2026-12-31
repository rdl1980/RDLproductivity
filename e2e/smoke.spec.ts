import { expect, test } from "@playwright/test";
import { encode } from "next-auth/jwt";

test("unauthenticated visitors are redirected to the login page", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { name: "RDL Productivity" })).toBeVisible();
  await expect(page.getByText("Accedi per continuare")).toBeVisible();
});

test("login page shows access denied errors", async ({ page }) => {
  await page.goto("/login?error=AccessDenied");
  await expect(page.getByRole("alert").filter({ hasText: "autorizzato" })).toHaveText(
    "Questo account non è autorizzato ad accedere.",
  );
});

test("pages cannot be framed and carry the security headers", async ({ request }) => {
  const headers = (await request.get("/login")).headers();
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
});

test("a session of an address no longer allowed is refused", async ({ request, baseURL }) => {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET must be set");
  const name = "authjs.session-token";
  const cookie = async (email: string) =>
    `${name}=${await encode({ token: { sub: "x", email }, secret, salt: name })}`;
  const status = async (email: string) =>
    (
      await request.get(`${baseURL}/api/export`, {
        headers: { cookie: await cookie(email) },
        maxRedirects: 0,
      })
    ).status();
  expect(await status("e2e@example.com")).toBe(200);
  expect(await status("removed@example.com")).not.toBe(200);
});

test("login page has no serious accessibility issues", async ({ page }) => {
  const { default: AxeBuilder } = await import("@axe-core/playwright");
  await page.goto("/login");
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(
    results.violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
  ).toEqual([]);
});
