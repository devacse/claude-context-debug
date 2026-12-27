#!/usr/bin/env node
// Local dashboard for Claude Code sessions. Sessions are only read. Its own files go to its own folder.
// The only files it changes elsewhere are settings and instruction files, after the user approved the exact change.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import v8 from 'node:v8';
import vm from 'node:vm';
import { Worker } from 'node:worker_threads';
import { capped, contextView, findings, loadout } from './lib/analyze.mjs';
import { Capture } from './lib/capture.mjs';
import { apply, undo } from './lib/changes.mjs';
import { demoDisk, HOME as DEMO_HOME, writeDemo } from './lib/demo.mjs';
import { compare, lineDiff, setupText } from './lib/diff.mjs';
import { stepsFor } from './lib/fix.mjs';
import { fileFor, plan, preview, proposal } from './lib/plan.mjs';
import { costliest, diagnose, PARTS, profile } from './lib/profile.mjs';
import { agentFiles, agentMeta, agentsOf } from './lib/agents.mjs';
import { isUntouched, tidyCopies } from './lib/edit.mjs';
import { readNotes, saveNotes, trimmedCopy } from './lib/notes.mjs';
import { canOpen, openClaude } from './lib/terminal.mjs';
import { ALL, everywherePage, folderName, itemsFor, projectList, projectPage } from './lib/project.mjs';
import { Session, skillLines } from './lib/session.mjs';
import { change } from './lib/settings.mjs';
import { tighten } from './lib/tighten.mjs';

// Reading a long session makes a lot of short-lived data. Clearing it more often halves the memory used, for the same speed.
v8.setFlagsFromString('--semi-space-growth-factor=1');
// Node keeps memory it no longer needs until it runs short. This gives it back to the computer shortly after the work is done.
v8.setFlagsFromString('--expose-gc');
const collect = vm.runInNewContext('gc');
let resting;
const giveBack = () => {
  clearTimeout(resting);
  resting = setTimeout(collect, 1500).unref();
};

