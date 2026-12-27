import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';
import { contextView, findings } from '../lib/analyze.mjs';
import { demoDisk, HOME, writeDemo } from '../lib/demo.mjs';
import { isUntouched, MARK, tidyCopies, writeCopy } from '../lib/edit.mjs';
import { readNotes, saveNotes, trimmedCopy } from '../lib/notes.mjs';
import { Session, summarizeBlocks } from '../lib/session.mjs';
import { keyOf } from '../web/src/lib/format.js';
import { currentProblem, markOf, problemsOf } from '../web/src/lib/problems.js';
import { editMap, savings, suggestions } from '../web/src/lib/trim.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ctxnotes-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const notes = path.join(root, 'notes');
const copies = path.join(root, 'edited');

writeDemo(root, Date.UTC(2026, 0, 20));
const shop = demoDisk(root)(`${HOME}/.claude/projects/-work-shop`);
const file = fs
  .readdirSync(shop)
  .filter((f) => f.endsWith('.jsonl'))
  .map((f) => path.join(shop, f))
  .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
const s = new Session(file);
await s.refresh();
const context = contextView(s);
const d = { context, findings: findings(s, context), profile: { points: [] } };
const all = suggestions(d, new Map()).flatMap((g) => g.items);
const remove = (list) => list.map((i) => ({ ...i.edit, action: 'remove' }));

test('what was removed is still there after a restart', async () => {
  const edits = [...remove(all.slice(0, 2)), { ...all[2].edit, action: 'replace', text: 'short' }];
  await saveNotes(notes, 'abc/agent-1', { edits, done: { idle: { count: 2, tokens: 5 } } });
  const back = await readNotes(notes, 'abc/agent-1');
  assert.deepEqual(back, { edits, done: { idle: { count: 2, tokens: 5 } }, opened: null });
  assert.deepEqual(
    [...editMap(back.edits).keys()],
    edits.map((edit) => keyOf({ edit })),
  );
  assert.deepEqual(await readNotes(notes, 'other'), { edits: [], done: {}, opened: null });
});
test('saving one thing keeps the other, also when both come at once', async () => {
  await Promise.all([
    saveNotes(notes, 'both', { edits: remove(all.slice(0, 1)) }),
    saveNotes(notes, 'both', { done: { long: { count: 0, tokens: 9 } } }),
  ]);
  const { edits, done } = await readNotes(notes, 'both');
  assert.deepEqual([edits.length, Object.keys(done)], [1, ['long']]);
});
test('nonsense is refused and changes nothing', async () => {
  await saveNotes(notes, 'safe', { edits: remove(all.slice(0, 1)) });
  const bad = [
    [{}],
    [{ ...all[0].edit, action: 'run' }],
    [{ ...all[0].edit, action: 'replace', text: ' ' }],
    [{ refs: [[-1, 2]], block: 0, action: 'remove' }],
    'x',
  ];
  for (const edits of bad) await assert.rejects(saveNotes(notes, 'safe', { edits }));
  await assert.rejects(saveNotes(notes, 'safe', { done: { idle: { count: 'x' } } }));
  assert.equal((await readNotes(notes, 'safe')).edits.length, 1);
});
test('the smaller version is made once, and again only after a change', async () => {
  const before = fs.readFileSync(file);
  await saveNotes(notes, 'copy', { edits: remove(all.slice(0, 2)) });
  const one = await trimmedCopy(notes, copies, 'copy', file);
  assert.equal(one.applied, 2);
  assert.equal(fs.readFileSync(one.file, 'utf8').split(MARK).length > 2, true);
  assert.equal((await trimmedCopy(notes, copies, 'copy', file)).file, one.file);
  await saveNotes(notes, 'copy', { edits: remove(all.slice(0, 3)) });
  const two = await trimmedCopy(notes, copies, 'copy', file);
  assert.notEqual(two.file, one.file);
  // Claude Code went on in it: asking again leads back there, and nothing it wrote is lost.
  const tail = () => fs.readFileSync(two.file, 'utf8').slice(-400);
  const untouched = (f) => isUntouched(f, fs.statSync(f).size);
  assert.equal(await untouched(two.file), true);
  fs.appendFileSync(two.file, '{"type":"x"}\n');
  assert.equal(await untouched(two.file), false);
  // Only the unused one is deleted, and not on its first day.
  await tidyCopies(copies);
  assert.equal(fs.existsSync(one.file), true);
  await tidyCopies(copies, Date.now() + 2 * 864e5);
  assert.deepEqual([fs.existsSync(one.file), fs.existsSync(two.file)], [false, true]);
  assert.equal((await trimmedCopy(notes, copies, 'copy', file)).file, two.file);
  assert.ok(tail().endsWith('{"type":"x"}\n'));
  assert.deepEqual(fs.readFileSync(file), before); // the conversation itself is never written to
  await saveNotes(notes, 'copy', { edits: [] });
  await assert.rejects(trimmedCopy(notes, copies, 'copy', file), /Nothing to change/);
});

