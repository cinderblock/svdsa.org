import { test, expect } from "@playwright/test";

// The built site as Workers static assets serves it (`bun run preview`, which
// is `wrangler dev` with wrangler.jsonc and public/_headers). The other specs
// run against the dev server, which can't show any of this: status codes,
// headers, redirects, and what an unknown path really renders.

test("serves the home page with the security headers", async ({ request }) => {
  const response = await request.get("/");
  expect(response.status()).toBe(200);
  const headers = response.headers();
  expect(headers["content-security-policy"]).toContain(
    "frame-ancestors 'self'",
  );
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["strict-transport-security"]).toMatch(/^max-age=\d+/);
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
});

test("answers an unknown path with a 404 that says not found without JS", async ({
  request,
}) => {
  for (const path of ["/nonexistent-page", "/deep/nonexistent-page/"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(404);
    expect(await response.text(), path).toContain("Page not found");
  }
});

test.describe("in a browser", () => {
  test("an unknown path renders the not-found page, not the home page", async ({
    page,
  }) => {
    await page.goto("/nonexistent-page");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Page not found",
    );
  });

  test("an event date past the prerendered window renders its event", async ({
    page,
  }) => {
    // 3rd Saturday of November 2028: no static page, so the SPA shell
    // (404.html) must render it from the rule.
    await page.goto("/event/sjfreestore/2028-11-18/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Free Store",
    );
    await expect(page.getByText("November")).toBeVisible();
  });
});

test("revalidates assets, so a missing one's 404 isn't kept", async ({
  request,
}) => {
  // public/_headers explains why /assets/ isn't cached as immutable.
  const html = await (await request.get("/")).text();
  const asset = html.match(/\/assets\/[^"]+\.js/)?.[0];
  expect(asset).toBeDefined();
  const found = await request.get(asset!);
  expect(found.status()).toBe(200);
  expect(found.headers()["cache-control"]).toContain("max-age=0");
  const etag = found.headers()["etag"];
  expect(etag).toBeTruthy();
  const revalidated = await request.get(asset!, {
    headers: { "If-None-Match": etag! },
  });
  expect(revalidated.status()).toBe(304);

  const missing = await request.get("/assets/does-not-exist.js");
  expect(missing.status()).toBe(404);
  expect(missing.headers()["cache-control"]).not.toContain("immutable");
  expect(missing.headers()["cache-control"]).toContain("max-age=0");
});

test("keeps the WordPress-style trailing slash", async ({ request }) => {
  const response = await request.get("/join", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(new URL(response.headers()["location"]!, "http://x").pathname).toBe(
    "/join/",
  );
  expect((await request.get("/join/")).status()).toBe(200);
});

test("redirects to URLs without .html", async ({ request }) => {
  const response = await request.get("/index.html", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(new URL(response.headers()["location"]!, "http://x").pathname).toBe(
    "/",
  );
});

test("doesn't serve _headers itself", async ({ request }) => {
  expect((await request.get("/_headers")).status()).toBe(404);
});

test.describe("the site Worker", () => {
  // `wrangler dev` starts with an empty local KV, so the feed is not set up.
  test("/api/instagram says, in JSON, that the feed isn't set up", async ({
    request,
  }) => {
    const response = await request.get("/api/instagram");
    expect(response.status()).toBe(503);
    expect(response.headers()["content-type"]).toContain("application/json");
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect((await response.json()).error).toContain(
      "The Instagram feed isn't set up",
    );
  });

  test("a picture we don't have is a 404 nothing caches", async ({
    request,
  }) => {
    const response = await request.get("/api/instagram/image/123");
    expect(response.status()).toBe(404);
    expect(response.headers()["cache-control"]).toBe("no-store");
  });

  test("any other /api/ path is the site's 404", async ({ request }) => {
    const response = await request.get("/api/nothing-here");
    expect(response.status()).toBe(404);
    expect(await response.text()).toContain("Page not found");
  });
});
