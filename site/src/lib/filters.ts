// Facets, URL state and the "suggest an artifact" link (docs/specs/catalog-site.md §5.3, §6, §8).
// Pure functions, no DOM.

export const FACETS = ["type", "plugin", "category", "tag", "quality"] as const;
export type Facet = (typeof FACETS)[number];

export interface FilterDoc {
  id: string;
  type: string;
  plugin: string;
  category: string;
  tags: string[];
  /** Earned badge keys. */
  quality: string[];
}

export type Filters = Record<Facet, string[]>;

export interface State {
  q: string;
  filters: Filters;
}

export function emptyFilters(): Filters {
  return { type: [], plugin: [], category: [], tag: [], quality: [] };
}

export function valuesOf(doc: FilterDoc, facet: Facet): string[] {
  switch (facet) {
    case "type":
      return [doc.type];
    case "plugin":
      return [doc.plugin];
    case "category":
      return doc.category ? [doc.category] : [];
    case "tag":
      return doc.tags;
    case "quality":
      return doc.quality;
  }
}

/** OR inside a facet, AND across facets. `skip` leaves one facet out (for its own counts). */
export function matchesFilters(doc: FilterDoc, filters: Filters, skip?: Facet): boolean {
  for (const facet of FACETS) {
    if (facet === skip) continue;
    const selected = filters[facet];
    if (selected.length === 0) continue;
    const values = valuesOf(doc, facet);
    if (!selected.some((v) => values.includes(v))) return false;
  }
  return true;
}

/**
 * For every facet value, how many of `docs` (already narrowed by the search) it would leave given the other facets.
 */
export function facetCounts(docs: FilterDoc[], filters: Filters): Record<Facet, Map<string, number>> {
  const counts = {} as Record<Facet, Map<string, number>>;
  for (const facet of FACETS) {
    const map = new Map<string, number>();
    for (const doc of docs) {
      if (!matchesFilters(doc, filters, facet)) continue;
      for (const v of new Set(valuesOf(doc, facet))) map.set(v, (map.get(v) ?? 0) + 1);
    }
    counts[facet] = map;
  }
  return counts;
}

export function stateFromParams(params: URLSearchParams): State {
  const filters = emptyFilters();
  for (const facet of FACETS) filters[facet] = [...new Set(params.getAll(facet).filter(Boolean))];
  return { q: params.get("q") ?? "", filters };
}

export function stateToParams(state: State): URLSearchParams {
  const params = new URLSearchParams();
  if (state.q.trim()) params.set("q", state.q);
  for (const facet of FACETS) for (const v of state.filters[facet]) params.append(facet, v);
  return params;
}

export const SUGGEST_TITLE_MAX = 80;

/** Link to a new issue from the artifact-request form, pre-filled with the query and a single selected type. */
export function suggestUrl(repo: string, query: string, types: string[]): string {
  const q = query.trim();
  let title = q ? `Artifact request: ${q}` : "Artifact request";
  if (title.length > SUGGEST_TITLE_MAX) title = title.slice(0, SUGGEST_TITLE_MAX - 1) + "…";
  const params = new URLSearchParams({ template: "artifact-request.yml", title });
  if (q) params.set("query", q);
  if (types.length === 1) params.set("type", types[0]);
  return `https://github.com/${repo}/issues/new?${params.toString()}`;
}
