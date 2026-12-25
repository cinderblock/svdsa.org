/**
 * The site Worker's script. The site itself is still static: wrangler.jsonc
 * routes only `/api/*` here (`run_worker_first`), so every page and asset is
 * served by Workers static assets without running this code.
 *
 *   GET /api/instagram              the latest posts (SocialFeed JSON)
 *   GET /api/instagram/image/<id>   a post's picture, from our copy
 *   cron                            checks for new posts, and renews the token
 *
 * Instagram has no notification for a new post, so we check: on the cron, and
 * in the background when someone asks for the feed and the last check is over
 * CHECK_AFTER_MS old. See README, “Instagram feed”.
 */

import {
  InstagramNotConfigured,
  instagramSource,
  type TokenStore,
} from "./social/instagram";
import { refreshFeed, type FeedStore } from "./social/refresh";
import type {
  SocialFeed,
  SocialFeedError,
  SocialFeedSource,
} from "./social/types";

/** How old the last check may be before a visit starts another. */
const CHECK_AFTER_MS = 2 * 60 * 1000;

/**
 * When this Worker instance last started a check. In memory, so each running
 * instance keeps its own: that's a few extra API calls at worst, and it saves
 * a KV write per check.
 */
let lastCheck = 0;

const IMAGE_ROUTE = "/api/instagram/image/";
const imagePath = (id: string) => IMAGE_ROUTE + id;
const imageKey = (id: string) => `instagram:image:${id}`;

/** The feed and its pictures in KV. */
function kvFeedStore(kv: KVNamespace): FeedStore {
  const feedKey = "instagram:feed";
  return {
    getFeed: () => kv.get<SocialFeed>(feedKey, "json"),
    putFeed: (feed) => kv.put(feedKey, JSON.stringify(feed)),
    putImage: (id, { data, type }) =>
      kv.put(imageKey(id), data, { metadata: { type } }),
    deleteImage: (id) => kv.delete(imageKey(id)),
  };
}

/** The token in KV under `instagram:token`; its date is the key's metadata. */
function kvTokenStore(kv: KVNamespace): TokenStore {
  const key = "instagram:token";
  return {
    async get() {
      const { value, metadata } = await kv.getWithMetadata<{
        renewedAt?: string;
      }>(key);
      // Trimmed: the documented way to put the token in is
      // `wrangler kv key put --path <file>`, and files end in a newline.
      const token = value?.trim();
      return token ? { token, renewedAt: metadata?.renewedAt } : null;
    },
    async put({ token, renewedAt }) {
      await kv.put(key, token, { metadata: { renewedAt } });
    },
  };
}

function source(env: Env): SocialFeedSource {
  return instagramSource(kvTokenStore(env.SOCIAL));
}

/** Check Instagram and update our copy. Throws if the check fails. */
function check(env: Env): Promise<SocialFeed> {
  lastCheck = Date.now();
  return refreshFeed(source(env), kvFeedStore(env.SOCIAL), imagePath);
}

function json(body: SocialFeed | SocialFeedError, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-content-type-options": "nosniff",
      // Shorter than the page's own polling (app/components/InstagramFeed.tsx),
      // so every poll gets a fresh answer. Errors aren't cached at all.
      "cache-control": status === 200 ? "public, max-age=30" : "no-store",
    },
  });
}

async function instagramFeed(
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const stored = await kvFeedStore(env.SOCIAL).getFeed();
  if (stored) {
    if (Date.now() - lastCheck > CHECK_AFTER_MS) {
      ctx.waitUntil(
        check(env).catch((e) => console.error("Instagram check failed:", e)),
      );
    }
    return json(stored, 200);
  }
  // Nothing stored yet: the first request after the token went in, before the
  // cron has run. Fetch it now rather than make the first visitors wait.
  try {
    return json(await check(env), 200);
  } catch (e) {
    console.error(e);
    const error = e instanceof Error ? e.message : String(e);
    return json({ error }, e instanceof InstagramNotConfigured ? 503 : 502);
  }
}

async function instagramImage(env: Env, id: string): Promise<Response> {
  const { value, metadata } = await env.SOCIAL.getWithMetadata<{
    type: string;
  }>(imageKey(id), "stream");
  if (!value || !metadata) {
    return new Response("Not found", {
      status: 404,
      headers: { "cache-control": "no-store" },
    });
  }
  return new Response(value, {
    headers: {
      "content-type": metadata.type,
      "x-content-type-options": "nosniff",
      // A post's picture never changes. A day, not a year, so one the chapter
      // deletes doesn't live on in browsers.
      "cache-control": "public, max-age=86400",
    },
  });
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const isFeed = pathname === "/api/instagram";
    if (isFeed || pathname.startsWith(IMAGE_ROUTE)) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(null, {
          status: 405,
          headers: { allow: "GET, HEAD" },
        });
      }
      return isFeed
        ? instagramFeed(env, ctx)
        : instagramImage(env, pathname.slice(IMAGE_ROUTE.length));
    }
    // Any other /api/ path is the site's ordinary 404.
    return env.ASSETS.fetch(request);
  },

  /** Both jobs run even if one fails; then a failure fails the cron run. */
  async scheduled(_controller, env) {
    const results = await Promise.allSettled([
      check(env),
      source(env).maintain(),
    ]);
    const errors = results.flatMap((r) =>
      r.status === "rejected" ? [r.reason] : [],
    );
    if (errors.length > 0) {
      for (const e of errors) console.error(e);
      throw errors[0];
    }
  },
} satisfies ExportedHandler<Env>;
