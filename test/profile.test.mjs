import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Session, hashMessage, sectionsOf } from '../lib/session.mjs';
import { contextView, findings, loadout } from '../lib/analyze.mjs';
import { profile, diagnose, priceOf } from '../lib/profile.mjs';
import { demoDisk, HOME, writeDemo } from '../lib/demo.mjs';
import { writeCopy, MARK } from '../lib/edit.mjs';
import { compare, lineDiff, setupText } from '../lib/diff.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctxprof-'));
test.after(() => fs.rmSync(dir, { recursive: true }));
const MODEL = 'claude-opus-5-6';
const shapeRow = (hash, tools = ['Read']) => ({
  type: 'api-request-shape',
  shapeHash: hash,
  shape: { system: [{ type: 'text', text: 'sys'.repeat(3000) }], tools: tools.map((name) => ({ name, description: 'd'.repeat(9000) })) },
});

// Each turn: { at: minutes, read, fresh, model, shape, compact }. The user text grows the context.
async function build(name, turns, extra = []) {
  const rows = [shapeRow('s1'), shapeRow('s2', ['Read', 'mcp__browser__click']), ...extra];
  const list = [];
  let parent = null;
  let base = null;
  turns.forEach((t, i) => {
    const time = new Date(Date.UTC(2026, 0, 1) + t.at * 60000).toISOString();
    const add = (type, message, more = {}) => {
      const uuid = `${type}${i}`;
      rows.push({ type, uuid, parentUuid: parent, sessionId: 'old', timestamp: time, message, ...more });
      parent = uuid;
    };
    if (t.compact) {
      rows.push({ type: 'system', subtype: 'compact_boundary', uuid: `c${i}`, parentUuid: null, timestamp: time, compactMetadata: {} });
      list.length = 0;
    }
    const keep = list.length;
    if (i && !t.compact) list.push(hashMessage('assistant', [{ type: 'text', text: `reply ${i - 1}` }]));
    const content = `prompt ${i} ${'x'.repeat(9000)}`;
    add('user', { role: 'user', content });
    list.push(hashMessage('user', content));
    rows.push({
      type: 'api-request',
      id: `r${i}`,
      sessionId: 'old',
      base,
      keep,
      tail: list.slice(keep),
      querySource: 'repl_main_thread',
      shapeHash: t.shape || 's1',
      params: { model: t.model || MODEL },
      timestamp: time,
    });
    base = `r${i}`;
    add(
      'assistant',
      {
        id: `m${i}`,
        role: 'assistant',
        model: t.model || MODEL,
        content: [{ type: 'text', text: `reply ${i}` }],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 0,
          cache_read_input_tokens: t.read,
          cache_creation_input_tokens: t.fresh,
          cache_creation: { ephemeral_1h_input_tokens: t.fresh, ephemeral_5m_input_tokens: 0 },
          output_tokens: 100,
        },
      },
      { requestRef: `r${i}` },
    );
  });
  const file = path.join(dir, `${name}.jsonl`);
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r) + '\n').join(''));
  const s = new Session(file);
  await s.refresh();
  return s;
}

test('finds the cause of each lost cache', async () => {
  const s = await build('causes', [
    { at: 0, read: 0, fresh: 30000 },
    { at: 1, read: 30000, fresh: 5000 },
    { at: 200, read: 0, fresh: 40000 },
    { at: 201, read: 0, fresh: 45000, shape: 's2' },
    { at: 202, read: 0, fresh: 50000, shape: 's2', model: 'claude-sonnet-5-6' },
    { at: 203, read: 1000, fresh: 25000, shape: 's2', model: 'claude-sonnet-5-6', compact: true },
  ]);
  const p = profile(s);
  assert.deepEqual(
    p.events.map((e) => [e.i, e.cause]),
    [
      [2, 'idle'],
      [3, 'setup'],
      [4, 'model'],
      [5, 'compaction'],
    ],
  );
  assert.deepEqual(p.events[1].diff.added, ['mcp__browser__click']);
  assert.equal(p.events[0].lost, 35000);
});

