import type { MetaFunction } from "react-router";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { MonthView, WeekView } from "~/components/CalendarViews";
import { EventCard } from "~/components/EventCard";
import { expandEvents, upcomingEvents } from "~/lib/data";
import {
  categorySlug,
  FACETS,
  matchesFacet,
  type FacetKey,
} from "~/lib/eventFacets";
import { categoryIcon } from "~/lib/eventStyle";
import { dayNumber, monthOf, weekdayOf } from "~/lib/format";
import { TimeZonePicker } from "~/components/TimeZonePicker";
import { useNow } from "~/lib/useNow";
import { EVENT_CATEGORIES, SITE } from "~/lib/site";
import { CALENDAR_LOOKBACK_DAYS, chapterDay, shiftDay } from "~/lib/today";

export const meta: MetaFunction = ({ params }) => [
  {
    title: `${(params.slug && CATEGORY_BY_SLUG.get(params.slug)) ?? "Calendar"} · ${SITE.name}`,
  },
  {
    name: "description",
    content:
      "Upcoming Silicon Valley DSA meetings, actions, and social events.",
  },
  // Feed autodiscovery for calendar clients.
  {
    tagName: "link",
    rel: "alternate",
    type: "text/calendar",
    href: "/calendar/all.ics",
    title: `${SITE.name} events`,
  },
];

/** Absolute origin, available only after mount (keeps prerender/hydrate equal). */
function useOrigin(): string | null {
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => setOrigin(window.location.origin), []);
  return origin;
}

/** Category by its URL slug ("wg-housing" → "WG - Housing"). */
const CATEGORY_BY_SLUG = new Map(
  EVENT_CATEGORIES.map((c) => [categorySlug(c.label), c.label]),
);

type ViewKey = "list" | "week" | "month";
const VIEWS: { key: ViewKey; label: string }[] = [
  { key: "list", label: "List" },
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
];

