// Turns a parsed session into numbers and advice. Pure functions: no file access.
import { describe, priceOf } from './profile.mjs';
import { commonParent, related, within } from './instructions.mjs';
import { placeKey, serverKey } from './session.mjs';
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);

// Never suggest cutting these: Claude Code cannot work well without them, however little history there is.
const CORE = new Set([
  'Bash',
  'PowerShell',
  'Read',
  'Edit',
  'Write',
  'Grep',
  'Glob',
  'Agent',
  'Task',
  'Skill',
  'ToolSearch',
  'AskUserQuestion',
]);
const serverOf = (tool) => (tool.startsWith('mcp__') ? tool.slice(5).split('__')[0] : null);
export const CAP = 200; // characters a skill description keeps under the suggested cap
// A description as Claude Code lists it under that cap: cut to fit, with a mark where it was cut.
export const capped = (text) => (text.length > CAP ? `${text.slice(0, CAP - 1)}…` : text);
// "Not used here" says little about a folder with a handful of conversations, so below these counts nothing is called unneeded.
export const MIN_HERE = 5;
export const MIN_ALL = 20;
// One or two uses in one project say nothing about what a skill is for. From three conversations on, with every
// use under the same folder, it is fair to say that is where it belongs.
export const CLEAR_USE = 3;

// What loads before any work in a session, item by item. Sizes are estimates, scaled to the exact total when the record is complete.
export function loadout(session) {
  const first = session.mainRequests()[0];
  if (!first) return null;
  const ctx = session.context(first.tail.length ? first : null);
  const tok = (chars) => Math.round(chars / ctx.charsPerToken);
  const atts = session.attachments.slice(0, session.startupCount ?? undefined).map((x) => x.a);
  const items = (type) => atts.filter((a) => a.type === type).flatMap((a) => a.items || []);
  const charsOf = (type) =>
    sum(
      atts.filter((a) => a.type === type),
      (a) => a.chars || 0,
    );
  const tools = (ctx.shape?.tools || []).filter((t) => !t.deferred);

  const servers = new Map();
  const server = (name) => {
    if (!servers.has(name)) servers.set(name, { name, label: null, chars: 0, tools: 0, loaded: 0 });
    return servers.get(name);
  };
  for (const t of tools)
    if (serverOf(t.name)) {
      const s = server(serverOf(t.name));
      s.chars += t.chars;
      s.tools++;
      s.loaded++;
    }
  for (const t of items('deferred_tools_delta'))
    if (serverOf(t.name)) {
      const s = server(serverOf(t.name));
      s.chars += t.chars;
      s.tools++;
    }
  for (const i of items('mcp_instructions_delta')) {
    const s = server(i.name);
    s.chars += i.chars;
    s.label = i.label;
  }
  // A server that was still connecting has no size yet, but it loads all the same a moment later.
  for (const label of atts.flatMap((a) => a.pending || []))
    if (!servers.has(serverKey(label))) Object.assign(server(serverKey(label)), { label, pending: true });

  const groups = [
    { name: 'System prompt', chars: ctx.shape?.systemChars || 0 },
    {
      name: 'Built-in tool definitions',
      chars: sum(
        tools.filter((t) => !serverOf(t.name)),
        (t) => t.chars,
      ),
    },
    {
      name: 'MCP tool definitions',
      chars: sum(
        tools.filter((t) => serverOf(t.name)),
        (t) => t.chars,
      ),
    },
    { name: 'Skill list', chars: charsOf('skill_listing') },
    { name: 'MCP server instructions', chars: charsOf('mcp_instructions_delta') },
    { name: 'Names of on-demand tools', chars: charsOf('deferred_tools_delta') },
    { name: 'Agent list', chars: charsOf('agent_listing_delta') },
    { name: 'CLAUDE.md and memory', chars: charsOf('instructions') },
  ];
  const known = sum(groups, (g) => g.chars);
  if (ctx.chars > known) groups.push({ name: 'First prompt, reminders and other text', chars: ctx.chars - known });
  const sized = (list) => list.map(({ chars, ...x }) => ({ ...x, tokens: tok(chars) })).sort((a, b) => b.tokens - a.tokens);
  // What the suggested cap would take off each description: "- name: description" plus the line end is five characters of frame.
  const skills = items('skill_listing').map((s) => ({ ...s, cut: tok(Math.max(0, s.chars - s.name.length - 5 - CAP)) }));
  return {
    total: first.usage.total,
    estimated: tok(ctx.chars),
    calibrated: ctx.calibrated,
    model: first.model,
    time: first.time,
    groups: groups.filter((g) => g.chars).map((g) => ({ name: g.name, tokens: tok(g.chars) })),
    servers: sized([...servers.values()]),
    tools: sized(tools.map(({ name, chars }) => ({ name, chars }))),
    skills: sized(skills),
    agents: sized(items('agent_listing_delta')),
    files: sized(items('instructions')),
  };
}

