// Build-time access to the catalog written by scripts/build-catalog.mjs.
import data from "../data/catalog.json";
import type { ArtifactType } from "./search.ts";

export interface Item {
  id: string;
  type: ArtifactType;
  name: string;
  description: string;
  plugin: string;
  category: string;
  tags: string[];
  version: string | null;
  path: string;
  url: string;
  sourceUrl: string;
  body: string;
  files?: string[];
  filesBase: string;
  install: string[];
  updatedAt: string | null;
  updatedCommit: string | null;
  badges: Record<string, boolean>;
  badgeNotes: Record<string, string>;
  // Plugins only.
  author?: string | null;
  homepage?: string | null;
  repository?: string | null;
  hooks?: string[];
  mcpServers?: string[];
  components?: string[];
}

export interface Catalog {
  generatedAt: string;
  commit: string | null;
  marketplace: { name: string; repo: string };
  items: Item[];
}

export const catalog = data as unknown as Catalog;
export const repo = catalog.marketplace.repo;
export const items = catalog.items;

export const TYPE_LABEL: Record<ArtifactType, string> = {
  plugin: "Plugin",
  skill: "Skill",
  agent: "Agent",
  command: "Command",
};

export const BADGE_ORDER = ["versioned", "documented", "examples", "triggers", "recent"] as const;

export const BADGE_INFO: Record<string, { label: string; tip: string }> = {
  versioned: { label: "Versioned", tip: "Versioned: the plugin has a semantic version in plugin.json." },
  documented: { label: "Documented", tip: "Documented: the plugin has a README with at least 200 characters." },
  examples: { label: "Examples", tip: "Examples: has an Examples section (or, for skills, an examples/ folder)." },
  triggers: { label: "Triggers", tip: "Triggers: the description says when Claude should use it." },
  recent: { label: "Recent", tip: "Recent: updated in the last 90 days." },
};

export function earnedBadges(item: Item): string[] {
  return BADGE_ORDER.filter((b) => item.badges[b]);
}

/** Prefixes a site route ("/plugins/x/") with the base path. */
export function withBase(route: string): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  return `${base}${route}`;
}

export function byId(id: string): Item | undefined {
  return items.find((i) => i.id === id);
}

export function pluginItem(name: string): Item | undefined {
  return items.find((i) => i.type === "plugin" && i.name === name);
}

export function componentsOf(plugin: string): Item[] {
  return items.filter((i) => i.type !== "plugin" && i.plugin === plugin);
}

export const blobUrl = (path: string) => `https://github.com/${repo}/blob/main/${path}`;
export const commitUrl = (sha: string) => `https://github.com/${repo}/commit/${sha}`;
export const teamInstallUrl = `https://github.com/${repo}#for-a-whole-team-repository`;

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}
