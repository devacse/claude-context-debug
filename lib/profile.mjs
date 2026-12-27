// Replays every main request of a session to answer two questions:
// what did each part of the context cost over time, and why was the cache lost?
// API list prices per million tokens, from platform.claude.com pricing, December 2026.
const PRICES = {
  'fable-5-2': [8, 0.2, 40],
  'mythos-5-2': [8, 0.2, 40],
  'fable-5-1': [10, 0.25, 50],
  'mythos-5-1': [10, 0.25, 50],
  'fable-5': [10, 1, 50],
  'mythos-5': [10, 1, 50],
  'opus-5-6': [4, 0.2, 20],
  'opus-5-5': [4, 0.2, 20],
  'opus-5': [5, 0.5, 25],
  'opus-4-8': [5, 0.5, 25],
  'opus-4-7': [5, 0.5, 25],
  'opus-4-6': [5, 0.5, 25],
  'opus-4-5': [5, 0.5, 25],
  'sonnet-5-6': [2, 0.1, 10],
  'sonnet-5-5': [2, 0.1, 10],
  'sonnet-5': [2, 0.2, 10],
  'sonnet-4-6': [3, 0.3, 15],
  'sonnet-4-5': [3, 0.3, 15],
  'haiku-5-5': [0.1, 0.01, 0.5],
  'haiku-4-5': [1, 0.1, 5],
};
export function priceOf(model, usage) {
  const key = (model || '')
    .replace(/^claude-/, '')
    .replace(/\[.*\]$/, '')
    .replace(/-\d{8}$/, '');
  const p = PRICES[key];
  if (!p) return null;
  let k = usage?.speed === 'fast' ? 2 : 1;
  if (key === 'haiku-5-5' && usage?.total > 100000) k *= 5;
  return { input: p[0] * k, read: p[1] * k, output: p[2] * k };
}

// What one request cost, split the way the API bills it. "fresh" is everything not read from cache.
// Cache writes cost 1.25 times the input price for five minutes and twice for an hour.
export function costOf(u, p) {
  const fresh = u.write + u.input;
  if (!p) return { fresh, freshCost: 0, readCost: 0, outCost: 0, total: 0 };
  const freshCost = ((u.write5m * 1.25 + (u.write - u.write5m) * 2 + u.input) * p.input) / 1e6;
  const readCost = (u.read * p.read) / 1e6;
  const outCost = (u.output * p.output) / 1e6;
  return { fresh, freshCost, readCost, outCost, total: freshCost + readCost + outCost };
}
// Cost of the first "size" tokens of a request. The cache is read from the start, so the front is what it covers first.
export function prefixCost(size, u, p, c = costOf(u, p)) {
  const hit = Math.min(size, u.read);
  return (hit * p.read) / 1e6 + (size - hit) * (c.fresh ? c.freshCost / c.fresh : 0);
}
// Most of what the last request held was not read from cache this time.
export const lostCache = (prev, u, compacted) => prev.total > 20000 && (compacted || u.read < Math.min(prev.total, u.total) * 0.5);

export const PARTS = ['Setup', 'User', 'Claude', 'Tool calls', 'Tool results', 'Other'];
export function partOf(role, b) {
  if (role === 'system' || b.type === 'tool_addition') return 0;
  if (b.type === 'text') return role === 'assistant' ? 2 : b.preview.trimStart().startsWith('<system-reminder>') ? 0 : 1;
  return { thinking: 2, tool_use: 3, tool_result: 4 }[b.type] ?? 5;
}
const partsOf = (m) =>
  (m.parts ??= m.blocks.reduce(
    (a, b) => {
      a[partOf(m.role, b)] += b.chars;
      return a;
    },
    [0, 0, 0, 0, 0, 0],
  ));
const charsOf = (m) => partsOf(m).reduce((a, b) => a + b, 0);

export function shapeDiff(a, b) {
  if (!a || !b) return null;
  const was = new Map(a.tools.map((t) => [t.name, t.digest]));
  const now = new Map(b.tools.map((t) => [t.name, t.digest]));
  return {
    added: [...now.keys()].filter((k) => !was.has(k)),
    removed: [...was.keys()].filter((k) => !now.has(k)),
    changed: [...now.keys()].filter((k) => was.has(k) && was.get(k) !== now.get(k)),
    system: a.system.map((s) => s.digest).join() !== b.system.map((s) => s.digest).join(),
  };
}

const sharedPrefix = (a, b) => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
};

// First cause that is enough on its own to lose the cache. "unknown" is a valid answer.
function causeOf({ prev, now, ttl, compacted, before, after, session }) {
  const gap = Date.parse(now.time) - Date.parse(prev.time);
  if (compacted) return { cause: 'compaction', gap };
  if (gap > ttl) return { cause: 'idle', gap, ttl };
  if (prev.model !== now.model) return { cause: 'model', gap, from: prev.model, to: now.model };
  if (prev.shapeHash !== now.shapeHash)
    return { cause: 'setup', gap, diff: shapeDiff(session.shapes.get(prev.shapeHash), session.shapes.get(now.shapeHash)) };
  if (before && after && sharedPrefix(before, after) < before.length) return { cause: 'history', gap };
  return { cause: 'unknown', gap };
}

