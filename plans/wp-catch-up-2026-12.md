# Catch up with what the live WordPress site added since the import

## Goal

The live site (https://siliconvalleydsa.org) kept evolving after our content
snapshot (REST pull 2026-07-20, WXR import 2026-08-10). Bring its new features
and structure into the rebuild, keeping the three things the rebuild offers
(core, design, tech) separable.

## Environment

- Live survey done 2026-12-10 against the public REST API and rendered HTML
  (`/wp-json/wp/v2/{pages,posts}`, `/wp-json/tribe/events/v1/{events,categories}`).
  Scratch copies under `$TEMP/svdsa-live/`, scripts under `$TEMP/svdsa-scripts/`
  (throwaway; re-run rather than trust).
- Content re-sync goes through WebPress `scripts/import-wxr.ts` against a fresh
  WXR export, merged in, never landed by replacing `content/` (README §
  "Importing from WordPress"; `plans/calendar-recurrence-restore.md`).

## What changed on the live site (measured 2026-12-10)

Features and structure:

1. **Menu restructure.** Electoral moved from committees to working groups.
   Ecosocialist, Healthcare and Socialist Feminist dropped from the menu (pages
   still exist). Two new committees: 📔 Agenda & Meeting Planning
   (`/agenda-meeting-planning/`) and ⚖️ Bylaws (`/cmte-bylaws/`).
2. **Emoji now in page titles** — the chapter's own picks, resolving the
   "guessed emoji" TODO for Electoral 🗳️, Liberation and Justice ✊🏾, Social
   🫱🏽‍🫲🏼. Ecosocialist/Healthcare/Socialist Feminist stay guessed (off-menu).
3. **Event categories renamed and extended**: "Committee - X" → "Cmte - X" with
   emoji prefixes; new: Cmte - Bylaws, Cmte - Agenda & Meeting Planning,
   🎯 Priority Campaign. 22 categories live vs our 23-entry vocabulary.
4. **Socials**: Instagram handle `siliconvalleydsa` (was `silicon_valley_dsa`),
   Linktree `siliconvalleydsa`, YouTube, email button; Twitter gone from footer.
5. **Home page**: a "2026 Voters' Guide" button under the intro, and an
   **Instagram feed** (Smash Balloon plugin, `sbc/v1`, 8 latest posts).
6. **Group pages** all carry an "Upcoming Events" section that is a bare link to
   `/events/category/sv-dsa/<cat>/list/` (13 distinct links already in our
   content). Those are **dead on our site** today.
7. Calendar: TEC Pro with List/Month/Week/**Day**; subscribe menu offers Google,
   iCalendar, Outlook 365, Outlook Live, .ics export. Cancellations are title
   text only (`[CANCELED]`), no structured status.

Content (needs a re-import, not hand edits):

- Posts: 2 new (2026-09-26 "The San Jose Execution", 2026-12-06 "SVDSA
  Statement on Peanuts Deluxe Cafe"). 8 "edited" 2026-12-09 are only WP adding
  `wp-block-paragraph` classes.
- Pages: 2 new (above), ~20 edited; big rewrites on labor, political-education,
  international-solidarity, electoral, housing, contact, community-safety.
- Events: of 750 live records since 2026-07-01, ~400 unmatched in `content/`:
  ~90 one-offs plus new recurring series (South Bay Banner for Palestine,
  Anti-ICE Priority Campaign Meeting, SJPJC Garden Day, a new San José Free
  Store series, Comms working sessions, Agenda & Meeting Planning monthly).

## Decisions already made (don't re-ask)

- Follow the live site's information architecture (menu placement, emoji).
- Keep our category labels ("Committee - X", no emoji in the label): emoji come
  from `navigation.yaml`, and `matchesFacet` keys off "committee". The
  re-import maps live names onto ours.
- Old category-list URLs keep working via 301s in `redirects.yaml`.
- 2026-12-11: **Instagram images are shown on the site** (Cameron: "we want
  the instagram images to be visible on the site"). The chapter publishes those
  posts itself, so showing them is not scraping, and they never land in git or
  the build output (the photo rule in CLAUDE.md is about the repo).
- 2026-12-24: **serve the pictures from our site, near-live, and keep a page
  that's left open up to date** (Cameron). Replaces hot-linking and the
  half-hour cron.

## Plan

Bucket A — faithful ports, config-level (doing now):

1. [x] `navigation.yaml`: Electoral → working groups; drop the three off-menu
       groups; add the two committees; adopt the chapter's emoji.
2. [x] `content/pages/{agenda-meeting-planning,cmte-bylaws}.md` from live text.
3. [x] `event-categories.yaml`: Agenda & Meeting Planning, Bylaws, Priority
       Campaign.
4. [x] `socials.yaml`: handles, drop Twitter.
5. [x] Calendar `/calendar/category/<slug>/` pages, and 301s from
       `/events/category/sv-dsa/<cat>/list/` to it.
6. [x] Close the emoji / Electoral items in TODO.md.

Bucket B — new UI surfaces (need Cameron's yes): Voters' Guide hero button,
Day view, Outlook subscribe links, a rendered upcoming-events list on group
pages. Instagram feed: yes (2026-12-11), see below.

Instagram feed (current):

Design: the live site's Smash Balloon plugin calls Meta's Instagram API and
hot-links `scontent-*.cdninstagram.com` URLs (8 posts, 4 columns). Ours calls
the same API from the site Worker, and serves its own copy of the pictures:

- `worker/index.ts` becomes the site Worker's script; `run_worker_first:
  ["/api/*"]` so every page is still served as a static asset without running
  it. `GET /api/instagram` returns the cached feed as JSON.
- Instagram's webhooks have no "new post" field, so we poll `me/media` on
  `graph.instagram.com`: a 5-minute cron, plus a background check when a visit
  finds the last one over 2 minutes old. An open page re-asks every 2 minutes
  while visible.
- `worker/social/refresh.ts` copies each new post's picture into KV and writes
  only on change (the free plan allows 1,000 KV writes a day). A post that
  leaves the feed has its picture deleted.
- The cron renews the long-lived token weekly (60-day life, refreshable once
  24 h old) and stores the new one in KV.
- Seam: `SocialFeedSource` (`worker/social/types.ts`), Instagram behind it.
- Home page: an "On Instagram" grid after the photos, fetched after
  hydration; the prerendered page shows a link to the profile, so no-JS
  readers and a failed fetch still get somewhere. Heading is a home slot.

Steps:

1. [x] Code + tests, on branch `instagram-feed` (worktree
       `.t3/worktrees/instagram-feed`).
2. [x] KV namespace `site-social` on the test account (Cameron's yes,
       2026-12-25), its id in `wrangler.jsonc`.
3. [ ] Chapter: find who holds the Instagram login (Cameron is asking at the
       chapter meeting). Then a Meta app with Instagram API (Instagram Login),
       the chapter account as Instagram tester, and a token for it.
4. [ ] Seed the token into KV (authorize), and check the feed on the branch's
       preview.
5. [ ] Gemini review of the new home-page text, merge to `red`, probe
       production. Don't merge before the token is in: the home page would say
       the posts didn't load.

Bucket C — content re-sync: fresh WXR export (WP admin, Cameron), then the
WebPress importer's recurrence gap (`plans/calendar-recurrence-restore.md` §
"The importer needs a recurrence feature") plus a live→our category alias map.

## Findings / gotchas

- **The generated `_redirects` had silently dropped the WordPress rules.**
  Commit `4149004` (editor renames) replaced the hand-written
  `public/_redirects` with one generated from an empty `redirects.yaml`, so
  `/events`, `/events/*`, `/feed*` had been 404s since 2026-08-09. Restored in
  `redirects.yaml`.
- **Production does not honour `_redirects` order between overlapping
  rules.** With every category rule above `/events/*`, production still sent
  `/events/category/sv-dsa/labor/list/` (and even the exact static
  `/events/category/external`) to `/calendar`; `wrangler dev` 4.166 and 4.172
  both sent them to the category, as the docs promise. Commit `49a2e2c` first
  blamed query strings in the destination — wrong; the catch-all was winning.
  Fix: no catch-all, every Events Calendar view spelled out, the parent
  `sv-dsa` category gets views not a splat, and `renderRedirects` fails the
  build on overlapping rules with different targets. Probe production, not
  `wrangler dev`, for anything redirect-shaped.
- **Cloudflare counts every rule after the first splat as dynamic** (limit
  100). `6177798` interleaved 89 static and 43 dynamic rules, which counted as
  104; Workers Builds failed the deploy (no log reaches GitHub), while
  `wrangler dev` only warned "Maximum number of dynamic rules supported is 100. Skipping remaining 28 lines" and `wrangler deploy --dry-run` passed.
  `renderRedirects` now emits statics first and fails the build past either
  limit. Read `wrangler dev`'s `_redirects` warnings; they're the only local
  signal.
- Category targets are paths, `/calendar/category/<slug>/`, prerendered, so
  a reader without JS gets the filtered list.
- WebKit in the dev server re-renders a `setSearchParams` navigation 6–7 s
  later under load, so a 5 s assertion looked like "WebKit ignores the
  navigation". It doesn't; give it the suite's usual 15 s.

- Both `linktr.ee/silicon_valley_dsa` and `linktr.ee/siliconvalleydsa` answer
  200; the live site links the latter everywhere.

## Current state (2026-12-10 4:45 PM PST)

- Bucket A done and live: `6ad594e`, `d8f2a38`, `49a2e2c`, `6177798`,
  `91c240f` on `red`. CI and both Workers Builds green on `91c240f`.
  Production probed: every category listing 301s to its
  `/calendar/category/<slug>/` page, `/events/…` to `/calendar`, `/feed/` to
  `/blog`.
- Waiting on Cameron: Bucket B decisions, and a fresh WXR export for Bucket C.

## Open questions

1. Who exports the WXR, and when.
2. Who holds the chapter's Instagram login (needed once, to make the token).

## Things not to do

- Don't hand-copy the ~20 edited pages; that is the importer's job and a hand
  copy would be overwritten or diverge.
- Don't adopt the "Cmte - X" emoji labels as category names (breaks facet
  matching and every per-category feed URL).
