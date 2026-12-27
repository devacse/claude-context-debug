import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Session, hashMessage } from '../lib/session.mjs';
import { contextView, findings, loadout, breakEven } from '../lib/analyze.mjs';

const usage = (total) => ({ input_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: total - 2, output_tokens: 5 });
const big = 'x'.repeat(4000);
const call = (id) => ({ type: 'tool_use', id, name: 'Read', input: { file_path: 'a.txt' } });
const result = (id, text = big) => [{ type: 'tool_result', tool_use_id: id, content: text }];

function fixture() {
  const prompt = 'read a.txt twice';
  const h1 = hashMessage('user', prompt);
  const a1 = hashMessage('assistant', [{ type: 'text', text: 'ok' }, call('t1')]);
  const row = (uuid, parentUuid, type, message, extra = {}) => ({
    type,
    uuid,
    parentUuid,
    timestamp: '2026-01-01T00:00:00Z',
    message,
    ...extra,
  });
  const say = (id, content, total, requestRef) => ({
    id,
    role: 'assistant',
    model: 'm',
    content,
    usage: usage(total),
    stop_reason: 'tool_use',
    requestRef,
  });
  return [
    {
      type: 'api-request-shape',
      shapeHash: 's',
      shape: {
        system: [{ type: 'text', text: 'sys'.repeat(200) }],
        tools: [
          { name: 'Read', description: 'd'.repeat(500) },
          { name: 'mcp__srv__go', description: 'e'.repeat(500) },
          { name: 'later', defer_loading: true },
        ],
      },
    },
    row('u1', null, 'user', { role: 'user', content: prompt }),
    {
      type: 'attachment',
      uuid: 'at',
      parentUuid: 'u1',
      attachment: { type: 'mcp_instructions_delta', addedNames: ['claude.ai Gone'], addedBlocks: ['z'.repeat(300)] },
    },
    {
      type: 'api-request',
      id: 'r1',
      querySource: 'repl_main_thread',
      shapeHash: 's',
      keep: 0,
      tail: [h1],
      params: { model: 'm' },
      timestamp: '2026-01-01T00:00:00Z',
    },
    row('a1', 'at', 'assistant', say('m1', [{ type: 'text', text: 'ok' }], 600), { requestRef: 'r1' }),
    row('a2', 'a1', 'assistant', say('m1', [call('t1')], 600), { requestRef: 'r1' }),
    row('u2', 'a2', 'user', { role: 'user', content: result('t1') }),
    {
      type: 'api-request',
      id: 'r2',
      base: 'r1',
      keep: 1,
      querySource: 'repl_main_thread',
      shapeHash: 's',
      tail: [a1, hashMessage('user', result('t1'))],
      params: { model: 'm' },
      timestamp: '2026-01-01T00:00:01Z',
    },
    row('a3', 'u2', 'assistant', say('m2', [call('t2')], 2000), { requestRef: 'r2' }),
    row('u3', 'a3', 'user', { role: 'user', content: result('t2') }),
    {
      type: 'api-request',
      id: 'r3',
      base: 'r2',
      keep: 3,
      querySource: 'repl_main_thread',
      shapeHash: 's',
      tail: [hashMessage('assistant', [call('t2')]), hashMessage('user', result('t2'))],
      params: { model: 'm' },
      timestamp: '2026-01-01T00:00:02Z',
    },
    row('a4', 'u3', 'assistant', say('m3', [{ type: 'text', text: 'done' }], 3500), { requestRef: 'r3' }),
  ];
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctxdbg-'));
test.after(() => fs.rmSync(dir, { recursive: true }));
const text = (rows) => rows.map((r) => JSON.stringify(r) + '\n').join('');
async function make(name, body) {
  const f = path.join(dir, name);
  fs.writeFileSync(f, body);
  const s = new Session(f);
  await s.refresh();
  return s;
}

test('rebuilds the last request, including multi-line assistant messages', async () => {
  const s = await make('a.jsonl', text(fixture()));
  const v = contextView(s);
  assert.equal(v.source, 'request record');
  assert.equal(v.unresolved, 0);
  assert.equal(v.messages, 5);
  assert.equal(v.exact, 3500);
  const total = v.items.reduce((n, i) => n + i.tokens, 0);
  assert.ok(Math.abs(total - 3500) < 20, `items add up to ${total}`);
});

test('each request says what it led to, and which message it answers', async () => {
  const s = await make('outcomes.jsonl', text(fixture()));
  assert.deepEqual(
    [...s.outcomes()],
    [
      ['r1', { asked: 'read a.txt twice', text: 'ok', calls: [{ name: 'Read', target: 'a.txt' }], more: 0 }],
      ['r2', { asked: null, text: null, calls: [{ name: 'Read', target: 'a.txt' }], more: 0 }],
      ['r3', { asked: null, text: 'done', calls: [], more: 0 }],
    ],
  );
});
test('only a message the user wrote counts as asked', async () => {
  const change = (patch) => fixture().map((r) => (r.uuid === 'u1' ? { ...r, ...patch } : r));
  const asked = async (name, rows) => (await make(name, text(rows))).outcomes().get('r1').asked;
  assert.equal(await asked('human.jsonl', change({ origin: { kind: 'human' } })), 'read a.txt twice');
  assert.equal(await asked('meta.jsonl', change({ isMeta: true })), null);
  assert.equal(await asked('notice.jsonl', change({ origin: { kind: 'task-notification' } })), null);
  assert.equal(await asked('command.jsonl', change({ message: { role: 'user', content: '<command-name>/clear</command-name>' } })), null);
});
test('a request without a reply has an empty outcome', async () => {
  const s = await make('unanswered.jsonl', text(fixture().slice(0, -1)));
  assert.deepEqual(s.outcomes().get('r3'), { asked: null, text: null, calls: [], more: 0 });
});
test('flags a repeated result once and keeps the newest copy', async () => {
  const s = await make('b.jsonl', text(fixture()));
  const v = contextView(s);
  const f = findings(s, v);
  assert.deepEqual(
    f.list.map((x) => [x.title, x.count]),
    [['Identical results', 1]],
  );
  assert.equal(v.items[f.list[0].items[0]].msg, 2);
});

test('incremental reads match a full read, even with a half-written line', async () => {
  const body = text(fixture());
  const f = path.join(dir, 'c.jsonl');
  const s = new Session(f);
  for (const cut of [500, 2500, 6100, body.length]) {
    fs.writeFileSync(f, body.slice(0, cut));
    await s.refresh();
  }
  const full = await make('d.jsonl', body);
  assert.deepEqual(contextView(s), contextView(full));
  assert.equal(s.badLines, 0);
});

test('falls back to the active branch when there is no request record', async () => {
  const rows = fixture().filter((r) => !r.type.startsWith('api-'));
  rows.splice(2, 0, { type: 'user', uuid: 'dead', parentUuid: 'u1', message: { role: 'user', content: 'abandoned branch' } });
  const v = contextView(await make('e.jsonl', text(rows)));
  assert.equal(v.source, 'transcript');
  assert.ok(!v.items.some((i) => i.preview?.includes('abandoned')));
});

test('without a request record, each request shows what came before its own response', async () => {
  const s = await make('e2.jsonl', text(fixture().filter((r) => !r.type.startsWith('api-'))));
  const views = s.mainRequests().map((r) => contextView(s, r));
  assert.ok(views.length >= 2 && views.every((v) => v.source === 'transcript'));
  assert.deepEqual([views[0].messages, views[0].items[0].preview], [1, 'read a.txt twice']); // not empty, and not its own answer
  const sizes = views.map((v) => v.messages);
  assert.ok(
    sizes.every((n, i) => !i || n > sizes[i - 1]),
    sizes.join(),
  ); // and it grows from request to request
  assert.ok(views.at(-1).messages < contextView(s).messages); // the last answer came after the last request
});

test('joins results of parallel tool calls the way they were sent', async () => {
  const rows = fixture().slice(0, 4);
  const msg = (uuid, parentUuid, type, message, extra) => ({
    type,
    uuid,
    parentUuid,
    timestamp: '2026-01-01T00:00:00Z',
    message,
    ...extra,
  });
  const say = (content) => ({ id: 'p1', role: 'assistant', model: 'm', content, usage: usage(600) });
  rows.push(
    msg('p1', 'at', 'assistant', say([call('x1')]), { requestRef: 'r1' }),
    msg('p2', 'p1', 'assistant', say([call('x2')]), { requestRef: 'r1' }),
    msg('q2', 'p2', 'user', { role: 'user', content: result('x2', 'second') }), // finished first
    msg('q1', 'p1', 'user', { role: 'user', content: result('x1', 'first') }),
    {
      type: 'api-request',
      id: 'r2',
      base: 'r1',
      keep: 1,
      querySource: 'repl_main_thread',
      shapeHash: 's',
      tail: [
        hashMessage('assistant', [call('x1'), call('x2')]),
        hashMessage('user', [...result('x1', 'first'), ...result('x2', 'second')]),
      ],
      params: { model: 'm' },
    },
    msg('p3', 'q1', 'assistant', { ...say([{ type: 'text', text: 'done' }]), id: 'p3' }, { requestRef: 'r2' }),
  );
  const v = contextView(await make('h.jsonl', text(rows)));
  assert.equal(v.unresolved, 0);
  assert.deepEqual(
    v.items.filter((i) => i.kind === 'tool_result').map((i) => i.preview),
    ['first', 'second'],
  );
});

test('says so when content cannot be matched', async () => {
  const v = contextView(await make('f.jsonl', text(fixture().filter((r) => r.uuid !== 'u2'))));
  assert.equal(v.unresolved, 1);
  assert.equal(v.calibrated, false);
});

test('the startup is listed item by item, with its exact size', async () => {
  const s = await make('g.jsonl', text(fixture()));
  const st = loadout(s);
  assert.equal(st.total, 600);
  assert.deepEqual(st.servers.map((x) => [x.name, x.label, x.tools]).sort(), [
    ['claude_ai_Gone', 'claude.ai Gone', 0],
    ['srv', null, 1],
  ]);
  assert.deepEqual(st.tools.map((t) => t.name).sort(), ['Read', 'mcp__srv__go']);
});

test('reading only the start of a session gives the same startup as reading all of it', async () => {
  const f = path.join(dir, 'head.jsonl');
  fs.writeFileSync(f, text(fixture()));
  const head = await Session.head(f);
  assert.ok(head.offset < fs.statSync(f).size);
  assert.equal(head.mainRequests().length, 1);
  assert.deepEqual(loadout(head), loadout(await make('whole.jsonl', text(fixture()))));
});

test('break-even matches the hand calculation for cutting half', () => assert.equal(breakEven(500, 500), 39));
