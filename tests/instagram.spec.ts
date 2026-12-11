/**
 * The Instagram feed: the Worker's Instagram source against a fake Graph API,
 * and the home-page grid against a stubbed `/api/instagram`.
 *
 * The Worker endpoint itself (KV, status codes) is covered in hosting.spec.ts,
 * against `wrangler dev`.
 */

import { test, expect } from "@playwright/test";
import {
  InstagramNotConfigured,
  RENEW_AFTER_MS,
  instagramSource,
  type StoredToken,
  type TokenStore,
} from "../worker/social/instagram";
import type { SocialFeed } from "../worker/social/types";

const TOKEN = "IGAAsecret-token";
const NOW = new Date("2026-12-11T20:00:00Z");

function memoryStore(initial: StoredToken | null) {
  let t = initial;
  const store: TokenStore & { current(): StoredToken | null } = {
    get: async () => t,
    put: async (next) => {
      t = next;
    },
    current: () => t,
  };
  return store;
}

/** A fetch that answers from `routes` by pathname, and records each URL. */
function fakeGraph(routes: Record<string, () => Response>) {
  const calls: URL[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url);
    const route = routes[url.pathname];
    if (!route) throw new Error(`unexpected request to ${url.pathname}`);
    return route();
  }) as typeof fetch;
  return { fetchFn, calls };
}

const MEDIA = {
  data: [
    {
      id: "1",
      caption: "Rally at City Hall",
      media_type: "IMAGE",
      media_url: "https://scontent.cdninstagram.com/a.jpg",
      permalink: "https://www.instagram.com/p/AAA/",
      timestamp: "2026-12-10T18:00:00+0000",
    },
    {
      id: "2",
      media_type: "VIDEO",
      media_url: "https://scontent.cdninstagram.com/b.mp4",
      thumbnail_url: "https://scontent.cdninstagram.com/b.jpg",
      permalink: "https://www.instagram.com/reel/BBB/",
      timestamp: "2026-12-09T18:00:00+0000",
    },
    {
      id: "3",
      caption: "Album",
      media_type: "CAROUSEL_ALBUM",
      media_url: "https://scontent.cdninstagram.com/c.jpg",
      permalink: "https://www.instagram.com/p/CCC/",
      timestamp: "2026-12-08T18:00:00+0000",
    },
    {
      id: "4",
      media_type: "VIDEO",
      permalink: "https://www.instagram.com/reel/DDD/",
      timestamp: "2026-12-07T18:00:00+0000",
    },
  ],
};

