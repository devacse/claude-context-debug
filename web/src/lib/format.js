import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
export { compact } from './math.js';
import { compact } from './math.js';

export const cn = (...x) => twMerge(clsx(x));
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
export const ADVICE = {
  startup: (p) => [
    `${n(p.tokens)} tokens load before any work.${p.resent.length ? ` The skill, agent and server lists were sent again in full ${many(p.resent.length, 'time')}${p.compacted ? `, ${p.compacted === p.resent.length ? 'each time' : `${n(p.compacted)} of them`} after a compaction` : ''}.` : ''}`,
    'Leave out tools, servers and agents you do not use.',
  ],
  long: (p) => [
    `${many(p.count, 'request')} went over this size. The peak was ${compact(p.tokens)}.`,
    'Compact or start a new session when a task is done. The autoCompactWindow setting compacts earlier by default, but earlier compaction can lose detail.',
  ],
  idle: (p) => [
    `${many(p.count, 'break')}. Afterwards ${n(p.tokens)} tokens had to be processed again.`,
    'Run /compact before a long break. If the next task is unrelated, start a new session.',
  ],
  setup: (p) => [
    `${many(p.count, 'time')}. Changed: ${shortTools(p.names) || 'not recorded'}.`,
    'Connect browsers and servers before the first message.',
  ],
  model: (p) => [
    `${many(p.count, 'time')}. Each model has its own cache, so ${n(p.tokens)} tokens were processed again.`,
    'Switch models at the start of a task or right after a compaction.',
  ],
  history: (p) => [`${many(p.count, 'time')}. Everything after the change was processed again.`, 'This can follow a rewind or an edit.'],
  compaction: (p) => [
    `${many(p.count, 'compaction')}, from a peak of ${compact(p.peak)}. This is the cost of writing the shorter context.`,
    'Usually worth paying, because later requests get smaller.',
  ],
  unknown: (p) => [`${many(p.count, 'time')}. The records do not show why.`, 'Open a request below to look at it yourself.'],
  removable: (p) => [
    `About ${n(p.tokens)} tokens are repeated, outdated, failed, or large and old. Simple rules found them, so check before you remove.`,
    'Remove them in a copy of the session.',
  ],
};
