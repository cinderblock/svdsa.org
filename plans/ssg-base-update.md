# Bring svdsa.org up to date with ssg-base

## Goal

Adopt what fits from ssg-base master `c1faa1f` (template modernisation, image
optimisation, Workers static assets hosting), adapting or skipping what clashes
with this site's own setup. Requested by Cameron on 2026-12-10.

## Environment

- Worktree `C:\Users\camer\.t3\worktrees\svdsa.org\ssg-base-update-0380fb0dd3d82601`,
  branch `ssg-base-update`, from local `red` (`e4d7ce0`, one commit ahead of
  `origin/red`).
- Template: `C:\Users\camer\git\Personal Projects\ssg-base` (read only). Its
  `plans/template-modernization.md`, `plans/image-optimisation.md` and
  `plans/workers-static-assets.md` explain each change.
- Repo is **public** (`gh repo view`): nothing business-related goes in.
- Heavy local work runs through `~/.srm/bin/srmctl run --low`. Typecheck and
  build also run on sentinel with `rbuild` (allowed: public repo).

## Is it built from ssg-base?

Yes: `ce79a79 Scaffold svdsa.org from ssg-base` copied the template (React
Router + Vite + Bun, prerendered static).

## How it deploys today

- **Already on Workers static assets**, not Pages: `wrangler.jsonc` is an
  assets-only Worker named `site`, deployed by **Workers Builds** from git
  (production branch `red`, per-branch preview URLs), on the SVDSA **test**
  account (`account_id` pinned in `wrangler.jsonc`). The editor is a second
  Worker, `edit`, from `editor/`.
- Not in the ops repo: `ops/cloudflare/config/projects/*.yaml` has no svdsa
  project. The only svdsa entry in ops is the `svdsa-edit` Access app (marked
  external) in `cloudflare/config/isozilla/isozilla.com.yaml`.
- So there is **no cutover**: no ops diff and no dashboard steps. The
  `wrangler.jsonc` and `_headers` changes take effect on the next Workers
  Builds deploy of `red`, like any other commit. The build command stays
  `bun run build`, and the deploy command `npx wrangler deploy`.

## Decisions (adopt / adapt / skip)

### Template modernisation

- **Real 404 — adapted.** The template prerenders its `"*"` route to
  `404.html`. Here that can't work: some real URLs have no static page (event
  dates past the 90-day prerender window), and a prerendered page hydrated at
  another URL renders the page it was built for (see Findings). Instead
  `404.html` is React Router's SPA shell (`__spa-fallback.html`, renamed in
  `react-router.config.ts` `buildEnd`), served by `not_found_handling:
  "404-page"`. With JS the shell renders the matching route (the event, or the
  not-found page); without JS a root `HydrateFallback` shows the not-found
  message in `<noscript>`. Beyond-window event dates now answer 404 while
  showing their event with JS; that's honest (no static page) and better than
  the home page with a 200.
- **`scripts/check-build.ts` — adapted.** Checks that `404.html` is the SPA
  shell (`"isSpaMode":true`) with the no-JS message, that no
  `__spa-fallback.html` is left, and that `index.html` isn't the shell, in
  place of the template's `"routes/404":` marker. Image checks as the template,
  plus the content exemption below.
