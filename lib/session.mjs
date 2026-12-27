// Incremental, read-only parser for one Claude Code session file.
// Content stays on disk: we keep byte offsets plus small summaries, so 75 MB sessions stay cheap.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { pathsIn } from './instructions.mjs';

export const CHUNK = 1 << 20; // bytes read at a time
const IMAGE_CHARS = 4500; // an image costs tokens by size, not by its base64 length
const len = (v) => (v == null ? 0 : typeof v === 'string' ? v.length : JSON.stringify(v).length);

// A plain slice keeps the whole text it was cut from in memory. This makes a real copy of the few characters needed.
const cut = (s, n) => (s.length <= n ? s : Buffer.from(s.slice(0, n), 'utf16le').toString('utf16le'));

// Same canonical form Claude Code uses for its request ledger: sorted keys, compact JSON.
export function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') {
    return (
      '{' +
      Object.keys(v)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(v[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(v);
}
export const hashMessage = (role, content) => crypto.createHash('sha256').update(canonical({ role, content })).digest('hex');
const digest = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((c) => (c.type === 'text' ? c.text : c.type === 'image' ? '[image]' : JSON.stringify(c))).join('\n');
}

// The setup lists travel together in one block of text. These openers split it by source.
const OPENERS = [
  ['Skill list', 'The following skills are available for use'],
  ['Agent list', 'Available agent types for the Agent tool'],
  ['MCP server instructions', '# MCP Server Instructions'],
  ['Names of on-demand tools', 'The following deferred tools are'],
  ['Names of on-demand tools', 'The tools below are now available'],
  ['Skills used earlier, repeated', 'The following skills were invoked EARLIER'],
  ['CLAUDE.md and memory', 'Codebase and user instructions are shown below'],
  ['Environment', '\n# Environment\n'],
];
export function sectionsOf(text) {
  const marks = [];
  for (const [name, open] of OPENERS)
    for (let i = text.indexOf(open); i !== -1; i = text.indexOf(open, i + open.length)) marks.push([i, name]);
  if (!marks.length) return null;
  marks.sort((a, b) => a[0] - b[0]);
  const out = {};
  if (marks[0][0]) out['Other reminders'] = marks[0][0];
  marks.forEach(([at, name], i) => {
    out[name] = (out[name] || 0) + (marks[i + 1]?.[0] ?? text.length) - at;
  });
  return out;
}

// Text that Claude Code writes in the user's name.
const AUTOMATIC = /^\s*(<(system-reminder|task-notification|command-|local-command|bash-)|Another Claude session sent a message)/;
export function summarizeBlocks(content, role) {
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content || [];
  return blocks.map((b) => {
    if (b.type === 'text') {
      const out = { type: 'text', chars: b.text.length, digest: digest(b.text), preview: cut(b.text, 160) };
      if ((role === 'system' || b.text.startsWith('<system-reminder>')) && b.text.length > 1000) out.sections = sectionsOf(b.text);
      return out;
    }
    if (b.type === 'thinking' || b.type === 'redacted_thinking') {
      // Stored text is usually empty; the signature is opaque, so it is not counted as text.
      return { type: 'thinking', chars: len(b.thinking), preview: cut(b.thinking || '', 160) || '(hidden reasoning)' };
    }
    if (b.type === 'tool_use' || b.type === 'server_tool_use') {
      const target = String(b.input?.file_path || b.input?.command || b.input?.pattern || b.input?.url || b.input?.description || '');
      return {
        type: 'tool_use',
        chars: len(b.input) + len(b.name),
        name: b.name,
        toolId: b.id,
        target: cut(target, 300),
        key: digest(b.name + canonical(b.input ?? null)),
        preview: cut(target, 160),
      };
    }
    if (b.type === 'tool_result') {
      const text = textOf(b.content);
      const images = Array.isArray(b.content) ? b.content.filter((c) => c.type === 'image').length : 0;
      return {
        type: 'tool_result',
        chars: text.length + images * IMAGE_CHARS,
        toolId: b.tool_use_id,
        error: !!b.is_error,
        // Pictures have no text to compare, so what is in them counts too.
        digest: digest(images ? canonical(b.content) : text),
        preview: cut(text, 160),
      };
    }
    if (b.type === 'image' || b.type === 'document') return { type: b.type, chars: IMAGE_CHARS, preview: `[${b.type}]` };
    return { type: b.type || 'other', chars: len(b), preview: '' };
  });
}

export const placeKey = (role, b) =>
  b.type === 'text' ? `${role}:${b.digest}` : b.type === 'tool_use' || b.type === 'tool_result' ? `${b.type}:${b.toolId}` : null;

// The usage numbers of one response, as the rest of the tool reads them. "total" is everything that was sent.
export const usageOf = (u) => ({
  input: u.input_tokens || 0,
  read: u.cache_read_input_tokens || 0,
  write: u.cache_creation_input_tokens || 0,
  write5m: u.cache_creation?.ephemeral_5m_input_tokens || 0,
  speed: u.speed,
  output: u.output_tokens || 0,
  total: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
});

// The source of a request known only from its response: the file holds no record of what was sent.
const UNRECORDED = 'transcript only';

export class Session {
  constructor(file) {
    this.file = file;
    this.reset();
  }

  reset() {
    this.offset = 0;
    this.rows = new Map(); // uuid -> chain row
    this.order = [];
    this.hashes = new Map(); // message hash -> { refs, role, blocks }
    this.assistant = new Map(); // message.id -> { refs, content }
    this.requests = [];
    this.requestById = new Map();
    this.shapes = new Map();
    this.attachments = [];
    this.compactions = [];
    this.startupCount = null;
    this.lastAssistant = null;
    this.toolGroups = new Map(); // tool call id -> calls made together and the results so far
    this.title = null;
    this.meta = {};
    this.badLines = 0;
    this.leaf = null;
    this.version = 0;
  }

  // Only as far as the first answered request: enough to see what loaded at startup, however large the file is.
  static async head(file) {
    const s = new Session(file);
    await s.refresh((x) => x.startupCount != null);
    return s;
  }

  // Reads only bytes appended since the last call. Calls are serialised per session.
  // "until" stops the read early, once it returns true after a line.
  refresh(until) {
    this.pending = (this.pending || Promise.resolve()).catch(() => {}).then(() => this.#refresh(until));
    return this.pending;
  }

  async #refresh(until) {
    const { size } = await fs.promises.stat(this.file);
    if (size < this.offset) this.reset();
    if (size === this.offset) return false;
    let carry = Buffer.alloc(0);
    let at = this.offset;
    const stream = fs.createReadStream(this.file, { start: this.offset, end: size - 1, highWaterMark: CHUNK });
    for await (const chunk of stream) {
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      let start = 0;
      let nl;
      let stop = false;
      while (!stop && (nl = buf.indexOf(10, start)) !== -1) {
        if (nl > start) this.#line(buf.toString('utf8', start, nl), at + start, nl - start);
        start = nl + 1;
        stop = !!until?.(this);
      }
      carry = buf.subarray(start);
      at += start;
      if (stop) break;
    }
    this.offset = at; // a half-written last line is read again next time
    this.version++;
    return true;
  }

  #line(text, off, size) {
    let o;
    try {
      o = JSON.parse(text);
    } catch {
      this.badLines++;
      return;
    }
    const ref = [off, size];
    if (o.version) this.meta.version = o.version;
    if (o.cwd) this.meta.cwd = o.cwd;
    switch (o.type) {
      case 'ai-title':
        this.title = o.aiTitle || o.title || this.title;
        break;
      case 'custom-title':
        this.title = o.customTitle || this.title;
        break;
      case 'api-request-shape':
        this.shapes.set(o.shapeHash, { ...summarizeShape(o.shape), ref });
        break;
      case 'api-request-blob':
        this.hashes.set(o.hash, { refs: [ref], role: o.message.role, blocks: summarizeBlocks(o.message.content, o.message.role) });
        break;
      case 'api-request': {
        const r = {
          id: o.id,
          time: o.timestamp,
          source: o.querySource,
          model: o.params?.model,
          effort: o.params?.output_config?.effort,
          mode: o.thread?.type || 'full',
          base: o.base || null,
          keep: o.keep || 0,
          tail: o.tail || [],
          shapeHash: o.shapeHash,
          ref,
          usage: null,
        };
        this.requests.push(r);
        this.requestById.set(r.id, r);
        break;
      }
      case 'attachment':
        this.attachments.push({ ref, a: summarizeAttachment(o.attachment || {}) });
        this.#chain(o, ref);
        break;
      case 'system':
        if (o.subtype === 'compact_boundary') this.compactions.push({ time: o.timestamp, offset: off, ...(o.compactMetadata || {}) });
        this.#chain(o, ref);
        break;
      case 'user': {
        const { role, content } = o.message;
        const entry = { refs: [ref], role, blocks: summarizeBlocks(content, role), time: o.timestamp };
        this.hashes.set(hashMessage(role, content), entry);
        if (typeof content === 'string') this.hashes.set(hashMessage(role, [{ type: 'text', text: content }]), entry);
        this.#parallelResults(content, ref, o.timestamp);
        this.#chain(o, ref, entry);
        break;
      }
      case 'assistant':
        this.#assistant(o, ref);
        break;
    }
  }

  // Results of parallel calls are saved on separate lines but sent as one message, in call order.
  #parallelResults(content, ref, time) {
    if (!Array.isArray(content)) return;
    const group = this.toolGroups.get(content.find((b) => b.type === 'tool_result')?.tool_use_id);
    if (!group || group.ids.length < 2) return;
    group.results.set(content.find((b) => b.type === 'tool_result').tool_use_id, { content, ref });
    if (group.results.size < 2) return;
    const parts = group.ids.map((id) => group.results.get(id)).filter(Boolean);
    const merged = parts.flatMap((p) => p.content);
    this.hashes.set(hashMessage('user', merged), { refs: parts.map((p) => p.ref), role: 'user', blocks: summarizeBlocks(merged), time });
  }

  #assistant(o, ref) {
    const m = o.message;
    let a = this.assistant.get(m.id);
    if (!a) this.assistant.set(m.id, (a = { refs: [], content: [], group: { ids: [], results: new Map() } }));
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b.type === 'tool_use') {
        a.group.ids.push(b.id);
        this.toolGroups.set(b.id, a.group);
      }
    }
    a.refs.push(ref);
    a.content.push(...(Array.isArray(m.content) ? m.content : []));
    const entry = { refs: [...a.refs], role: 'assistant', blocks: summarizeBlocks(a.content), time: o.timestamp };
    this.hashes.set(hashMessage('assistant', a.content), entry);
    // Once the next response starts, the one before is complete and its results were sent: only the summaries are still needed.
    if (this.lastAssistant && this.lastAssistant !== a) {
      const { group } = this.lastAssistant;
      for (const id of group.ids) this.toolGroups.delete(id);
      group.results.clear();
      this.lastAssistant.content = [];
    }
    this.lastAssistant = a;
    this.#chain(o, ref, { refs: [ref], role: 'assistant', blocks: summarizeBlocks(m.content), time: o.timestamp });
    if (!m.usage || m.model === '<synthetic>') return;
    this.startupCount ??= this.attachments.length;
    let r = o.requestRef && this.requestById.get(o.requestRef);
    if (!r) {
      const id = o.requestId || m.id;
      r = this.requestById.get(id);
      if (!r) {
        r = { id, time: o.timestamp, source: UNRECORDED, model: m.model, mode: 'unknown', tail: [], usage: null };
        this.requests.push(r);
        this.requestById.set(id, r);
      }
    }
    r.usage = usageOf(m.usage);
    r.stop = m.stop_reason;
    r.requestId = o.requestId;
    r.responseRefs = a.refs;
  }

  #chain(o, ref, entry) {
    if (!o.uuid) return;
    const typed = o.type === 'user' && !o.isMeta && !o.isCompactSummary && (o.origin?.kind ?? 'human') === 'human';
    this.rows.set(o.uuid, { parent: o.parentUuid, entry, ref, typed, type: o.type, mid: o.type === 'assistant' ? o.message.id : null });
    this.order.push(o.uuid);
    this.leaf = o.uuid;
  }

  // Rows a resumed session would load: the branch that ends at the last row, back to the latest compaction,
  // plus what that compaction kept. Parallel calls and their results hang off the branch, so they are added by id.
  // With a request, the branch ends just before its response: that is what the request could see.
  #active(request) {
    const on = new Set();
    const reply = request && [...this.rows.values()].find((r) => r.ref === request.responseRefs?.[0]);
    for (let id = reply ? reply.parent : this.leaf; id && this.rows.has(id) && !on.has(id); id = this.rows.get(id).parent) on.add(id);
    const before = reply ? Date.parse(request.time) : Infinity;
    const kept = this.compactions.findLast((c) => !(Date.parse(c.time) > before))?.preservedMessages;
    for (const id of kept?.allUuids || kept?.uuids || []) if (this.rows.has(id)) on.add(id);
    const replies = new Set([...on].map((id) => this.rows.get(id).mid).filter(Boolean));
    for (const [id, r] of this.rows) if (replies.has(r.mid)) on.add(id);
    const calls = new Set(
      [...on].flatMap((id) => (this.rows.get(id).entry?.blocks || []).filter((b) => b.type === 'tool_use').map((b) => b.toolId)),
    );
    for (const [id, r] of this.rows)
      if (r.type === 'user' && r.entry.blocks.some((b) => b.type === 'tool_result' && calls.has(b.toolId))) on.add(id);
    return [...this.rows].filter(([id]) => on.has(id)).map(([, r]) => r);
  }

  // Ids of the rows a resumed session needs: those it would load, and everything since the latest compaction.
  resumable() {
    const from = this.compactions.at(-1)?.offset ?? 0;
    const active = new Set(this.#active());
    return new Set([...this.rows].filter(([, r]) => r.ref[0] >= from || active.has(r)).map(([id]) => id));
  }

  // What each request led to, in a line: the reply's text and tool calls, and the user's message when it was the first to answer it.
  outcomes() {
    const at = new Map([...this.rows.values()].map((r) => [r.ref, r]));
    const said = (row) => row.entry?.blocks.find((b) => b.type === 'text' && b.preview.trim() && !AUTOMATIC.test(b.preview));
    const outcome = (r) => {
      const rows = (r.responseRefs || []).map((ref) => at.get(ref)).filter(Boolean);
      const blocks = rows.flatMap((row) => row.entry.blocks);
      const calls = blocks.filter((b) => b.type === 'tool_use');
      // Attachments and notes can stand between the message and the reply; a tool result means the work was already going on.
      let row = this.rows.get(rows[0]?.parent);
      let asked = null;
      while (row && row.type !== 'assistant' && !row.entry?.blocks.some((b) => b.type === 'tool_result')) {
        if (row.typed && (asked = said(row))) break;
        row = this.rows.get(row.parent);
      }
      return {
        asked: asked ? asked.preview : null,
        text: blocks.find((b) => b.type === 'text' && b.preview.trim())?.preview || null,
        calls: calls.slice(0, 3).map((b) => ({ name: b.name, target: b.preview })),
        more: Math.max(0, calls.length - 3),
      };
    };
    return new Map(this.requests.map((r) => [r.id, outcome(r)]));
  }

  // Compacted, but no request sent since: the last request no longer shows what comes next.
  compactedSince(request) {
    const last = this.compactions.at(-1);
    return !!(last && request && Date.parse(last.time) > Date.parse(request.time));
  }

  // Where each item is stored in the conversation rows. What was sent can differ from the row it came from
  // (rows get merged, old results get cleared), so items are matched by tool call id or by exact text.
  places() {
    if (this.placed?.version === this.version) return this.placed.map;
    const map = new Map();
    for (const row of this.#active()) {
      row.entry?.blocks.forEach((b, block) => {
        const key = placeKey(row.entry.role, b);
        if (key) map.set(key, b.type === 'text' && map.has(key) ? null : { ref: row.ref, block }); // repeated text is ambiguous
      });
    }
    this.placed = { version: this.version, map };
    return map;
  }

  // Rebuild the message list a request sent. Requests are stored as "keep N of base, then append tail".
  // Null when the session file has no such record, as in older sessions.
  messageHashes(request) {
    const path = [];
    for (let r = request; r; r = r.base ? this.requestById.get(r.base) : null) {
      if (r.source === UNRECORDED) return null;
      path.push(r);
      if (!r.keep) break;
      if (!r.base || !this.requestById.has(r.base)) return null;
    }
    let list = [];
    for (const r of path.reverse()) list = list.slice(0, r.keep).concat(r.tail);
    return list;
  }

  // Main conversation only: side calls such as title generation have their own small contexts.
  mainRequests() {
    const main = this.requests.filter((r) => r.usage && /repl_main_thread|sdk|agent|transcript only/.test(r.source || ''));
    return main.length ? main : this.requests.filter((r) => r.usage);
  }

  context(request = this.mainRequests().findLast((r) => r.tail.length) || null) {
    const hashes = request && this.messageHashes(request);
    let messages;
    let source;
    let unresolved = 0;
    if (hashes) {
      source = 'request record';
      messages = hashes.map(
        (h) =>
          this.hashes.get(h) ||
          (unresolved++,
          {
            refs: [],
            role: 'unknown',
            blocks: [{ type: 'unresolved', chars: 0, preview: 'Recorded by hash only; its content was not found in this file' }],
          }),
      );
    } else {
      source = 'transcript';
      messages = this.#active(request)
        .filter((r) => r.entry)
        .map((r) => r.entry);
    }
    const shape = request && this.shapes.get(request.shapeHash);
    const last = request?.usage ? request : this.mainRequests().at(-1);
    const chars =
      messages.reduce((n, m) => n + m.blocks.reduce((k, b) => k + b.chars, 0), 0) + (shape ? shape.systemChars + shape.toolChars : 0);
    // Scale the estimate so items add up to the exact total the API reported, when we know every part.
    const exact = last?.usage?.total || null;
    const complete = !!(shape && exact && chars && !unresolved);
    const charsPerToken = complete ? Math.min(6, Math.max(1.5, chars / exact)) : 3;
    return { source, unresolved, hashes, request: last, messages, shape, chars, exact, calibrated: complete, charsPerToken };
  }

  async read(ref) {
    const fh = await fs.promises.open(this.file, 'r');
    try {
      const buf = Buffer.alloc(ref[1]);
      await fh.read(buf, 0, ref[1], ref[0]);
      return JSON.parse(buf.toString('utf8'));
    } finally {
      await fh.close();
    }
  }
}

