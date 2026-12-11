/**
 * The chapter's latest Instagram posts, as a grid of pictures.
 *
 * Fetched in the browser from the site Worker's `/api/instagram` (see
 * worker/index.ts), after hydration. The prerendered page has the heading, the
 * link to the profile and empty tiles, so a reader without JavaScript, or one
 * whose fetch fails, still has a way to the posts.
 *
 * The pictures are the chapter's own published posts, hot-linked from
 * Instagram's CDN. Nothing is copied into the repo or the build.
 */

import { useEffect, useState } from "react";
import {
  FEED_POSTS,
  type SocialFeed,
  type SocialFeedError,
  type SocialPost,
} from "../../worker/social/types";

type State =
  | { status: "loading" }
  | { status: "ready"; posts: SocialPost[] }
  | { status: "error" };

const KIND_LABEL: Record<SocialPost["kind"], string> = {
  image: "",
  video: "Video",
  album: "Album",
};

/** Alt text: the caption, shortened; captions run to paragraphs and hashtags. */
function altText(p: SocialPost): string {
  const caption = p.caption.replace(/\s+/g, " ").trim();
  if (!caption) {
    const day = new Date(p.postedAt).toLocaleDateString("en-US", {
      dateStyle: "long",
    });
    return `Instagram post from ${day}`;
  }
  return caption.length > 200 ? `${caption.slice(0, 199)}…` : caption;
}

export function InstagramFeed({ profileUrl }: { profileUrl: string }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const ac = new AbortController();
    fetch("/api/instagram", { signal: ac.signal })
      .then(async (res) => {
        const body = (await res.json()) as SocialFeed | SocialFeedError;
        if ("error" in body) throw new Error(body.error);
        setState({ status: "ready", posts: body.posts });
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        console.error("Instagram feed:", e);
        setState({ status: "error" });
      });
    return () => ac.abort();
  }, []);

  if (state.status === "error") {
    return (
      <p className="muted" role="status">
        The latest posts didn't load.{" "}
        <a href={profileUrl}>See them on Instagram</a>.
      </p>
    );
  }

  if (state.status === "loading") {
    return (
      <ul className="insta-grid" aria-busy="true" aria-label="Loading posts">
        {Array.from({ length: FEED_POSTS }, (_, i) => (
          <li key={i} className="insta-grid__tile insta-grid__tile--empty" />
        ))}
      </ul>
    );
  }

  return (
    <ul className="insta-grid">
      {state.posts.map((p) => (
        <li key={p.id} className="insta-grid__tile">
          <a href={p.url}>
            <img
              src={p.image}
              alt={altText(p)}
              loading="lazy"
              referrerPolicy="no-referrer"
            />
            {KIND_LABEL[p.kind] && (
              <span className="insta-grid__kind">{KIND_LABEL[p.kind]}</span>
            )}
          </a>
        </li>
      ))}
    </ul>
  );
}
