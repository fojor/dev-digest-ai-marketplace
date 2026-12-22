import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyFilters,
  facetCounts,
  matchesFilters,
  stateFromParams,
  stateToParams,
  suggestUrl,
  type FilterDoc,
} from "./filters.ts";

const docs: FilterDoc[] = [
  { id: "a", type: "skill", plugin: "p1", category: "productivity", tags: ["git", "digest"], quality: ["recent"] },
  { id: "b", type: "agent", plugin: "p1", category: "productivity", tags: ["git"], quality: [] },
  { id: "c", type: "skill", plugin: "p2", category: "", tags: ["docs"], quality: ["recent", "examples"] },
];
const ids = (f = emptyFilters()) => docs.filter((d) => matchesFilters(d, f)).map((d) => d.id);

test("no filters keeps everything", () => {
  assert.deepEqual(ids(), ["a", "b", "c"]);
});

test("OR inside a facet, AND across facets", () => {
  assert.deepEqual(ids({ ...emptyFilters(), type: ["skill", "agent"] }), ["a", "b", "c"]);
  assert.deepEqual(ids({ ...emptyFilters(), type: ["skill"], tag: ["git"] }), ["a"]);
  assert.deepEqual(ids({ ...emptyFilters(), tag: ["git", "docs"], quality: ["recent"] }), ["a", "c"]);
  assert.deepEqual(ids({ ...emptyFilters(), category: ["productivity"] }), ["a", "b"]);
});

test("facet counts ignore the facet's own selection but apply the others", () => {
  const counts = facetCounts(docs, { ...emptyFilters(), type: ["skill"], tag: ["git"] });
  // Type counts: tag=git applies, type does not.
  assert.equal(counts.type.get("skill"), 1);
  assert.equal(counts.type.get("agent"), 1);
  // Tag counts: type=skill applies, tag does not.
  assert.equal(counts.tag.get("git"), 1);
  assert.equal(counts.tag.get("docs"), 1);
  assert.equal(counts.tag.get("digest"), 1);
  // Plugin counts: both apply.
  assert.equal(counts.plugin.get("p1"), 1);
  assert.equal(counts.plugin.get("p2") ?? 0, 0);
});

test("URL state round-trips", () => {
  const params = new URLSearchParams("q=summarize+git&type=skill&tag=git&tag=digest&quality=recent");
  const state = stateFromParams(params);
  assert.equal(state.q, "summarize git");
  assert.deepEqual(state.filters.tag, ["git", "digest"]);
  assert.equal(stateToParams(state).toString(), "q=summarize+git&type=skill&tag=git&tag=digest&quality=recent");
  assert.equal(stateToParams(stateFromParams(new URLSearchParams(""))).toString(), "");
});

test("suggest URL pre-fills title, query and a single type", () => {
  const url = new URL(suggestUrl("o/r", "digests", ["skill"]));
  assert.equal(url.origin + url.pathname, "https://github.com/o/r/issues/new");
  assert.equal(url.searchParams.get("template"), "artifact-request.yml");
  assert.equal(url.searchParams.get("title"), "Artifact request: digests");
  assert.equal(url.searchParams.get("query"), "digests");
  assert.equal(url.searchParams.get("type"), "skill");
});

test("suggest URL leaves out type unless exactly one is selected, and truncates the title", () => {
  const url = new URL(suggestUrl("o/r", "x".repeat(200), ["skill", "agent"]));
  assert.equal(url.searchParams.get("type"), null);
  assert.equal(url.searchParams.get("title")!.length, 80);
  const empty = new URL(suggestUrl("o/r", "  ", []));
  assert.equal(empty.searchParams.get("title"), "Artifact request");
  assert.equal(empty.searchParams.get("query"), null);
});

test("suggest URL encodes special characters", () => {
  const url = suggestUrl("o/r", "a&b=c #d", []);
  assert.ok(!url.includes(" "));
  assert.equal(new URL(url).searchParams.get("query"), "a&b=c #d");
});
