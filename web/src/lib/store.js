// One small store. "at" is the selected request; every view follows it.
import { useSyncExternalStore } from 'react';
import { keyOf, same } from './format.js';

const blank = () => ({
  data: null,
  at: null,
  view: null,
  focus: null,
  edits: new Map(),
  base: null,
  cmp: null,
  cuts: null,
  trim: null,
  error: null,
  loadError: null,
  only: null,
  part: null,
  find: '',
  newOnly: false,
});
// "folder" is the page that is open instead of a conversation: a project, "*" for all of them, or TRAFFIC for live capture; "change" is a file change waiting for approval.
let S = {
  info: null,
  sessions: [],
  id: null,
  folder: null,
  page: null,
  change: null,
  tab: 'composition',
  sort: 'order',
  busy: false,
  finder: false,
  nav: localStorage.getItem('nav') !== 'off',
  group: localStorage.getItem('group') || 'date',
  order: localStorage.getItem('order') || 'time',
  turned: localStorage.getItem('turned') === 'yes',
  ...blank(),
};
const subs = new Set();
export const get = () => S;
export const set = (patch) => {
  S = { ...S, ...patch };
  for (const f of subs) f();
};
const sub = (f) => {
  subs.add(f);
  return () => subs.delete(f);
};
export const useS = (pick) => useSyncExternalStore(sub, () => pick(S));

async function call(p, options) {
  const r = await fetch(p, options).catch(() => {
    throw new Error('the debugger is not answering. Check that it is still running in your terminal');
  });
  const b = await r.json().catch(() => ({ error: 'the debugger refused this request' }));
  if (!r.ok) throw new Error(b.error);
  return b;
}
export const api = (p, q = {}) => call(`${p}?${new URLSearchParams(q)}`);
export const post = (p, data) => call(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });

export async function refreshSessions() {
  const was = S.info?.usage.state;
  const info = await api('/api/sessions');
  set({ info, sessions: info.sessions });
  if (S.id && was && was !== info.usage.state) await load();
}
let events;
export async function open(id) {
  if (S.edits.size && id !== S.id)
    return set({ finder: false, error: 'Create the copy or discard your changes before you open another conversation.' });
  set({ ...blank(), id, folder: null, page: null, finder: false, tab: S.tab === 'agents' ? 'composition' : S.tab });
  location.hash = id;
  events?.close();
  await load();
  events = new EventSource(`/api/stream?${new URLSearchParams({ id })}`);
  let timer;
  events.addEventListener('change', () => {
    clearTimeout(timer);
    timer = setTimeout(load, 400);
  });
}
export async function load() {
  const { id } = S;
  try {
    const d = await api('/api/session', { id });
    if (S.id !== id) return;
    const last = S.data ? S.data.profile.points.length - 1 : null;
    const follow = S.at == null || S.at === last; // stay on the latest request of a running session
    const end = Math.max(0, d.profile.points.length - 1);
    set({ data: d, loadError: null, at: follow ? end : S.at });
    if (follow || !S.view) await seek(S.at, true);
  } catch (e) {
    if (S.id === id) set({ loadError: e.message });
  }
}

let seeking = 0;
export async function seek(i, keep) {
  if (!S.data) return;
  const { points } = S.data.profile;
  if (!points.length) return set({ at: 0, view: { i: 0, kept: null, context: S.data.context }, focus: S.focus || { type: 'request' } });
  const at = Math.max(0, Math.min(points.length - 1, i));
  set({ at, focus: !keep || !S.focus ? { type: 'request' } : S.focus, only: keep ? S.only : null, busy: true });
  const ticket = ++seeking;
  await new Promise((r) => setTimeout(r, keep ? 0 : 60)); // while dragging, load only where you stop
  if (ticket !== seeking) return;
  try {
    const view = await api('/api/at', { id: S.id, request: at });
    if (ticket === seeking) set({ view, busy: false });
  } catch (e) {
    // Never leave another request's items under this request's heading.
    if (ticket === seeking) set({ view: { i: at, error: e.message }, busy: false });
  }
  if (ticket === seeking && S.tab === 'compare') loadCompare();
}
export const nextMark = (dir) => {
  const list = S.data?.profile.events || [];
  const e = dir > 0 ? list.find((x) => x.i > S.at) : list.findLast((x) => x.i < S.at);
  if (e) seek(e.i);
};

export const baseOf = (s = S) => (s.base == null ? Math.max(0, s.at - 1) : s.base);
let comparing = 0;
export async function loadCompare() {
  const ticket = ++comparing;
  const [a, b] = [baseOf(), S.at];
  let cmp;
  try {
    cmp = await api('/api/compare', { id: S.id, a, b });
  } catch (e) {
    cmp = { a, b, error: e.message };
  }
  if (ticket === comparing) set({ cmp });
}
export const setBase = (base) => {
  set({ base });
  loadCompare();
};
export function show(tab) {
  if (S.folder && S.id) location.hash = S.id;
  set({ folder: null, page: null, tab, focus: tab === 'composition' ? S.focus : { type: 'request' } });
  if (tab === 'compare') {
    set({ cmp: null });
    loadCompare();
  }
}

