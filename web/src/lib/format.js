export { compact } from './math.js';
import { compact } from './math.js';

export const n = (x) => (x == null ? '–' : Math.round(x).toLocaleString('en'));
export const usd = (x) => (x == null ? '–' : x >= 100 ? `$${n(x)}` : x >= 0.01 ? `$${x.toFixed(2)}` : x > 0 ? '<$0.01' : '$0');
export const pct = (x) => `${Math.round(x * 100)}%`;
export const many = (x, one, more = `${one}s`) => `${n(x)} ${x === 1 ? one : more}`;
export const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
export const when = (t) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
export const span = (ms) =>
  ms < 9e4
    ? `${Math.round(ms / 1e3)} seconds`
    : ms < 54e5
      ? `${Math.round(ms / 6e4)} minutes`
      : ms < 1728e5
        ? `${+(ms / 36e5).toFixed(1)} hours`
        : `${Math.round(ms / 864e5)} days`;
export const slash = (p) => (p || '').replaceAll('\\', '/');
export const delta = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${compact(Math.abs(x))}`;
export const toolName = (t) => t.replace(/^mcp__(.+?)__/, '$1 · ');
export const shortTools = (list) => {
  const u = [...new Set(list.map((t) => t.replace(/^mcp__(.+?)__.*/, '$1')))];
  return u.slice(0, 4).join(', ') + (u.length > 4 ? ` and ${u.length - 4} more` : '');
};

// The part of a call worth reading: a short path, or a command without the "cd somewhere" in front.
export function brief(i) {
  const t = (i.target || i.preview || '')
    .replace(/<\/?system-reminder>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^([A-Za-z]:)?[\\/][^ ]+$/.test(t)) return t.split(/[\\/]/).slice(-3).join('/');
  return t.replace(/^(cd ("[^"]*"|\S+) ?(&&|;)? ?|export \S+ ?(&&|;)? ?|[A-Z_]+=("[^"]*"|\S+) ?(&&|;)? ?)+/, '') || t;
}
export const labelOf = (i) =>
  i.label === 'Setup lists'
    ? i.label
    : i.kind === 'text'
      ? i.part === 0
        ? 'Reminder'
        : i.role === 'assistant'
          ? 'Claude'
          : 'User'
      : i.kind === 'thinking'
        ? 'Reasoning'
        : i.kind === 'tool_addition'
          ? 'Tools added'
          : i.label.replace(/^mcp__.+?__/, '');
export const nameOf = (i) =>
  i.label === 'Setup lists'
    ? i.label
    : i.kind === 'text'
      ? brief(i).slice(0, 80) || i.label
      : `${labelOf(i)}${i.target ? ` · ${brief(i)}` : ''}`;
// A tile is small and its colour already says what kind it is, so lead with the file or command.
export const tileName = (i) => {
  const t = i.label !== 'Setup lists' && i.target && brief(i);
  return !t ? nameOf(i) : /^[^ ]+$/.test(t) ? t.split('/').at(-1) : t;
};
export const keyOf = (i) => `${i.edit.refs.join()}#${i.edit.block}`;
export const same = (a, b) => a.block === b.block && a.refs?.join() === b.refs?.join() && a.kind === b.kind;

// Where an item that loads at startup comes from, and why it is judged the way it is.
export const SOURCES = {
  user: 'Yours',
  folder: 'This folder',
  plugin: 'Plugin',
  server: 'From a server',
  connector: 'claude.ai',
  builtin: 'Built in',
  gone: 'No longer installed',
};
// The folder an item was made for, in words. Two kinds of evidence: its own text names the folder, or all its use is there.
export const madeFor = (f) =>
  f.why === 'named'
    ? `Its description names ${f.folder}`
    : `All ${many(f.calls, 'use')}, in ${many(f.sessions, 'conversation')}, ${f.calls === 1 ? 'is' : 'are'} in ${f.folder}`;
export function because(i) {
  const u = i.use;
  const where =
    u?.other
      .slice(0, 3)
      .map((o) => `${o.name} (${n(o.calls)})`)
      .join(', ') + (u?.other.length > 3 ? ` and ${n(u.other.length - 3)} more` : '');
  return (
    {
      here: () => `Used here ${many(u.here.calls, 'time')} in ${many(u.here.sessions, 'conversation')}`,
      elsewhere: () => `Not used here. ${i.for?.apart ? madeFor(i.for) : `Used in ${where}`}`,
      unused: () => 'Not used in any folder',
      thin: () => `Not used here${where ? `, used in ${where}` : ''}. Too little history to say it is not needed`,
      dead: () => 'Its instructions load, but Claude has none of its tools',
      core: () => 'Claude Code needs it',
      cap: () => 'Shorter descriptions cost less, but Claude may pick the right skill less often',
    }[i.verdict]() + (i.pending ? '. It was still connecting at startup, so its size is not known' : '')
  );
}
// Why there is no box to tick.
export const noFix = (i) =>
  i.source?.type === 'gone'
    ? 'The last conversation here loaded it, but it is no longer installed, so it will not load again'
    : i.off
      ? 'Already switched off in this folder’s settings. The next conversation here starts without it'
      : i.verdict === 'core'
        ? 'Claude Code needs it'
        : i.source?.type === 'plugin' && i.kind !== 'plugin'
          ? `Goes off with the ${i.plugin} plugin`
          : i.server
            ? `Goes off with the ${i.server} server`
            : i.source?.type === 'folder'
              ? 'It belongs to this folder'
              : i.kind === 'server'
                ? 'No setting is proven for this server. Type /mcp in a conversation in this folder to switch it off there'
                : 'No setting is known to switch this off for one folder';