export default function Calendar() {
  const [filter, setFilter] = useState<FacetKey>("all");
  const [q, setQ] = useState("");
  const now = useNow();
  const origin = useOrigin();

  // The view lives in the URL so a member can share "the month view".
  const [params, setParams] = useSearchParams();
  const raw = params.get("view");
  const view: ViewKey = raw === "week" || raw === "month" ? raw : "list";
  const setView = (next: ViewKey) => {
    const p = new URLSearchParams(params);
    if (next === "list") p.delete("view");
    else p.set("view", next);
    setParams(p, { replace: true, preventScrollReset: true });
  };

  // One category, from the PATH: /calendar/category/<slug>/. This is where
  // the old WordPress category listings (/events/category/sv-dsa/labor/list/,
  // linked from every group's page) 301 to. A path rather than ?category=,
  // because Cloudflare's production redirects drop a query string written
  // into the destination (wrangler dev keeps it, so only production showed
  // it) — and a path can be prerendered, so a reader without JS gets the
  // filtered list too.
  const { slug: categoryParam } = useParams();
  const category = categoryParam
    ? (CATEGORY_BY_SLUG.get(categoryParam) ?? null)
    : null;
  const navigate = useNavigate();
  const clearCategory = () =>
    navigate(
      { pathname: "/calendar", search: params.size ? `?${params}` : "" },
      { preventScrollReset: true },
    );

  // Recompute the whole list from the recurrence rules against the *client's*
  // clock: drops past events, and extends recurring series a year out — so the
  // calendar is right even if the site hasn't been rebuilt in months. Before
  // hydration (now === null) we show the build snapshot.
  const upcoming = useMemo(
    () =>
      // Past events are NOT evicted: the calendar is a record of what the
      // chapter does, and a meeting that happened this morning is still the
      // most useful thing on the page for someone checking what they missed.
      // Expansion starts well before today so the list has history to show.
      now
        ? expandEvents(shiftDay(chapterDay(now), -CALENDAR_LOOKBACK_DAYS))
        : upcomingEvents,
    [now],
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return upcoming.filter(
      (e) =>
        matchesFacet(e, filter) &&
        (!category || e.categories.includes(category)) &&
        (!needle || e.title.toLowerCase().includes(needle)),
    );
  }, [upcoming, filter, category, q]);

  // Subscription feed for whatever filter is active (search isn't part of it).
  const facet = FACETS.find((f) => f.key === filter) ?? FACETS[0];
  // A category is narrower than a facet, so its feed wins. build-content emits
  // one for every category in the vocabulary, so this link can't 404.
  const feedPath = category
    ? `/calendar/category/${categorySlug(category)}.ics`
    : `/calendar/${facet.slug}.ics`;
  const feedHttps = origin ? `${origin}${feedPath}` : null;
  const feedWebcal = feedHttps
    ? feedHttps.replace(/^https?:/, "webcal:")
    : null;

  // The chapter's today — not the reader's, not UTC's.
  const todayDay = now ? chapterDay(now) : chapterDay();

  // Group the agenda by DAY so the date appears once, however many events it
  // holds — three events on Aug 1 read as one dated block, not three "Aug 1"s.
  //
  // The LIST is today forward, unlike the grids. It's an agenda: it opens at
  // the top, so a month of history there is a month of scrolling before the
  // reader reaches anything they can still attend. A grid can carry the past
  // because it scrolls in a direction and holds today in view while it grows;
  // a list can't. This also means the default view doesn't move on hydration.
  const byDay = useMemo(() => {
    const map = new Map<string, typeof shown>();
    for (const e of shown) {
      const key = e.start.slice(0, 10);
      if (key < todayDay) continue;
      (map.get(key) ?? map.set(key, []).get(key)!).push(e);
    }
    return [...map.entries()];
  }, [shown, todayDay]);
  /**
   * Where the grids BEGIN.
   *
   * Without JS (`now === null`, the prerendered snapshot) this is TODAY, so the
   * page opens on the current week exactly as it always has — no scrolling
   * required to see what's next, which is the whole job of the page.
   *
   * Once hydrated, it moves back by the lookback, prepending the recent past so
   * it can be scrolled into. CalendarViews holds today still on screen while
   * that content is inserted above it, so the view doesn't jump.
   */
  const firstDay = now ? shiftDay(todayDay, -CALENDAR_LOOKBACK_DAYS) : todayDay;

  return (
    <main id="main">
      <div className="container page-head">
        <h1>Calendar</h1>
        <p className="muted">
          {upcoming.filter((e) => e.start.slice(0, 10) >= todayDay).length}{" "}
          upcoming events. All times{" "}
          {/* Was the flat words "Pacific" — true, but useless to anyone who
              wanted them in their own clock. Now it says which Pacific (PST or
              PDT, it changes) and lets them switch. */}
          <TimeZonePicker at={`${todayDay} 12:00:00`} />.
        </p>
      </div>

      <div className="container" style={{ paddingBottom: "3rem" }}>
        <div className="viewtabs" role="group" aria-label="Calendar view">
          {VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              aria-pressed={view === v.key}
              onClick={() => setView(v.key)}
            >
              {v.label}
            </button>
          ))}
        </div>

        <div className="filters">
          {FACETS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
          {category && (
            <button
              type="button"
              aria-pressed="true"
              aria-label={`Showing only ${category}. Show all categories`}
              onClick={clearCategory}
            >
              {categoryIcon(category) && (
                <span aria-hidden="true">{categoryIcon(category)} </span>
              )}
              {category} <span aria-hidden="true">✕</span>
            </button>
          )}
        </div>
        {categoryParam && !category && (
          <p className="muted">
            There is no event category “{categoryParam}”, so this shows every
            category.
          </p>
        )}

        <input
          type="search"
          placeholder="Search events…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search events"
          style={{
            width: "100%",
            maxWidth: "24rem",
            padding: "0.6rem 0.9rem",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            background: "var(--surface)",
            color: "var(--text)",
            marginBottom: "1.5rem",
            font: "inherit",
          }}
        />

        <div className="subscribe">
          <div>
            <strong>Subscribe to this calendar</strong>
            <p className="muted">
              {category
                ? `Only “${category}”`
                : facet.key === "all"
                  ? "All chapter events"
                  : `Only “${facet.label}”`}{" "}
              — updates automatically in your calendar app. Repeating meetings
              subscribe as real recurring events.
            </p>
          </div>
          <div className="subscribe__links">
            {/* Progressive enhancement: server-renders as a plain .ics link
                (which most OSes hand to the calendar app), then upgrades to
                webcal:// after mount so it subscribes instead of downloading.
                Never depends on JS to exist. */}
            <a className="btn btn-primary" href={feedWebcal ?? feedPath}>
              Subscribe
            </a>
            {feedHttps && (
              <a
                href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(feedHttps)}`}
                target="_blank"
                rel="noreferrer"
              >
                Google Calendar
              </a>
            )}
            <a href={feedPath} download>
              Download .ics
            </a>
          </div>
        </div>

        {/* The list drops the past, so it can be empty while the grids aren't
            — a filter matching only last month's events, say. */}
        {(view === "list" ? byDay.length === 0 : shown.length === 0) && (
          <p className="muted">No events match that filter.</p>
        )}

        {view === "week" && shown.length > 0 && (
          <WeekView
            events={shown}
            from={firstDay}
            weeks={22}
            today={todayDay}
          />
        )}
        {view === "month" && shown.length > 0 && (
          <MonthView
            events={shown}
            from={firstDay}
            months={8}
            today={todayDay}
          />
        )}

        {view === "list" && (
          <ol className="agenda">
            {byDay.map(([day, list]) => (
              <li key={day} className="agenda__day">
                {/* One heading per DAY — the date isn't repeated for each of
                    that day's events, and same-day events read as a set. */}
                <h2 className="agenda__date">
                  <span className="agenda__dow">{weekdayOf(day)}</span>
                  <span className="agenda__num">{dayNumber(day)}</span>
                  <span className="agenda__mon">{monthOf(day)}</span>
                </h2>
                <div className="agenda__events">
                  {list.map((e) => (
                    <EventCard key={e.id} e={e} />
                  ))}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </main>
  );
}
