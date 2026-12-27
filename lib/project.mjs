// What the pages show: one project folder over the period, and every folder at once.
// ctx: { usage, config, configShown, state, store, disk, home }. usage is the background scan's result, store keeps
// the change records, and disk turns a path as sessions name it into the path on this computer (the same, except for
// demo data). configShown is Claude Code's own folder as a session would name it.
import fs from 'node:fs';
import path from 'node:path';
import { placeItems, review } from './analyze.mjs';
import { hashOf, history, readText } from './changes.mjs';
import { fixOf, keepOf } from './fix.mjs';
import { LONG, pathsIn, reviewFiles, wideFor, within } from './instructions.mjs';
import { saving } from './saving.mjs';
import { change } from './settings.mjs';
import { sourcesOf } from './sources.mjs';

export const ALL = '*'; // stands for "every folder" where a folder's name is expected
// Claude Code names a project's folder under projects/ after its path, with every other character turned into a dash.
export const folderName = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
// Joins with the separator the folder's own path uses, so a path reads the same wherever the page is opened.
export const under = (folder, ...parts) => [folder.replace(/[\\/]+$/, ''), ...parts].join(folder.includes('\\') ? '\\' : '/');
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};
const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const textOf = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};
// Only the instruction files Claude Code itself names are ever changed.
const editable = (f) => ['User', 'Project', 'Local'].includes(f.kind) && /^CLAUDE(\.local)?\.md$/.test(path.basename(f.name));
const expandHome = (ctx) => (p) => p.replace(/^~(?=[\\/])/, ctx.home);
// A session started in the home folder makes that a "folder" too, but it holds Claude Code's own files and every project.
const knownFolders = (ctx) => ctx.usage.projects.map((p) => p.path).filter((p) => p && !within(ctx.configShown, p));

// The folder as the scan found it, with its path checked against its name so a damaged session cannot point elsewhere.
export function find(ctx, id) {
  const p = ctx.usage?.projects?.find((x) => x.id === id);
  if (!p) return null;
  const sure = !!p.path && folderName(p.path).toLowerCase() === id.toLowerCase();
  const cwd = sure ? ctx.disk(p.path) : null;
  return { p, cwd, ok: sure && isDir(cwd) };
}

// Folders that an item's own description or file names. Files are read once and again only when they change.
const read = new Map();
function namedBy(ctx, item) {
  const file = item.source.file;
  const stamp = file && fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  if (stamp && read.get(file)?.stamp !== stamp) read.set(file, { stamp, paths: pathsIn(textOf(file) || '') });
  return [...(item.paths || []), ...(stamp ? read.get(file).paths : [])].map(expandHome(ctx)).filter((p) => !within(p, ctx.configShown));
}

// Everything in "load" judged for a folder, with where each item comes from, whether a setting can switch it off
// and what it cost there. Without a finished scan there is nothing to judge by.
export function itemsFor(ctx, id, load) {
  if (!load || !ctx.usage) return { history: null, items: null };
  const hit = find(ctx, id);
  const { history: seen, items } = review(load, ctx.usage, id);
  const source = hit?.ok ? sourcesOf({ config: ctx.config, state: ctx.state, cwd: hit.cwd }) : () => ({ type: null });
  for (const i of items) i.source = source(i);
  if (hit?.p.path) {
    const evidence = (i) => ({ named: namedBy(ctx, i), byUse: i.source.type !== 'builtin' });
    placeItems(items, { cwd: hit.p.path, known: knownFolders(ctx), wide: wideFor(ctx.home), evidence });
  }
  // A folder's settings may already switch an item off although the last session there still loaded it.
  const settings = hit?.ok
    ? ['settings.local.json', 'settings.json'].map((f) => textOf(path.join(hit.cwd, '.claude', f))).filter(Boolean)
    : [];
  const done = (step) =>
    settings.some((text) => {
      try {
        return !change(text, [step]).done.length;
      } catch {
        return false;
      }
    });
  for (const i of items) {
    const step = fixOf(i);
    i.off = !!step && done(step);
    i.suggest &&= !i.off && i.source.type !== 'gone'; // nothing to do about what is already off or no longer installed
    i.fix = !!hit?.ok && !!step && !i.off;
    // Each request carries the item again, so its share of the startup size is its share of what the startup cost.
    i.cost = hit && load.total ? (hit.p.startCost * i.tokens) / load.total : 0;
    delete i.paths;
  }
  return { history: seen, items };
}