const here = path.dirname(fileURLToPath(import.meta.url));
const { values: flags } = parseArgs({
  options: { port: { type: 'string', short: 'p' }, demo: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
});
if (flags.help) {
  console.log(`Usage: claude-context-debug [--port 4477] [--demo]

  --port, -p  Port to listen on (or set PORT)
  --demo      Use made-up sessions instead of yours`);
  process.exit(0);
}
const PORT = Number(flags.port || process.env.PORT || 4477);
const HOME = process.env.CONTEXT_DEBUG_DATA || path.join(os.homedir(), '.claude-context-debug');
const DATA = flags.demo ? path.join(HOME, 'demo') : HOME;
// Demo folders are made-up paths that live inside the demo data, so a change tried there can never reach a real file.
const disk = flags.demo ? demoDisk(DATA) : (p) => p;
const USER = flags.demo ? DEMO_HOME : os.homedir();
// Claude Code's own folder, as sessions name it and as it is on this computer.
const REAL_CONFIG = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const CONFIG_SHOWN = flags.demo ? `${DEMO_HOME}/.claude` : REAL_CONFIG;
const CONFIG = disk(CONFIG_SHOWN);
const ROOT = path.join(CONFIG, 'projects');
// What is kept here can hold whole conversations, so on a shared computer only this user may open the folder.
fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
if (flags.demo) writeDemo(DATA);
const EDITS = path.join(DATA, 'edited');
const NOTES = path.join(DATA, 'notes');
const TRIM = path.join(DATA, 'trimmed-settings.json');
const DAYS = 30;
const capture = new Capture({ settings: path.join(CONFIG, 'settings.json'), store: DATA });
// Capture of the real conversations. A demo only looks at it, to say when it was left on.
const realCapture = flags.demo ? new Capture({ settings: path.join(REAL_CONFIG, 'settings.json'), store: HOME }) : capture;
let leftOn = false; // it was on when this tool started, so the last run did not end properly

const known = new Map(); // id -> { file, mtime, size, project, parent }
const heads = new Map(); // id -> cached title
const open = new Map(); // id -> { session, at }, most recent last
const KEEP = { count: 2, ms: 5 * 60000 }; // reading one again takes a second or two, so few are kept, and none for long
let usage = { state: 'scanning', files: 0 };
let scanning = false;
// What the project pages work from. "usage" is only there once a scan has finished.
const ctx = {
  get usage() {
    return usage.state === 'ready' ? usage : null;
  },
  config: CONFIG,
  configShown: CONFIG_SHOWN,
  store: path.join(DATA, 'changes'),
  disk,
  home: USER,
  state: flags.demo || process.env.CLAUDE_CONFIG_DIR ? path.join(CONFIG, '.claude.json') : path.join(os.homedir(), '.claude.json'),
};

// Runs again when a page asks and the last result is over half a minute old. The old result stays in use until the new one is in.
function runUsageScan() {
  if (scanning || Date.now() - (usage.at || 0) < 30000) return;
  scanning = true;
  const w = new Worker(path.join(here, 'lib/usage-worker.mjs'), {
    workerData: { root: ROOT, cacheFile: path.join(DATA, 'usage-cache.json'), days: DAYS },
  });
  w.on('message', (m) => {
    if (m.done) {
      usage = { state: 'ready', at: Date.now(), ...m };
      usage.list = projectList(ctx);
      scanning = false;
      giveBack();
    } else if (usage.state !== 'ready') usage = { ...usage, files: m.progress };
  });
  w.on('error', (e) => {
    scanning = false;
    if (usage.state !== 'ready') usage = { state: 'failed', error: e.message };
  });
}

async function listSessions() {
  const rows = [];
  for (const d of await fs.promises.readdir(ROOT, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    for (const f of await fs.promises.readdir(path.join(ROOT, d.name))) {
      if (f.endsWith('.jsonl')) rows.push({ id: f.slice(0, -6), project: d.name, file: path.join(ROOT, d.name, f) });
    }
  }
  await Promise.all(
    rows.map(async (r) => {
      const st = await fs.promises.stat(r.file).catch(() => null);
      r.mtime = st?.mtimeMs || 0;
      r.size = st?.size || 0;
    }),
  );
  // Smaller versions live in this tool's folder. They are conversations of their own once Claude Code went on in them.
  for (const f of await fs.promises.readdir(EDITS).catch(() => [])) {
    const file = path.join(EDITS, f);
    const st = await fs.promises.stat(file).catch(() => null);
    if (!f.endsWith('.jsonl') || !st || (await isUntouched(file, st.size))) continue;
    const r = { id: f.slice(0, -6), file, mtime: st.mtimeMs, size: st.size };
    const { cwd } = await headOf(r);
    if (cwd) rows.push({ ...r, project: folderName(cwd) });
  }
  rows.sort((a, b) => b.mtime - a.mtime);
  for (const r of rows) known.set(r.id, r);
  const list = [];
  // One after the other, so that the starts of hundreds of files are not in memory together.
  for (const r of rows) {
    const { title, cwd } = await headOf(r);
    list.push({
      id: r.id,
      folder: r.project,
      project: cwd ? cwd.split(/[\\/]/).filter(Boolean).at(-1) : r.project,
      path: cwd || r.project,
      mtime: r.mtime,
      size: r.size,
      live: Date.now() - r.mtime < 180000,
      title,
    });
  }
  return list;
}

const lastMatch = (text, re) => {
  const m = [...text.matchAll(re)].at(-1);
  return m ? JSON.parse(`"${m[1]}"`) : null;
};
// A conversation without a title is named after its first real message.
function firstPrompt(text) {
  for (const line of text.split('\n')) {
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type !== 'user' || o.isMeta) continue;
    const c = o.message?.content;
    const t = (typeof c === 'string' ? [c] : (c || []).filter((b) => b.type === 'text').map((b) => b.text)).find(
      (x) => x.trim() && !x.trim().startsWith('<'),
    );
    if (t) return t.trim().replace(/\s+/g, ' ').slice(0, 80);
  }
  return null;
}
async function headOf(r) {
  const hit = heads.get(r.id);
  if (hit && (hit.size === r.size || Date.now() - hit.at < 60000)) return hit;
  let title = hit?.title || null;
  let cwd = hit?.cwd || null;
  const fh = await fs.promises.open(r.file, 'r').catch(() => null);
  if (!fh) return { title, cwd };
  try {
    const n = Math.min(r.size, 131072);
    const buf = Buffer.alloc(n);
    await fh.read(buf, 0, n, r.size - n);
    const text = buf.toString('utf8');
    title = lastMatch(text, /"(?:customTitle|aiTitle)":"((?:[^"\\]|\\.)*)"/g) || title;
    cwd = lastMatch(text, /"cwd":"((?:[^"\\]|\\.)*)"/g) || cwd;
    if (!title) {
      await fh.read(buf, 0, n, 0);
      title = firstPrompt(buf.toString('utf8'));
    }
  } catch {
    /* keep the previous title */
  } finally {
    await fh.close();
  }
  const head = { title, cwd, size: r.size, at: Date.now() };
  heads.set(r.id, head);
  return head;
}

