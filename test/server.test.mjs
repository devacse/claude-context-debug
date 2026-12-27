import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The real server, on made-up data in a temporary folder.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ctxsrv-'));
const data = path.join(temp, 'data'); // made by the server
const files = path.join(data, 'demo', 'files');
let server;
let port;
const call = (method, url, { headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = '';
      res
        .on('data', (d) => {
          text += d;
        })
        .on('end', () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* not JSON */
          }
          resolve({ status: res.statusCode, json, text });
        });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
const own = () => ({ origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' });
const post = (url, body, headers = own()) => call('POST', url, { headers, body });

test.before(async () => {
  port = await new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
  server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url)), '--demo', '--port', String(port)], {
    env: { ...process.env, CONTEXT_DEBUG_DATA: data },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    const r = await call('GET', '/api/sessions').catch(() => null);
    if (r?.json?.usage.state === 'ready') return;
    await new Promise((r2) => setTimeout(r2, 200));
  }
  throw new Error('The server did not get ready');
});
test.after(() => {
  server?.kill();
  fs.rmSync(temp, { recursive: true, force: true });
});

const change = { project: '-work-shop', change: { kind: 'settings', items: ['tool:Workflow'] } };
const target = () => path.join(files, 'work', 'shop', '.claude', 'settings.local.json');

test('the list names each folder, and conversations say which folder they belong to', async () => {
  const { json } = await call('GET', '/api/sessions');
  assert.deepEqual(json.projects.map((p) => p.name).sort(), ['admin', 'blog', 'notes', 'shop']);
  assert.ok(json.sessions.every((s) => ['-work-shop', '-work-shop-admin', '-work-blog', '-work-notes'].includes(s.folder)));
  assert.equal((await call('GET', '/api/project?id=-work-blog')).json.name, 'blog');
  assert.deepEqual((await call('GET', '/api/project?id=..%2F..%2Fetc')).json, { empty: true });
  const all = (await call('GET', '/api/project?id=*')).json;
  assert.ok(all.rows.some((r) => r.id === 'skill:shop-release' && r.suggest) && all.settings.endsWith('/.claude/settings.json'));
});

test('only the tool’s own page may ask for a change', async () => {
  const refused = [
    {},
    { 'content-type': 'application/json' },
    { ...own(), origin: 'https://example.com' },
    { ...own(), origin: `http://localhost:${port + 1}` },
    { ...own(), origin: 'null' },
    { ...own(), 'content-type': 'text/plain' },
    { ...own(), 'content-type': 'application/x-www-form-urlencoded' },
    { ...own(), host: 'evil.example' },
    { ...own(), host: `evil.example:${port}` },
  ];
  for (const route of ['/api/change/preview', '/api/change/apply', '/api/change/undo', '/api/tighten', '/api/trim', '/api/edit']) {
    for (const headers of refused) assert.equal((await post(route, change, headers)).status, 403, `${route} ${JSON.stringify(headers)}`);
  }
  assert.equal(fs.existsSync(target()), false);
  assert.equal((await call('GET', '/', { headers: { host: 'evil.example' } })).status, 403);
  assert.equal((await call('PUT', '/api/change/apply', { headers: own(), body: change })).status, 405);
  assert.equal((await call('GET', '/api/change/apply')).status, 404); // a link or an image tag cannot trigger a change
});

test('a change is previewed, applied only in the state it was previewed in, and undone', async () => {
  const view = (await post('/api/change/preview', change)).json;
  assert.deepEqual(
    view.files.map((f) => [f.file, f.isNew, f.before]),
    [['/work/shop/.claude/settings.local.json', true, null]],
  );
  assert.equal(fs.existsSync(target()), false); // looking writes nothing
  for (const before of [undefined, [], ['0'.repeat(64)], [null, null]]) {
    const r = await post('/api/change/apply', { ...change, before });
    assert.equal(r.status, 500, JSON.stringify(before));
    assert.match(r.json.error, /Look at the change first|has changed since the preview/);
  }
  assert.equal(fs.existsSync(target()), false);
  const done = await post('/api/change/apply', { ...change, before: view.files.map((f) => f.before) });
  assert.equal(done.status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(target(), 'utf8')), { permissions: { deny: ['Workflow'] } });
  const page = (await call('GET', '/api/project?id=-work-shop')).json;
  assert.deepEqual(
    page.changes.map((c) => [c.id, c.title, c.files]),
    [[done.json.id, 'Switched off Workflow', ['/work/shop/.claude/settings.local.json']]],
  );
  assert.equal((await post('/api/change/undo', { change: done.json.id })).status, 200);
  assert.equal(fs.existsSync(target()), false);
  assert.equal((await post('/api/change/undo', { change: done.json.id })).status, 500);
});

