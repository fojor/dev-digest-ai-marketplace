import { test } from "node:test";
import assert from "node:assert/strict";
import { addNote, listNotes } from "../src/notes.js";

test("addNote appends a note with the next id", () => {
  const notes = addNote(addNote([], "a"), "b");
  assert.deepEqual(listNotes(notes), [{ id: 1, text: "a" }, { id: 2, text: "b" }]);
});

test("addNote rejects empty text", () => {
  assert.throws(() => addNote([], "  "), /required/);
});
