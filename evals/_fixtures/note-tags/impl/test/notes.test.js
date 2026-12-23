import { test } from "node:test";
import assert from "node:assert/strict";
import { addNote, listNotes, filterByTag } from "../src/notes.js";

test("addNote appends a note with the next id", () => {
  const notes = addNote(addNote([], "a"), "b");
  assert.deepEqual(listNotes(notes), [{ id: 1, text: "a", tags: [] }, { id: 2, text: "b", tags: [] }]);
});

test("addNote rejects empty text", () => {
  assert.throws(() => addNote([], "  "), /required/);
});

test("stores tags", () => {
  assert.deepEqual(addNote([], "a", ["work"])[0].tags, ["work"]);
});

test("filters by tag", () => {
  const notes = addNote(addNote(addNote([], "a", ["work"]), "b"), "c", ["work", "home"]);
  assert.deepEqual(filterByTag(notes, "work").map((n) => n.id), [1, 3]);
});

test("returns [] for an unknown tag", () => {
  assert.deepEqual(filterByTag(addNote([], "a", ["work"]), "gym"), []);
});
