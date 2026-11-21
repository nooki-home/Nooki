import type { NextConfig } from "next";

/**
 * Static export for GitHub Pages. The site is served from
 * https://<owner>.github.io/<repo>/, so the repo name is the base path;
 * the Pages workflow sets NEXT_PUBLIC_BASE_PATH. Locally it is empty.
 */
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

const nextConfig: NextConfig = {
  output: "export",
  basePath,
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
