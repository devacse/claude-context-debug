// Scans the sessions of the last days in the background, so the page never waits for it.
// Results are cached per file, so only new or changed files are read on later runs.
import fs from 'node:fs';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { loadout } from './analyze.mjs';
import { Session } from './session.mjs';
import { scanFile, summarize } from './usage.mjs';

const { root, cacheFile, days } = workerData;
const since = Date.now() - days * 864e5;
let cache = {};
try {
  cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
} catch {
  /* first run */
}

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (e.name.endsWith('.jsonl')) yield p;
  }
}

const next = {};
const entries = [];
const queue = [];
for (const f of fs.existsSync(root) ? files(root) : []) {
  const st = fs.statSync(f);
  if (st.mtimeMs >= since) queue.push([f, st]);
}
let done = 0;
async function lane() {
  for (let job; (job = queue.pop());) {
    const [f, st] = job;
    const stamp = `v4:${st.size}:${Math.round(st.mtimeMs)}`;
    try {
      const scan = cache[f]?.stamp === stamp ? cache[f] : { stamp, ...(await scanFile(f, since)) };
      const rel = path.relative(root, f).split(path.sep);
      entries.push({ file: f, dir: rel[0], session: rel[1].replace(/\.jsonl$/, ''), main: rel.length === 2, scan });
    } catch {
      /* file vanished or is locked: skip it */
    }
    if (++done % 100 === 0) parentPort.postMessage({ progress: done });
  }
}
await Promise.all([lane(), lane(), lane(), lane()]);

const result = summarize(entries, days, since);
// What loads in a folder today is read from the start of its newest session. Only that one is kept in the cache.
const newest = new Map(result.projects.map((p) => [p.latest, p]));
for (const e of entries) {
  const p = e.main && newest.get(e.session);
  const { load, ...scan } = e.scan;
  next[e.file] = scan;
  if (!p) continue;
  try {
    p.load = load || loadout(await Session.head(e.file));
  } catch {
    p.load = null;
  }
  next[e.file] = { ...scan, load: p.load };
}
fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
fs.writeFileSync(cacheFile, JSON.stringify(next));
parentPort.postMessage({ done: true, files: done, ...result });