// The judgement on one item, from where it was used. "history" is how many conversations the evidence covers.
export function judge(use, history) {
  if (use.here.calls) return 'here';
  if (history.here < MIN_HERE) return 'thin';
  if (use.other.length) return 'elsewhere';
  return history.all >= MIN_ALL ? 'unused' : 'thin';
}

const lastPart = (p) => (p || '').split(/[\\/]/).filter(Boolean).at(-1);
// A skill is typed or called by its full name or, for a plugin's skill, by the part after the colon.
const skillKeys = (name) => [...new Set([name, name.split(':').at(-1)])].map((n) => 'skill:' + n);

// Judges every item that loads in a folder against what was really used there and elsewhere.
// "usage" is the result of the background scan; "dir" is the folder's name under projects/.
export function review(load, usage, dir) {
  const folders = new Map(usage.projects.map((p) => [p.id, p]));
  const history = {
    here: folders.get(dir)?.sessions || 0,
    all: usage.sessionCount,
    days: usage.days,
    enough: { here: MIN_HERE, all: MIN_ALL },
  };
  const toolsOf = new Map(); // server -> the usage keys of its tools
  for (const k of Object.keys(usage.used)) {
    const s = k.startsWith('tool:') && serverOf(k.slice(5));
    if (s) toolsOf.set(s, [...(toolsOf.get(s) || []), k]);
  }
  const useOf = (keys) => {
    const here = { calls: 0, sessions: 0 };
    const other = new Map();
    for (const k of keys)
      for (const [d, x] of Object.entries(usage.used[k]?.by || {})) {
        const at =
          d === dir
            ? here
            : other.get(d) ||
              other
                .set(d, { id: d, name: lastPart(folders.get(d)?.path) || d, path: folders.get(d)?.path || null, calls: 0, sessions: 0 })
                .get(d);
        at.calls += x.calls;
        at.sessions = Math.max(at.sessions, x.sessions); // the same conversation may have used several of a server's tools
      }
    return { here, other: [...other.values()].sort((a, b) => b.calls - a.calls) };
  };
  const item = (kind, x, use, more) => {
    const i = { id: `${kind}:${x.name}`, kind, name: x.name, tokens: x.tokens, use, verdict: judge(use, history), ...more };
    return { ...i, suggest: ['elsewhere', 'unused', 'dead'].includes(i.verdict) }; // the evidence says it is not needed here
  };
  const servers = new Set(load.servers.map((s) => s.name));
  const items = [
    // A server whose instructions load although Claude has none of its tools is dead weight whatever the history says.
    ...load.servers.map((s) =>
      item('server', s, useOf(toolsOf.get(s.name) || []), {
        label: s.label || (s.name.startsWith('claude_ai_') ? s.name.replace('claude_ai_', 'claude.ai ').replace(/_/g, ' ') : s.name),
        tools: s.tools,
        pending: s.pending,
        ...(!s.tools && !s.pending && { verdict: 'dead' }),
      }),
    ),
    ...load.skills.map((s) => item('skill', s, useOf(skillKeys(s.name)), { cut: s.cut, paths: s.paths })),
    ...load.agents.map((a) => item('agent', a, useOf(['agent:' + a.name]), { paths: a.paths, ...(a.builtIn && { verdict: 'core' }) })),
    ...load.tools
      .filter((t) => !serverOf(t.name))
      .map((t) => item('tool', t, useOf(['tool:' + t.name]), CORE.has(t.name) && { verdict: 'core' })),
  ];
  // Skills and agents named "owner:name" belong to a plugin, or to the server that serves them. Plugin servers are named plugin_owner_server.
  const owners = new Set(
    items
      .filter((i) => i.kind !== 'server' && i.name.includes(':'))
      .map((i) => i.name.split(':')[0])
      .filter((o) => !servers.has(o)),
  );
  const parts = new Map();
  for (const i of items) {
    const owner =
      i.kind === 'server'
        ? [...owners].find((o) => i.name.startsWith(`plugin_${o}_`)) || /^plugin_([^_]+)_/.exec(i.name)?.[1]
        : i.kind !== 'tool' && i.name.includes(':')
          ? i.name.split(':')[0]
          : null;
    if (!owner) continue;
    if (i.kind !== 'server' && servers.has(owner)) {
      i.server = owner;
      continue;
    }
    i.plugin = owner;
    parts.set(owner, [...(parts.get(owner) || []), i]);
  }
  for (const [name, list] of parts) {
    const other = new Map();
    for (const i of list)
      for (const o of i.use.other)
        other.set(o.id, {
          ...o,
          calls: (other.get(o.id)?.calls || 0) + o.calls,
          sessions: Math.max(other.get(o.id)?.sessions || 0, o.sessions),
        });
    const use = {
      here: { calls: sum(list, (i) => i.use.here.calls), sessions: Math.max(...list.map((i) => i.use.here.sessions)) },
      other: [...other.values()].sort((a, b) => b.calls - a.calls),
    };
    items.push(item('plugin', { name, tokens: sum(list, (i) => i.tokens) }, use, { parts: list.map((i) => i.id) }));
  }
  const cut = sum(load.skills, (s) => s.cut);
  if (cut > 300)
    items.push({
      id: 'cap',
      kind: 'cap',
      name: `Cut skill descriptions to ${CAP} characters`,
      tokens: cut,
      verdict: 'cap',
      count: load.skills.filter((s) => s.cut).length,
      limit: CAP,
    });
  return { history, items: items.sort((a, b) => b.tokens - a.tokens) };
}