- **CI checks only — already so; adopted the rest.** `ci.yml` already deployed
  nothing. Took `actions/checkout@v7`, the Playwright report artifact on
  failure (`upload-artifact@v7`), and the `hosting` project. Kept running on
  every push (public repo, free runners; branches get previews). Kept
  `nightly-rebuild.yml` (svdsa's own), bumped to `checkout@v7`.
- **oxfmt — already adopted**; updated to 0.82, no reformatting needed.
- **Dependencies — adopted, except js-yaml.** Everything to latest in both
  workspaces (react-router 8.5, React 19.3, Vite 8.4, TypeScript 7, Playwright
  1.65, wrangler 4.172, Milkdown 7.25, Monaco 0.58). **js-yaml held at 4.3.3**:
  v5 is a rewrite (named exports only, YAML 1.2 core schema by default, new
  dumper), so it changes how content/config parses and what the editor writes
  back. Logged in TODO.md.
- **`.gitattributes` `* text=auto eol=lf` — adopted.** Nothing needed
  renormalising.
- **Icons / `site.ts` / `pageMeta()` — skipped.** Not in this update's scope
  (the site has its own icons and meta per route).
- **`resolve.tsconfigPaths` — adopted** in place of the hand-written `~` alias.
  Kept the site's server settings (port 9999, `strictPort`, `allowedHosts`).

### Image optimisation

- **vite-imagetools `?picture`, `<Picture>`, `app/images.d.ts` — adopted** as
  in the template.
- **Header logo → `<Picture>` — needed by the check.** It was
  `/favicon-192.png` shown at 34 px. Now `app/images/brand-mark.png` (a copy of
  it) imported as `?w=34;68;102&picture`, `sizes="34px"`, with the 34 px size in
  CSS. `public/favicon-192.png` stays for the `<link rel="icon">`.
- **Content images — exempt (adapted).** Images rendered by `<Prose>` (migrated
  WordPress media and anything members add) and the home photo strip
  (`content/config/photos.yaml`, empty today) sit inside `data-content-images`
  elements, which the check skips. They can't be `?picture` imports, and a
  member's edit mustn't fail the build. Optimising them properly needs an image
  step in `build-content.ts`: logged in TODO.md.
- `solidarity.svg` is an SVG with width and height: passes as is.

### Workers static assets

- **`wrangler.jsonc` — adapted.**
  - `not_found_handling: "404-page"` (was `single-page-application`): see 404.
  - `html_handling` left at the default `auto-trailing-slash`, **not** the
    template's `drop-trailing-slash`: the site keeps the WordPress URLs, which
    end in `/` (`/join/`, `/event/<slug>/`, posts at `/YYYY/MM/DD/slug/`).
  - `workers_dev: true` (template: `false`): production is on workers.dev until
    the chapter's domain exists. Written out, with `preview_urls: true`, so
    turning workers.dev off later can't silently take the previews the editor
    links to.
  - `previews: {}` adopted (needed by `wrangler preview`; harmless otherwise).
  - `dev` on `0.0.0.0:9997` (template: 4173), next to the site's 9999 / 9998.
  - `compatibility_date` 2026-12-09, as the template.
  - Kept `name: "site"` and the pinned `account_id`.
- **`public/_headers` — adapted.** Added CSP (`frame-ancestors 'self'`,
  `base-uri 'none'`, `object-src 'none'`), HSTS (no `includeSubDomains`), and
  `Permissions-Policy`. Kept `X-Frame-Options: SAMEORIGIN` (the template's
  `frame-ancestors 'none'` is stricter than what the site had).
  `Cross-Origin-Opener-Policy: same-origin-allow-popups` instead of
  `same-origin`: the Zeffy and Action Network embeds may open payment or
  sign-in windows that need their opener. No `script-src`: inline React Router
  scripts, and content embeds third-party scripts.
  The year-long `immutable` cache for `/assets/*` was adopted, then dropped
  with ssg-base `18c40d7`: a `_headers` rule also covers the 404 for a missing
  asset, which a page can hit just after a deploy, and the browser would keep
  that 404. Assets now use the default (`max-age=0, must-revalidate`, ETag).
- **`bun run preview` = `wrangler dev` — adopted**; the old `cf:dev` script
  (the same thing) is gone, and the old `vite preview` one replaced.
- **`hosting` Playwright project — adopted and extended.** Besides the
  template's checks (headers, 404, asset revalidation, `.html` redirect,
  `_headers` not served), it checks the trailing-slash redirect and, in a
  browser, that an unknown path renders "Page not found" and a beyond-window
  event date renders its event. Its web server is `bun run build && bun run
  preview` (port 9997).
- **README Deployment — adapted.** Kept the site's Workers Builds and editor
  sections; added Local (`bun run preview`), Unknown paths, Headers and Images
  sections. No ops or custom-domain steps (none apply yet).