function summarizeShape(shape) {
  const system = (shape.system || []).map((s) => ({
    chars: len(s.text),
    digest: digest(s.text || ''),
    preview: cut(s.text || '', 160),
  }));
  const tools = (shape.tools || []).map((t) => ({
    name: t.name,
    chars: len(t),
    digest: digest(canonical(t)),
    deferred: !!t.defer_loading,
  }));
  const mcpChars = tools.reduce((n, t) => n + (!t.deferred && t.name.startsWith('mcp__') ? t.chars : 0), 0);
  return {
    system,
    tools,
    mcpChars,
    systemChars: system.reduce((n, s) => n + s.chars, 0),
    toolChars: tools.reduce((n, t) => n + (t.deferred ? 0 : t.chars), 0),
  };
}

// A server's name as it appears in its tools' names: "claude.ai Team Drive" becomes claude_ai_Team_Drive.
export const serverKey = (name) => name.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '');

// The skill list is one text with a line "- name: description" per skill.
export function skillLines(content) {
  return content
    .split(/\n(?=- )/)
    .filter((l) => l.startsWith('- '))
    .map((l) => {
      const head = l.slice(2).split(/: |\n/)[0];
      return { name: head.replace(/:$/, '').replace(/ \(.*\)$/, ''), text: l.slice(head.length + 4), chars: l.length + 1 };
    });
}

