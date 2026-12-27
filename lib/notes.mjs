// What the user decided about one conversation: items to remove or change, and problems marked as done.
// Kept in this tool's own folder. The conversation itself is never written to.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readText, write } from './changes.mjs';
import { writeCopy } from './edit.mjs';
import { Session } from './session.mjs';

const EMPTY = { edits: [], done: {} };
const fileOf = (dir, id) => path.join(dir, `${id.replace('/', '~')}.json`);
export const readNotes = async (dir, id) => ({ ...EMPTY, ...JSON.parse((await readText(fileOf(dir, id))) || '{}') });

const size = (x) => Number.isSafeInteger(x) && x >= 0;
const clean = {
  edits(list) {
    const ok = (e) =>
      e &&
      Array.isArray(e.refs) &&
      e.refs.length > 0 &&
      e.refs.every((r) => Array.isArray(r) && r.length === 2 && r.every(size)) &&
      size(e.block) &&
      (e.action === 'remove' || (e.action === 'replace' && typeof e.text === 'string' && e.text.trim()));
    if (!Array.isArray(list) || !list.every(ok)) throw new Error('Bad edit list');
    return list.map(({ refs, block, action, text }) => ({ refs, block, action, ...(action === 'replace' && { text }) }));
  },
  // How big a problem was when it was marked, to notice when it grows.
  done(marks) {
    const ok = ([id, m]) => /^[a-z]+$/.test(id) && size(m?.count) && size(m?.tokens);
    if (!marks || typeof marks !== 'object' || !Object.entries(marks).every(ok)) throw new Error('Bad list of problems');
    return Object.fromEntries(Object.entries(marks).map(([id, { count, tokens }]) => [id, { count, tokens }]));
  },
};

// One change at a time, so that two quick ones cannot overwrite each other.
let queue = Promise.resolve();
const change = (dir, id, patch) => {
  const next = queue.then(async () => {
    const notes = { ...(await readNotes(dir, id)), ...patch };
    await write(fileOf(dir, id), JSON.stringify(notes));
    return notes;
  });
  queue = next.catch(() => {});
  return next;
};
export async function saveNotes(dir, id, { edits, done }) {
  const patch = { ...(edits && { edits: clean.edits(edits) }), ...(done && { done: clean.done(done) }) };
  await change(dir, id, patch);
  return { saved: true };
}

// The conversation without what was removed, as a file Claude Code can resume. Asking again gives the same file until
// something changed. Claude Code writes on in a file that was resumed, so an existing one is never replaced or deleted.
export async function trimmedCopy(dir, copies, id, file) {
  const { edits, copy } = await readNotes(dir, id);
  const session = new Session(file); // of its own: the shared one goes on reading a running conversation
  await session.refresh();
  const from = crypto
    .createHash('sha256')
    .update(JSON.stringify([edits, session.offset]))
    .digest('hex');
  const now = copy && (await fs.promises.stat(copy.file).catch(() => null));
  if (copy?.from === from && now?.size === copy.size) return copy;
  const made = await writeCopy(session, edits, copies);
  const next = { ...made, from, size: (await fs.promises.stat(made.file)).size };
  await change(dir, id, { copy: next });
  return next;
}