test('a request cannot point a change at a file of its own choosing', async () => {
  const outside = path.join(data, 'outside.md');
  fs.writeFileSync(outside, '# Mine\n\nKeep out.\n');
  const tries = [
    { project: '-work-shop', change: { kind: 'remove', file: outside, section: 'x' } },
    { project: '-work-shop', change: { kind: 'move', file: '../../outside.md', section: 'x' } },
    { project: '-work-shop', change: { kind: 'rewrite', file: outside, sections: [{ key: 'x', text: 'gone' }] } },
    { project: outside, change: { kind: 'settings', items: ['tool:Workflow'] } },
    { project: '-work-nowhere', change: { kind: 'settings', items: ['tool:Workflow'] } },
    { project: '*', change: { kind: 'keep', items: [{ id: 'skill:shop-release', keep: [outside] }] } },
    { project: '*', change: { kind: 'keep', items: [{ id: outside, keep: [] }] } },
    { project: '-work-shop' },
    {},
  ];
  for (const body of tries)
    for (const route of ['/api/change/preview', '/api/change/apply'])
      assert.equal((await post(route, { ...body, before: [null] })).status, 500, JSON.stringify(body));
  // Extra fields that look like paths are ignored: the file is still the folder's own settings file.
  const view = (
    await post('/api/change/preview', {
      project: '-work-shop',
      change: { kind: 'settings', items: ['tool:Workflow'], file: outside, path: outside, shared: outside },
    })
  ).json;
  assert.deepEqual(
    view.files.map((f) => f.file),
    ['/work/shop/.claude/settings.json'],
  );
  assert.equal(fs.readFileSync(outside, 'utf8'), '# Mine\n\nKeep out.\n');
  assert.equal((await post('/api/tighten', { project: '-work-shop', file: outside })).status, 404); // Claude is never sent a file the folder does not load
  // Whatever was tried, nothing was written, and nothing exists outside the demo data.
  assert.equal(fs.existsSync(path.join(files, 'work', 'shop', '.claude')), false);
  assert.deepEqual(fs.readdirSync(data).sort(), ['demo', 'outside.md']);
});

test('the trial settings file goes to the tool’s own folder', async () => {
  const { json } = await call('GET', '/api/sessions');
  const id = json.sessions.find((s) => s.folder === '-work-shop').id;
  const start = (await call('GET', `/api/session?id=${id}`)).json.startup;
  assert.ok(start.items.some((i) => i.id === 'skill:blog-draft' && i.verdict === 'elsewhere' && i.fix));
  const r = await post('/api/trim', { id, items: ['skill:blog-draft', 'tool:Workflow'] });
  assert.equal(path.dirname(r.json.file), path.join(data, 'demo'));
  assert.deepEqual(JSON.parse(fs.readFileSync(r.json.file, 'utf8')), {
    permissions: { deny: ['Workflow'] },
    skillOverrides: { 'blog-draft': 'user-invocable-only' },
  });
  const cut = (await call('GET', `/api/skills?id=${id}`)).json.skills;
  assert.ok(
    cut.length > 5 && cut.every((s) => s.after.length === 200 && s.after.endsWith('…') && s.before.startsWith(s.after.slice(0, -1))),
  );
});

test('live capture is switched on and off through the settings, only from this page', async () => {
  assert.equal((await post('/api/capture', { action: 'start' }, { ...own(), origin: 'http://evil.example' })).status, 403);
  assert.equal((await post('/api/capture', { action: 'constructor' })).status, 404);
  assert.equal((await call('GET', '/api/capture')).json.on, false);
  assert.equal((await post('/api/capture', { action: 'start' })).json.on, true);
  assert.equal((await call('GET', '/api/sessions')).json.capturing, true);
  assert.equal((await post('/api/capture', { action: 'stop' })).json.on, false);
  assert.equal((await call('GET', '/api/captured?request=none')).status, 404);
});

test(
  'only the user can open the folder with saved conversations',
  { skip: process.platform === 'win32' && 'Windows has no such modes' },
  () => {
    assert.equal(fs.statSync(data).mode & 0o777, 0o700);
  },
);
test('an address cannot lead to other files', async () => {
  for (const url of ['/api/session?id=../../../x', '/api/captured?request=../../x', '/assets/..%2f..%2fserver.mjs'])
    assert.equal((await call('GET', url)).status, 404, url);
  assert.deepEqual((await call('GET', '/api/project?id=../..')).json, { empty: true });
  assert.equal((await call('GET', '/api/sessions', { headers: { host: 'evil.example' } })).status, 403);
});
