// What was removed or changed in the open conversation, and what that saves.
import { keyOf } from './format.js';

export const editMap = (list) => new Map(list.map((e) => [keyOf({ edit: e }), e]));
// Only what the context holds now: an item can have left it since, for example with a compaction.
export const edited = (d, edits) => d.context.items.filter((i) => i.edit && edits.has(keyOf(i)));

export function savings(d, edits) {
  const list = edited(d, edits);
  const left = (e) => Math.round((e.action === 'replace' ? e.text.length : 25) / 2.5);
  const saved = list.reduce((a, i) => a + Math.max(0, i.tokens - left(edits.get(keyOf(i)))), 0);
  const after = list.length ? d.context.items.slice(list[0].i).reduce((a, i) => a + i.tokens, 0) - saved : 0;
  const ratio = d.findings.readRatio;
  // Everything after the first change has to be cached again once; each later request then reads less.
  return { count: list.length, saved, payback: saved > 0 ? Math.ceil((after * (2 - ratio)) / (saved * ratio)) : null };
}

// The suggestions that are still open, by group.
export const suggestions = (d, edits) =>
  d.findings.list
    .map((g) => ({ ...g, items: g.items.map((i) => d.context.items[i]).filter((i) => i.edit && !edits.has(keyOf(i))) }))
    .filter((g) => g.items.length)
    .map((g) => ({ ...g, count: g.items.length, tokens: g.items.reduce((a, i) => a + i.tokens, 0) }));
