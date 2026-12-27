import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentFiles, agentsOf } from '../lib/agents.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctxagents-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const main = path.join(dir, 'main.jsonl');
const at = (minute) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const usage = { input_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 998, output_tokens: 5 };
function agent(name, minute, meta, task, answer) {
  const row = (uuid, parentUuid, type, message) => ({ type, uuid, parentUuid, timestamp: at(minute), message });
  const rows = [
    row('u', null, 'user', { role: 'user', content: task }),
    ...(answer
      ? [
          row('a', 'u', 'assistant', {
            id: 'm',
            role: 'assistant',
            model: 'claude-haiku-5-5',
            content: [{ type: 'text', text: answer }],
            usage,
          }),
        ]
      : []),
  ];
  const file = path.join(dir, 'main', 'subagents', `agent-${name}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r) + '\n').join(''));
  if (meta) fs.writeFileSync(file.replace('.jsonl', '.meta.json'), JSON.stringify(meta));
  return file;
}

test('each agent says what it was asked, what it answered, and where it started', async () => {
  agent('two', 9, { agentType: 'Explore', description: 'Find the tests', parentAgentId: 'one' }, 'Find them', 'In test/');
  const first = agent(
    'one',
    5,
    { agentType: 'general', description: 'Look around' },
    '<teammate-message from="x">\nLook\n</teammate-message>',
    'Done',
  );
  agent('three', 12, null, 'Wait');
  const list = await agentsOf('main', main, [at(0), at(4), at(8)]);
  const pick = (a) => [a.id, a.name, a.type, a.by, a.at, a.requests, a.peak, a.task, a.answer];
  assert.deepEqual(list.filter((a) => a.requests).map(pick), [
    ['main/agent-one', 'Look around', 'general', null, 1, 1, 1000, 'Look', 'Done'],
    ['main/agent-two', 'Find the tests', 'Explore', 'Look around', 2, 1, 1000, 'Find them', 'In test/'],
  ]);
  assert.ok(list[1].cost > 0);
  assert.equal(list[1].model, 'claude-haiku-5-5');
  const waiting = list.find((a) => !a.requests);
  assert.deepEqual([waiting.name, waiting.type, waiting.answer, waiting.at], ['agent-three', 'agent', '', null]);
  // An agent that goes on is read again.
  fs.appendFileSync(
    first,
    JSON.stringify({
      type: 'assistant',
      uuid: 'b',
      parentUuid: 'a',
      timestamp: at(6),
      message: { id: 'm2', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'More' }], usage },
    }) + '\n',
  );
  assert.equal((await agentsOf('main', main, [at(0)])).find((a) => a.name === 'Look around').answer, 'More');
});
test('a conversation without agents has none', async () => {
  assert.deepEqual(await agentFiles(path.join(dir, 'other.jsonl')), []);
});