async function locate(id) {
  if (!/^[\w-]+(\/[\w-]+)?$/.test(id || '')) return null;
  const [main, sub] = id.split('/');
  if (!known.has(main)) await listSessions();
  const r = known.get(main);
  if (!r) return null;
  if (!sub) return r.file;
  const file = path.join(r.file.slice(0, -6), 'subagents', sub + '.jsonl');
  return fs.existsSync(file) ? file : null;
}

async function load(id) {
  const file = await locate(id);
  if (!file) return null;
  const s = open.get(id)?.session || new Session(file);
  open.delete(id);
  open.set(id, { session: s, at: Date.now() });
  while (open.size > KEEP.count) open.delete(open.keys().next().value);
  const from = s.offset;
  await s.refresh();
  if (s.offset - from > 5e6) giveBack();
  return s;
}

const routes = {
  '/api/sessions': async () => ({
    sessions: (await listSessions()).map((s) => ({ ...s, tokens: usage.spent?.[s.id] })),
    usage: { state: usage.state, files: usage.files, error: usage.error, days: DAYS, sessionCount: usage.sessionCount },
    starts: usage.starts || [],
    projects: usage.list || [],
    root: ROOT,
    demo: !!flags.demo,
    capturing: await capture.isOn(),
    leftOn: leftOn && (await realCapture.isOn()),
  }),
  '/api/session': async (q) => {
    const s = await load(q.get('id'));
    if (!s) return null;
    const prof = profile(s);
    const view = contextView(s, undefined, prof.carry);
    const found = findings(s, view);
    const start = startOf(s, q.get('id'));
    const mainAt = new Map(prof.points.map((p, i) => [p.id, i]));
    const outcomes = s.outcomes();
    const notes = await readNotes(NOTES, q.get('id'));
    const isAgent = q.get('id').includes('/');
    return {
      id: q.get('id'),
      folder: known.get(q.get('id').split('/')[0]).project,
      version: s.version,
      title: s.title,
      meta: s.meta,
      badLines: s.badLines,
      compactions: s.compactions.length,
      partNames: PARTS,
      context: view,
      findings: found,
      startup: start,
      usageState: usage.state,
      requestCount: s.requests.length,
      profile: {
        points: prof.points,
        events: prof.events,
        cost: prof.cost,
        parts: prof.parts,
        sources: prof.sources,
        resent: prof.resent,
        unpriced: prof.unpriced,
        priced: prof.priced,
      },
      problems: diagnose(s, prof, start, found),
      costliest: costliest(s, prof),
      requests: s.requests.map((r) => ({
        id: r.id,
        main: mainAt.get(r.id),
        time: r.time,
        source: r.source,
        model: r.model,
        effort: r.effort,
        stop: r.stop,
        total: r.usage?.total,
        output: r.usage?.output,
        ...outcomes.get(r.id),
      })),
      agents: isAgent ? 0 : (await agentFiles(s.file)).length,
      agent: isAgent ? await agentMeta(s.file).then((m) => ({ name: m.description || m.name, type: m.agentType })) : null,
      notes: { edits: notes.edits.filter((e) => validRefs(s, e.refs)), done: notes.done, opened: notes.opened },
    };
  },
  '/api/project': async (q) => {
    runUsageScan();
    if (!ctx.usage) return { scanning: true };
    return q.get('id') === ALL ? everywherePage(ctx) : (await projectPage(ctx, q.get('id'))) || { empty: true };
  },
  // What the cap would do to each skill description in a session's list: the text now and the text after.
  '/api/skills': async (q) => {
    const s = await load(q.get('id'));
    if (!s) return null;
    const rows = await Promise.all(
      s.attachments
        .slice(0, s.startupCount ?? undefined)
        .filter((x) => x.a.type === 'skill_listing')
        .map((x) => s.read(x.ref)),
    );
    return {
      skills: rows
        .flatMap((o) => skillLines(o.attachment.content))
        .map(({ name, text }) => ({ name, before: text, after: capped(text) }))
        .filter((x) => x.before !== x.after),
    };
  },
  '/api/at': async (q) => {
    const s = await load(q.get('id'));
    const i = Number(q.get('request'));
    const r = s && Number.isInteger(i) && s.mainRequests()[i];
    if (!r) return null;
    const point = profile(s).points[i];
    const context = contextView(s, r, profile(s).carry);
    // Messages after the shared start are what this request added.
    return { i, kept: point.added == null ? null : context.messages - point.added, dropped: point.dropped, context };
  },
  '/api/compare': async (q) => {
    const s = await load(q.get('id'));
    const [a, b] = ['a', 'b'].map((k) => Number(q.get(k)));
    return s && Number.isInteger(a) && Number.isInteger(b) ? compare(s, a, b) : null;
  },
  '/api/setup-diff': async (q) => {
    const s = await load(q.get('id'));
    if (!s) return null;
    const [a, b] = await Promise.all(['a', 'b'].map((k) => setupText(s, q.get(k), q.get('name'))));
    return a == null || b == null ? null : { lines: lineDiff(a, b).slice(0, 2000) };
  },
  '/api/agents': async (q) => {
    const s = await load(q.get('id'));
    if (!s || q.get('id').includes('/')) return null;
    return agentsOf(
      q.get('id'),
      s.file,
      profile(s).points.map((p) => p.time),
    );
  },
  '/api/item': async (q) => {
    const s = await load(q.get('id'));
    if (!s) return null;
    const refs = (q.get('refs') || '')
      .split(';')
      .filter(Boolean)
      .map((p) => p.split(',').map(Number));
    if (!validRefs(s, refs)) return null;
    const content = [];
    for (const ref of refs) {
      const c = (await s.read(ref)).message?.content;
      content.push(...(typeof c === 'string' ? [{ type: 'text', text: c }] : c || []));
    }
    return { content };
  },
  '/api/capture': () => captured(),
  '/api/captured': (q) => capture.bodies(q.get('request')),
  '/api/request': async (q) => {
    const s = await load(q.get('id'));
    const r = s?.requestById.get(q.get('request'));
    if (!r) return null;
    const full = await capture.bodies(r.requestId);
    if (full) return { source: 'raw traffic', ...full };
    const read = async (refs) => (await Promise.all(refs.map((x) => s.read(x)))).map((o) => o.message);
    const sent = [];
    for (const h of r.tail) sent.push(...(s.hashes.has(h) ? await read(s.hashes.get(h).refs) : [{ unresolved: h }]));
    const answer = await read(r.responseRefs || []);
    return {
      source: 'session file',
      request: { params: r.ref ? (await s.read(r.ref)).params : null, earlier_messages_reused: r.keep, new_messages: sent },
      response: answer.length ? { ...answer.at(-1), content: answer.flatMap((m) => m.content) } : null,
    };
  },
};

