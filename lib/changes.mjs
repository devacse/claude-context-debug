// Changes files the user approved, and can put them back. Every change is checked against the preview,
// backed up first and written in one step, so a file is never left half written.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { revert } from './settings.mjs';

export const hashOf = (text) => (text == null ? null : crypto.createHash('sha256').update(text).digest('hex'));
export const readText = (file) =>
  fs.promises.readFile(file, 'utf8').catch((e) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });

const logFile = (store) => path.join(store, 'log.json');
export const history = async (store) => JSON.parse((await readText(logFile(store))) || '[]');

// A link is followed, so a settings file kept in a dotfiles folder stays a link.
const target = (file) => fs.promises.realpath(file).catch(() => file);

// On Windows a virus scanner or an editor can hold a file for a moment, so a refused rename is tried again for a second.
export async function replace(from, to, rename = fs.promises.rename) {
  for (let wait = 10; ; wait *= 2) {
    try {
      return await rename(from, to);
    } catch (e) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code) || wait > 640) throw e;
      await delay(wait);
    }
  }
}

// Writes a file in one step, or deletes it when there is no text.
export async function write(file, text) {
  if (text == null) return fs.promises.rm(file, { force: true });
  const to = await target(file);
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  const tmp = `${to}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    const mode = (await fs.promises.stat(to).catch(() => null))?.mode;
    await fs.promises.writeFile(tmp, text, { flag: 'wx', mode });
    await replace(tmp, to);
  } catch (e) {
    await fs.promises.rm(tmp, { force: true });
    throw e;
  }
}

// Folders that do not exist yet, outermost first, so an undo can take away the ones a change created.
function missingDirs(file) {
  const out = [];
  for (let d = path.dirname(file); !fs.existsSync(d) && d !== path.dirname(d); d = path.dirname(d)) out.unshift(d);
  return out;
}

// Replaces each file's content, but only if all of them still are what "check" expects. "keep" sees the old content first.
async function swap(files, check, text, keep, since = 'the preview. Nothing was written. Look at the change again') {
  const now = await Promise.all(files.map((f) => readText(f.file)));
  const moved = files.find((f, i) => hashOf(now[i]) !== check(f));
  if (moved) throw new Error(`${path.basename(moved.file)} has changed since ${since}.`);
  await keep?.(now);
  const done = [];
  try {
    for (const [i, f] of files.entries()) {
      await write(f.file, await text(f));
      done.push(i);
    }
  } catch (e) {
    for (const i of done) await write(files[i].file, now[i]).catch(() => {}); // put back what was already written
    throw e;
  }
}

// edits: [{ file, before, text, steps }]. "before" is the hash the preview saw (null when the file did not exist);
// "text" is the new content, or null to delete the file. "steps" are the settings steps that made it, when it is a
// settings file. "note" is kept with the record.
export async function apply(store, edits, note) {
  const id = `${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;
  const files = edits.map((e) => ({
    file: e.file,
    backup: null,
    before: e.before,
    after: hashOf(e.text),
    made: missingDirs(e.file),
    text: e.text,
    ...(e.steps && { steps: e.steps }),
  }));
  await swap(
    files,
    (f) => f.before,
    (f) => f.text,
    async (now) => {
      for (const [i, old] of now.entries()) {
        if (old == null) continue;
        files[i].backup = path.join(store, id, `${i}-${path.basename(files[i].file)}`);
        await fs.promises.mkdir(path.join(store, id), { recursive: true });
        await fs.promises.writeFile(files[i].backup, old);
      }
    },
  );
  const record = { id, time: new Date().toISOString(), ...note, files: files.map(({ text, ...f }) => f) };
  await fs.promises.mkdir(store, { recursive: true });
  await write(logFile(store), JSON.stringify([...(await history(store)), record], null, 2));
  return record;
}

// A settings file is not put back whole: other things write to it too, so only what the change added is taken out,
// and what it replaced is put back. A file the change created goes away again once nothing else is in it.
async function takeBack(f) {
  const now = await readText(f.file);
  if (now == null) return;
  const text = revert(now, f.steps);
  await write(f.file, f.before == null && !Object.keys(JSON.parse(text.replace(/^\uFEFF/, ''))).length ? null : text);
}

// Undoes a change. An instruction file is put back as it was, and only if nobody changed it since.
export async function undo(store, id) {
  const log = await history(store);
  const record = log.find((r) => r.id === id && !r.undone);
  if (!record) throw new Error('This change is not on record, or was already undone');
  const whole = record.files.filter((f) => !f.steps);
  const kept = whole
    .map((f) => f.backup)
    .filter(Boolean)
    .join(', ');
  await swap(
    whole,
    (f) => f.after,
    (f) => (f.backup ? fs.promises.readFile(f.backup, 'utf8') : null),
    null,
    `this change was made, so it was left alone${kept ? `. The copy from before the change is ${kept}` : ''}`,
  );
  for (const f of record.files.filter((x) => x.steps)) await takeBack(f);
  for (const d of record.files.flatMap((f) => f.made).reverse()) await fs.promises.rmdir(d).catch(() => {}); // only if empty again
  record.undone = new Date().toISOString();
  await write(logFile(store), JSON.stringify(log, null, 2));
  return record;
}
