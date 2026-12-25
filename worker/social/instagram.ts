/**
 * The chapter's Instagram posts, from Meta's Instagram API with Instagram Login.
 *
 * https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login
 *
 * Auth is one long-lived user token for the chapter's (professional) account.
 * It lasts 60 days, and can be renewed once it is a day old; a renewed token
 * lasts 60 days from then. `maintain()` renews it weekly, so it never lapses
 * while the cron runs. The token lives in a `TokenStore` (KV in production),
 * because the Worker has to be able to write the renewed one back.
 *
 * No Workers-only APIs in this file (the KV store is in ../index.ts), so the
 * tests can run it under Node with a fake fetch.
 *
 * The token travels as the `access_token` query parameter, which is how Meta
 * documents these endpoints. So a request URL is a secret: never log one.
 */

import type { SocialFeedSource, SocialPost, SourcePost } from "./types";

const GRAPH = "https://graph.instagram.com";

/** Renew the token once it is this old: weekly, well inside its 60 days. */
export const RENEW_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export interface StoredToken {
  token: string;
  /**
   * When it was issued or last renewed, ISO-8601 UTC. Missing for a token that
   * was just put in by hand; `maintain()` dates it then.
   */
  renewedAt?: string;
}

export interface TokenStore {
  get(): Promise<StoredToken | null>;
  put(token: StoredToken): Promise<void>;
}

/** No token has been stored yet: the feed was never set up. */
export class InstagramNotConfigured extends Error {
  constructor() {
    super(
      "The Instagram feed isn't set up: there is no token in the SOCIAL KV namespace (see README, “Instagram feed”).",
    );
    this.name = "InstagramNotConfigured";
  }
}

interface GraphMedia {
  id: string;
  caption?: string;
  media_type: "IMAGE" | "VIDEO" | "CAROUSEL_ALBUM";
  media_url?: string;
  thumbnail_url?: string;
  permalink: string;
  timestamp: string;
}

const KIND: Record<GraphMedia["media_type"], SocialPost["kind"]> = {
  IMAGE: "image",
  VIDEO: "video",
  CAROUSEL_ALBUM: "album",
};

/** Throw Meta's own error message, never the request URL (it holds the token). */
async function graphGet<T>(
  fetchFn: typeof fetch,
  what: string,
  path: string,
  params: Record<string, string>,
): Promise<T> {
  const url = `${GRAPH}/${path}?${new URLSearchParams(params)}`;
  const res = await fetchFn(url);
  const body = await res.text();
  if (!res.ok) {
    let message = body.slice(0, 300);
    try {
      message = JSON.parse(body).error?.message ?? message;
    } catch {
      // Not JSON: keep the raw (truncated) body.
    }
    throw new Error(
      `Instagram ${what} failed (HTTP ${res.status}): ${message}`,
    );
  }
  return JSON.parse(body) as T;
}

export function instagramSource(
  store: TokenStore,
  fetchFn: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): SocialFeedSource {
  async function token(): Promise<StoredToken> {
    const t = await store.get();
    if (!t) throw new InstagramNotConfigured();
    return t;
  }

  return {
    async latest(limit) {
      const { token: accessToken } = await token();
      const { data } = await graphGet<{ data: GraphMedia[] }>(
        fetchFn,
        "media request",
        "me/media",
        {
          fields:
            "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp",
          limit: String(limit),
          access_token: accessToken,
        },
      );
      const posts: SourcePost[] = [];
      for (const m of data) {
        // A video's media_url is the video itself; its cover is thumbnail_url.
        // Meta also says media_url may be missing, in which case
        // thumbnail_url is the fallback.
        const image =
          m.media_type === "VIDEO"
            ? (m.thumbnail_url ?? m.media_url)
            : (m.media_url ?? m.thumbnail_url);
        if (!image) {
          console.warn(`Instagram post ${m.permalink} has no image; skipped.`);
          continue;
        }
        posts.push({
          id: m.id,
          url: m.permalink,
          sourceImage: image,
          caption: m.caption ?? "",
          kind: KIND[m.media_type] ?? "image",
          postedAt: new Date(m.timestamp).toISOString(),
        });
      }
      return posts;
    },

    async maintain() {
      const t = await token();
      const at = now();
      if (!t.renewedAt) {
        // Put in by hand, and maybe less than a day old, which Meta won't
        // renew yet. Date it now; it gets renewed a week from now.
        await store.put({ token: t.token, renewedAt: at.toISOString() });
        return;
      }
      if (at.getTime() - Date.parse(t.renewedAt) < RENEW_AFTER_MS) return;
      const renewed = await graphGet<{ access_token: string }>(
        fetchFn,
        "token renewal",
        "refresh_access_token",
        { grant_type: "ig_refresh_token", access_token: t.token },
      );
      await store.put({
        token: renewed.access_token,
        renewedAt: at.toISOString(),
      });
    },
  };
}
