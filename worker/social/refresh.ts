/**
 * Keeps the site's own copy of a social feed: the list of posts, and a copy of
 * each post's picture. Visitors load both from the site, so their browsers
 * never contact the network, and a picture can't break when the network's
 * signed URL for it expires.
 *
 * It stores only what changed. A check that finds nothing new writes nothing,
 * so checking often costs reads and one API call, not KV writes (the free plan
 * allows 1,000 a day).
 *
 * No Workers-only APIs in this file (the KV store is in ../index.ts), so the
 * tests can run it under Node.
 */

import {
  FEED_POSTS,
  type SocialFeed,
  type SocialFeedSource,
  type SocialPost,
  type SourcePost,
} from "./types";

export interface StoredImage {
  data: ArrayBuffer;
  type: string;
}

export interface FeedStore {
  getFeed(): Promise<SocialFeed | null>;
  putFeed(feed: SocialFeed): Promise<void>;
  putImage(id: string, image: StoredImage): Promise<void>;
  deleteImage(id: string): Promise<void>;
}

/** The types we serve from the site's own origin: plain pictures only. */
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];

async function download(
  url: string,
  fetchFn: typeof fetch,
): Promise<StoredImage> {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!IMAGE_TYPES.includes(type)) {
    throw new Error(`expected a picture, got "${type}"`);
  }
  return { data: await res.arrayBuffer(), type };
}

/**
 * Check the network for its latest posts and bring the stored copy up to date.
 * Returns the feed as it now stands.
 *
 * `imagePath` is where the site serves a post's stored picture.
 */
export async function refreshFeed(
  source: SocialFeedSource,
  store: FeedStore,
  imagePath: (id: string) => string,
  fetchFn: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<SocialFeed> {
  const latest = await source.latest(FEED_POSTS);
  const before = await store.getFeed();
  // A post in the stored feed always has its picture stored: the picture is
  // written first.
  const stored = new Set(before?.posts.map((p) => p.id));

  const copied = await Promise.all(
    latest.map(async (post: SourcePost): Promise<SocialPost | null> => {
      const { sourceImage, ...rest } = post;
      if (!stored.has(post.id)) {
        try {
          await store.putImage(post.id, await download(sourceImage, fetchFn));
        } catch (e) {
          // One bad picture shouldn't hold back the other posts. This one is
          // left out, so the next check tries it again.
          console.error(`Couldn't copy the picture for ${post.url}:`, e);
          return null;
        }
      }
      return { ...rest, image: imagePath(post.id) };
    }),
  );
  const posts = copied.filter((p) => p !== null);
  if (latest.length > 0 && posts.length === 0) {
    throw new Error("None of the latest posts' pictures could be copied.");
  }

  if (before && JSON.stringify(before.posts) === JSON.stringify(posts)) {
    return before;
  }
  const feed: SocialFeed = { changedAt: now().toISOString(), posts };
  await store.putFeed(feed);

  // Posts that aged out, or that the chapter deleted, don't stay on our side.
  const kept = new Set(posts.map((p) => p.id));
  await Promise.all(
    [...stored]
      .filter((id) => !kept.has(id))
      .map((id) => store.deleteImage(id)),
  );
  return feed;
}
