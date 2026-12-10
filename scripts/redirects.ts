/**
 * Turn the chapter's redirect list into Cloudflare's `_redirects` format.
 *
 * "Old URLs keep working" is a founding premise of the rebuild, so the checks
 * here fail the BUILD rather than shipping a broken promise. A rule that
 * silently never matches is worse than no rule at all: it looks like it worked.
 *
 * Cloudflare's static-asset router reads `_redirects` from the deployed output
 * and answers a real 301 at the edge — no JS, no meta-refresh, no 200-then-hop.
 * Verified against `wrangler dev`, not assumed.
 */

export interface RedirectRule {
  from?: string;
  to?: string;
  /** Optional note, for whoever reads this in a year. */
  why?: string;
}

export class BadRedirect extends Error {}

type Rule = Required<Pick<RedirectRule, "from" | "to">>;

/** The Events Calendar's archive views, each answered at /events/<view>/… */
const TEC_VIEWS = [
  "list",
  "month",
  "week",
  "day",
  "today",
  "photo",
  "map",
  "summary",
  "page",
  "feed",
];

/** `base`, `base/`, and everything under it. */
const under = (base: string, to: string): Rule[] => [
  { from: base, to },
  { from: `${base}/`, to },
  { from: `${base}/*`, to },
];

/**
 * 301s for every URL The Events Calendar answered under /events.
 *
 * Every working-group and committee page links its "Upcoming Events" to
 * `/events/category/sv-dsa/<slug>/list/`, and WordPress also answered `/month/`,
 * `/week/`, feeds and paging under the same prefix. Each category lands on its
 * own calendar page; everything else under /events lands on /calendar.
 * Categories come from the `wp:` field in event-categories.yaml, so a category
 * added there brings its old URLs along.
 *
 * No two rules may match the same URL (renderRedirects enforces it). A
 * catch-all `/events/*` below the category rules worked in `wrangler dev` but
 * not in production, where it won over every more specific rule regardless of
 * file order — so the archive is spelled out view by view, and a category
 * that is another's parent (`sv-dsa`) gets its views rather than a splat.
 */
export function eventsCalendarRedirects(
  categories: { label: string; wp?: string }[],
  slugOf: (label: string) => string,
): Rule[] {
  const archive: Rule[] = [
    { from: "/events", to: "/calendar" },
    { from: "/events/", to: "/calendar" },
    ...TEC_VIEWS.flatMap((v) => under(`/events/${v}`, "/calendar")),
  ];
  const wps = categories.flatMap((c) => (c.wp ? [c.wp] : []));
  const isParent = (wp: string) => wps.some((o) => o.startsWith(`${wp}/`));
  const perCategory = categories
    .filter((c) => c.wp)
    .flatMap((c) => {
      const base = `/events/category/${c.wp}`;
      const to = `/calendar/category/${slugOf(c.label)}/`;
      if (!isParent(c.wp!)) return under(base, to);
      return [
        { from: base, to },
        { from: `${base}/`, to },
        ...TEC_VIEWS.flatMap((v) => under(`${base}/${v}`, to)),
      ];
    });
  return [...archive, ...perCategory];
}

export function renderRedirects(rules: RedirectRule[]): string {
  const froms = new Set<string>();
  const lines: string[] = [];

  for (const r of rules) {
    const from = (r.from ?? "").trim();
    const to = (r.to ?? "").trim();
    if (!from.startsWith("/") || !to.startsWith("/"))
      throw new BadRedirect(
        `from/to must be site-absolute paths — got ` +
          `${from || "(empty)"} → ${to || "(empty)"}`,
      );
    if (from === to) throw new BadRedirect(`${from} redirects to itself`);
    if (froms.has(from))
      throw new BadRedirect(`${from} is redirected more than once`);
    froms.add(from);
    if (r.why) lines.push(`# ${r.why}`);
    lines.push(`${from} ${to} 301`);
  }

  // Overlapping rules that disagree. Cloudflare's docs say first match wins,
  // and wrangler dev agrees, but production let `/events/*` beat every more
  // specific rule under it whatever the order. Two rules that can match the
  // same URL must therefore send it to the same place.
  const target = new Map(
    rules.map((r) => [(r.from ?? "").trim(), (r.to ?? "").trim()]),
  );
  for (const [splat, splatTo] of target) {
    if (!splat.endsWith("/*")) continue;
    const prefix = splat.slice(0, -1);
    for (const [from, to] of target)
      if (from !== splat && from.startsWith(prefix) && to !== splatTo)
        throw new BadRedirect(
          `${from} → ${to} overlaps ${splat} → ${splatTo}, and production ` +
            `doesn't honour rule order — make them disjoint`,
        );
  }

  // A target that is itself a redirect source costs readers two hops and can
  // loop. Checked after collecting every source, so order in the file is
  // irrelevant.
  for (const r of rules) {
    const to = (r.to ?? "").trim();
    if (froms.has(to))
      throw new BadRedirect(
        `${r.from} → ${to}, but ${to} is itself redirected — ` +
          `point it at the final address`,
      );
  }

  return lines.length
    ? `# Generated from content/config/redirects.yaml and event-categories.yaml — do not edit.\n${lines.join("\n")}\n`
    : "";
}