test.describe("instagramSource", () => {
  test("maps posts, using a video's cover and skipping one with no picture", async () => {
    const { fetchFn, calls } = fakeGraph({
      "/me/media": () => Response.json(MEDIA),
    });
    const src = instagramSource(
      memoryStore({ token: TOKEN, renewedAt: NOW.toISOString() }),
      fetchFn,
      () => NOW,
    );
    const posts = await src.latest(8);
    expect(posts).toEqual([
      {
        id: "1",
        url: "https://www.instagram.com/p/AAA/",
        image: "https://scontent.cdninstagram.com/a.jpg",
        caption: "Rally at City Hall",
        kind: "image",
        postedAt: "2026-12-10T18:00:00.000Z",
      },
      {
        id: "2",
        url: "https://www.instagram.com/reel/BBB/",
        image: "https://scontent.cdninstagram.com/b.jpg",
        caption: "",
        kind: "video",
        postedAt: "2026-12-09T18:00:00.000Z",
      },
      {
        id: "3",
        url: "https://www.instagram.com/p/CCC/",
        image: "https://scontent.cdninstagram.com/c.jpg",
        caption: "Album",
        kind: "album",
        postedAt: "2026-12-08T18:00:00.000Z",
      },
    ]);
    expect(calls[0].searchParams.get("limit")).toBe("8");
    expect(calls[0].searchParams.get("access_token")).toBe(TOKEN);
  });

  test("an API error reports Meta's message and never the token", async () => {
    const { fetchFn } = fakeGraph({
      "/me/media": () =>
        Response.json(
          { error: { message: "Error validating access token" } },
          { status: 400 },
        ),
    });
    const src = instagramSource(
      memoryStore({ token: TOKEN, renewedAt: NOW.toISOString() }),
      fetchFn,
    );
    const err = await src.latest(8).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe(
      "Instagram media request failed (HTTP 400): Error validating access token",
    );
    expect((err as Error).message).not.toContain(TOKEN);
  });

  test("with no token it says the feed isn't set up", async () => {
    const src = instagramSource(memoryStore(null), fakeGraph({}).fetchFn);
    await expect(src.latest(8)).rejects.toBeInstanceOf(InstagramNotConfigured);
    await expect(src.maintain()).rejects.toBeInstanceOf(InstagramNotConfigured);
  });

  test("a token put in by hand is dated, not renewed, on first upkeep", async () => {
    const store = memoryStore({ token: TOKEN });
    const { fetchFn, calls } = fakeGraph({});
    await instagramSource(store, fetchFn, () => NOW).maintain();
    expect(calls).toHaveLength(0);
    expect(store.current()).toEqual({
      token: TOKEN,
      renewedAt: NOW.toISOString(),
    });
  });

  test("a token is renewed once it is a week old, and not before", async () => {
    const renewedAt = new Date(NOW.getTime() - RENEW_AFTER_MS + 60_000);
    const store = memoryStore({
      token: TOKEN,
      renewedAt: renewedAt.toISOString(),
    });
    const { fetchFn, calls } = fakeGraph({
      "/refresh_access_token": () =>
        Response.json({ access_token: "IGAAnew", expires_in: 5184000 }),
    });
    await instagramSource(store, fetchFn, () => NOW).maintain();
    expect(calls).toHaveLength(0);

    const later = new Date(NOW.getTime() + 60_000);
    await instagramSource(store, fetchFn, () => later).maintain();
    expect(calls).toHaveLength(1);
    expect(calls[0].searchParams.get("grant_type")).toBe("ig_refresh_token");
    expect(calls[0].searchParams.get("access_token")).toBe(TOKEN);
    expect(store.current()).toEqual({
      token: "IGAAnew",
      renewedAt: later.toISOString(),
    });
  });
});

const FEED: SocialFeed = {
  fetchedAt: "2026-12-11T20:00:00.000Z",
  posts: [
    {
      id: "1",
      url: "https://www.instagram.com/p/AAA/",
      // A data: URL, so the test never reaches Instagram.
      image:
        "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
      caption: "Rally at City Hall",
      kind: "image",
      postedAt: "2026-12-10T18:00:00.000Z",
    },
    {
      id: "2",
      url: "https://www.instagram.com/reel/BBB/",
      image:
        "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
      caption: "",
      kind: "video",
      postedAt: "2026-12-09T18:00:00.000Z",
    },
  ],
};

test.describe("home page Instagram grid", () => {
  test("shows each post, linked to Instagram", async ({ page }) => {
    await page.route("**/api/instagram", (route) =>
      route.fulfill({ json: FEED }),
    );
    await page.goto("/");
    const section = page.locator("section", {
      has: page.getByRole("heading", { name: "On Instagram" }),
    });
    await expect(
      section.getByRole("link", { name: "Follow us on Instagram" }),
    ).toHaveAttribute("href", "https://www.instagram.com/siliconvalleydsa/");
    await expect(
      section.getByRole("link", { name: "Rally at City Hall" }),
    ).toHaveAttribute("href", "https://www.instagram.com/p/AAA/");
    // No caption: the date stands in, and the badge says it's a video.
    const video = section.getByRole("link", {
      name: "Instagram post from December 9, 2026 Video",
    });
    await expect(video).toHaveAttribute(
      "href",
      "https://www.instagram.com/reel/BBB/",
    );
    await expect(section.getByRole("listitem")).toHaveCount(2);
  });

  test("a feed that fails to load says so and links out", async ({ page }) => {
    await page.route("**/api/instagram", (route) =>
      route.fulfill({
        status: 503,
        json: { error: "The Instagram feed isn't set up" },
      }),
    );
    await page.goto("/");
    await expect(page.getByRole("status")).toContainText(
      "The latest posts didn't load.",
    );
    await expect(
      page.getByRole("link", { name: "See them on Instagram" }),
    ).toHaveAttribute("href", "https://www.instagram.com/siliconvalleydsa/");
  });
});
