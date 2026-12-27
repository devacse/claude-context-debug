// Reads what a session used and what it cost, and adds sessions up per project folder.
// A session file is read line by line and only the lines that matter are parsed, so 100 MB files stay cheap.
import fs from 'node:fs';
import { costOf, lostCache, prefixCost, priceOf } from './profile.mjs';
import { CHUNK, usageOf } from './session.mjs';

const SUMS = ['requests', 'tokens', 'read', 'output', 'cost', 'losses', 'compactions', 'unpriced'];
const blank = () => Object.fromEntries(SUMS.map((k) => [k, 0]));

// One session file: which tools, skills and agents it used, how it started, and what its requests added up to.
// Only requests since "since" are counted.
export async function scanFile(file, since) {
  const found = {};
  const stats = { ...blank(), startCost: 0 };
  let start = null; // the first request: what loaded before any work
  let open = null; // a response is saved on several lines that repeat its usage, so it is counted when the next one starts
  let prev = null;
  let compacted = false;
  const add = (k) => {
    found[k] = (found[k] || 0) + 1;
  };
  const close = () => {
    if (!open) return;
    const { u, model, time } = open;
    if (Date.parse(time) >= since) {
      const p = priceOf(model, u);
      const c = costOf(u, p);
      stats.requests++;
      stats.tokens += u.total;
      stats.read += u.read;
      stats.output += u.output;
      stats.cost += c.total;
      if (!p) stats.unpriced++;
      else if (start) stats.startCost += prefixCost(Math.min(start.tokens, u.total), u, p, c);
      if (prev && !compacted && lostCache(prev, u, false)) stats.losses++;
    }
    prev = u;
    compacted = false;
    open = null;
  };
  const line = (buf) => {
    if (buf.includes('"type":"assistant"') && buf.includes('"usage"')) {
      let o;
      try {
        o = JSON.parse(buf.toString('utf8'));
      } catch {
        return;
      }
      const m = o.message;
      if (o.type !== 'assistant' || !m?.usage || m.model === '<synthetic>') return;
      if (open?.id !== m.id) {
        close();
        open = { id: m.id, model: m.model, time: o.timestamp };
        if (!start && !o.isSidechain && usageOf(m.usage).total)
          start = { time: o.timestamp, tokens: usageOf(m.usage).total, model: m.model, cwd: o.cwd };
      }
      open.u = usageOf(m.usage);
      if (Date.parse(o.timestamp) < since) return;
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b.type !== 'tool_use') continue;
        add('tool:' + b.name);
        if (b.name === 'Skill') add('skill:' + b.input?.skill);
        if (b.name === 'Agent' || b.name === 'Task') add('agent:' + (b.input?.subagent_type || 'general-purpose'));
      }
      return;
    }
    // Skills the user typed as /name count as use too.
    if (buf.includes('<command-name>') && buf.includes('"type":"user"')) {
      const t = buf.toString('utf8');
      const ts = t.match(/"timestamp":"([^"]+)"/)?.[1];
      if (ts && Date.parse(ts) >= since) for (const m of t.matchAll(/<command-name>\/?([\w:.-]+)<\/command-name>/g)) add('skill:' + m[1]);
      return;
    }
    if (buf.includes('"compact_boundary"') && buf.includes('"type":"system"')) {
      const ts = buf.toString('utf8').match(/"timestamp":"([^"]+)"/)?.[1];
      close();
      compacted = true;
      if (ts && Date.parse(ts) >= since) stats.compactions++;
    }
  };
  let carry = Buffer.alloc(0);
  for await (const chunk of fs.createReadStream(file, { highWaterMark: CHUNK })) {
    const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    let at = 0;
    let nl;
    while ((nl = buf.indexOf(10, at)) !== -1) {
      line(buf.subarray(at, nl));
      at = nl + 1;
    }
    carry = buf.subarray(at);
  }
  close();
  return { found, start, stats };
}

// Adds scanned files up. Each entry is { dir, session, main, scan }: "dir" is the folder under projects/,
// and a subagent's file counts towards the session that started it.
export function summarize(entries, days, since) {
  const projects = new Map();
  const totals = {};
  const starts = [];
  const spent = {}; // tokens per conversation, its subagents included
  for (const { dir, session, main, scan } of entries) {
    if (!projects.has(dir))
      projects.set(dir, { id: dir, path: null, latest: null, latestAt: 0, sessions: 0, ...blank(), startCost: 0, agentCost: 0 });
    const p = projects.get(dir);
    for (const k of SUMS) p[k] += scan.stats[k];
    spent[session] = (spent[session] || 0) + scan.stats.tokens;
    if (main) {
      p.startCost += scan.stats.startCost;
      if (scan.stats.requests) p.sessions++;
      const began = scan.start ? Date.parse(scan.start.time) : 0;
      if (began > p.latestAt) Object.assign(p, { latestAt: began, latest: session, path: scan.start.cwd || p.path });
      if (began >= since) starts.push({ id: session, project: dir, ...scan.start });
    } else p.agentCost += scan.stats.cost;
    for (const [k, n] of Object.entries(scan.found)) {
      const here = ((totals[k] ||= {})[dir] ||= { calls: 0, sessions: new Set() });
      here.calls += n;
      here.sessions.add(session);
    }
  }
  return {
    days,
    spent,
    sessionCount: [...projects.values()].reduce((a, p) => a + p.sessions, 0),
    starts: starts.sort((a, b) => Date.parse(a.time) - Date.parse(b.time)),
    projects: [...projects.values()].filter((p) => p.requests).map(({ latestAt, ...p }) => p),
    // used[key].by[folder] = how often a tool, skill or agent was used there, and in how many conversations
    used: Object.fromEntries(
      Object.entries(totals).map(([k, by]) => [
        k,
        { by: Object.fromEntries(Object.entries(by).map(([d, x]) => [d, { calls: x.calls, sessions: x.sessions.size }])) },
      ]),
    ),
  };
}