const actions = {
  '/api/notes': async ({ id, edits, done, opened }) => {
    const s = await load(id);
    if (!s) return null;
    if (Array.isArray(edits) && edits.some((e) => !validRefs(s, e?.refs || []))) throw new Error('Bad edit list');
    return saveNotes(NOTES, id, { edits, done, opened });
  },
  // Makes the smaller version and opens Claude Code with it. If no window can be opened, the page shows the command.
  '/api/continue': async ({ id }) => {
    const s = await load(id);
    if (!s) return null;
    const { cwd } = s.meta;
    await tidyCopies(EDITS);
    const { file, applied } = await trimmedCopy(NOTES, EDITS, id, s.file);
    if (!canOpen || flags.demo) return { file, applied, cwd, opened: false };
    return openClaude({ cwd, file }).then(
      () => ({ file, applied, cwd, opened: true }),
      (e) => ({ file, applied, cwd, opened: false, why: e.message }),
    );
  },
  // Switches live capture on or off, or deletes what it saved.
  '/api/capture': async ({ action }) => {
    if (!['start', 'stop', 'clear'].includes(action)) return null;
    await capture[action]();
    if (!flags.demo) leftOn = false;
    return captured();
  },
  // A settings file for one trial session with "claude --settings". It goes to this tool's own folder.
  '/api/trim': async ({ id, items }) => {
    const s = await load(id);
    const start = s && startOf(s, id);
    if (!start?.items || !Array.isArray(items)) return null;
    const { text } = change(null, stepsFor(start.items.filter((i) => items.includes(i.id))));
    await fs.promises.mkdir(DATA, { recursive: true });
    await fs.promises.writeFile(TRIM, text);
    return { file: TRIM, text };
  },
  // A change to a project's own files. The page first asks what it would look like, then sends the same request back
  // with the state each file was in. The files are worked out here both times, never taken from the request.
  '/api/change/preview': async ({ project, change: request }) => preview(await plan(ctx, project, request || {})),
  '/api/change/apply': async ({ project, change: request, before }) => {
    const {
      edits,
      note: { ask, ...note },
    } = await plan(ctx, project, request || {});
    if (!Array.isArray(before) || before.length !== edits.length) throw new Error('Look at the change first');
    const done = await apply(
      ctx.store,
      edits.map((e, i) => ({ file: e.file, before: before[i], text: e.text, steps: e.steps })),
      { ...note, shown: edits.map((e) => e.shown) },
    );
    usage.list = projectList(ctx);
    return { id: done.id };
  },
  '/api/change/undo': async ({ change }) => {
    const done = await undo(ctx.store, String(change));
    usage.list = projectList(ctx);
    return { id: done.id };
  },
  // Sends one instruction file to Claude through the claude program, only when the user asked for it.
  '/api/tighten': async ({ project, file }) => {
    const f = await fileFor(ctx, project, file);
    if (!f) return null;
    return { file: f.name, sections: proposal(f, await tighten(f.sections.map((s) => f.text.slice(s.from, s.end)))) };
  },
};
const captured = async () => ({ ...(await capture.status()), settings: `${CONFIG_SHOWN.replaceAll('\\', '/')}/settings.json` });
// What loaded at a session's start, judged against what its folder really used.
function startOf(s, id) {
  const start = loadout(s);
  return start && { ...start, ...itemsFor(ctx, known.get(id.split('/')[0]).project, start) };
}
const validRefs = (s, refs) =>
  Array.isArray(refs) &&
  refs.length > 0 &&
  refs.every(
    (r) => Array.isArray(r) && r.length === 2 && r.every(Number.isSafeInteger) && r[0] >= 0 && r[1] > 0 && r[0] + r[1] <= s.offset,
  );

