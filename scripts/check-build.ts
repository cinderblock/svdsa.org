/// <reference types="bun" />
// Checks the static build before it deploys. Runs after `react-router build`
// (in `bun run build`) and fails it if:
//
// - build/client/404.html is missing or isn't the SPA shell. Workers static
//   assets serves it with a 404 status for any path that isn't a file
//   ("not_found_handling" in wrangler.jsonc); see react-router.config.ts for
//   why it's the shell and not a prerendered not-found page.
// - A page has an <img> without width and height (the page shifts as it
//   loads), or a raster image that didn't go through the build's optimiser:
//   every raster image must be a <Picture> of an image imported with
//   `?picture`, with AVIF and WebP sources and hashed files in /assets/.
//   Images inside a `data-content-images` element are exempt: they come from
//   content/ (the migrated WordPress media and whatever members add through
//   the editor), which the build doesn't optimise.
// - A page references a file in /assets/ that the build didn't write.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const client = fileURLToPath(new URL("../build/client", import.meta.url));

const problems: string[] = [];

function page(path: string): string | undefined {
  const file = join(client, path);
  if (existsSync(file)) return readFileSync(file, "utf8");
  problems.push(`missing build/client/${path}`);
}

// The not-found page. React Router marks the SPA shell `isSpaMode`; every
// prerendered page carries its own route data instead.
const spaShell = /"isSpaMode":\s*true/;
const notFound = page("404.html");
if (notFound !== undefined) {
  if (!spaShell.test(notFound)) {
    problems.push("build/client/404.html is not the SPA shell");
  }
  if (!notFound.includes("Page not found")) {
    problems.push("build/client/404.html has no not-found message without JS");
  }
}
if (existsSync(join(client, "__spa-fallback.html"))) {
  problems.push(
    "build/client/__spa-fallback.html is left over (it's 404.html)",
  );
}
if (page("index.html")?.match(spaShell)) {
  problems.push("build/client/index.html is the SPA shell, not the home page");
}

// Images.

const raster =
  /^data:image\/(?!svg)|\.(avif|bmp|gif|heic|heif|jpe?g|png|tiff?|webp)$/i;

/** The URLs in a `src` or `srcset` attribute, without their descriptors. */
function urls(attribute: string | null): string[] {
  if (!attribute) return [];
  // A data: URL holds commas, so it is a single candidate.
  if (attribute.startsWith("data:")) return [attribute];
  return attribute
    .split(",")
    .map((candidate) => candidate.trim().split(/\s+/)[0])
    .filter(Boolean);
}

function isRaster(url: string): boolean {
  return raster.test(url.startsWith("data:") ? url : url.split(/[?#]/)[0]);
}

function checkImages(path: string, html: string) {
  const where = `build/client/${path}`;
  // The <picture> being parsed: its sources' types and URLs.
  let picture: { types: Set<string>; urls: string[] } | undefined;
  // How many `data-content-images` elements we're inside.
  let content = 0;

  function checkAsset(url: string) {
    if (!url.startsWith("/assets/")) return;
    const file = join(client, decodeURIComponent(url.split(/[?#]/)[0]));
    if (!existsSync(file)) problems.push(`${where}: ${url} isn't in the build`);
  }

  new HTMLRewriter()
    .on("[data-content-images]", {
      element(element) {
        content++;
        element.onEndTag(() => {
          content--;
        });
      },
    })
    .on("picture", {
      element(element) {
        const current = (picture = { types: new Set(), urls: [] });
        element.onEndTag(() => {
          if (picture === current) picture = undefined;
        });
      },
    })
    .on("source", {
      element(element) {
        const sourceUrls = urls(element.getAttribute("srcset"));
        sourceUrls.forEach(checkAsset);
        if (!picture) return;
        const type = element.getAttribute("type");
        if (type) picture.types.add(type);
        picture.urls.push(...sourceUrls);
      },
    })
    .on("img", {
      element(element) {
        const src = element.getAttribute("src") ?? "";
        const all = [src, ...urls(element.getAttribute("srcset"))];
        all.forEach(checkAsset);
        if (content > 0) return;
        const shown = src.startsWith("data:") ? "a data: URL" : src;
        const width = element.getAttribute("width");
        const height = element.getAttribute("height");
        if (!width || !height) {
          problems.push(`${where}: <img> of ${shown} has no width and height`);
        }
        if (!all.some(isRaster)) return;
        const optimised =
          picture !== undefined &&
          picture.types.has("image/avif") &&
          picture.types.has("image/webp") &&
          [...all, ...picture.urls].every((url) => url.startsWith("/assets/"));
        if (!optimised) {
          problems.push(
            `${where}: <img> of ${shown} is a raster image that isn't optimised (use <Picture> with a ?picture import)`,
          );
        }
      },
    })
    .transform(html);
}

const pages = readdirSync(client, { recursive: true, encoding: "utf8" })
  .map((path) => path.replaceAll("\\", "/"))
  .filter((path) => path.endsWith(".html"));
for (const path of pages) {
  checkImages(path, readFileSync(join(client, path), "utf8"));
}

if (problems.length) {
  console.error(
    `Build check failed:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
  );
  process.exit(1);
}
console.log(
  `Build check passed: 404.html is the SPA shell, and the images in ${pages.length} pages are optimised.`,
);
