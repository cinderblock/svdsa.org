import { cleanHtml } from "~/lib/html";

/**
 * Renders migrated WordPress HTML, cleaned (relative links, no title= attrs).
 *
 * `data-content-images`: its images come from content/, not app/, so they
 * aren't <Picture>s and may lack width and height. scripts/check-build.ts
 * exempts them.
 */
export function Prose({ html }: { html: string }) {
  return (
    <div
      className="prose"
      data-content-images
      dangerouslySetInnerHTML={{ __html: cleanHtml(html) }}
    />
  );
}