test('cost by content adds up to the exact input cost', async () => {
  const p = profile(
    await build('cost', [
      { at: 0, read: 0, fresh: 30000 },
      { at: 1, read: 30000, fresh: 5000 },
      { at: 200, read: 0, fresh: 40000 },
    ]),
  );
  const hand = (75000 * 8 + 30000 * 0.2) / 1e6; // one-hour cache writes at $8, reads at $0.20
  const parts = p.parts.reduce((a, x) => a + x.cost, 0);
  assert.ok(Math.abs(parts - hand) < 1e-9, `${parts} is not ${hand}`);
  assert.ok(Math.abs(p.cost.total - hand - (300 * 20) / 1e6) < 1e-9);
  assert.ok(Math.abs(p.sources.reduce((a, x) => a + x.cost, 0) - p.parts[0].cost) < 1e-9);
  // 35,000 tokens written again at $8 instead of read at $0.20
  assert.ok(Math.abs(p.cost.rebuild - (35000 * 7.8) / 1e6) < 1e-9);
});

test('counts what each request added and dropped', async () => {
  const s = await build('step', [
    { at: 0, read: 0, fresh: 30000 },
    { at: 1, read: 30000, fresh: 5000 },
    { at: 2, read: 9000, fresh: 5000, compact: true },
  ]);
  assert.deepEqual(
    profile(s).points.map((p) => [p.added, p.dropped]),
    [
      [null, null],
      [2, 0],
      [1, 3],
    ],
  );
});

test('unknown models have no price', () => {
  assert.equal(priceOf('something-else'), null);
  assert.equal(priceOf('claude-haiku-4-5-20251001').input, 1);
});

test('splits setup text by source', () => {
  const x = sectionsOf(
    'intro\nAvailable agent types for the Agent tool:\n- a\nThe following skills are available for use with the Skill tool:\n- b',
  );
  assert.deepEqual(Object.keys(x), ['Other reminders', 'Agent list', 'Skill list']);
});

test('an edited copy changes only what was asked and leaves the original alone', async () => {
  const s = await build(
    'edit',
    [
      { at: 0, read: 0, fresh: 30000 },
      { at: 1, read: 30000, fresh: 5000 },
    ],
    [{ type: 'bridge-session', sessionId: 'old', bridgeSessionId: 'remote' }],
  );
  const sha = () => crypto.createHash('sha256').update(fs.readFileSync(s.file)).digest('hex');
  const before = sha();
  const items = contextView(s).items.filter((i) => i.edit);
  const r = await writeCopy(
    s,
    [
      { ...items[0].edit, action: 'remove' },
      { ...items[1].edit, action: 'replace', text: 'new "sessionId":"old" text' },
    ],
    path.join(dir, 'out'),
  );
  assert.equal(sha(), before);
  const rows = fs.readFileSync(r.file, 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(!rows.some((x) => /^api-request|bridge/.test(x.type)));
  assert.ok(rows.every((x) => !x.sessionId || x.sessionId === r.id));
  const copy = new Session(r.file);
  await copy.refresh();
  assert.deepEqual(
    contextView(copy).items.map((i) => i.preview.slice(0, 30)),
    [MARK, 'new "sessionId":"old" text', items[2].preview.slice(0, 30), 'reply 1'],
  );
  await assert.rejects(writeCopy(s, [{ refs: items[0].edit.refs, block: 9, action: 'remove' }], path.join(dir, 'out')));
  assert.equal(fs.readdirSync(path.join(dir, 'out')).length, 1);
});

test('ranks problems by cost', async () => {
  const s = await build('rank', [
    { at: 0, read: 0, fresh: 30000 },
    { at: 200, read: 0, fresh: 35000 },
    { at: 201, read: 35000, fresh: 1000 },
  ]);
  const v = contextView(s);
  const list = diagnose(s, profile(s), loadout(s), findings(s, v));
  assert.deepEqual(
    [...list].sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1)),
    list,
  );
  assert.ok(list.some((p) => p.id === 'idle'));
});