// The folder an item was made for, when the evidence shows one. Neither kind of evidence needs history in the folder
// that is being judged: the item's own text names a folder, or all of its use, over several conversations, is under one.
// named: paths the item's description or file names. cwd: where "use.here" happened. known: every folder Claude Code
// has worked in. wide(path): true for a drive root or a home folder. byUse: false for what ships with Claude Code,
// which is for every folder however it was used so far.
export function madeFor(item, { named = [], cwd, known, wide, byUse = true }) {
  const about = named.find((p) => !wide(p) && known.some((f) => related(p, f)));
  if (about) return { folder: known.filter((f) => within(about, f)).sort((a, b) => b.length - a.length)[0] || about, why: 'named' };
  const used = [{ ...item.use.here, path: cwd }, ...item.use.other].filter((u) => u.calls && u.path);
  const sessions = sum(used, (u) => u.sessions);
  if (!byUse || sessions < CLEAR_USE) return null;
  const folder = commonParent(used.map((u) => u.path));
  // A folder that holds most of everything, such as one folder for all projects, is not a project either.
  const holdsMost = known.length >= 4 && known.filter((f) => within(f, folder)).length > known.length / 2;
  return wide(folder) || holdsMost ? null : { folder, why: 'used', calls: sum(used, (u) => u.calls), sessions };
}

// Thin history must not hide a clear case: an item made for another folder is called that even where little has
// happened yet. Each item gets "for", the folder it belongs to, when there is one. evidence(item) gives named and byUse.
export function placeItems(items, { cwd, known, wide, evidence }) {
  for (const i of items) {
    if (!['skill', 'agent', 'plugin', 'server'].includes(i.kind) || i.verdict === 'core') continue;
    i.for = madeFor(i, { cwd, known, wide, ...evidence(i) });
    if (!i.for) continue;
    i.for.apart = !related(i.for.folder, cwd); // this folder is neither in it nor above it
    if (i.for.apart && i.verdict === 'thin') Object.assign(i, { verdict: 'elsewhere', suggest: true });
  }
  return items;
}

