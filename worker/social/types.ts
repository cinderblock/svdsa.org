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
   * The picture to show, as a path on this site: the photo, an album's first
   * photo, or a video's cover, copied by ./refresh.ts.
   */
  image: string;
  /** The post's caption, or "" if it has none. The page uses it as alt text. */
  caption: string;
  kind: "image" | "video" | "album";
  /** When it was posted, ISO-8601 UTC. */
  postedAt: string;
}

/** A post as the network gives it, before its picture is copied. */
export interface SourcePost extends Omit<SocialPost, "image"> {
  /** The picture on the network's CDN. Often a signed URL that expires. */
  sourceImage: string;
}

/** What `GET /api/instagram` returns. */
export interface SocialFeed {
  /** When the posts last changed, ISO-8601 UTC. Not when they were checked. */
  changedAt: string;
  posts: SocialPost[];
}

/** What `GET /api/instagram` returns when it can't serve a feed. */
export interface SocialFeedError {
  error: string;
}

export interface SocialFeedSource {
  /** The newest `limit` posts, newest first. */
  latest(limit: number): Promise<SourcePost[]>;
  /** Periodic upkeep, such as renewing an expiring token. Run by the cron. */
  maintain(): Promise<void>;
}
