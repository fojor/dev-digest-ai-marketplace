// Slim copy of the catalog for the browser search (docs/specs/catalog-site.md §4.3).
import { items, earnedBadges } from "../lib/catalog.ts";

export function GET() {
  const index = items.map((i) => ({
    id: i.id,
    type: i.type,
    name: i.name,
    description: i.description,
    plugin: i.plugin,
    category: i.category,
    tags: i.tags,
    url: i.url,
    badges: earnedBadges(i),
  }));
  return new Response(JSON.stringify(index), { headers: { "Content-Type": "application/json" } });
}
