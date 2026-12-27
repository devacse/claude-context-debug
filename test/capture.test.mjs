import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Capture } from '../lib/capture.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ctxcap-'));
test.after(() => fs.rmSync(root, { recursive: true }));
let made = 0;
// A capture with its own folder. The long grace keeps the second half of a stop from running by itself.
function setup(settings, options) {
  const dir = path.join(root, String(++made));
  fs.mkdirSync(dir);
  const file = path.join(dir, 'settings.json');
  if (settings != null) fs.writeFileSync(file, settings);
  const c = new Capture({ settings: file, store: path.join(dir, 'store'), grace: 1e6, ...options });
  return { c, file, text: () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null) };
}
const valueIn = (text) => JSON.parse(text).env?.OTEL_LOG_RAW_API_BODIES;
// What Claude Code leaves behind for one answered request.
function save(c, id, { usage = { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 7 } } = {}) {
  fs.writeFileSync(path.join(c.dir, `${id}.request.json`), JSON.stringify({ messages: [{ role: 'user', content: id }] }));
  fs.writeFileSync(path.join(c.dir, `${id}.response.json`), JSON.stringify({ content: [], usage, stop_reason: 'end_turn' }));
  const line = { timestamp: '2026-01-01T00:00:00Z', session_id: 's', query_source: 'repl_main_thread', model: 'm', request_id: id };
  fs.appendFileSync(
    path.join(c.dir, 'index.jsonl'),
    `${JSON.stringify({ ...line, request_file: `${id}.request.json`, response_file: `${id}.response.json` })}\n`,
  );
}

test('start adds one line, stop writes "0" first and then puts the file back exactly', async () => {
  const before = '{\n  "model": "opus",\n  "env": { "FOO": "1" }\n}\n';
  const { c, text } = setup(before);
  await c.start();
  assert.equal(valueIn(text()), c.value);
  assert.deepEqual([JSON.parse(text()).env.FOO, await c.isOn()], ['1', true]);
  await c.stop();
  assert.deepEqual([valueIn(text()), await c.isOn()], ['0', false]); // running sessions only stop when they see this
  await c.finish();
  assert.equal(text(), before);
});
test('a settings file that did not exist is gone again after a stop', async () => {
  const { c, text } = setup(null);
  await c.start();
  await c.stop();
  await c.finish();
  assert.equal(text(), null);
});
test('what else was written to the settings while capturing stays', async () => {
  const { c, file, text } = setup('{}');
  await c.start();
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(text()), theme: 'light' }));
  await c.stop();
  await c.finish();
  assert.deepEqual(JSON.parse(text()), { theme: 'light' });
});
test('a stop that was cut off is finished by the next start of the tool', async () => {
  const { c, file, text } = setup('{}');
  await c.start();
  await c.stop();
  await new Capture({ settings: file, store: path.dirname(c.stateFile) }).finish();
  assert.deepEqual(JSON.parse(text()), {});
});
test('starting again right after a stop captures again, and starting twice changes nothing', async () => {
  const { c, text } = setup('{}');
  await c.start();
  await c.stop();
  await c.start();
  await c.start();
  assert.equal(valueIn(text()), c.value);
  await c.stop();
  await c.finish();
  assert.deepEqual(JSON.parse(text()), {});
});
test('a capture the user set up is left alone', async () => {
  const mine = '{"env":{"OTEL_LOG_RAW_API_BODIES":"file:/my/own"}}';
  const { c, text } = setup(mine);
  await assert.rejects(c.start(), /somewhere else: file:\/my\/own/);
  await c.stop();
  assert.equal(text(), mine);
});
test('saved requests are listed newest first, with their bodies, past half-written lines', async () => {
  const { c } = setup('{}');
  await c.start();
  save(c, 'r1');
  save(c, 'r2');
  fs.appendFileSync(path.join(c.dir, 'index.jsonl'), '{"request_id":"r3","mod');
  const s = await c.status();
  assert.deepEqual([s.on, s.count, s.list.map((e) => e.id)], [true, 2, ['r2', 'r1']]);
  assert.deepEqual([s.list[0].usage.total, s.list[0].usage.read, s.list[0].stop], [100, 90, 'end_turn']);
  assert.ok(s.bytes > 0 && s.since && !s.list[0].files);
  assert.equal((await c.bodies('r1')).request.messages[0].content, 'r1');
  assert.equal(await c.bodies('nope'), null);
});
test('a file name in the index cannot lead out of the folder', async () => {
  const { c } = setup('{"secret":true}');
  await c.start();
  const line = { request_id: 'x', request_file: '../../settings.json', response_file: '../../settings.json' };
  fs.appendFileSync(path.join(c.dir, 'index.jsonl'), `${JSON.stringify(line)}\n`);
  assert.equal(await c.bodies('x'), null);
});
test('closing the tool stops capture and cleans up the settings', async () => {
  const { c, text } = setup('{}', { grace: 20 });
  await c.start();
  let seen = null;
  await c.close(() => {
    seen = valueIn(text());
  });
  assert.deepEqual([seen, JSON.parse(text())], ['0', {}]); // "0" is there before the wait
});
test('closing the tool does nothing when capture is off', async () => {
  const { c, text } = setup('{"theme":"light"}');
  await c.close(() => assert.fail('nothing to wait for'));
  assert.equal(text(), '{"theme":"light"}');
});
test('clear deletes the saved files and nothing else', async () => {
  const { c } = setup('{}');
  await c.start();
  save(c, 'r1');
  fs.writeFileSync(path.join(c.dir, 'my notes.txt'), 'keep');
  await c.clear();
  assert.deepEqual(fs.readdirSync(c.dir), ['my notes.txt']);
  assert.deepEqual([(await c.status()).count, (await c.status()).bytes], [0, 0]);
});
test('capture stops by itself at the limit', async () => {
  const { c, text } = setup('{}', { limit: 200 });
  await c.start();
  await c.guard();
  assert.ok(await c.isOn());
  save(c, 'r1');
  await c.guard();
  assert.deepEqual([valueIn(text()), (await c.status()).full], ['0', true]);
});
