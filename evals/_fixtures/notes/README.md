# notes

A tiny in-memory notes library.

```js
import { addNote, listNotes } from "./src/notes.js";
let notes = [];
notes = addNote(notes, "Buy milk");
listNotes(notes); // [{ id: 1, text: "Buy milk" }]
```
