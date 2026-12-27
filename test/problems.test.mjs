import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnose } from '../lib/profile.mjs';
import { ADVICE } from '../web/src/lib/format.js';
import { currentProblem, placesOf } from '../web/src/lib/problems.js';

const event = (i, cause, more) => ({ i, cause, cost: 1, lost: 5000, from_tokens: 9000, ...more });
const profile = (more) => ({ parts: [{ cost: 10 }], points: [{ total: 100 }], resent: [], events: [], long: { cost: 0 }, ...more });
const items = (tokens) => [
  { id: 'a', tokens, suggest: true, fix: true },
  { id: 'b', tokens: 9000, suggest: true, fix: false }, // unused, but nothing can switch it off
  { id: 'c', tokens: 9000, suggest: false, fix: true },
];
const none = { removable: 0 };

test('a setup is a problem only when an unused part can be switched off', () => {
  const [bad] = diagnose(null, profile(), { total: 50000, items: items(5000) }, none);
  assert.deepEqual([bad.normal, bad.tokens, bad.unused, bad.cost], [undefined, 5000, 1, 1]);
  for (const start of [{ total: 50000, items: items(100) }, { total: 50000 }]) {
    const [fine] = diagnose(null, profile(), start, none);
    assert.deepEqual([fine.normal, fine.cost], [true, 10]);
  }
});
test('a compaction is a normal cost, a cache loss is a problem', () => {
  const list = diagnose(null, profile({ events: [event(3, 'compaction'), event(5, 'idle'), event(9, 'idle')] }), null, none);
  assert.deepEqual(
    list.map((p) => [p.id, !!p.normal, p.events]),
    [
      ['idle', false, [5, 9]],
      ['compaction', true, [3]],
    ],
  );
});
test('every problem can be put into words', () => {
  const diff = { added: ['mcp__shop__find'], removed: [], changed: [], system: true };
  const causes = ['idle', 'setup', 'model', 'history', 'compaction', 'unknown'];
  const prof = profile({ events: causes.map((c, i) => event(i, c, { diff })), long: { cost: 1, above: 300000, requests: 2 } });
  const list = diagnose(null, prof, { total: 50000, items: items(5000) }, { removable: 900 });
  assert.equal(list.length, causes.length + 3);
  for (const p of list) {
    const words = ADVICE[p.id](p);
    for (const key of ['title', 'note', 'fix']) assert.match(words[key], /^(?!.*(undefined|NaN)).{8,}/, `${p.id} ${key}`);
  }
});
test('the first open problem is shown, unless another was chosen', () => {
  const S = (
    problem,
    problems = [
      { id: 'startup', normal: true },
      { id: 'idle', events: [1], tokens: 1 },
    ],
  ) => ({ data: { problems }, problem, edits: new Map(), done: {} });
  assert.equal(currentProblem(S(null)).id, 'idle');
  assert.equal(currentProblem(S('startup')).id, 'startup');
  assert.equal(currentProblem(S('gone')).id, 'idle');
  assert.equal(currentProblem(S(null, [])), undefined);
});
test('places are runs of neighbouring requests', () => {
  const d = { profile: { points: [1, 9, 9, 1, 9].map((total) => ({ total })) } };
  assert.deepEqual(placesOf(d, { id: 'long', above: 5 }), [
    [1, 2],
    [4, 4],
  ]);
  assert.deepEqual(placesOf(d, { id: 'idle', events: [3] }), [[3, 3]]);
  assert.deepEqual(placesOf(d, { id: 'removable' }), []);
});
