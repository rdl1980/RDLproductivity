import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const counts = vi.hoisted(() => ({ codes: 0, tokens: 0 }));
vi.mock("@/server/db", () => ({
  db: {
    oAuthCode: { count: async () => counts.codes },
    oAuthToken: {
      count: async () => counts.tokens,
      findUnique: async () => null,
      deleteMany: async () => ({ count: 0 }),
    },
    oAuthClient: { findUnique: async () => null },
  },
}));

import { POST as revoke } from "@/app/oauth/revoke/route";
import { POST as token } from "@/app/oauth/token/route";
import { findClient } from "@/server/oauth";

const CLIENT = "https://client.example/metadata";
const metadata = { client_id: CLIENT, redirect_uris: ["https://client.example/cb"] };

const post = (path: string, form: Record<string, string>) =>
  new Request(`https://app.example${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });

const fetchMock = vi.fn(async () => Response.json(metadata));

beforeEach(() => {
  counts.codes = 0;
  counts.tokens = 0;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("metadata-document clients at the public endpoints", () => {
  const refresh = { grant_type: "refresh_token", refresh_token: "x", client_id: CLIENT };

  it("never fetches the URL of a client without grants", async () => {
    const response = await token(post("/oauth/token", refresh));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("invalid_grant");
    expect((await revoke(post("/oauth/revoke", { client_id: CLIENT, token: "x" }))).status).toBe(
      200,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still resolves a client the owner authorized", async () => {
    counts.tokens = 1;
    await token(post("/oauth/token", refresh));
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("stops reading an oversized document", async () => {
    let sent = 0;
    fetchMock.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          pull(controller) {
            sent += 16 * 1024;
            controller.enqueue(new Uint8Array(16 * 1024));
          },
        }),
      ),
    );
    expect(await findClient(CLIENT)).toBeNull();
    expect(sent).toBeLessThan(200 * 1024);
    expect((await findClient(CLIENT))?.redirectUris).toEqual(metadata.redirect_uris);
  });
});
