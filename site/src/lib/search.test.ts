import { test } from "node:test";
import assert from "node:assert/strict";
import { highlightParts, indexDocs, normalize, queryWords, search, tokenize, type SearchDoc } from "./search.ts";

const changeDigest: SearchDoc = {
  id: "skill:digest-tools:change-digest",
  type: "skill",
  name: "change-digest",
  description:
    'Summarize recent git changes in the current repository as a short developer digest grouped by area (features, fixes, refactors, dependencies). Use when the user asks "what changed", "summarize recent commits", "write a digest/changelog for the last N days", or wants release notes from git history.',
};
const digestTools: SearchDoc = {
  id: "plugin:digest-tools:digest-tools",
  type: "plugin",
  name: "digest-tools",
  description: "Skills for producing short developer digests of recent repository changes",
};
const today = indexDocs([changeDigest, digestTools]);
const ids = (q: string, index = today) => search(index, q)?.map((h) => h.doc.name) ?? null;

test("tokenize lower-cases and splits on non-alphanumerics", () => {
  assert.deepEqual(tokenize("Change-Digest: v2 (Git)!"), ["change", "digest", "v2", "git"]);
  assert.deepEqual(tokenize("  ,, "), []);
});

test("normalize drops a trailing s from words of 4+ characters, not ss", () => {
  assert.equal(normalize("digests"), "digest");
  assert.equal(normalize("commits"), "commit");
  assert.equal(normalize("changes"), "change");
  assert.equal(normalize("kubernetes"), "kubernete");
  assert.equal(normalize("class"), "class");
  assert.equal(normalize("bus"), "bus");
  assert.equal(normalize("git"), "git");
  assert.equal(normalize("uses"), "use");
});

test("queryWords drops stop words before normalizing and de-duplicates", () => {
  assert.deepEqual(queryWords("I need a skill for the digests and digest"), ["skill", "digest"]);
  assert.deepEqual(queryWords("the for a"), []);
  assert.deepEqual(queryWords(""), []);
});

test("empty or stop-word-only query means no search", () => {
  assert.equal(search(today, ""), null);
  assert.equal(search(today, "the for a"), null);
});

test("spec §5.4 examples", () => {
  assert.deepEqual(ids("summarize git commits"), ["change-digest"]);
  assert.equal(search(today, "summarize git commits")![0].score, 3);
  assert.deepEqual(ids("Digest"), ["digest-tools", "change-digest"]);
  assert.deepEqual(ids("digests"), ["digest-tools", "change-digest"]);
  assert.deepEqual(ids("changes"), ["change-digest", "digest-tools"]);
  assert.deepEqual(ids("kubernetes"), []);
});

test("matching is whole-word", () => {
  const index = indexDocs([{ id: "skill:p:a", type: "skill", name: "a", description: "digestion of food" }]);
  assert.deepEqual(ids("digest", index), []);
  assert.deepEqual(ids("digestion", index), ["a"]);
});

const doc = (id: string, type: SearchDoc["type"], name: string, description: string): SearchDoc => ({ id, type, name, description });

test("ranking: score first", () => {
  const index = indexDocs([doc("1", "skill", "aaa", "alpha"), doc("2", "skill", "bbb", "alpha beta")]);
  assert.deepEqual(ids("alpha beta", index), ["bbb", "aaa"]);
});

test("ranking: then matches in the name", () => {
  const index = indexDocs([doc("1", "skill", "aaa", "alpha"), doc("2", "skill", "alpha-x", "other")]);
  assert.deepEqual(ids("alpha", index), ["alpha-x", "aaa"]);
});

test("ranking: then type order plugin, skill, agent, command", () => {
  const index = indexDocs([
    doc("1", "command", "a", "alpha"),
    doc("2", "agent", "b", "alpha"),
    doc("3", "skill", "c", "alpha"),
    doc("4", "plugin", "d", "alpha"),
  ]);
  assert.deepEqual(ids("alpha", index), ["d", "c", "b", "a"]);
});

test("ranking: then name ascending", () => {
  const index = indexDocs([doc("1", "skill", "zeta", "alpha"), doc("2", "skill", "beta", "alpha")]);
  assert.deepEqual(ids("alpha", index), ["beta", "zeta"]);
});

test("highlightParts marks words by normalized form", () => {
  const parts = highlightParts("Short developer digests, digest!", new Set(["digest"]));
  assert.deepEqual(parts, [
    { text: "Short developer ", match: false },
    { text: "digests", match: true },
    { text: ", ", match: false },
    { text: "digest", match: true },
    { text: "!", match: false },
  ]);
  assert.deepEqual(highlightParts("digestion", new Set(["digest"])), [{ text: "digestion", match: false }]);
  assert.deepEqual(highlightParts("abc", new Set()), [{ text: "abc", match: false }]);
});