## Findings / gotchas

- **The live site answers every unknown path with the home page.** Under
  `not_found_handling: "single-page-application"`, Workers serves
  `index.html` (the prerendered home page), and React Router hydrates the
  routes it was built for. Measured with `wrangler dev` 4.172 and headless
  Chromium on the old build: `/this-page-does-not-exist`,
  `/event/comms-committee-meeting-recurring/2027-06-07/` and
  `/2027/01/01/draft-canary/` all returned 200 and rendered h1 "Building
  working-class power, for the many — not the few." after hydration, with no
  console errors. The specs that cover these paths run against the dev server,
  which serves the right route, so they never saw it. Fixed by the 404 change.
- wrangler 4.112 (the old pin) hung on every request under `wrangler dev` on
  noook (`curl` timed out); 4.172 serves fine.
- `/404` answers 200 (auto-trailing-slash serves `404.html` there) and renders
  the not-found page client-side; `/404.html` redirects to `/404`. Harmless.
- `content/config/redirects.yaml` is empty, so the build's `_redirects` is
  empty (`Parsed 0 valid redirect rules`). TODO.md said archive redirects were
  there; corrected.
- Baseline `bun run build` failed once with `Prerender: Request failed for
  /donate/: The operation was aborted due to timeout` while noook was at 96%
  CPU. Load, not code; passed at `--low`.
- Running `bun run test` inside `srmctl run` while `tests/compute-budget.ts`
  also claims slots would deadlock on a nested claim. Ran it as
  `srmctl run --slots 3 -- env SRM_HOME=<missing> SRM_ENDPOINT=127.0.0.1:1
  PW_WORKERS=3 bun run test ...`, so the outer lease is the only claim.
- The Playwright `hosting` web server rebuilds the whole site whenever it isn't
  already running locally (all web servers start regardless of `--project`).
  Start `bun run preview` on a fresh build first to skip that.

## Progress

- [x] Confirmed ssg-base origin and hosting.
- [x] `.gitattributes` (`8496c49`)
- [x] Dependencies to latest, except js-yaml (`0a84c98`); fmt, typecheck and
      build pass on that commit alone (sentinel).
- [x] Images (`<Picture>`, header logo) (`13bbea9`); the logo renders as a
      34 px AVIF (headless screenshot).
- [x] Real 404 (SPA shell), `check-build.ts`, `wrangler.jsonc`, `_headers`,
      hosting test, CI (`8130bd0`). Check verified against a page of bad
      cases (public raster, missing size, missing asset, content exemption
      only inside its element).
- [x] README, TODO.md, this plan.
- [x] Checks on the final tree: `fmt:check`, `typecheck` and `build` (sentinel
      and locally), `editor:build` (sentinel), `wrangler deploy --dry-run`,
      and Playwright chromium + hosting locally: 218/218 passed.
- [x] Merged into `red` on Cameron's "merge now" (fast-forward to `0eee8b3`,
      2026-12-10 1:46 PM PST (21:46Z)). CI passed; Workers Builds deployed.
      Probed production (`site.cameron-test-svdsa.workers.dev`, test account):
      `/` 200 with the CSP and other headers, unknown paths 404 with "Page not
      found", `/join` 307 → `/join/` 200, `/_headers` 404, logo served as AVIF.
- [ ] **Current:** drop the immutable `/assets/*` cache (ssg-base `18c40d7`)
      and take its revalidation test. Push to `red` waits on Cameron's OK.

## Open questions

1. Push the immutable-cache fix to `red` (deploys production)? Recommended:
   yes; until then, a 404 for an asset right after a deploy is cached for a
   year.

## Things not to do

- Don't touch Cloudflare, ops, ssg-base, or the live site.
- Don't push without asking (`red` deploys production).
- Don't merge any `theme/*` branch.
- Don't switch `html_handling` to `drop-trailing-slash`: it would redirect
  every preserved WordPress URL.
- Don't make 404.html a prerendered not-found page: beyond-window event dates
  would render it instead of their event.
