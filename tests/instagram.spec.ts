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
import {
  refreshFeed,
  type FeedStore,
  type StoredImage,
} from "../worker/social/refresh";
import type { SocialFeed, SourcePost } from "../worker/social/types";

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
        sourceImage: "https://scontent.cdninstagram.com/a.jpg",
        caption: "Rally at City Hall",
        kind: "image",
        postedAt: "2026-12-10T18:00:00.000Z",
      },
      {
        id: "2",
        url: "https://www.instagram.com/reel/BBB/",
        sourceImage: "https://scontent.cdninstagram.com/b.jpg",
        caption: "",
        kind: "video",
        postedAt: "2026-12-09T18:00:00.000Z",
      },
      {
        id: "3",
        url: "https://www.instagram.com/p/CCC/",
        sourceImage: "https://scontent.cdninstagram.com/c.jpg",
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

test.describe("refreshFeed", () => {
  const post = (id: string, extra: Partial<SourcePost> = {}): SourcePost => ({
    id,
    url: `https://www.instagram.com/p/${id}/`,
    sourceImage: `https://scontent.cdninstagram.com/${id}.jpg?sig=1`,
    caption: `Post ${id}`,
    kind: "image",
    postedAt: "2026-12-10T18:00:00.000Z",
    ...extra,
  });

  /** A store in memory, with a log of its writes. */
  function setup() {
    let feed: SocialFeed | null = null;
    const images = new Map<string, StoredImage>();
    const writes: string[] = [];
    const store: FeedStore = {
      getFeed: async () => feed,
      putFeed: async (f) => {
        feed = f;
        writes.push("feed");
      },
      putImage: async (id, image) => {
        images.set(id, image);
        writes.push(`image ${id}`);
      },
      deleteImage: async (id) => {
        images.delete(id);
        writes.push(`delete ${id}`);
      },
    };
    const picture = (type = "image/jpeg") =>
      new Response("bytes", { headers: { "content-type": type } });
    const refresh = (
      posts: SourcePost[],
      respond: (url: string) => Response = () => picture(),
    ) =>
      refreshFeed(
        { latest: async () => posts, maintain: async () => {} },
        store,
        (id) => `/img/${id}`,
        (async (url: RequestInfo | URL) =>
          respond(String(url))) as typeof fetch,
        () => NOW,
      );
    return { images, writes, refresh, picture };
  }

  test("copies each picture, then points the feed at our copy", async () => {
    const { images, writes, refresh } = setup();
    const feed = await refresh([post("2"), post("1")]);
    expect(feed.changedAt).toBe(NOW.toISOString());
    expect(feed.posts.map((p) => p.image)).toEqual(["/img/2", "/img/1"]);
    expect(JSON.stringify(feed)).not.toContain("cdninstagram");
    expect(images.get("1")?.type).toBe("image/jpeg");
    expect(writes.at(-1)).toBe("feed");
  });

  test("a check that finds nothing new writes nothing", async () => {
    const { writes, refresh } = setup();
    await refresh([post("1")]);
    writes.length = 0;
    // Instagram signs the picture's URL afresh each time; that isn't a change.
    await refresh([
      post("1", {
        sourceImage: "https://scontent.cdninstagram.com/1.jpg?sig=2",
      }),
    ]);
    expect(writes).toEqual([]);
  });

  test("a new post is added, and a deleted one goes with its picture", async () => {
    const { images, writes, refresh } = setup();
    await refresh([post("2"), post("1")]);
    writes.length = 0;
    const feed = await refresh([post("3"), post("1")]);
    expect(feed.posts.map((p) => p.id)).toEqual(["3", "1"]);
    expect(writes).toEqual(["image 3", "feed", "delete 2"]);
    expect([...images.keys()].sort()).toEqual(["1", "3"]);
  });

  test("a picture that fails is left out, and tried again next time", async () => {
    const { refresh, picture } = setup();
    const first = await refresh([post("2"), post("1")], (url) =>
      url.includes("/2.jpg") ? new Response("", { status: 500 }) : picture(),
    );
    expect(first.posts.map((p) => p.id)).toEqual(["1"]);
    const second = await refresh([post("2"), post("1")]);
    expect(second.posts.map((p) => p.id)).toEqual(["2", "1"]);
  });

  test("never stores something that isn't a picture", async () => {
    const { images, writes, refresh, picture } = setup();
    await expect(
      refresh([post("1")], () => picture("text/html")),
    ).rejects.toThrow("None of the latest posts' pictures could be copied.");
    expect(images.size).toBe(0);
    expect(writes).toEqual([]);
  });
});

const FEED: SocialFeed = {
  changedAt: "2026-12-11T20:00:00.000Z",
  posts: [
    {
      id: "1",
      url: "https://www.instagram.com/p/AAA/",
      // A data: URL, so there's no picture request to stub.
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

  test("a page left open picks up a new post, and keeps its posts if a check fails", async ({
    page,
  }) => {
    await page.clock.install();
    let requests = 0;
    let respond: "old" | "fail" | "new" = "old";
    await page.route("**/api/instagram", (route) => {
      requests++;
      if (respond === "fail") {
        return route.fulfill({ status: 502, json: { error: "down" } });
      }
      const added = {
        ...FEED.posts[0],
        id: "9",
        url: "https://www.instagram.com/p/NEW/",
        caption: "Just posted",
      };
      return route.fulfill({
        json:
          respond === "new" ? { ...FEED, posts: [added, ...FEED.posts] } : FEED,
      });
    });
    await page.goto("/");
    const old = page.getByRole("link", { name: "Rally at City Hall" });
    await expect(old).toBeVisible();

    respond = "fail";
    let before = requests;
    await page.clock.runFor("02:01");
    await expect.poll(() => requests).toBeGreaterThan(before);
    await expect(old).toBeVisible();

    respond = "new";
    before = requests;
    await page.clock.runFor("02:01");
    await expect.poll(() => requests).toBeGreaterThan(before);
    await expect(
      page.getByRole("link", { name: "Just posted" }),
    ).toHaveAttribute("href", "https://www.instagram.com/p/NEW/");
    await expect(old).toBeVisible();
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
