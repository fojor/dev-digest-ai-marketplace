// Catalog page behaviour: search, filters, URL state, highlighting (docs/specs/catalog-site.md §5, §6, §8).
// Cards are server-rendered; this script only reorders, hides and highlights them.
import { compareDefault, highlightParts, indexDocs, queryWords, search, type ArtifactType } from "../lib/search.ts";
import {
  facetCounts,
  matchesFilters,
  stateFromParams,
  stateToParams,
  suggestUrl,
  type Facet,
  type FilterDoc,
  type State,
} from "../lib/filters.ts";

interface IndexEntry {
  id: string;
  type: ArtifactType;
  name: string;
  description: string;
  plugin: string;
  category: string;
  tags: string[];
  url: string;
  badges: string[];
}

type Doc = IndexEntry & FilterDoc;

const DEBOUNCE_MS = 150;

export async function initCatalog(): Promise<void> {
  const root = document.getElementById("catalog");
  if (!root) return;
  const base = root.dataset.base ?? "/";
  const repo = root.dataset.repo ?? "";
  const input = document.getElementById("q") as HTMLInputElement;
  const list = document.getElementById("results") as HTMLUListElement;
  const count = document.getElementById("count") as HTMLElement;
  const noResults = document.getElementById("no-results") as HTMLElement;
  const noResultsTitle = document.getElementById("no-results-title") as HTMLElement;
  const suggestButton = document.getElementById("suggest-button") as HTMLAnchorElement;
  const suggestMore = document.getElementById("suggest-more") as HTMLElement;
  const suggestLink = document.getElementById("suggest-link") as HTMLAnchorElement;
  const filtersBox = document.getElementById("filters") as HTMLElement;
  const toggle = root.querySelector<HTMLButtonElement>(".filters-toggle");
  const checkboxes = [...root.querySelectorAll<HTMLInputElement>("input[data-facet]")];

  const cards = new Map<string, HTMLLIElement>();
  for (const li of list.querySelectorAll<HTMLLIElement>("li.card")) cards.set(li.dataset.id!, li);

  const response = await fetch(`${base}search-index.json`);
  const entries = (await response.json()) as IndexEntry[];
  const docs: Doc[] = entries.map((e) => ({ ...e, quality: e.badges }));
  const index = indexDocs(docs);

  let state: State = stateFromParams(new URLSearchParams(location.search));

  function writeUrl(push: boolean) {
    const params = stateToParams(state).toString();
    const url = `${location.pathname}${params ? `?${params}` : ""}${location.hash}`;
    if (push) history.pushState(null, "", url);
    else history.replaceState(null, "", url);
  }

  function syncControls() {
    if (input.value !== state.q) input.value = state.q;
    for (const cb of checkboxes) cb.checked = state.filters[cb.dataset.facet as Facet].includes(cb.value);
  }

  function highlight(el: Element | null, words: Set<string>) {
    if (!(el instanceof HTMLElement)) return;
    const text = el.dataset.text ?? el.textContent ?? "";
    el.replaceChildren(
      ...highlightParts(text, words).map((p) => {
        if (!p.match) return document.createTextNode(p.text);
        const mark = document.createElement("mark");
        mark.textContent = p.text;
        return mark;
      }),
    );
  }

  function render() {
    const words = queryWords(state.q);
    const hits = search(index, state.q);
    const searched: Doc[] = hits ? hits.map((h) => h.doc) : [...docs].sort(compareDefault);
    const shown = searched.filter((d) => matchesFilters(d, state.filters));
    const shownIds = new Set(shown.map((d) => d.id));

    // Cards: order, visibility, highlights.
    const wordSet = new Set(words);
    for (const d of shown) list.appendChild(cards.get(d.id)!);
    for (const [id, li] of cards) {
      li.hidden = !shownIds.has(id);
      if (!li.hidden) {
        highlight(li.querySelector(".card-name"), wordSet);
        highlight(li.querySelector(".card-desc"), wordSet);
      }
    }

    // Facet counts: given the search and the other facets.
    const counts = facetCounts(searched, state.filters);
    for (const cb of checkboxes) {
      const facet = cb.dataset.facet as Facet;
      const n = counts[facet].get(cb.value) ?? 0;
      const label = cb.closest("label");
      const out = label?.querySelector(".count");
      if (out) out.textContent = String(n);
      cb.disabled = n === 0 && !cb.checked;
      label?.classList.toggle("disabled", cb.disabled);
    }

    // Count, announced by the live region.
    const q = state.q.trim();
    const noun = shown.length === 1 ? "result" : "results";
    count.textContent = words.length
      ? `${shown.length} ${noun} for “${q}”`
      : `${shown.length} ${shown.length === 1 ? "artifact" : "artifacts"}`;

    // Empty state and suggest links.
    const url = suggestUrl(repo, words.length ? q : "", state.filters.type);
    suggestButton.href = url;
    suggestLink.href = url;
    noResults.hidden = shown.length > 0;
    suggestMore.hidden = shown.length === 0;
    noResultsTitle.textContent = words.length ? `No artifacts match “${q}”.` : "No artifacts match these filters.";
  }

  function update(push: boolean) {
    render();
    writeUrl(push);
  }

  // Typing: debounced, replaces the history entry.
  let timer: number | undefined;
  input.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      state = { ...state, q: input.value };
      update(false);
    }, DEBOUNCE_MS);
  });

  // Filters: push a history entry.
  root.addEventListener("change", (event) => {
    const cb = event.target as HTMLInputElement;
    if (!cb.matches?.("input[data-facet]")) return;
    const facet = cb.dataset.facet as Facet;
    const selected = new Set(state.filters[facet]);
    if (cb.checked) selected.add(cb.value);
    else selected.delete(cb.value);
    state = { ...state, filters: { ...state.filters, [facet]: [...selected] } };
    update(true);
  });

  // Tag buttons on cards add a tag filter.
  root.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button[data-tag]");
    if (!button) return;
    const tag = button.dataset.tag!;
    if (state.filters.tag.includes(tag)) return;
    state = { ...state, filters: { ...state.filters, tag: [...state.filters.tag, tag] } };
    syncControls();
    const cb = checkboxes.find((c) => c.dataset.facet === "tag" && c.value === tag);
    cb?.closest("details")?.setAttribute("open", "");
    update(true);
  });

  document.getElementById("clear")?.addEventListener("click", () => {
    state = stateFromParams(new URLSearchParams());
    syncControls();
    update(true);
    input.focus();
  });

  toggle?.addEventListener("click", () => {
    const open = filtersBox.classList.toggle("open");
    toggle.setAttribute("aria-expanded", String(open));
  });

  window.addEventListener("popstate", () => {
    state = stateFromParams(new URLSearchParams(location.search));
    syncControls();
    render();
  });

  syncControls();
  for (const cb of checkboxes) if (cb.checked) cb.closest("details")?.setAttribute("open", "");
  render();
}
