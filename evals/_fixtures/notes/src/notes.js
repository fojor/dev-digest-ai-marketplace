/** Returns a new list with a note appended. Notes are { id, text }. */
export function addNote(list, text) {
  if (typeof text !== "string" || text.trim() === "") throw new Error("Note text is required");
  const id = list.length === 0 ? 1 : Math.max(...list.map((n) => n.id)) + 1;
  return [...list, { id, text: text.trim() }];
}

/** Returns the notes in the order they were added. */
export function listNotes(list) {
  return [...list];
}
