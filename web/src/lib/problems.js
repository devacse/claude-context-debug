// The problems of the open conversation: which are open, done or only a normal cost, and which requests they touch.
import { suggestions } from './trim.js';

const measure = (p) => ({ count: p.events?.length || 0, tokens: Math.round(p.tokens) });
// A problem marked as done comes back when it happened again.
const grown = (p, mark) => measure(p).count > mark.count || (p.id === 'removable' && p.tokens > mark.tokens + 5000);

export function problemsOf({ data: d, edits, done }) {
  const out = { open: [], done: [], normal: [] };
  for (let p of d.problems) {
    if (p.id === 'removable') {
      const tokens = suggestions(d, edits).reduce((a, g) => a + g.tokens, 0);
      const removed = d.findings.list.reduce((a, g) => a + g.items.length, 0) - suggestions(d, edits).reduce((a, g) => a + g.count, 0);
      p = { ...p, tokens, removed, fixed: tokens <= 500 };
      if (p.fixed && !removed) continue;
    }
    const mark = done[p.id];
    out[p.normal ? 'normal' : p.fixed || (mark && !grown(p, mark)) ? 'done' : 'open'].push(p);
  }
  return out;
}
export const markOf = measure;

export function currentProblem(S) {
  const { open, done, normal } = problemsOf(S);
  const all = [...open, ...done, ...normal];
  return all.find((p) => p.id === S.problem) || all[0];
}

// Neighbouring requests as [first, last] pairs. Empty when a problem has no place of its own.
export function placesOf(d, p) {
  const at = p.events || (p.id === 'long' ? d.profile.points.flatMap((x, i) => (x.total > p.above ? [i] : [])) : []);
  const out = [];
  for (const i of at) {
    if (out.length && out.at(-1)[1] === i - 1) out.at(-1)[1] = i;
    else out.push([i, i]);
  }
  return out;
}
