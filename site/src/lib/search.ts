// Keyword search over artifact names and descriptions (docs/specs/catalog-site.md §5).
// Pure functions, no DOM: used by the browser script and by the unit tests.
import { STOP_WORDS } from "./stopwords.ts";

export const TYPE_ORDER = ["plugin", "skill", "agent", "command"] as const;
export type ArtifactType = (typeof TYPE_ORDER)[number];

export interface SearchDoc {
  id: string;
  type: ArtifactType;
  name: string;
  description: string;
}

export interface IndexedDoc<T extends SearchDoc = SearchDoc> {
  doc: T;
  nameWords: Set<string>;
  words: Set<string>;
}

export interface SearchHit<T extends SearchDoc = SearchDoc> {
  doc: T;
  score: number;
  nameScore: number;
}

/** Lower-cases and splits on every character that is not a–z or 0–9. */
export function tokenize(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** Drops a final "s" from tokens of 4+ characters that do not end in "ss". */
export function normalize(token: string): string {
  return token.length >= 4 && token.endsWith("s") && !token.endsWith("ss") ? token.slice(0, -1) : token;
}

/** Distinct normalized query words, stop words removed (checked before normalizing). */
export function queryWords(query: string): string[] {
  const out: string[] = [];
  for (const token of tokenize(query)) {
    if (STOP_WORDS.has(token)) continue;
    const word = normalize(token);
    if (!out.includes(word)) out.push(word);
  }
  return out;
}

function wordSet(text: string): Set<string> {
  return new Set(tokenize(text).map(normalize));
}

export function indexDocs<T extends SearchDoc>(docs: T[]): IndexedDoc<T>[] {
  return docs.map((doc) => {
    const nameWords = wordSet(doc.name);
    const words = new Set([...nameWords, ...wordSet(doc.description)]);
    return { doc, nameWords, words };
  });
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Default order without a search: type, then name. */
export function compareDefault(a: SearchDoc, b: SearchDoc): number {
  return TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || compareStrings(a.name, b.name) || compareStrings(a.id, b.id);
}

/**
 * Runs a search. Returns null when the query has no words (empty or only stop words): the caller then shows
 * everything in default order. Otherwise returns the matching docs, best first.
 */
export function search<T extends SearchDoc>(index: IndexedDoc<T>[], query: string): SearchHit<T>[] | null {
  const words = queryWords(query);
  if (words.length === 0) return null;
  const hits: SearchHit<T>[] = [];
  for (const entry of index) {
    let score = 0;
    let nameScore = 0;
    for (const w of words) {
      if (entry.words.has(w)) score++;
      if (entry.nameWords.has(w)) nameScore++;
    }
    if (score > 0) hits.push({ doc: entry.doc, score, nameScore });
  }
  hits.sort((a, b) => b.score - a.score || b.nameScore - a.nameScore || compareDefault(a.doc, b.doc));
  return hits;
}

export interface TextPart {
  text: string;
  match: boolean;
}

/** Splits text into parts, marking every word whose normalized form is one of `words`. */
export function highlightParts(text: string, words: ReadonlySet<string>): TextPart[] {
  if (words.size === 0) return [{ text, match: false }];
  const parts: TextPart[] = [];
  for (const piece of text.split(/([A-Za-z0-9]+)/)) {
    if (!piece) continue;
    const match = /^[A-Za-z0-9]+$/.test(piece) && words.has(normalize(piece.toLowerCase()));
    const last = parts[parts.length - 1];
    if (last && last.match === match && !match) last.text += piece;
    else parts.push({ text: piece, match });
  }
  return parts;
}