export function profile(session) {
  if (session.profiled?.version === session.version) return session.profiled;
  const main = session.mainRequests();
  const points = [];
  const events = [];
  const carry = new Map(); // message hash -> { n, cost, tokens, first }
  const cost = { reread: 0, fresh: 0, rebuild: 0, output: 0, total: 0 };
  const parts = PARTS.map(() => ({ cost: 0 }));
  const sources = new Map(); // what the setup share is made of
  const source = (name, c) => sources.set(name, (sources.get(name) || 0) + c);
  const lists = new Map();
  let unpriced = 0;
  let before = null;
  let ttl = 36e5;
  let compactAt = 0;
  main.forEach((r, i) => {
    const u = r.usage;
    const prev = main[i - 1];
    const base = r.base && lists.get(r.base);
    const list = !r.tail.length && !r.base ? null : base ? base.slice(0, r.keep).concat(r.tail) : session.messageHashes(r);
    if (list) {
      lists.set(r.id, list);
      if (lists.size > 8) lists.delete(lists.keys().next().value);
    }

    let compacted = false;
    while (compactAt < session.compactions.length && Date.parse(session.compactions[compactAt].time) <= Date.parse(r.time)) {
      compactAt++;
      compacted = i > 0;
    }
    let event = null;
    const p = priceOf(r.model, u);
    const { fresh, freshCost, readCost, outCost } = costOf(u, p);
    if (prev && lostCache(prev.usage, u, compacted)) {
      event = {
        i,
        time: r.time,
        ...causeOf({ prev, now: r, ttl, compacted, before, after: list, session }),
        from_tokens: prev.usage.total,
        to_tokens: u.total,
      };
      // Only what was already cached counts as lost; new content would have been written anyway.
      event.lost = Math.max(0, Math.min(prev.usage.total, u.total) - u.read);
      event.cost = p && fresh ? Math.max(0, freshCost * Math.min(1, event.lost / fresh) - (event.lost * p.read) / 1e6) : 0;
      events.push(event);
    }
    if (u.write) ttl = u.write5m > u.write / 2 ? 3e5 : 36e5;

    const rebuild = event?.cost || 0;
    if (p) {
      cost.reread += readCost;
      cost.rebuild += rebuild;
      cost.fresh += freshCost - rebuild;
      cost.output += outCost;
      cost.total += readCost + freshCost + outCost;
    } else unpriced++;

    const shape = session.shapes.get(r.shapeHash);
    let split = null;
    if (list && shape) {
      const msgs = list.map((h) => session.hashes.get(h));
      const shapeChars = shape.systemChars + shape.toolChars;
      const chars = shapeChars + msgs.reduce((a, m) => a + (m ? charsOf(m) : 0), 0);
      const scale = chars ? u.total / chars : 0;
      const readPrice = p ? p.read / 1e6 : 0;
      const freshPrice = fresh ? freshCost / fresh : 0;
      split = [shapeChars * scale, 0, 0, 0, 0, 0];
      let at = 0;
      const charge = (tokens) => {
        const hit = Math.max(0, Math.min(tokens, u.read - at));
        at += tokens;
        return hit * readPrice + (tokens - hit) * freshPrice;
      };
      const shapeCost = charge(shapeChars * scale);
      parts[0].cost += shapeCost;
      source('System prompt', (shapeCost * shape.systemChars) / shapeChars);
      source('Built-in tool definitions', (shapeCost * (shape.toolChars - shape.mcpChars)) / shapeChars);
      source('MCP tool definitions', (shapeCost * shape.mcpChars) / shapeChars);
      list.forEach((h, k) => {
        const m = msgs[k];
        const c = m ? charsOf(m) : 0;
        if (!c) return;
        const c$ = charge(c * scale);
        m.parts.forEach((x, j) => {
          if (x) {
            split[j] += x * scale;
            parts[j].cost += (c$ * x) / c;
          }
        });
        const e = carry.get(h) || { n: 0, cost: 0, tokens: 0, first: i };
        e.n++;
        e.cost += c$;
        e.tokens = c * scale;
        e.last = i;
        carry.set(h, e);
      });
      split = split.map(Math.round);
    }
    const kept = before && list ? sharedPrefix(before, list) : null;
    points.push({
      id: r.id,
      time: r.time,
      total: u.total,
      read: u.read,
      fresh,
      output: u.output,
      parts: split,
      cost: readCost + freshCost + outCost,
      event: event ? events.length - 1 : null,
      added: kept == null ? null : list.length - kept,
      dropped: kept == null ? null : before.length - kept,
    });
    before = list;
  });
  for (const [h, e] of carry) {
    const m = session.hashes.get(h);
    if (!m.parts[0]) continue;
    const all = charsOf(m);
    for (const b of m.blocks)
      if (partOf(m.role, b) === 0)
        for (const [name, chars] of Object.entries(b.sections || { 'Other reminders': b.chars })) source(name, (e.cost * chars) / all);
  }
  // How often the setup lists were sent in full.
  const resent = [...carry]
    .filter(([h]) => {
      const x = session.hashes.get(h).blocks.find((b) => b.sections?.['Skill list'])?.sections;
      return x && Object.keys(x).length > 2;
    })
    .map(([, e]) => ({ i: e.first, tokens: Math.round(e.tokens) }));
  const longAbove = 300000;
  const long = { above: longAbove, cost: 0, requests: 0 };
  main.forEach((r) => {
    const p = priceOf(r.model, r.usage);
    const over = r.usage.total - longAbove;
    if (p && over > 0) {
      long.requests++;
      long.cost += (Math.min(over, r.usage.read) * p.read) / 1e6;
    }
  });
  session.profiled = {
    version: session.version,
    points,
    events,
    cost,
    parts,
    resent,
    long,
    sources: [...sources]
      .map(([name, c]) => ({ name, cost: c }))
      .filter((x) => x.cost > 0)
      .sort((a, b) => b.cost - a.cost),
    carry,
    unpriced,
    priced: main.length - unpriced,
  };
  return session.profiled;
}