export const CAUSES = {
  compaction: 'Compaction',
  idle: 'Long break',
  model: 'Model switched',
  setup: 'Tools changed',
  history: 'History rewritten',
  unknown: 'Cache lost, cause unknown',
};
export function verdict(e) {
  const x = e.diff;
  const what =
    x &&
    [
      x.added.length && `added ${shortTools(x.added)}`,
      x.removed.length && `removed ${shortTools(x.removed)}`,
      x.changed.length && `changed ${shortTools(x.changed)}`,
      x.system && 'changed the system prompt',
    ]
      .filter(Boolean)
      .join('; ');
  return {
    compaction: `The conversation went from ${n(e.from_tokens)} to ${n(e.to_tokens)} tokens.`,
    idle: `${span(e.gap)} passed since the last request. The cache lasts ${span(e.ttl)}.`,
    model: `From ${e.from} to ${e.to}. Each model has its own cache.`,
    setup: `The request setup changed${what ? `: ${what}` : ''}. Tools and system prompt come first, so everything after them was processed again.`,
    history: 'Something earlier in the conversation changed, so everything after it was processed again.',
    unknown: 'The records do not show why.',
  }[e.cause];
}
// Each problem in plain words: what it is, what it did, and what to do about it.
const again = (p) => `${n(p.tokens)} tokens had to be processed again instead of being read from the cache.`;
const times = (x) => (x === 1 ? 'once' : `${n(x)} times`);
export const ADVICE = {
  startup: (p) =>
    p.normal
      ? {
          title: `${compact(p.total)} tokens of setup in every request`,
          note: `Tools, skills and instructions load before any work, and went along with ${many(p.count, 'request')}.`,
          fix: 'Nothing in it is clearly unused, or there is too little history in this folder to say.',
        }
      : {
          title: `${compact(p.tokens)} tokens of unused setup in every request`,
          note: `${many(p.unused, 'item')} loaded at the start but were not used in this folder in the last 30 days. They went along with ${many(p.count, 'request')}.${p.again ? ` The full lists were also sent again ${times(p.again)}.` : ''}`,
          fix: 'Switch them off for this folder. They still work in your other folders.',
        },
  long: (p) => ({
    title: `${many(p.count, 'request')} with more than ${compact(p.above)} tokens`,
    note: `The conversation grew to ${compact(p.tokens)} tokens, and every request sends all of it again.`,
    fix: 'Compact or start a new session when a task is done. The autoCompactWindow setting compacts earlier by itself, but earlier compaction can lose detail.',
  }),
  idle: (p) => ({
    title: p.count === 1 ? 'A long break let the cache expire' : `${n(p.count)} long breaks let the cache expire`,
    note: again(p),
    fix: 'Run /compact before a long break. If the next task is unrelated, start a new session.',
  }),
  setup: (p) => ({
    title: `Tools changed ${times(p.count)} during the conversation`,
    note: `${again(p)} Changed: ${shortTools(p.names) || 'not recorded'}.`,
    fix: 'Connect browsers and servers before the first message.',
  }),
  model: (p) => ({
    title: `The model was switched ${times(p.count)}`,
    note: `Each model has its own cache, so ${again(p)}`,
    fix: 'Switch models at the start of a task or right after a compaction.',
  }),
  history: (p) => ({
    title: `Earlier messages changed ${times(p.count)}`,
    note: `${again(p)} The cache stops at the first change.`,
    fix: 'This can follow a rewind or an edit. Starting a new session avoids it.',
  }),
  compaction: (p) => ({
    title: many(p.count, 'compaction'),
    note: `Claude Code shortened the conversation, from a peak of ${compact(p.peak)} tokens. This is the cost of writing the shorter one.`,
    fix: 'Usually worth paying, because every later request gets smaller.',
  }),
  unknown: (p) => ({
    title: `The cache was lost ${times(p.count)} for an unknown reason`,
    note: `${again(p)} The records do not show why.`,
    fix: 'Pick a request below and compare it with the one before.',
  }),
  removable: (p) =>
    p.fixed
      ? {
          title: 'Unneeded items removed',
          note: `${many(p.removed, 'suggestion')} dealt with. Nothing else stands out.`,
          fix: 'Continue from the smaller version to use it. You can put items back in Composition.',
        }
      : {
          title: `${compact(p.tokens)} tokens in the context now could go`,
          note: `They are repeated, outdated, failed, or large and old. Simple rules found them, so check before you remove.${p.removed ? ` You already removed ${n(p.removed)}.` : ''}`,
          fix: 'Look through them and remove what you do not need. Each removal is saved at once and can be undone.',
        },
};
