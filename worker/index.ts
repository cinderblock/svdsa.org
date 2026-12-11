/**
 * The site Worker's script. The site itself is still static: wrangler.jsonc
 * routes only `/api/*` here (`run_worker_first`), so every page and asset is
 * served by Workers static assets without running this code.
 *
 *   GET /api/instagram   the chapter's latest Instagram posts (SocialFeed JSON)
 *   cron                 re-fetches them into KV, and renews the token
 *
 * The feed is fetched by the cron, not per request, so a busy home page costs
 * one KV read and never meets Meta's rate limits. See README, “Instagram feed”.
 */

import {
  InstagramNotConfigured,
  instagramSource,
  type TokenStore,
} from "./social/instagram";
import {
  FEED_POSTS,
  type SocialFeed,
  type SocialFeedError,
  type SocialFeedSource,
} from "./social/types";

const FEED_KEY = "instagram:feed";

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

/** Fetch the feed and store it. Throws, so a failed cron run shows as failed. */
async function refresh(env: Env): Promise<SocialFeed> {
  const src = source(env);
  await src.maintain();
  const feed: SocialFeed = {
    fetchedAt: new Date().toISOString(),
    posts: await src.latest(FEED_POSTS),
  };
  await env.SOCIAL.put(FEED_KEY, JSON.stringify(feed));
  return feed;
}

function json(body: SocialFeed | SocialFeedError, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-content-type-options": "nosniff",
      // The browser editor renders the home page from its own origin.
      "access-control-allow-origin": "*",
      // Short: post image URLs are signed and expire, and the feed changes
      // every cron run. Errors aren't cached at all.
      "cache-control": status === 200 ? "public, max-age=300" : "no-store",
    },
  });
}

async function instagramFeed(env: Env): Promise<Response> {
  const stored = await env.SOCIAL.get<SocialFeed>(FEED_KEY, "json");
  if (stored) return json(stored, 200);
  // Nothing stored yet: the first request after the token went in, before the
  // cron has run. Fetch it now rather than make the first visitors wait.
  try {
    return json(await refresh(env), 200);
  } catch (e) {
    console.error(e);
    const error = e instanceof Error ? e.message : String(e);
    return json({ error }, e instanceof InstagramNotConfigured ? 503 : 502);
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/instagram") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(null, { status: 405, headers: { allow: "GET" } });
      }
      return instagramFeed(env);
    }
    // Any other /api/ path is the site's ordinary 404.
    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller, env) {
    await refresh(env);
  },
} satisfies ExportedHandler<Env>;
