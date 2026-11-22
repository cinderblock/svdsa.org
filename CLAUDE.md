# Agent notes for svdsa.org

Read [README.md](README.md) and [TODO.md](TODO.md) first. These are the rules
that aren't obvious from the code.

## Deploying

- **Never hand-deploy.** No `wrangler deploy`, no `bun run editor:deploy`.
  Workers Builds deploys both Workers from git, so the live commit is always on
  record. If deploys are broken, fix the Workers Builds setup and say exactly
  which dashboard step only Cameron can do (a build token is a dashboard
  action). Don't swap in a GitHub Actions deploy either: Workers Builds is what
  makes the per-branch preview URLs the editor links to.
- Pushing branches is fine. Deploying by hand is what isn't.

## The Cloudflare account is temporary

Everything runs on the SVDSA **test** account until the chapter approves the
move to its own account. The account ID, `*.workers.dev` hostnames, Access
team domain, AUD tag and policy ID will all change then. Keep them in config
(`wrangler.jsonc`, `editor/wrangler.jsonc`, `bun run setup:editor`); never
hardcode them in source or copy them somewhere new, and any doc that quotes one
should say it belongs to the test account.

## Design branches

The `theme/*` branches are design proposals for the chapter to choose from,
compared through their preview URLs. Never plan, schedule or perform a merge of
one into `red`. If the chapter picks one, Cameron decides how it lands.

The rebuild offers three separable things: a new core (static React, no
WordPress), a new site design, and a tech simplification. Keep them separable
when planning or explaining. The design is the part the chapter chooses, and
`theme/faithful` exists so it can take the new stack without a redesign.

## Photos

Member and action photos are the chapter's to clear (consent and safety, for
example at ICE actions). Never auto-scrape people's photos into the repo.
