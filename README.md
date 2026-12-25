# svdsa.org

A fast, mostly-static rebuild of the [Silicon Valley DSA](https://siliconvalleydsa.org)
chapter website — replacing the WordPress backend with a prerendered React site
that can be hosted cheaply on Cloudflare's free CDN with per-branch previews.

Built on [`ssg-base`](https://github.com/cinderblock/ssg-base) (React Router 8 +
Vite 8 + Bun, prerendered), last brought up to date with its `c1faa1f` on
2026-12-10 (`plans/ssg-base-update.md`).

**Want to change something on the site?** See **[docs/editing.md](docs/editing.md)**
— one flowchart from "I only want a WYSIWYG" to full git workflows.

**Looking for what's outstanding?** **[TODO.md](TODO.md)** — every open item in
one list, each pointing at the plan doc that holds the detail.

## Why

The current site is WordPress + The Events Calendar. Almost none of it needs a
server: pages, blog posts, and even the events calendar are content that changes
infrequently. This rebuild:

- **Ships pure static output** — no runtime dependency on WordPress (or any
  API). WordPress can be retired.
- **Keeps content in the repo** as committed Markdown (`content/`), migrated
  once from the old site.
- **Preserves the old URLs** (pages at their paths, posts at `/YYYY/MM/DD/slug/`)
  so existing links keep working.

## Content pipeline

Content is **one Markdown file per item** (YAML frontmatter + body), committed
to the repo — so adding a post/event is a new file, never an edit to a shared
file (no merge conflicts, no unbounded growth):

```
content/
  posts/<year>/<date>-<slug>.md      # bucketed by publish year
  events/<slug>.md                    # RECURRING series (recurrence: rule — see below)
  events/<year>/<slug>-<date>.md      # one-off / irregular instances, bucketed by year
  pages/<url-path>.md                 # mirrors the page URL path
  config/*.yaml                       # chapter config: menus, socials, style rules
```

Bodies are **Markdown** (things Markdown can't express — embeds, forms — are
raw HTML islands, rendered via rehype-raw).

**Config is YAML, not JSON**, because people read and edit it: it takes comments
and doesn't punish a trailing comma. `build-content.ts` parses it and emits
`content/generated/config/*.json`, which is what the app imports — so YAML never
reaches the browser bundle and the imports stay typed. JSON in this repo is
always a generated artifact, never something you hand-edit.

### Link checking

`editor/src/content/links.ts` checks internal links against the content that
actually exists — on every save and in `bun run lint:content`. Deliberately
**no network**: external URLs go stale on someone else's schedule and would make
saving slow and intermittently wrong, so they belong in a scheduled job.

The corpus taught this check its most important lesson. It has only ~15
genuinely relative internal links — the WordPress migration wrote the rest as
**absolute URLs to the live domain**. A checker that dismissed those as
"external" would have reported a clean bill of health. Treating same-host
absolutes as internal turns up two real problems:

| Finding              | Level | Count | What it is                                                                                                                                                                        |
| -------------------- | ----- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wordpress-asset`    | error | 58    | `/wp-content/uploads/…` images that **are broken in the current build** — 18 distinct files across 11 pages serve nothing                                                         |
| `dead-internal-link` | warn  | 91    | `/events/…` (the old WP calendar; these 301 now, but the checker doesn't read redirects), `/donations/` (the site has `/donate/`), and pre-2025 events the migration didn't carry |

A dead link is a **warning**, because a draft may legitimately link to a page it
adds in the same change and blocking a save on that teaches editors to distrust
the check. A WordPress upload is an **error**: it's a visible defect in shipped
output, not a future risk. `cleanHtml` strips the `siliconvalleydsa.org` origin
before render, so those URLs resolve to `/wp-content/…` — an address this site
does not serve. The file has to be committed to the repo.

Asset references (`src=`) are checked for WordPress dependence but not for
dead-ness, since files in `public/` are real addresses no content path predicts.

**A resolving absolute self-link is deliberately not reported.** An earlier
version flagged all 86, claiming they'd leave a branch preview for the live
domain — wrong: `cleanHtml` rewrites them and the built output contains zero.
Unwrapping them in the extractor still matters, since it's the only way the dead
ones become visible.

### Redirects — old addresses keep working

Preserving the old URLs is a founding premise here, so renaming is never just a
move. `content/config/redirects.yaml` is the chapter's list of promises;
`build-content.ts` renders it to `public/_redirects`, which Cloudflare's
static-asset router serves as a **real 301 at the edge** — no JS, no
meta-refresh, no 200-then-hop. Confirmed against `wrangler dev`:

```
$ curl -sI http://127.0.0.1:8799/old-housing-page/
HTTP 301   Location: /housing/
```

The Events Calendar's per-category listings (`/events/category/sv-dsa/labor/list/`
and everything else under a category) are generated rather than listed: each
category in `event-categories.yaml` carries its WordPress path as `wp:`, and its
old URLs 301 to `/calendar/category/<slug>/`, a prerendered calendar of just that
category, which works without JS. Every group page links one of these, so
they're the most-linked old addresses on the site.

**No two redirect rules may match the same URL and disagree.** Cloudflare's
docs say the first matching rule wins, and `wrangler dev` agrees, but
production let a catch-all `/events/*` beat every more specific rule under it,
whatever the order. So The Events Calendar's archive is spelled out view by
view (`/events/list/…`, `/events/month/…`), and `renderRedirects` fails the
build on an overlap. Static rules are emitted above every splat: Cloudflare
counts any rule after the first splat as dynamic, against a limit of 100, and
the build fails past either limit. `wrangler dev` is not evidence for redirect
behaviour (it skips excess rules with a warning where a deploy fails): probe
production.

`scripts/redirects.ts` **fails the build** rather than shipping a rule that
can't work: a relative path (silently never matches), a self-redirect, a
duplicated source, or a chain (`/a/`→`/b/`→`/c/`, which costs two hops and can
loop). The editor appends to this file automatically on rename, so an address
already out in the world can't be quietly broken — and it skips the entry when
the old address was never published, rather than accruing promises about URLs
nobody ever had.

### Recurring events

A repeating meeting is **one file** carrying an iCalendar recurrence rule.
Occurrences are **derived**, never stored:

```yaml
recurrence:
  rrule: FREQ=MONTHLY;BYDAY=3SA # 3rd Saturday
  exdate: ["2026-12-19"] # ...except this one
  rdate: ["2026-12-12"] # ...which moved here
```

`app/lib/recurrence.ts` is the single engine, shared by the build, the browser
and the `.ics` feeds. Consequences worth knowing:

- **The calendar can't go stale.** The browser expands the rules against the
  reader's own clock, so a site that hasn't been rebuilt in months still lists
  correct upcoming dates. A scheduled rebuild is a freshness optimization, not a
  correctness requirement.
- The build prerenders a bounded window (`PRERENDER_DAYS`, 90) of dated
  occurrence pages plus one page per series; dated URLs beyond the window render
  client-side from the rule in the SPA shell (see
  [Unknown paths](#unknown-paths-get-a-real-404)), so every
  `/event/<slug>/<date>/` link shows its event.
- `EXDATE`/`RDATE` express holiday skips and reschedules — several working
  groups genuinely need them.
- Unsupported rules **fail the build** rather than silently dropping meetings.
  Supported: `FREQ=WEEKLY|MONTHLY` with `INTERVAL`, `BYDAY` (incl. `3SA`,
  `-1SU`), `UNTIL`, `COUNT`.
- The engine is hand-written (so the browser doesn't download an RRULE library)
  and conformance-tested against the reference `rrule` package, with the feeds
  cross-checked against Mozilla's ICAL.js — see `tests/recurrence.spec.ts` and
  `tests/feeds.spec.ts`.

These files are the **source of truth**. The aggregate JSON the app imports is
a **generated, git-ignored build artifact** (`content/generated/`) — never
hand-edited, never committed, so two people adding content never conflict on a
shared file.

| Script                     | Command                 | What it does                                                                                                                                                                                                       |
| -------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `scripts/build-content.ts` | `bun run build:content` | Network-free. Renders Markdown → HTML, expands recurring events, and assembles `content/generated/*.json` (full + slim splits) plus `sitemap.xml`/`robots.txt` (all git-ignored). Runs before dev/typecheck/build. |
| `scripts/lint-content.ts`  | `bun run lint:content`  | Style checks from `content/config/style-rules.yaml` (San José accent, inclusive language, …). `--fix` applies suggestions. The in-browser editor runs the same rules on every save.                                |

#### Importing from WordPress

There is deliberately **no importer in this repo**. Importing is done from
WebPress (`scripts/import-wxr.ts`) against a WXR export file, and its output is
merged in — never landed by replacing `content/`.

The old REST importer (`scripts/fetch-wp-content.ts`, `bun run migrate`) was
removed: it began by `rm -rf`-ing `content/{pages,posts,events}`, which destroys
everything WordPress does not know about — the hand-authored `recurrence:` rules,
the draft canaries, `pages/home.md`, and any future translation files. It also
re-introduced the `wptexturize`d typography the WXR import exists to remove. It
is in git history if it is ever wanted back; do not resurrect it without
replacing the wholesale delete with a merge.

### Calendar views

`/calendar` offers **List**, **Week** and **Month**. Week and Month are
**continuously vertically scrolling** — periods stack in order and you scroll
through them, so there is no prev/next paging to hunt through (which also suits
a phone). Month is a real `<table>` grid so screen readers get row/column
semantics. The active view lives in the URL (`?view=week`) so it can be shared,
and the facet filters and search apply to every view. `/calendar/category/wg-housing/`
narrows to one category (shown as a removable chip, with that category's feed
in the subscribe box); it's where the old WordPress category listings land. See
`app/components/CalendarViews.tsx`.

**Where the calendar opens, and how far back it goes.** The grids carry a
`CALENDAR_LOOKBACK_DAYS` window of the recent past, so a member can scroll back
to a meeting they missed and the current week isn't full of empty leading days.
That past is **not** in the prerendered HTML: `events-upcoming.json` is today
forward and `events-past.json` ships separately, folded in only once the page
hydrates. A reader without JavaScript therefore lands on today, which is the
page's whole job. When the past is prepended, `useAnchorToday` scrolls by
exactly the height that was inserted, so today doesn't move on screen.

The **List** view is the exception: it stays today forward even hydrated. It
opens at the top and has no today marker to anchor to, so history there is just
scrolling between the reader and anything they can still attend.

Both grids step by **calendar day** (`new Date(y, m, d + n)`), never by adding
86,400,000 ms — on a daylight-saving boundary local midnight + 24 h is 23:00 on
the _same_ date, which repeats a day and drops the next one. `tests/calendar-grid.spec.ts`
pins the invariant in Pacific time.

### Times, and whose clock they're in

Event frontmatter stores **Pacific wall-clock** strings with no offset — the
chapter meets in San Jose, and that's the time it means. Two rules follow:

- **"Today" is today in Los Angeles**, never UTC and never the reader's. It is
  computed in one place, `app/lib/today.ts`, with `Intl` and an explicit
  `timeZone` so daylight saving is never our arithmetic. Getting this wrong
  cost the calendar a whole day every evening after 5pm Pacific.
- **Displayed times say which zone they are**, and the label is the control.
  `app/lib/format.ts` resolves each stored string to a real instant as Pacific
  and formats it in an explicit zone; `TimeZonePicker` renders that zone's short
  name (`PDT`, `EST`, …) as a button opening a menu — chapter time, this
  device's zone, or any zone by search. The choice lives in `localStorage` and
  is applied after hydration, so the prerendered HTML stays Pacific for
  everyone who hasn't chosen.

Because the list and grids group by the **chapter's** calendar day, a reader far
enough east can see a late meeting as an early-morning time under the previous
day's heading. `DayShift` marks those with a superscript `+1`.

### Calendar subscription feeds

`build-content.ts` also prerenders static iCalendar feeds (`scripts/ics.ts`), so
members can subscribe in Apple Calendar / Google Calendar / Outlook — parity with
the WordPress site's "Subscribe to calendar", including its per-category
filtering:

| Feed                                                                      | Contents                                   |
| ------------------------------------------------------------------------- | ------------------------------------------ |
| `/calendar/all.ics`                                                       | Every event                                |
| `/calendar/{working-groups,committees,social,newbie-friendly,online}.ics` | One per on-site filter button              |
| `/calendar/category/<slug>.ics`                                           | One per event category (e.g. `wg-housing`) |
| `/calendar/event/<slug>.ics`                                              | One per event page ("Add to calendar")     |

Facet feeds and the calendar UI share one definition (`app/lib/eventFacets.ts`),
so a subscribed feed always matches what the equivalent filter shows.
**Recurring series are emitted as a single `VEVENT` with an `RRULE`**, so
subscriptions keep generating occurrences indefinitely rather than running out at
the build's horizon. Times carry `TZID=America/Los_Angeles` with a `VTIMEZONE`
block. Cloudflare serves `.ics` as `text/calendar` with no config needed.

Data delivery is split for performance:

- **`app/lib/data.ts`** — slim indexes (post metadata + upcoming events) for the
  home, blog, and calendar pages.
- **`app/lib/content.ts`** — full page/post HTML, imported **only** by the
  single-article route so index pages stay light.

### Future dynamic content

If something ever needs to be truly live (e.g. frequently-changing events), the
plan is a Cloudflare Worker + D1 behind the same `data.ts` shape — not a return
to WordPress. The UI is written against the data interfaces, not the source.

## Routes

| Path        | Route                 | Notes                                                             |
| ----------- | --------------------- | ----------------------------------------------------------------- |
| `/`         | `routes/home.tsx`     | Landing: hero, upcoming events, working groups, dispatches        |
| `/calendar` | `routes/calendar.tsx` | Client-side filter + search over upcoming events                  |
| `/blog`     | `routes/blog.tsx`     | Dispatch index                                                    |
| `*`         | `routes/content.tsx`  | Every migrated WP page + post, matched by pathname; 404 otherwise |

All paths are enumerated in `react-router.config.ts` and prerendered to static
HTML at build.

## Getting started

This is a **Bun workspace with two packages**, one per deployed Worker:

| Package         | Directory | Worker  | What it is                                |
| --------------- | --------- | ------- | ----------------------------------------- |
| `svdsa`         | `.`       | `svdsa` | The static site (this README)             |
| `@svdsa/editor` | `editor/` | `edit`  | The in-browser editor for chapter editors |

They are split so the site never carries the editor's dependencies — Milkdown
and Monaco are ~4 MB that belong to the editor Worker alone. It also means each
Worker's Workers Builds connection is a plain root-directory setting.

```sh
bun install          # one lockfile, installs both packages
bun run dev          # dev server at http://localhost:9999
bun run build        # assemble content + prerender all pages + build check
bun run preview      # serve the build as Cloudflare does, at http://localhost:9997
bun run editor:dev   # the editor SPA at http://localhost:9998
```

Other scripts: `bun run typecheck`, `bun run fmt`, `bun run test`.

`bun run test` drives real browsers, so it waits for its share of the machine
before starting — 3 workers by default (`PW_WORKERS` to override), claimed from
a machine-wide budget shared with every other project. This is not politeness:
under load an ordinary wait becomes a timeout, and a timeout reads exactly like
a regression. Measured 2026-08-11 — 14 specs failed with two concurrent runs and
every one passed when run alone. See `tests/compute-budget.ts`; it degrades to
running unthrottled if the broker isn't installed, so CI and fresh clones are
unaffected.

Append `?light` to any URL — dev, production or a branch preview — to force the
light palette regardless of the OS setting. Reviewing a design from a dark-mode
machine is the case it exists for, so it ships rather than being dev-only.

## Images

Raster images that are part of the site's design (not content) live in
`app/images/` and are shown with `<Picture>`. Importing one with `?picture`
makes the build convert it with
[vite-imagetools](https://github.com/JonasKruckenberg/imagetools) and sharp:
AVIF, WebP, and a fallback, at widths up to 2560 px (never wider than the
source), with hashed names in `/assets/`, and `width` and `height` set so the
page doesn't shift as it loads. Directives before `picture` override the
preset: the header logo is `brand-mark.png?w=34;68;102&picture`, its size at
1×, 2× and 3×. The preset is in `vite.config.ts`.

`bun run build` fails if a page has an `<img>` without `width` and `height`, or
a raster image that isn't a `<Picture>` (one in `public/`, say). SVGs can be
plain `<img>`s with `width` and `height`.

**Content images are exempt.** Images in pages, posts and events (the migrated
WordPress media in `public/media/`, and whatever members add through the
editor) and the home page's photo strip render inside elements marked
`data-content-images`, which the check skips: the build doesn't optimise
content, and a member's edit shouldn't fail the build. See TODO.md.

## Forms & external services

The chapter's interactive bits are already external embeds/links, so the static
site needs no backend for them: **Action Network** (newsletter), **Zeffy** (local
dues / donations), **national DSA** (join), and a **Google Form** (contact).
These are configured in `app/lib/site.ts`.

## Deployment — Cloudflare Workers Static Assets

The site deploys as a Worker with static assets (`wrangler.jsonc`): Cloudflare
serves the prerendered `build/client` from its edge. The Worker's script
(`worker/index.ts`) runs only for `/api/*` (`run_worker_first`); today that is
just the Instagram feed. Every page and asset is served without running it.

- **Free tier:** static-asset requests are free and unmetered. The script runs
  for the home page's Instagram feed (one request per view and per 2 minutes a
  page stays open, plus 8 pictures a browser then keeps for a day) and a cron
  every 5 minutes. The free plan covers 100,000 Worker requests a day.
- **Custom domain:** fully supported on the free plan — add the domain to the
  Worker once DSA's domain is on Cloudflare DNS.

### Local

```sh
bun run build        # -> build/client, then scripts/check-build.ts
bunx wrangler deploy --dry-run   # validate config
bun run preview      # serve build/client with wrangler dev, on port 9997
```

`bun run preview` applies `wrangler.jsonc` and `public/_headers` as Cloudflare
does. The `hosting` Playwright project (`tests/hosting.spec.ts`) builds the
site and runs against it: status codes, headers, redirects, and what an unknown
path renders. The other specs run against the dev server, which can't show any
of that. If the port fails with "Address already in use" on Windows, Hyper-V
may have reserved it (`netsh int ipv4 show excludedportrange protocol=tcp`).

### Unknown paths get a real 404

`not_found_handling: "404-page"` answers every path that isn't a file with
`build/client/404.html` and a 404 status. That file is React Router's SPA shell
(`__spa-fallback.html`, renamed in `react-router.config.ts`), not a prerendered
not-found page, because some real URLs have no static page: event dates past
the prerendered window. With JS, the shell renders the route that matches the
URL, so those show their event and anything else shows the not-found page.
Without JS, the shell shows the not-found message (`HydrateFallback` in
`app/root.tsx`).

A prerendered page can't stand in for the shell: hydrating it at another URL
renders the page it was built for. The old `single-page-application` setting
served `index.html` for every unknown path, so they all showed the home page,
with a 200. `scripts/check-build.ts` fails the build if `404.html` isn't the
shell.

`wrangler.jsonc` keeps the default `html_handling` (`auto-trailing-slash`): the
WordPress URLs this site preserves end in a slash, so `/join` redirects to
`/join/`.

### Headers

`public/_headers` sets security headers on every page. Workers static assets
reads it from the build and doesn't serve it. Don't add a year-long
`immutable` cache for `/assets/`: a `_headers` rule also applies to the 404
for a missing file there, which a page can hit just after a deploy, and the
browser would keep that 404. The default (`max-age=0, must-revalidate` with an
ETag) costs one 304 per asset per visit instead. The
`Content-Security-Policy` has no `script-src`: React Router writes inline
scripts into each page, and migrated content embeds third-party scripts.

### Instagram feed

The home page shows the chapter's 8 latest Instagram posts, as the WordPress
site's Smash Balloon plugin did. The site Worker keeps its own copy of the
posts and their pictures, so visitors' browsers never contact Instagram and a
picture can't break when Instagram's signed URL for it expires. Nothing is
copied into the repo or the build.

- The Worker gets the posts from Meta's
  [Instagram API with Instagram Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login)
  and stores them in the `SOCIAL` KV namespace: the list in `instagram:feed`,
  each picture in `instagram:image:<id>`. `GET /api/instagram` and
  `GET /api/instagram/image/<id>` serve them.
- Instagram has no notification for a new post, so the Worker checks: every 5
  minutes by cron, and in the background when someone loads the feed and the
  last check is over 2 minutes old. It writes to KV only when something changed.
- An open page asks again every 2 minutes while it's visible, so a new post
  appears without a reload.
- A post deleted on Instagram leaves the page after the next check, and its
  picture is deleted from KV.
- Auth is one long-lived token for the chapter's account, in KV under
  `instagram:token`. It lasts 60 days; the cron renews it weekly and writes the
  new one back, so it never lapses while the cron runs.
- Until a token is there, `/api/instagram` answers 503 with the reason, and the
  home page says the posts didn't load and links to the profile.
- The section shows while `content/config/socials.yaml` lists Instagram; its
  heading is a home-page slot.

Putting a token in (needed once, or again if the cron stops for 60 days or the
chapter's password changes): make one for the account in the Meta app's
Instagram API setup, save it to a file, then

```sh
bunx wrangler kv key put instagram:token --binding SOCIAL --remote --path <file>
```

and delete the file. The next request fetches the feed.

The code: `worker/social/instagram.ts` (API, token renewal) behind
`SocialFeedSource` (`worker/social/types.ts`), `worker/social/refresh.ts`
(keeping our copy), `worker/index.ts` (endpoints, cron, KV), and
`app/components/InstagramFeed.tsx`.

### First-time setup (Cloudflare dashboard — needs the repo on a Git host)

Deploys and **per-branch preview URLs** use **Workers Builds** (the Pages-style
Git integration for Workers):

1. Push this repo to GitHub/GitLab.
2. Cloudflare dashboard → Workers & Pages → Create → **Import a repository**;
   pick this repo.
3. Build command `bun run build`; deploy command `npx wrangler deploy`
   (auto-detected from `wrangler.jsonc`). Production branch `red`.
4. (Optional) set a `SITE_URL` build variable so `sitemap.xml`/`robots.txt`
   use the deployed origin instead of the default production domain.
5. Push to `red` → production; open a PR / push a branch → a preview URL.

`.github/workflows/ci.yml` runs format/typecheck/test/build on every push and
PR. Workers Builds does the site's deploying, so no Cloudflare secrets are
needed for that.

### The editor Worker

The editor is a **second Worker** (`edit`) built from a **separate workspace
package**, `editor/` — see [editor/README.md](editor/README.md). It deploys via
its own Workers Builds connection using the standard monorepo setup:

| Setting                 | Value                          |
| ----------------------- | ------------------------------ |
| Root directory          | `editor`                       |
| Build command           | `bun install && bun run build` |
| Deploy command          | `bunx wrangler deploy`         |
| Production branch       | `red`                          |
| Non-production branches | **off**                        |

No custom flags and no `CLOUDFLARE_API_TOKEN` anywhere — `ci.yml` runs checks
only. `bun run editor:deploy` still works locally.

**There is exactly one editor deployment, on purpose**, which is why
non-production branch builds are off. The editor is a tool, not a per-branch
artifact: one instance edits any base branch (`?base=`), and the preview links
it hands out point at the _site's_ per-branch previews. Per-branch editor copies
would only create versions to reason about.

> The default/production branch is **`red`** (chapter theming), not `main`/`master`.
