import { reactRouter } from "@react-router/dev/vite";
import { imagetools } from "vite-imagetools";
import { defineConfig } from "vite";

// Widths built for an image imported with `?picture`. Widths larger than the
// source are clamped to it, so a small image yields fewer files.
const PICTURE_WIDTHS = [640, 960, 1280, 1920, 2560];

export default defineConfig({
  plugins: [
    // `import shot from "./shot.png?picture"` builds AVIF, WebP, and a fallback
    // (PNG for PNG sources, JPEG otherwise) at each width, with hashed file
    // names, for the <Picture> component. Directives in the import override
    // these (e.g. `?w=400;800&picture`). Other image imports are untouched.
    imagetools({
      defaultDirectives: async (url, metadata) => {
        if (!url.searchParams.has("picture")) return new URLSearchParams();
        const fallback = (await metadata()).format === "png" ? "png" : "jpg";
        return new URLSearchParams({
          w: PICTURE_WIDTHS.join(";"),
          format: `avif;webp;${fallback}`,
          as: "picture",
        });
      },
    }),
    reactRouter(),
  ],
  // The "~/*" alias in tsconfig.json (the build resolves it without this; the
  // dev server doesn't).
  resolve: { tsconfigPaths: true },
  server: {
    host: "0.0.0.0",
    port: 9999,
    strictPort: true,
    allowedHosts: ["noook", "noook.tsl"],
  },
});