async function body(req) {
  const parts = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 4 << 20) throw new Error('Request is too large');
    parts.push(c);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

async function stream(req, res, q) {
  const file = await locate(q.get('id'));
  if (!file) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  let last = (await fs.promises.stat(file)).size;
  res.write(`event: ready\ndata: ${last}\n\n`);
  const timer = setInterval(async () => {
    const size = (await fs.promises.stat(file).catch(() => null))?.size;
    if (size != null && size !== last) {
      last = size;
      res.write(`event: change\ndata: ${size}\n\n`);
    }
  }, 1000);
  req.on('close', () => clearInterval(timer));
}

const server = http.createServer(async (req, res) => {
  // Sessions hold private data. Refusing foreign Host headers stops a website reaching this via DNS rebinding.
  if (!new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]).has(req.headers.host)) return res.writeHead(403).end();
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const json = (value) => {
    res.writeHead(value ? 200 : 404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(value || { error: 'Not found' }));
  };
  try {
    if (req.method === 'POST') {
      // Only this page may write files, not another website open in the same browser.
      if (req.headers.origin !== `http://${req.headers.host}` || req.headers['content-type'] !== 'application/json')
        return res.writeHead(403).end();
      return json(actions[url.pathname] && (await actions[url.pathname](await body(req))));
    }
    if (req.method !== 'GET') return res.writeHead(405).end();
    if (url.pathname === '/') {
      // The dialog library adds one style tag. A fresh code per page load lets that tag in and nothing else.
      const nonce = crypto.randomBytes(16).toString('base64url');
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self' 'nonce-${nonce}'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`,
      });
      return res.end((await fs.promises.readFile(path.join(here, 'public/index.html'), 'utf8')).replace('__NONCE__', nonce));
    }
    const asset = /^\/assets\/([\w-]+(?:\.[\w-]+)*\.(js|css|woff2))$/.exec(url.pathname);
    if (asset) {
      const data = await fs.promises.readFile(path.join(here, 'public/assets', asset[1])).catch(() => null);
      if (!data) return res.writeHead(404).end();
      res.writeHead(200, {
        'content-type': { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2' }[asset[2]],
        'cache-control': 'max-age=31536000, immutable',
      });
      return res.end(data);
    }
    if (url.pathname === '/api/stream') return await stream(req, res, url.searchParams);
    json(routes[url.pathname] && (await routes[url.pathname](url.searchParams)));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Try: claude-context-debug --port ${PORT + 1}` : e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Context debugger: http://127.0.0.1:${PORT}`);
  runUsageScan();
  tidyCopies(EDITS).catch((e) => console.error(`Could not remove unused smaller versions: ${e.message}`));
  setInterval(() => {
    for (const [id, { at }] of open) if (Date.now() - at > KEEP.ms && open.delete(id)) giveBack();
  }, 60000).unref();
  const later = (f) => f.call(capture).catch(console.error);
  later(async () => {
    await capture.finish();
    leftOn = await realCapture.isOn();
    if (leftOn) console.warn(`Live capture is still on: Claude Code is saving your conversations to ${realCapture.dir}`);
  });
  setInterval(() => later(capture.guard), 5000);
});

// Closing this tool ends live capture too. A second Ctrl+C does not wait for the clean-up.
let closing = false;
async function close() {
  if (closing) process.exit(1);
  closing = true;
  await capture
    .close(() => console.log('Stopping live capture. This takes a few seconds; press Ctrl+C again to quit now.'))
    .catch((e) => console.error(`Could not stop live capture: ${e.message}`));
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, close);