function summarizeAttachment(a) {
  const out = { type: a.type };
  if (a.type === 'skill_listing' && typeof a.content === 'string') {
    // Folders a description names say where the skill is meant for.
    out.items = skillLines(a.content).map(({ name, text, chars }) => ({ name, chars, paths: pathsIn(text) }));
    out.chars = a.content.length;
  } else if (a.type === 'agent_listing_delta') {
    const builtIn = new Set([...(a.builtInTypes || []), ...(a.builtInPluginTypes || [])]);
    out.items = (a.addedLines || []).map((l, i) => ({
      name: a.addedTypes?.[i] || l.slice(0, 40),
      chars: l.length + 1,
      builtIn: builtIn.has(a.addedTypes?.[i]),
      paths: pathsIn(l),
    }));
  } else if (a.type === 'deferred_tools_delta') {
    out.items = (a.addedLines || []).map((l, i) => ({ name: a.addedNames?.[i] || l.slice(0, 60), chars: l.length + 1 }));
    out.pending = a.pendingMcpServers || []; // still connecting: their tools arrive later in the session
  } else if (a.type === 'mcp_instructions_delta') {
    out.items = (a.addedNames || []).map((n, i) => ({ name: serverKey(n), label: n, chars: len(a.addedBlocks?.[i]) }));
  } else if (a.type === 'instructions') {
    out.items = (a.files || []).map((f) => ({
      name: f.path || f.filePath || 'instructions',
      kind: f.type || null,
      chars: len(f.content ?? f),
    }));
  }
  if (out.items && out.chars == null) out.chars = out.items.reduce((n, i) => n + i.chars, 0);
  return out;
}