export const look = (i) => {
  if (i.refs?.length || i.msg === -1) set({ focus: { type: 'item', i } });
};
export const isNew = (view, i) => view?.kept != null && i.msg >= view.kept;
export const editable = (i) => [i, ...(S.view?.context?.items || []), ...(S.data?.context.items || [])].find((x) => x.edit && same(x, i));
export function stage(i, action, text) {
  const edits = new Map(S.edits);
  edits.set(keyOf(i), { ...i.edit, action, text, tokens: i.tokens });
  set({ edits, error: null });
}
export function toggle(i) {
  if (!S.edits.has(keyOf(i))) return stage(i, 'remove');
  const edits = new Map(S.edits);
  edits.delete(keyOf(i));
  set({ edits });
}
export function toggleAll(items, off) {
  const edits = new Map(S.edits);
  for (const i of items)
    if (off) edits.delete(keyOf(i));
    else if (!edits.has(keyOf(i))) edits.set(keyOf(i), { ...i.edit, action: 'remove', tokens: i.tokens });
  set({ edits, error: null });
}
export async function showRemovable() {
  const d = S.data;
  await seek(d.profile.points.length - 1);
  set({
    tab: 'composition',
    part: null,
    find: '',
    newOnly: false,
    sort: 'size',
    only: new Set(
      d.findings.list
        .flatMap((g) => g.items)
        .map((i) => d.context.items[i])
        .filter((i) => i.edit)
        .map(keyOf),
    ),
  });
}
export async function createCopy() {
  try {
    const r = await post('/api/edit', {
      id: S.id,
      edits: [...S.edits.values()].map(({ refs, block, action, text }) => ({ refs, block, action, text })),
    });
    set({ edits: new Map(), error: null, focus: { type: 'done', r } });
  } catch (e) {
    set({ error: `Could not create the copy: ${e.message}` });
  }
}
export const toggleNav = () => {
  localStorage.setItem('nav', S.nav ? 'off' : 'on');
  set({ nav: !S.nav });
};
export const setGroup = (group) => {
  localStorage.setItem('group', group);
  set({ group });
};
// A new order starts its usual way round: names from A, everything else from the most or the newest.
export const setOrder = (order, turned = false) => {
  localStorage.setItem('order', order);
  localStorage.setItem('turned', turned ? 'yes' : 'no');
  set({ order, turned });
};

// The live capture page. While it is open it asks for what is new.
export const TRAFFIC = '~traffic';
let watching = 0;
export async function openTraffic() {
  if (S.edits.size) return set({ error: 'Create the copy or discard your changes before you leave this conversation.' });
  if (S.folder !== TRAFFIC) set({ folder: TRAFFIC, page: null, change: null, finder: false });
  location.hash = 'traffic';
  const mine = ++watching;
  while (S.folder === TRAFFIC && mine === watching) {
    if (!S.page?.busy) await capture(() => api('/api/capture'));
    await new Promise((r) => setTimeout(r, 1500));
  }
}
async function capture(ask) {
  const was = S.page;
  let page;
  try {
    page = await ask();
  } catch (e) {
    page = { ...was, busy: false, error: e.message };
  }
  // An answer that was overtaken by a click on Start or Stop is out of date.
  if (S.folder === TRAFFIC && S.page === was) set({ page, info: { ...S.info, capturing: page.on ?? S.info?.capturing } });
}
// Stops a capture that an earlier run left on, from the warning on any page.
export async function stopLeftOn() {
  try {
    await post('/api/capture', { action: 'stop' });
    await refreshSessions();
  } catch (e) {
    set({ error: `Could not stop live capture: ${e.message}` });
  }
}
export function runCapture(action) {
  set({ page: { ...S.page, busy: true, error: null } });
  return capture(() => post('/api/capture', { action }));
}

// The project page of one folder. While the first scan is still running the server has nothing to show, so ask again.
export async function openFolder(folder) {
  if (S.edits.size) return set({ error: 'Create the copy or discard your changes before you leave this conversation.' });
  if (S.folder !== folder) set({ folder, page: null, change: null, cuts: null, finder: false });
  location.hash = `folder=${folder}`;
  try {
    const page = await api('/api/project', { id: folder });
    if (S.folder !== folder) return;
    set({ page });
    if (page.scanning) setTimeout(() => S.folder === folder && openFolder(folder), 1500);
  } catch (e) {
    if (S.folder === folder) set({ page: { error: e.message } });
  }
}
// Every change to a file is shown first and only written when the user says so.
export async function proposeChange(request) {
  set({ change: { request, busy: true } });
  try {
    set({ change: { request, view: await post('/api/change/preview', { project: S.folder, change: request }) } });
  } catch (e) {
    set({ change: { request, error: e.message } });
  }
}
export async function applyChange() {
  const { request, view } = S.change;
  set({ change: { request, view, busy: true } });
  try {
    await post('/api/change/apply', { project: S.folder, change: request, before: view.files.map((f) => f.before) });
    set({ change: null, cuts: null });
    await openFolder(S.folder);
  } catch (e) {
    set({ change: { request, view, error: e.message } });
  }
}
export async function undoChange(change) {
  try {
    await post('/api/change/undo', { change });
    await openFolder(S.folder);
  } catch (e) {
    set({ page: { ...S.page, undoError: e.message } });
  }
}
