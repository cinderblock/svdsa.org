import type { Config } from "@react-router/dev/config";
import { renameSync } from "node:fs";
import { join } from "node:path";
import pages from "./content/generated/pages.json";
import posts from "./content/generated/posts.json";
import events from "./content/generated/events-upcoming.json";
import past from "./content/generated/events-past.json";
import series from "./content/generated/events-series.json";
import eventCategories from "./content/generated/config/event-categories.json";
import { categorySlug } from "./app/lib/eventFacets";

// Every path that gets prerendered to static HTML. Preserves the legacy
// WordPress URLs (pages at their own paths, posts at /YYYY/MM/DD/slug/, events
// at /event/<slug>/[<date>/]) so old links keep resolving.
const staticPaths = [
  "/",
  "/calendar",
  "/blog",
  "/join/",
  "/donate/",
  "/contact/",
];

// One calendar page per category in the vocabulary — the targets of the old
// WordPress category-listing redirects, so they must exist without JS.
const categoryPaths = (
  eventCategories as { categories: { label: string }[] }
).categories.map((c) => `/calendar/category/${categorySlug(c.label)}/`);

// Paths that have their own purpose-built routes instead of the WP-page splat.
const OVERRIDDEN = new Set(["/", "/blog/", "/join/", "/donate/", "/contact/"]);

const pagePaths = (pages as { path: string }[])
  .map((p) => p.path)
  .filter((p) => !OVERRIDDEN.has(p));

const postPaths = (posts as { path: string }[]).map((p) => p.path);

// Event pages: every upcoming one-off, plus recurring occurrences inside the
// prerendered window (see PRERENDER_DAYS in scripts/build-content.ts), plus one
// page per recurring SERIES (/event/<slug>/ — "when does this meet?").
// Occurrences beyond the window render client-side from the rule, in the SPA
// shell (404.html, below).
//
// The recent past is prerendered too. The calendar scrolls back into it once
// hydrated, and a link shared last week should still open without JS — these
// are static pages already written, so the only cost is a few dozen files.
const eventPaths = [
  ...(past as { path: string }[]).map((e) => e.path),
  ...(events as { path: string }[]).map((e) => e.path),
  ...(series as { path: string }[]).map((s) => s.path),
];

export default {
  ssr: false,
  prerender: [
    ...new Set([
      ...staticPaths,
      ...categoryPaths,
      ...pagePaths,
      ...postPaths,
      ...eventPaths,
    ]),
  ],
  // Workers static assets answers every path that isn't a file with
  // build/client/404.html and a 404 status ("not_found_handling" in
  // wrangler.jsonc). That file is React Router's SPA shell, not a prerendered
  // not-found page: the shell renders whatever route matches the URL, so an
  // event date past the prerendered window still shows its event (with a 404
  // status, as it isn't a static page), and anything else gets the not-found
  // page. Without JS, the shell says "not found" (HydrateFallback in
  // app/root.tsx). A prerendered page can't stand in for the shell: hydrating
  // it at another URL renders the page it was built for, whatever the URL.
  async buildEnd({ reactRouterConfig }) {
    const client = join(reactRouterConfig.buildDirectory, "client");
    renameSync(join(client, "__spa-fallback.html"), join(client, "404.html"));
  },
} satisfies Config;
