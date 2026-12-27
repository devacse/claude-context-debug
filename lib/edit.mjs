// Writes an edited copy of a session. The original file is only ever read.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CHUNK, Session } from './session.mjs';

// The request ledger must go: it holds the old content by hash, so a resume could rebuild what was removed.
// The bridge record links to the original's remote session, which the copy must not write to.
const DROP = new Set(['api-request', 'api-request-blob', 'api-request-shape', 'api-request-route', 'bridge-session']);
export const MARK = '[Removed to save context]';
const ENDING = ' (smaller version)';

// Our title is the last row of a copy until Claude Code goes on in it. Copies from the first version end in "edited copy".
export async function isUntouched(file, size) {
  const n = Math.min(size, 1000);
  const fh = await fs.promises.open(file, 'r');
  try {
    const { buffer } = await fh.read(Buffer.alloc(n), 0, n, size - n);
    return / \((smaller version|edited copy)\)","sessionId"/.test(buffer.toString('utf8').trimEnd().split('\n').at(-1));
  } finally {
    await fh.close();
  }
}

// Deletes copies that nobody went on in. A day is left, because a window can be open with one before its first message.
export async function tidyCopies(dir, now = Date.now()) {
  for (const f of await fs.promises.readdir(dir).catch(() => [])) {
    if (!/^[\da-f-]{36}\.jsonl$/.test(f)) continue;
    const file = path.join(dir, f);
    const { size, mtimeMs } = await fs.promises.stat(file);
    if (now - mtimeMs > 864e5 && (await isUntouched(file, size))) await fs.promises.rm(file, { force: true });
  }
}

function apply(block, edit) {
  const text = edit.action === 'replace' ? edit.text : MARK;
  if (block.type === 'text') return { ...block, text };
  if (block.type === 'image' || block.type === 'document') return { type: 'text', text };
  if (block.type === 'tool_result') return { ...block, content: text };
  // The call itself stays, because its result must have a call to belong to. Only long inputs are cut.
  if (block.type === 'tool_use' && edit.action === 'remove') {
    return {
      ...block,
      input: Object.fromEntries(
        Object.entries(block.input || {}).map(([k, v]) => [
          k,
          typeof v === 'string' ? (v.length > 200 ? MARK : v) : JSON.stringify(v ?? null).length > 200 ? MARK : v,
        ]),
      ),
    };
  }
  throw new Error(`This kind of item cannot be edited: ${block.type}`);
}

// Rows from before the latest compaction are left out, because a resumed session does not load them.
// edits: [{ refs, block, action: 'remove' | 'replace', text }], with refs and block as shown in the context view.
export async function writeCopy(session, edits, dir) {
  if (!edits.length) throw new Error('Nothing to change');
  const byOffset = new Map();
  for (const e of edits) {
    if (!['remove', 'replace'].includes(e.action)) throw new Error('Unknown action');
    if (e.action === 'replace' && (typeof e.text !== 'string' || !e.text.trim())) throw new Error('Replacement text is empty');
    let left = e.block;
    let hit = null;
    for (const ref of e.refs) {
      const row = await session.read(ref);
      if (row.type !== 'user' && row.type !== 'assistant') throw new Error('Only conversation messages can be edited');
      const size = typeof row.message.content === 'string' ? 1 : row.message.content.length;
      if (left < size) {
        hit = [ref[0], left];
        break;
      }
      left -= size;
    }
    if (!hit) throw new Error('Item not found');
    if (!byOffset.has(hit[0])) byOffset.set(hit[0], new Map());
    byOffset.get(hit[0]).set(hit[1], e);
  }

  const keep = session.resumable();
  const skip = new Set([...session.rows].filter(([uuid]) => !keep.has(uuid)).map(([, r]) => r.ref[0]));
  // A compaction since the change was made has already taken that item out.
  const wanted = [...byOffset].reduce((n, [offset, todo]) => n + (skip.has(offset) ? 0 : todo.size), 0);
  await fs.promises.mkdir(dir, { recursive: true });
  const id = crypto.randomUUID();
  const file = path.join(dir, `${id}.jsonl`);
  const out = fs.createWriteStream(file, { flags: 'wx' });
  const write = (s) => (out.write(s) ? null : new Promise((r) => out.once('drain', r)));
  // Unescaped quotes only occur in the row's own fields, so text inside messages is never touched.
  const relabel = (s) => s.replace(/"(sessionId|session_id)":"[^"\\]*"/g, `"$1":"${id}"`).replace(/,"requestRef":"[^"\\]*"/g, '');
  let applied = 0;
  let at = 0;
  let carry = Buffer.alloc(0);
  const end = session.offset;
  try {
    for await (const chunk of fs.createReadStream(session.file, { end: end - 1, highWaterMark: CHUNK })) {
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      let start = 0;
      let nl;
      while ((nl = buf.indexOf(10, start)) !== -1) {
        const offset = at + start;
        if (skip.has(offset)) {
          start = nl + 1;
          continue;
        }
        let line = buf.toString('utf8', start, nl);
        start = nl + 1;
        const type = /"type":"(api-request[\w-]*|bridge-session)"/.exec(line.slice(0, 200))?.[1];
        if (!line || (type && DROP.has(JSON.parse(line).type))) continue;
        const todo = byOffset.get(offset);
        if (todo) {
          const row = JSON.parse(line);
          const content = typeof row.message.content === 'string' ? [{ type: 'text', text: row.message.content }] : row.message.content;
          row.message.content = content.map((b, i) => {
            const e = todo.get(i);
            if (!e) return b;
            applied++;
            return apply(b, e);
          });
          // These fields hold second copies of the content that was just changed.
          delete row.wireToolInputs;
          if (row.toolUseResult !== undefined) row.toolUseResult = MARK;
          line = JSON.stringify(row);
        }
        const wait = write(relabel(line) + '\n');
        if (wait) await wait;
      }
      carry = buf.subarray(start);
      at += start;
    }
    write(JSON.stringify({ type: 'custom-title', customTitle: `${session.title || 'Session'}${ENDING}`, sessionId: id }) + '\n');
    await new Promise((res, rej) => {
      out.on('error', rej);
      out.end(res);
    });
    const check = await verify(session, keep, file, applied === wanted);
    return { id, file, applied, ...check };
  } catch (e) {
    out.destroy();
    await fs.promises.rm(file, { force: true }); // our own half-written copy
    throw e;
  }
}

// Reads the copy back and compares its structure with the original.
async function verify(session, keep, file, allApplied) {
  const copy = new Session(file);
  await copy.refresh();
  const same =
    copy.rows.size === keep.size &&
    copy.leaf === session.leaf &&
    copy.badLines === 0 &&
    [...keep].every((id) => copy.rows.get(id)?.parent === session.rows.get(id).parent);
  const pairs = (s) => {
    const calls = new Set();
    const results = new Set();
    for (const id of keep)
      for (const b of s.rows.get(id).entry?.blocks || []) {
        if (b.type === 'tool_use') calls.add(b.toolId);
        if (b.type === 'tool_result') results.add(b.toolId);
      }
    return [...calls].filter((c) => !results.has(c)).length + [...results].filter((c) => !calls.has(c)).length;
  };
  if (!allApplied || !same || pairs(copy) !== pairs(session)) throw new Error('The copy failed its checks, so it was deleted');
  return { rows: copy.rows.size };
}
