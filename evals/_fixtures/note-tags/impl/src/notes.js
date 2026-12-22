/** Returns a new list with a note appended. Notes are { id, text, tags }. */
export function addNote(list, text, tags = []) {
  if (typeof text !== "string" || text.trim() === "") throw new Error("Note text is required");
  const id = list.length === 0 ? 1 : Math.max(...list.map((n) => n.id)) + 1;
  return [...list, { id, text: text.trim(), tags: [...tags] }];
}

/** Returns the notes in the order they were added. */
export function listNotes(list) {
  return [...list];
}

/** Returns the notes that carry the tag, in list order. */
export function filterByTag(list, tag) {
  return list.filter((n) => n.tags.includes(tag));
}