// The instruction files that loaded in the folder's last session, read from disk as they are now, with their sections.
// Positions in the text stay in, for the code that changes these files.
export async function filesOf(ctx, { p }) {
  const loaded = await Promise.all(
    (p.load?.files || []).map(async (f) => ({ ...f, text: editable(f) ? await readText(ctx.disk(f.name)).catch(() => null) : null })),
  );
  const readable = loaded.filter((f) => f.text != null);
  const texts = readable.map((f) => ({ path: f.name, text: f.text }));
  const flagged = reviewFiles(texts, { cwd: p.path, folders: knownFolders(ctx), skip: [ctx.configShown], expand: expandHome(ctx) });
  return loaded.map((f) => {
    const n = readable.indexOf(f);
    const perChar = f.text ? f.tokens / Math.max(1, f.text.length) : 0;
    const outside = !within(path.dirname(f.name), p.path); // a file of this folder may well name its neighbours
    const flag = (x) => {
      if (x.kind === 'copy') return { ...x, file: readable[x.file].name };
      if (x.kind === 'elsewhere') return { ...x, target: isDir(ctx.disk(x.folder)) ? under(x.folder, 'CLAUDE.local.md') : null };
      return x;
    };
    const section = (s) => ({
      key: hashOf(f.text.slice(s.from, s.end)).slice(0, 12),
      title: s.title,
      level: s.level,
      tokens: Math.round(s.chars * perChar),
      from: s.from,
      end: s.end,
      to: s.to,
      flags: s.flags.filter((x) => x.kind !== 'elsewhere' || outside).map(flag),
    });
    return {
      ...f,
      cost: p.load.total ? (p.startCost * f.tokens) / p.load.total : 0,
      hash: hashOf(f.text),
      sections: n < 0 ? null : flagged[n].map(section),
    };
  });
}

// Changes on record for a folder, newest first, without the ones that were undone.
const changesFor = async (ctx, id) => (await history(ctx.store)).filter((r) => r.project === id && !r.undone).reverse();

// What the page shows for one folder, or null when the scan does not know it.
export async function projectPage(ctx, id) {
  const hit = find(ctx, id);
  if (!hit) return null;
  const { p, ok } = hit;
  const { history: seen, items } = itemsFor(ctx, id, p.load);
  const starts = ctx.usage.starts.filter((s) => s.project === id).map((s) => ({ id: s.id, time: s.time, tokens: s.tokens }));
  // "Typical" is the middle value, so one odd session does not move it. The trend compares the later half with the earlier one.
  const half = Math.floor(starts.length / 2);
  const middle = (list) => (starts.length >= 6 ? median(list.map((s) => s.tokens)) : null);
  const startup = {
    typical: median(starts.map((s) => s.tokens)),
    earlier: middle(starts.slice(0, half)),
    later: middle(starts.slice(half)),
    starts,
  };
  const stats = Object.fromEntries(
    ['sessions', 'requests', 'tokens', 'read', 'output', 'cost', 'agentCost', 'startCost', 'losses', 'compactions', 'unpriced'].map((k) => [
      k,
      p[k],
    ]),
  );
  const files = (await filesOf(ctx, hit)).map(({ text, sections, ...f }) => ({
    ...f,
    sections: sections?.map(({ from, end, to, ...s }) => s),
  }));
  // After a change, the first conversation that started later shows whether the prediction held.
  const changes = (await changesFor(ctx, id)).map((r) => ({
    id: r.id,
    time: r.time,
    kind: r.kind,
    title: r.title,
    predicted: r.predicted,
    startup: r.startup,
    files: r.shown,
    next: starts.find((s) => Date.parse(s.time) > Date.parse(r.time)) || null,
  }));
  return {
    id,
    path: p.path,
    name: path.basename(p.path || id),
    ok,
    days: ctx.usage.days,
    history: seen,
    items: items || [],
    long: LONG,
    stats,
    startup,
    files,
    changes,
    load: p.load && { total: p.load.total, calibrated: p.load.calibrated, time: p.load.time, session: p.latest, groups: p.load.groups },
    settings: ok ? { local: under(p.path, '.claude', 'settings.local.json'), shared: under(p.path, '.claude', 'settings.json') } : null,
  };
}

