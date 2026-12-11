/**
 * A social network's recent posts, as the home page shows them.
 *
 * The seam between the site and wherever posts come from. Instagram is the one
 * backend today (./instagram.ts); another network is another
 * `SocialFeedSource`, and the page doesn't change.
 *
 * The site's React code imports this file too, so it must not pull in
 * anything Worker-specific.
 */

/** How many posts the home page shows: as many as the live WordPress site's
 * feed did (Smash Balloon, 8 posts). */
export const FEED_POSTS = 8;

export interface SocialPost {
  id: string;
  /** The post on the network. Each tile links here. */
  url: string;
  /**
   * The picture to show: the photo, an album's first photo, or a video's
   * cover. Hot-linked from the network's CDN. The URL is signed and expires,
   * which is why the feed is re-fetched on a schedule, never baked into a build.
   */
  image: string;
  /** The post's caption, or "" if it has none. The page uses it as alt text. */
  caption: string;
  kind: "image" | "video" | "album";
  /** When it was posted, ISO-8601 UTC. */
  postedAt: string;
}

/** What `GET /api/instagram` returns. */
export interface SocialFeed {
  /** When the Worker last fetched it, ISO-8601 UTC. */
  fetchedAt: string;
  posts: SocialPost[];
}

/** What `GET /api/instagram` returns when it can't serve a feed. */
export interface SocialFeedError {
  error: string;
}

export interface SocialFeedSource {
  /** The newest `limit` posts, newest first. */
  latest(limit: number): Promise<SocialPost[]>;
  /** Periodic upkeep, such as renewing an expiring token. Run by the cron. */
  maintain(): Promise<void>;
}
