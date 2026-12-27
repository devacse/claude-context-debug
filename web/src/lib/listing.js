// What the conversation list shows and in which order. No dependencies, so the tests can run without installing anything.
export const dayOf = (t, now = Date.now()) => {
  const d = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
  return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : d < 7 ? 'Last 7 days' : d < 30 ? 'Last 30 days' : 'Older';
};

// The orders on offer, each with its label and which way round it starts. The last two only mean something for folders.
export const SORTS = {
  time: ['Last used', 'down'],
  name: ['Name', 'up'],
  tokens: ['Tokens used', 'down'],
  idle: ['Unused at startup', 'down'],
  count: ['Conversations', 'down'],
};
const FOLDER_ONLY = ['idle', 'count'];
export const sortsFor = (group) => Object.keys(SORTS).filter((k) => group === 'folder' || !FOLDER_ONLY.includes(k));

// Sorts by a value. Whatever has no value goes last in both directions, and equal ones keep the order they came in.
function order(list, valueOf, down) {
  const sign = down ? -1 : 1;
  return list
    .map((x) => [x, valueOf(x)])
    .sort(([, a], [, b]) => {
      if (a == null || b == null) return (a == null) - (b == null);
      return sign * (typeof a === 'string' ? a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }) : a - b);
    })
    .map(([x]) => x);
}

const OF_SESSION = { time: (s) => s.mtime, name: (s) => s.title || s.id, tokens: (s) => s.tokens };
const OF_FOLDER = {
  time: (g) => Math.max(...g.list.map((s) => s.mtime)),
  name: (g) => g.name,
  tokens: (g) => g.info?.tokens,
  idle: (g) => g.info?.idle,
  count: (g) => g.list.length,
};

// The groups to show, in order: folders, days, or one group without a name when days would cut a sorted list apart.
export function arrange({ sessions, projects = [], find = '', group, sort, turned, now }) {
  const key = sortsFor(group).includes(sort) ? sort : 'time';
  const down = (SORTS[key][1] === 'down') !== !!turned;
  const wanted = find.toLowerCase();
  const found = sessions.filter((s) => `${s.title} ${s.project} ${s.id}`.toLowerCase().includes(wanted));
  const inFolder = FOLDER_ONLY.includes(key); // orders the folders; the conversations in them stay newest first
  const sorted = order(found, OF_SESSION[inFolder ? 'time' : key], inFolder || down);
  const groups = new Map();
  for (const s of sorted) {
    const id = group === 'folder' ? s.folder : key === 'time' ? dayOf(s.mtime, now) : '';
    if (!groups.has(id)) groups.set(id, { id, list: [] });
    groups.get(id).list.push(s);
  }
  if (group !== 'folder') return [...groups.values()];
  const infos = new Map(projects.map((p) => [p.id, p]));
  const folders = [...groups.values()].map((g) => ({ ...g, info: infos.get(g.id), name: infos.get(g.id)?.name || g.list[0].project }));
  return order(folders, OF_FOLDER[key], down);
}