// Every folder of the period with what it cost and how much loads there without being used there.
export function projectList(ctx) {
  return ctx.usage.projects.map((p) => {
    const items = itemsFor(ctx, p.id, p.load).items || [];
    const idle = saving(
      items,
      items.filter((i) => i.suggest).map((i) => i.id),
    );
    return {
      id: p.id,
      name: path.basename(p.path || p.id),
      path: p.path,
      sessions: p.sessions,
      tokens: p.tokens,
      cost: p.cost,
      startup: p.load?.total ?? null,
      idle,
    };
  });
}

// Each of the user's own skills and plugins across all folders: where it loads, where it was used, and the folders
// it should be kept in. Only these two kinds can be switched off for every folder and back on in a few.
export function keepRows(ctx) {
  const rows = new Map();
  const folders = [];
  // Every folder that used the item, also one whose latest conversation did not load it: a skill can be installed halfway.
  const noteUse = (row, folder, { calls, sessions }) => {
    if (calls > (row.used.get(folder)?.calls || 0)) row.used.set(folder, { folder, calls, sessions });
  };
  for (const p of ctx.usage.projects) {
    if (!find(ctx, p.id).ok) continue;
    folders.push({ id: p.id, name: path.basename(p.path), path: p.path, sessions: p.sessions });
    for (const i of itemsFor(ctx, p.id, p.load).items || []) {
      const steps = keepOf(i);
      if (!steps) continue;
      if (!rows.has(i.id))
        rows.set(i.id, {
          id: i.id,
          kind: i.kind,
          name: i.name,
          tokens: i.tokens,
          parts: i.parts?.length,
          for: null,
          loads: [],
          used: new Map(),
          steps,
        });
      const row = rows.get(i.id);
      row.tokens = Math.max(row.tokens, i.tokens); // a folder may list it cut short
      row.for ||= i.for || null;
      row.loads.push({ folder: p.id, cost: i.cost, tokens: i.tokens * p.requests });
      noteUse(row, p.id, i.use.here);
      for (const o of i.use.other) noteUse(row, o.id, o);
    }
  }
  const settings = textOf(path.join(ctx.config, 'settings.json'));
  for (const row of rows.values()) {
    row.used = folders.flatMap((f) => row.used.get(f.id) || []).sort((a, b) => b.calls - a.calls);
    const usedIn = new Set(row.used.map((u) => u.folder));
    // Kept where it was used, and in every folder under the one it was made for: a workspace has several start folders.
    row.keep = folders.filter((f) => usedIn.has(f.id) || (row.for && within(f.path, row.for.folder))).map((f) => f.id);
    row.suggest = !!row.for && row.loads.some((l) => !row.keep.includes(l.folder));
    try {
      row.hidden = !change(settings, [row.steps.everywhere]).done.length;
    } catch {
      row.hidden = false;
    }
  }
  const elsewhere = (row) => row.loads.filter((l) => !row.keep.includes(l.folder)).reduce((a, l) => a + l.cost, 0);
  return { folders, rows: [...rows.values()].sort((a, b) => elsewhere(b) - elsewhere(a)) };
}

// The page across all folders.
export async function everywherePage(ctx) {
  const { folders, rows } = keepRows(ctx);
  const changes = (await changesFor(ctx, ALL)).map((r) => ({ id: r.id, time: r.time, kind: r.kind, title: r.title, files: r.shown }));
  return {
    id: ALL,
    days: ctx.usage.days,
    sessions: ctx.usage.sessionCount,
    folders,
    rows: rows.map(({ steps, ...row }) => row),
    changes,
    settings: under(ctx.configShown, 'settings.json'),
  };
}
