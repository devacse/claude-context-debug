// Works out which files a requested change would touch and what they would hold afterwards.
// Nothing in a request is used as a path: files are looked up among the ones the server found itself, which are
// a folder's own settings files, the user's settings file, and the instruction files that load in a folder.
import path from 'node:path';
import { hashOf, readText } from './changes.mjs';
import { lineDiff } from './diff.mjs';
import { stepsFor } from './fix.mjs';
import { couldBeCommitted } from './git.mjs';
import { missing, splice } from './instructions.mjs';
import { ALL, filesOf, find, itemsFor, keepRows, under } from './project.mjs';
import { saving } from './saving.mjs';
import { change } from './settings.mjs';

// A change is named twice: as a request before it is made, and as a fact in the record afterwards.
const named = (verb, past, what) => ({ ask: `${verb} ${what}`, title: `${past} ${what}` });
const count = (n, one) => (n === 1 ? `1 ${one}` : `${n} ${one}s`);
// One file of a change: where it is, the state the preview saw, and its new content. "steps" only for settings files.
const edit = (ctx, shown, was, text, steps) => ({ file: ctx.disk(shown), shown, before: hashOf(was), was, text, ...(steps && { steps }) });
// A settings file after some steps, or null when they change nothing in it.
async function settingsEdit(ctx, shown, steps) {
  const was = await readText(ctx.disk(shown));
  const { text, done } = change(was, steps);
  return done.length ? edit(ctx, shown, was, text, done) : null;
}

// Switches the chosen items off in one folder's own settings file.
async function planSettings(ctx, id, { p }, request) {
  const items = itemsFor(ctx, id, p.load).items || [];
  const chosen = items.filter((i) => request.items?.includes(i.id));
  if (!chosen.length || chosen.length !== request.items.length) throw new Error('Choose what to switch off first');
  const shown = under(p.path, '.claude', request.shared ? 'settings.json' : 'settings.local.json');
  const made = await settingsEdit(ctx, shown, stepsFor(chosen));
  if (!made) throw new Error('These are already switched off in this file');
  const what = chosen.length === 1 ? chosen[0].label || chosen[0].name : `${chosen.length} items`;
  const note = {
    project: id,
    kind: 'settings',
    ...named('Switch off', 'Switched off', what),
    items: chosen.map((i) => i.id),
    predicted: saving(items, request.items),
    startup: p.load.total,
  };
  return { edits: [made], note };
}

// Hides the chosen skills and plugins in the user's settings and switches each back on in the folders it is kept in.
// One change over several files: they are written together and undone together.
async function planKeep(ctx, request) {
  const { folders, rows } = keepRows(ctx);
  const picks = (request.items || []).map((x) => ({ row: rows.find((r) => r.id === x?.id), keep: x?.keep }));
  const known = new Set(folders.map((f) => f.id));
  if (!picks.length || picks.some((x) => !x.row || !Array.isArray(x.keep) || x.keep.some((f) => !known.has(f))))
    throw new Error('Choose what to keep where first');
  const perFile = new Map([[under(ctx.configShown, 'settings.json'), picks.map((x) => x.row.steps.everywhere)]]);
  for (const f of folders) {
    const steps = picks.filter((x) => x.keep.includes(f.id)).map((x) => x.row.steps.folder);
    if (steps.length) perFile.set(under(f.path, '.claude', 'settings.local.json'), steps);
  }
  const edits = (await Promise.all([...perFile].map(([shown, steps]) => settingsEdit(ctx, shown, steps)))).filter(Boolean);
  if (!edits.length) throw new Error('These are already kept to the folders you chose');
  const what =
    picks.length === 1
      ? `${picks[0].row.name} only in ${count(picks[0].keep.length, 'folder')}`
      : `${picks.length} items only where they belong`;
  // Said in words before the diffs: a folder that already has its line gets no diff, yet the item stays on there.
  const kept = picks.map((x) => ({ name: x.row.name, folders: folders.filter((f) => x.keep.includes(f.id)).map((f) => f.path) }));
  return { edits, note: { project: ALL, kind: 'keep', ...named('Keep', 'Kept', what), items: picks.map((x) => x.row.id), kept } };
}