export function describe(m, b, block, cpt, names) {
  const call = b.type === 'tool_result' ? names?.get(b.toolId) : null;
  return {
    kind: b.type,
    role: m.role,
    part: partOf(m.role, b),
    block,
    tokens: Math.round(b.chars / cpt),
    refs: m.refs,
    preview: b.preview,
    error: b.error,
    digest: b.digest,
    label: b.sections
      ? 'Setup lists'
      : b.type === 'tool_use'
        ? b.name
        : call
          ? `${call.name} result`
          : b.type === 'text'
            ? `${m.role} text`
            : b.type.replace('_', ' '),
    target: b.sections
      ? Object.entries(b.sections)
          .sort((x, y) => y[1] - x[1])
          .map(([k]) => k)
          .join(', ')
      : b.target || call?.target || '',
    key: b.key || call?.key,
  };
}

// The costliest single messages of the whole session, including ones compaction already removed.
export function costliest(session, prof, count = 10) {
  const live = prof.points.length - 1;
  const names = new Map();
  const top = [...prof.carry].sort((a, b) => b[1].cost - a[1].cost).slice(0, count);
  const need = new Set(
    top.flatMap(([h]) =>
      session.hashes
        .get(h)
        .blocks.map((b) => b.type === 'tool_result' && b.toolId)
        .filter(Boolean),
    ),
  );
  if (need.size)
    for (const m of session.hashes.values())
      for (const b of m.blocks) if (b.type === 'tool_use' && need.has(b.toolId)) names.set(b.toolId, b);
  return top.map(([h, c]) => {
    const m = session.hashes.get(h);
    const block = m.blocks.reduce((best, b, k) => (b.chars > m.blocks[best].chars ? k : best), 0);
    const cpt = Math.max(0.1, charsOf(m) / Math.max(1, c.tokens));
    return {
      ...describe(m, m.blocks[block], block, cpt, names),
      tokens: Math.round(c.tokens),
      requests: c.n,
      cost: c.cost,
      gone: c.last < live,
      blocks: m.blocks.length,
    };
  });
}

// What went wrong, costliest first. "normal" marks a cost that is worth knowing but needs no fix. The page has the words.
export function diagnose(session, prof, start, found) {
  const out = [];
  const add = (o) => {
    if (o.cost > 0.005 || o.tokens > 2000) out.push(o);
  };
  const cost = prof.parts[0].cost;
  if (start && cost) {
    // A setup is only a problem when part of it went unused and can be switched off.
    const unused = (start.items || []).filter((i) => i.suggest && i.fix);
    const tokens = unused.reduce((a, i) => a + i.tokens, 0);
    const again = prof.resent.filter((x) => x.i > 0 && x.tokens > 10000).length;
    const all = { id: 'startup', total: start.total, count: prof.points.length, again };
    if (tokens > 2000) add({ ...all, tokens, unused: unused.length, cost: (cost * tokens) / start.total });
    else add({ ...all, tokens: start.total, cost, normal: true });
  }
  if (prof.long.cost)
    add({
      id: 'long',
      above: prof.long.above,
      cost: prof.long.cost,
      tokens: Math.max(...prof.points.map((p) => p.total)),
      count: prof.long.requests,
    });
  for (const cause of ['idle', 'setup', 'model', 'history', 'compaction', 'unknown']) {
    const list = prof.events.filter((e) => e.cause === cause);
    if (!list.length) continue;
    const sum = (key) => list.reduce((a, e) => a + e[key], 0);
    const o = { id: cause, cost: sum('cost'), tokens: sum('lost'), count: list.length, events: list.map((e) => e.i) };
    if (cause === 'setup')
      o.names = [
        ...new Set(
          list.flatMap(({ diff }) =>
            diff ? [...diff.added, ...diff.removed, ...diff.changed, ...(diff.system ? ['system prompt'] : [])] : [],
          ),
        ),
      ];
    if (cause === 'compaction') Object.assign(o, { normal: true, peak: Math.max(...list.map((e) => e.from_tokens)) });
    add(o);
  }
  if (found.removable > 500) out.push({ id: 'removable', cost: null, tokens: found.removable });
  return out.sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1));
}
