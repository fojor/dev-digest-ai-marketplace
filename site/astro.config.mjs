// @ts-check
import { defineConfig } from "astro/config";

// Served from https://<owner>.github.io/<repo>/ (docs/specs/catalog-site.md §10.1).
const repo = process.env.GITHUB_REPOSITORY ?? "fojor/dev-digest-ai-marketplace";
const [owner, name] = repo.split("/");

export default defineConfig({
  site: `https://${owner}.github.io`,
  base: process.env.SITE_BASE ?? `/${name}/`,
  trailingSlash: "always",
  build: { format: "directory" },
});