test('removed items are no longer suggested, and the problem closes with the last one', () => {
  const problems = [{ id: 'removable', cost: null, tokens: d.findings.removable }];
  const state = (list, done = {}) => ({ data: { ...d, problems }, edits: editMap(remove(list)), done });
  const [first, ...rest] = all;
  const one = problemsOf(state([first])).open[0];
  assert.equal(one.tokens, d.findings.removable - first.tokens);
  assert.equal(one.removed, 1);
  const { open, done } = problemsOf(state([first, ...rest]));
  assert.deepEqual([open.length, done[0].fixed, done[0].removed], [0, true, all.length]);
  assert.equal(problemsOf(state([])).open[0].tokens, d.findings.removable);
});
test('the saving counts only what the context still holds', () => {
  const edits = editMap(remove(all.slice(0, 2)));
  edits.set('1,2#0', { refs: [[1, 2]], block: 0, action: 'remove' }); // left the context with a compaction
  const { count, saved, payback } = savings(d, edits);
  assert.equal(count, 2);
  assert.equal(saved, all[0].tokens + all[1].tokens - 20);
  assert.ok(payback > 0);
  assert.deepEqual(savings(d, new Map()), { count: 0, saved: 0, payback: null });
});
test('a problem can be closed and reopened, and comes back when it happens again', () => {
  const idle = (events) => ({ id: 'idle', cost: 1, tokens: 10, events });
  const at = (events, done) => ({ data: { ...d, problems: [idle(events), { id: 'long', cost: 1, tokens: 5 }] }, edits: new Map(), done });
  const done = { idle: markOf(idle([4])) };
  assert.deepEqual(
    problemsOf(at([4], done)).done.map((p) => p.id),
    ['idle'],
  );
  assert.equal(currentProblem(at([4], done)).id, 'long');
  assert.equal(currentProblem({ ...at([4], done), problem: 'idle' }).id, 'idle');
  assert.deepEqual(
    problemsOf(at([4, 9], done)).open.map((p) => p.id),
    ['idle', 'long'],
  );
  assert.equal(problemsOf(at([4], {})).done.length, 0);
});

test('two different pictures are not the same result', () => {
  const shot = (data) => [
    { type: 'tool_result', tool_use_id: 't', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }] },
  ];
  const digest = (data) => summarizeBlocks(shot(data), 'user')[0].digest;
  assert.notEqual(digest('AAAA'), digest('BBBB'));
  assert.equal(digest('AAAA'), digest('AAAA'));
});

test('the smaller version leaves out what a compaction already replaced, and loads the same messages', async () => {
  const gone = [...s.rows].filter(([id]) => !s.resumable().has(id)).map(([, r]) => r);
  assert.ok(gone.length > 10);
  const old = gone.find((r) => r.entry?.blocks[0].type === 'tool_result');
  const edits = [...remove(all.slice(0, 1)), { refs: [old.ref], block: 0, action: 'remove' }];
  const { file: made, applied } = await writeCopy(s, edits, copies);
  assert.equal(applied, 1); // the other item is no longer in the context
  const copy = new Session(made);
  await copy.refresh();
  assert.equal(copy.rows.size, s.rows.size - gone.length);
  assert.deepEqual([...copy.places().keys()].length, [...s.places().keys()].length);
});
test('a session that was read does not keep its texts in memory', async () => {
  const big = path.join(root, 'big.jsonl');
  const row = (i) => JSON.stringify({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `${i} ${'x'.repeat(1e6)}` } });
  // Two calls made together, and their results on a line each.
  const calls = ['a', 'b'].map((id) => ({ type: 'tool_use', id, name: 'Read', input: {} }));
  const result = (id) => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: id.repeat(2e7) }] });
  const both = [
    { type: 'assistant', uuid: 'c', message: { id: 'm', role: 'assistant', content: calls } },
    ...['a', 'b'].map((id) => ({ type: 'user', uuid: id, message: result(id) })),
  ];
  fs.writeFileSync(big, both.map((x) => JSON.stringify(x) + '\n').join(''));
  for (let i = 0; i < 60; i++) fs.appendFileSync(big, row(i) + '\n');
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  gc();
  const before = process.memoryUsage().heapUsed;
  const session = new Session(big);
  await session.refresh();
  gc();
  assert.equal(session.rows.size, 63);
  assert.ok(process.memoryUsage().heapUsed - before < 10e6);
});