export function contextView(session, request, carry) {
  const ctx = session.context(request);
  const tok = (chars) => Math.round(chars / ctx.charsPerToken);
  const names = new Map();
  for (const m of ctx.messages) for (const b of m.blocks) if (b.type === 'tool_use') names.set(b.toolId, b);
  const places = session.places();
  const place = (m, b) => {
    const p = places.get(placeKey(m.role, b));
    return p ? { refs: [p.ref], block: p.block } : null;
  };
  const items = [];
  if (ctx.shape) {
    items.push({
      kind: 'system',
      part: 0,
      label: 'System prompt',
      tokens: tok(ctx.shape.systemChars),
      preview: ctx.shape.system.at(-1)?.preview || '',
      msg: -1,
    });
    items.push({
      kind: 'tools',
      part: 0,
      label: 'Tool definitions',
      tokens: tok(ctx.shape.toolChars),
      preview: ctx.shape.tools
        .map((t) => t.name)
        .join(', ')
        .slice(0, 160),
      msg: -1,
    });
  }
  ctx.messages.forEach((m, msg) => {
    const c = ctx.hashes && carry?.get(ctx.hashes[msg]);
    const chars = c && sum(m.blocks, (b) => b.chars);
    m.blocks.forEach((b, block) =>
      items.push({
        msg,
        ...describe(m, b, block, ctx.charsPerToken, names),
        edit: place(m, b),
        requests: c?.n,
        cost: c && chars ? (c.cost * b.chars) / chars : null,
      }),
    );
  });
  items.forEach((it, i) => {
    it.i = i;
  });
  const byKind = {};
  for (const it of items) byKind[it.kind] = (byKind[it.kind] || 0) + it.tokens;
  return {
    stale: session.compactedSince(ctx.request),
    source: ctx.source,
    unresolved: ctx.unresolved,
    exact: ctx.exact,
    calibrated: ctx.calibrated,
    model: ctx.request?.model || null,
    messages: ctx.messages.length,
    items,
    byKind,
  };
}

// Requests needed before a cut pays for re-caching everything after it, if the cache is still warm.
// Defaults are Opus 5.6 with a one-hour cache, relative to the input price.
export function breakEven(tokensAfter, removed, read = 0.05, write = 2) {
  return removed > 0 ? Math.ceil((tokensAfter * (write - read)) / (removed * read)) : null;
}

export function findings(session, view) {
  const { items } = view;
  const price = priceOf(view.model);
  const ratio = price ? price.read / price.input : 0.05;
  const total = sum(items, (i) => i.tokens);
  const out = [];
  const add = (title, detail, list) => {
    if (!list.length) return;
    const removed = sum(list, (i) => i.tokens);
    const start = Math.min(...list.map((i) => i.i));
    const after = sum(items.slice(start), (i) => i.tokens) - removed;
    out.push({
      title,
      detail,
      count: list.length,
      tokens: removed,
      share: total ? removed / total : 0,
      breakEven: breakEven(after, removed, ratio),
      items: [...list].sort((a, b) => b.tokens - a.tokens).map((i) => i.i),
    });
  };
  const results = items.filter((i) => i.kind === 'tool_result' && i.edit); // only what a resumed session would load
  const claimed = new Set();
  const take = (list) => list.filter((i) => !claimed.has(i.i) && claimed.add(i.i)); // count each item once

  const last = new Map();
  results.forEach((r) => last.set(r.digest, r.i));
  add(
    'Identical results',
    'The same output appears again later, so the earlier copy adds nothing',
    take(results.filter((r) => r.tokens > 100 && last.get(r.digest) !== r.i)),
  );
  const lastCall = new Map();
  results.forEach((r) => r.key && lastCall.set(r.key, r.i));
  add(
    'Outdated results',
    'The exact same call was made again later, so a newer result exists',
    take(results.filter((r) => r.tokens > 100 && r.key && lastCall.get(r.key) !== r.i)),
  );
  const cutoff = view.messages * 0.6;
  add(
    'Old failed calls',
    'Error output from the older part of the conversation',
    take(results.filter((r) => r.error && r.tokens > 100 && r.msg < cutoff)),
  );
  add(
    'Large old results',
    'Over 1,500 tokens and in the older 60% of the conversation. Check whether they are still needed',
    take(results.filter((r) => r.tokens > 1500 && r.msg < cutoff)),
  );

  return { total, readRatio: ratio, removable: sum(out, (f) => f.tokens), list: out };
}
