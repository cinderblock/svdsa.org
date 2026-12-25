/**
 * The chapter's latest Instagram posts, as a grid of pictures.
 *
 * Fetched in the browser from the site Worker's `/api/instagram` (see
 * worker/index.ts), after hydration. The prerendered page has the heading, the
 * link to the profile and empty tiles, so a reader without JavaScript, or one
 * whose fetch fails, still has a way to the posts.
 *
 * The pictures are the chapter's own published posts, served from the site
 * Worker's copy, so a visitor's browser never contacts Instagram. Nothing is
 * copied into the repo or the build.
 *
 * A page left open keeps itself up to date: it asks again every POLL_MS while
 * it's visible, and right away when someone comes back to it.
 */

import { useEffect, useState } from "react";
import {
  FEED_POSTS,
  type SocialFeed,
  type SocialFeedError,
  type SocialPost,
} from "../../worker/social/types";

const POLL_MS = 2 * 60 * 1000;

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
    let lastLoad = 0;

    const load = async () => {
      lastLoad = Date.now();
      try {
        const res = await fetch("/api/instagram", { signal: ac.signal });
        const body = (await res.json()) as SocialFeed | SocialFeedError;
        if ("error" in body) throw new Error(body.error);
        setState({ status: "ready", posts: body.posts });
      } catch (e) {
        if (ac.signal.aborted) return;
        console.error("Instagram feed:", e);
        // Posts already on the page stay; the next poll tries again.
        setState((s) => (s.status === "ready" ? s : { status: "error" }));
      }
    };
    const loadIfVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const onVisible = () => {
      if (Date.now() - lastLoad >= POLL_MS) loadIfVisible();
    };

    void load();
    const timer = setInterval(loadIfVisible, POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      ac.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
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
            <img src={p.image} alt={altText(p)} loading="lazy" />
            {KIND_LABEL[p.kind] && (
              <span className="insta-grid__kind">{KIND_LABEL[p.kind]}</span>
            )}
          </a>
        </li>
      ))}
    </ul>
  );
}
