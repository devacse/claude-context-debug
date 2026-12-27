import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanFile, summarize } from '../lib/usage.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctxuse-'));
test.after(() => fs.rmSync(dir, { recursive: true }));
const NOW = Date.UTC(2026, 5, 30);
const SINCE = NOW - 30 * 864e5;
const at = (daysAgo, minutes = 0) => new Date(NOW - daysAgo * 864e5 + minutes * 60000).toISOString();
const usage = (read, fresh, out = 100) => ({
  input_tokens: 0,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: fresh,
  cache_creation: { ephemeral_1h_input_tokens: fresh, ephemeral_5m_input_tokens: 0 },
  output_tokens: out,
});
const reply = (id, time, u, content = [{ type: 'text', text: 'ok' }], more = {}) => ({
  type: 'assistant',
  timestamp: time,
  cwd: '/work/shop',
  message: { id, role: 'assistant', model: 'claude-opus-5-6', content, usage: u },
  ...more,
});
const call = (name, input = {}) => ({ type: 'tool_use', id: name, name, input });
const write = (name, rows) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, rows.map((r) => JSON.stringify(r) + '\n').join(''));
  return f;
};

test('a session is read for what it used, how it started and what its requests added up to', async () => {
  const s = await scanFile(
    write('a.jsonl', [
      { type: 'user', timestamp: at(2), message: { role: 'user', content: '<command-name>/release</command-name>\nShip it' } },
      reply('m1', at(2), usage(0, 30000), [{ type: 'text', text: 'first' }]),
      reply('m1', at(2), usage(0, 30000, 240), [call('Skill', { skill: 'changelog' })]), // the same response on a second line
      reply('m2', at(2, 1), usage(30000, 2000), [call('Agent', { subagent_type: 'reviewer' }), call('mcp__tracker__search')]),
      { type: 'system', subtype: 'compact_boundary', timestamp: at(2, 2) },
      reply('m3', at(2, 3), usage(1000, 24000)), // most was written again, but that is the compaction, not a lost cache
      reply('m4', at(2, 300), usage(0, 25000)), // nothing read after a long break: a lost cache
    ]),
    SINCE,
  );
  assert.deepEqual(s.found, {
    'skill:release': 1,
    'tool:Skill': 1,
    'skill:changelog': 1,
    'tool:Agent': 1,
    'agent:reviewer': 1,
    'tool:mcp__tracker__search': 1,
  });
  assert.deepEqual(s.start, { time: at(2), tokens: 30000, model: 'claude-opus-5-6', cwd: '/work/shop' });
  assert.equal(s.stats.requests, 4);
  assert.equal(s.stats.tokens, 30000 + 32000 + 25000 + 25000);
  assert.equal(s.stats.read, 31000);
  assert.equal(s.stats.output, 240 + 100 + 100 + 100);
  assert.deepEqual([s.stats.losses, s.stats.compactions], [1, 1]);
  // Opus 5.6: $4 input, $0.20 read, $20 output per million; one-hour cache writes cost twice the input price.
  const hand = (81000 * 8 + 31000 * 0.2 + 540 * 20) / 1e6;
  assert.ok(Math.abs(s.stats.cost - hand) < 1e-9, `${s.stats.cost} is not ${hand}`);
  // The first 30,000 tokens: written once, read once, then twice in a request of 25,000 that was mostly written again.
  const start = (30000 * 8 + 30000 * 0.2 + (1000 * 0.2 + 24000 * 8) + 25000 * 8) / 1e6;
  assert.ok(Math.abs(s.stats.startCost - start) < 1e-9, `${s.stats.startCost} is not ${start}`);
});

test('requests and use from before the period are left out', async () => {
  const s = await scanFile(
    write('old.jsonl', [reply('m1', at(40), usage(0, 30000), [call('Read')]), reply('m2', at(1), usage(30000, 100), [call('Edit')])]),
    SINCE,
  );
  assert.deepEqual(s.found, { 'tool:Edit': 1 });
  assert.equal(s.stats.requests, 1);
  assert.equal(s.start.time, at(40));
});

test('damaged lines, side responses and unknown models do not break a scan', async () => {
  const s = await scanFile(
    write('odd.jsonl', [
      { broken: true },
      reply('m0', at(1), usage(0, 500), [], { isSidechain: true }),
      { ...reply('m1', at(1), usage(0, 900)), message: { id: 'm1', model: '<synthetic>', content: [], usage: usage(0, 900) } },
      { ...reply('m2', at(1), usage(0, 700)), message: { id: 'm2', model: 'some-other-model', content: [], usage: usage(0, 700) } },
    ]),
    SINCE,
  );
  assert.equal(s.start.tokens, 700); // a subagent's response is never a session's start
  assert.deepEqual([s.stats.requests, s.stats.unpriced, s.stats.cost], [2, 1, (500 * 8 + 100 * 20) / 1e6]);
});

const scan = (found, start, stats = {}) => ({
  found,
  start: start && { time: start, tokens: 20000, model: 'm', cwd: stats.cwd || '/work/shop' },
  stats: { requests: 1, tokens: 100, read: 50, output: 5, cost: 1, losses: 0, compactions: 0, unpriced: 0, startCost: 0.5, ...stats },
});
test('use is added up per folder, and a subagent counts for the session that started it', () => {
  const r = summarize(
    [
      { dir: 'shop', session: 's1', main: true, scan: scan({ 'skill:release': 2, 'tool:Bash': 4 }, at(3)) },
      { dir: 'shop', session: 's1', main: false, scan: scan({ 'skill:release': 1, 'agent:reviewer': 1 }, null, { cost: 0.25 }) },
      { dir: 'shop', session: 's2', main: true, scan: scan({ 'tool:Bash': 1 }, at(1)) },
      { dir: 'blog', session: 'b1', main: true, scan: scan({ 'skill:draft': 1, 'tool:Bash': 2 }, at(2), { cwd: '/work/blog' }) },
      { dir: 'idle', session: 'i1', main: true, scan: scan({}, at(50), { requests: 0 }) },
    ],
    30,
    SINCE,
  );
  assert.deepEqual(r.used['skill:release'].by, { shop: { calls: 3, sessions: 1 } });
  assert.deepEqual(r.used['tool:Bash'].by, { shop: { calls: 5, sessions: 2 }, blog: { calls: 2, sessions: 1 } });
  assert.deepEqual(r.used['agent:reviewer'].by.shop, { calls: 1, sessions: 1 });
  const shop = r.projects.find((p) => p.id === 'shop');
  assert.deepEqual(
    [shop.sessions, shop.requests, shop.cost, shop.agentCost, shop.startCost, shop.latest, shop.path],
    [2, 3, 2.25, 0.25, 1, 's2', '/work/shop'],
  );
  assert.deepEqual(
    r.projects.map((p) => p.id),
    ['shop', 'blog'],
  ); // a folder without a request in the period is not listed
  assert.equal(r.sessionCount, 3);
  assert.deepEqual(r.spent, { s1: 200, s2: 100, b1: 100, i1: 100 }); // a conversation's subagents count towards it
  assert.deepEqual(
    r.starts.map((s) => [s.id, s.project]),
    [
      ['s1', 'shop'],
      ['b1', 'blog'],
      ['s2', 'shop'],
    ],
  );
});