// Changes one instruction file: a section removed, moved to the folder it is about, or replaced by tighter text.
async function planFile(ctx, id, hit, request) {
  const file = (await filesOf(ctx, hit)).find((f) => f.name === request.file && f.sections);
  if (!file) throw new Error('This file is not one of the instruction files that load in this folder');
  const base = path.basename(file.name);
  if (request.kind === 'rewrite') {
    const wanted = new Map((request.sections || []).map((s) => [s.key, s.text]));
    const hits = file.sections.filter((s) => wanted.has(s.key));
    const sound = hits.length && hits.length === wanted.size && [...wanted.values()].every((t) => typeof t === 'string' && t.trim());
    if (!sound) throw new Error('The file has changed since Claude read it. Ask again.');
    const text = hits.reverse().reduce((t, s) => splice(t, s.from, s.end, wanted.get(s.key)), file.text); // from the end, so earlier positions stay valid
    return {
      edits: [edit(ctx, file.name, file.text, text)],
      note: { project: id, kind: 'rewrite', ...named('Tighten', 'Tightened', `${count(hits.length, 'section')} of ${base}`) },
    };
  }
  const s = file.sections.find((x) => x.key === request.section);
  if (!s) throw new Error('This section is no longer in the file. Reload the page.');
  const name = `"${s.title || 'the opening text'}"`;
  if (request.kind === 'remove') {
    return {
      edits: [edit(ctx, file.name, file.text, splice(file.text, s.from, s.end))],
      note: { project: id, kind: 'remove', ...named('Remove', 'Removed', `${name} from ${base}`) },
    };
  }
  if (request.kind !== 'move') throw new Error('Unknown change');
  const target = s.flags.find((x) => x.kind === 'elsewhere')?.target;
  if (!target) throw new Error('There is no folder to move this section to');
  const was = await readText(ctx.disk(target));
  const block = file.text.slice(s.from, s.to); // with its sub-sections
  const edits = [
    edit(ctx, file.name, file.text, splice(file.text, s.from, s.to)),
    edit(ctx, target, was, splice(was ?? '', Infinity, Infinity, block)),
  ];
  return { edits, note: { project: id, kind: 'move', ...named('Move', 'Moved', `${name} to ${target}`) } };
}

// The files a requested change would touch and what they would hold afterwards: { edits, note }.
export async function plan(ctx, id, request) {
  if (id === ALL && request.kind === 'keep') return planKeep(ctx, request);
  const hit = find(ctx, id);
  if (!hit?.ok) throw new Error('This folder is not known, or it no longer exists');
  return request.kind === 'settings' ? planSettings(ctx, id, hit, request) : planFile(ctx, id, hit, request);
}

// A personal file written into a git repository that does not ignore it could be committed by accident.
const PERSONAL = new Set(['settings.local.json', 'CLAUDE.local.md']);
// A change as the page shows it before anything is written: one diff per file, and the state each file must still be in.
export async function preview({ edits, note }) {
  const files = await Promise.all(
    edits.map(async (e) => ({
      file: e.shown,
      isNew: e.was == null,
      before: e.before,
      lines:
        e.was == null
          ? e.text
              .replace(/\r?\n$/, '')
              .split(/\r?\n/)
              .map((text) => ({ op: '+', text }))
          : lineDiff(e.was, e.text, 3),
      unignored: PERSONAL.has(path.basename(e.shown)) && (await couldBeCommitted(e.file)),
    })),
  );
  return { title: note.ask, predicted: note.predicted ?? null, kept: note.kept ?? null, files };
}

const strings = (l) => (Array.isArray(l) ? l.filter((x) => typeof x === 'string') : []);
// What a rewrite by Claude proposes for one file, section by section, with the lines that went missing.
export function proposal(file, answer) {
  return (answer.sections || [])
    .map((a) => {
      const s = file.sections[a.n - 1];
      const before = s && file.text.slice(s.from, s.end).trim();
      const after = typeof a.text === 'string' ? a.text.trim() : '';
      if (!s || !after || after === before) return null;
      const saved = Math.round(s.tokens * (1 - after.length / before.length));
      return {
        key: s.key,
        title: s.title,
        text: after,
        saved,
        lines: lineDiff(before, after, 2),
        dropped: strings(a.dropped),
        merged: strings(a.merged),
        unmatched: missing(before, after),
      };
    })
    .filter(Boolean);
}
// One instruction file of a folder with its text, for sending to Claude. Null for anything that does not load there.
export async function fileFor(ctx, id, name) {
  const hit = find(ctx, id);
  return hit?.ok ? (await filesOf(ctx, hit)).find((f) => f.name === name && f.sections) || null : null;
}