test('the demo exercises every kind of problem', async () => {
  const root = path.join(dir, 'demo');
  writeDemo(root, Date.UTC(2026, 0, 20));
  const shop = demoDisk(root)(`${HOME}/.claude/projects/-work-shop`);
  const files = fs
    .readdirSync(shop)
    .map((f) => path.join(shop, f))
    .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  const s = new Session(files[0]);
  await s.refresh();
  const v = contextView(s);
  assert.equal(v.unresolved, 0);
  assert.deepEqual(new Set(profile(s).events.map((e) => e.cause)), new Set(['setup', 'idle', 'compaction', 'model']));
  assert.ok(v.items.filter((i) => i.kind === 'tool_result').every((i) => i.edit));
});

test('only offers edits to items a resumed session would load', async () => {
  const s = await build('after', [
    { at: 0, read: 0, fresh: 30000 },
    { at: 1, read: 30000, fresh: 5000 },
  ]);
  assert.ok(contextView(s).items.some((i) => i.edit));
  assert.equal(contextView(s).stale, false);
  const time = new Date(Date.UTC(2026, 0, 1, 1)).toISOString();
  fs.appendFileSync(
    s.file,
    JSON.stringify({
      type: 'system',
      subtype: 'compact_boundary',
      uuid: 'end',
      parentUuid: null,
      timestamp: time,
      compactMetadata: { preservedMessages: { allUuids: ['assistant1'] } },
    }) + '\n',
  );
  await s.refresh();
  const v = contextView(s);
  assert.equal(v.stale, true);
  assert.deepEqual(
    v.items.filter((i) => i.edit).map((i) => i.preview),
    [],
  ); // reply 1 was never part of a sent request
  assert.equal([...s.places().keys()].length, 1);
});

test('compare finds the first difference between two requests', async () => {
  const s = await build('compare', [
    { at: 0, read: 0, fresh: 22000 },
    { at: 1, read: 22000, fresh: 3000 },
    { at: 200, read: 0, fresh: 28000 },
    { at: 201, read: 0, fresh: 34000, shape: 's2' },
    { at: 202, read: 0, fresh: 25000, shape: 's2', compact: true },
  ]);
  const grew = compare(s, 0, 1);
  assert.equal(grew.breaksAt, null);
  assert.equal(grew.removed.length, 0);
  assert.equal(grew.added.length, 2);
  // After a long break nothing earlier changed, yet nothing was read from cache.
  const idle = compare(s, 1, 2);
  assert.equal(idle.breaksAt, null);
  assert.equal(idle.event.cause, 'idle');
  assert.ok(idle.same > idle.sent * 0.7 && idle.read === 0);
  const tools = compare(s, 2, 3);
  assert.deepEqual(tools.breaksAt, { kind: 'tools', name: 'mcp__browser__click' });
  assert.deepEqual(
    tools.setup.map((x) => [x.op, x.name]),
    [['added', 'mcp__browser__click']],
  );
  assert.ok(tools.same < tools.sent / 2);
  const compacted = compare(s, 3, 4);
  assert.deepEqual(compacted.breaksAt, { kind: 'messages', msg: 0 });
  assert.equal(compacted.added.length, 1);
  assert.ok(compacted.removed.length > 1);
  assert.equal(compare(s, 0, 99), null);
  assert.equal(await setupText(s, 's1', 'mcp__browser__click'), '');
  assert.match(await setupText(s, 's2', 'mcp__browser__click'), /^ddd/);
});

test('line diff keeps nearby lines and folds the rest', () => {
  const a = Array.from({ length: 20 }, (_, i) => `line ${i}`);
  const b = [...a];
  b[10] = 'new line';
  assert.deepEqual(
    lineDiff(a.join('\n'), b.join('\n')).map((l) => l.op + l.text),
    ['…', ' line 8', ' line 9', '-line 10', '+new line', ' line 11', ' line 12', '…'],
  );
  assert.deepEqual(lineDiff('same', 'same'), [{ op: '…', text: '' }]);
});
