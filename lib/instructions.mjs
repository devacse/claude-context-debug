// Reviews CLAUDE.md files by rule: sections about another folder, sections repeated between files, and very long ones.
// Pure functions over text. Reading and writing the files is the server's job.
export const LONG = 2000; // characters of a section's own text, about 500 tokens

const eolOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');

// Every heading with the text under it. "end" is where the next heading of any level starts;
// "to" also takes in the sub-sections. Lines inside code fences are never headings.
export function outline(text) {
  const out = [];
  let fence = null;
  let at = 0;
  for (const line of text.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && !fence) fence = mark[0];
    else if (mark && mark[0] === fence && !line.trim().slice(mark.length).trim()) fence = null;
    const head = !fence && !mark && /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line.replace(/\r$/, ''));
    if (head || !out.length) out.push({ title: head ? head[2] : null, level: head ? head[1].length : 0, from: at });
    at += line.length + 1;
  }
  const size = text.length;
  return out
    .filter((s) => s.title != null || text.slice(0, out[1]?.from ?? size).trim())
    .map((s) => {
      const k = out.indexOf(s);
      const next = out.slice(k + 1).find((x) => x.level <= s.level);
      const end = out[k + 1]?.from ?? size;
      return { ...s, end, to: s.level ? (next?.from ?? size) : end, text: text.slice(s.from, end) };
    });
}

// Absolute folders a text names: C:\work\shop, /home/me/shop, ~/shop. Trailing punctuation is not part of the path.
export function pathsIn(text) {
  const found = text.match(/(?:[A-Za-z]:[\\/]|~[\\/]|\/(?=[\w.-]+[\\/]))[^\s"'`<>|*?()\[\]{}]+/g) || [];
  return [...new Set(found.map((p) => p.replace(/[.,;:!]+$/, '')))];
}

const folded = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
export const within = (child, parent) => {
  const [c, p] = [folded(child), folded(parent)];
  return c === p || c.startsWith(p + '/');
};
export const related = (a, b) => within(a, b) || within(b, a);
// A drive root, a home folder or anything above it holds everything, so naming it says nothing about where an item belongs.
export const wideFor = (home) => (p) => /^([A-Za-z]:)?[\\/]*$/.test(p) || within(home, p);
// The deepest folder that holds all of the given ones, written the way the first one is.
export function commonParent(paths) {
  const parts = paths.map((p) => folded(p).split('/'));
  let n = 0;
  while (parts.every((p) => n < p.length && p[n] === parts[0][n])) n++;
  return paths[0]
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .slice(0, n)
    .join(paths[0].includes('\\') ? '\\' : '/');
}

const words = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
const shingles = (w) => new Set(w.length < 2 ? w : w.slice(0, -1).map((_, i) => `${w[i]} ${w[i + 1]}`));
// Share of word pairs two texts have in common: 1 for the same wording, near 0 for unrelated text.
export function likeness(a, b) {
  const [x, y] = [shingles(words(a)), shingles(words(b))];
  const both = [...x].filter((s) => y.has(s)).length;
  return both ? both / (x.size + y.size - both) : 0;
}

const body = (s) => (s.title == null ? s.text : s.text.slice(s.text.indexOf('\n') + 1)); // the same rules under another heading are still the same rules
// files: [{ path, text }] as they load in one folder. cwd: that folder. folders: every folder Claude Code has run in.
// expand turns ~ into the home folder; paths inside the "skip" folders never count.
// Returns the sections of each file with the reasons they are flagged.
export function reviewFiles(files, { cwd, folders, skip = [], expand = (p) => p }) {
  const all = files.map((f) => outline(f.text).map((s, n) => ({ ...s, n, flags: [] })));
  for (const sections of all) {
    for (const s of sections) {
      // A path counts only when it is a folder Claude Code has worked in, or holds one, and has nothing to do with this folder.
      const about = pathsIn(s.text)
        .map(expand)
        .find((p) => !related(p, cwd) && !skip.some((x) => within(p, x)) && folders.some((f) => f !== cwd && related(p, f)));
      // The section moves to the folder it names; a path that points inside a project moves to that project.
      if (about)
        s.flags.push({
          kind: 'elsewhere',
          folder: folders.filter((f) => within(about, f)).sort((a, b) => b.length - a.length)[0] || about,
        });
      if (s.text.length > LONG) s.flags.push({ kind: 'long', chars: s.text.length });
    }
  }
  all.forEach((sections, i) =>
    all.forEach((others, j) => {
      if (i === j) return;
      for (const s of sections) {
        if (words(body(s)).length < 8) continue;
        const best = others.map((o) => ({ o, like: likeness(body(s), body(o)) })).sort((a, b) => b.like - a.like)[0];
        if (best?.like >= 0.8) s.flags.push({ kind: 'copy', exact: best.like === 1, like: best.like, file: j, title: best.o.title });
      }
    }),
  );
  return all.map((sections) => sections.map(({ text, ...s }) => ({ ...s, chars: text.length })));
}

// The text with characters from..to replaced by a block, or by nothing. The pieces end up one blank line apart,
// and the block takes on the file's own line endings.
export function splice(text, from, to, block = '') {
  const eol = eolOf(text || block);
  const head = text.slice(0, from).replace(/(\r?\n)+$/, '');
  const tail = text.slice(to).replace(/^(\r?\n)+/, '');
  const parts = [head, block.replace(/\r?\n/g, eol).replace(/^(\r?\n)+|(\r?\n)+$/g, ''), tail].filter(Boolean);
  return parts.join(eol + eol) + (tail || !parts.length ? '' : eol);
}

// Lines of the old text that no line of the new text accounts for, so a rewrite cannot drop a rule unseen.
// A line counts as kept when most of its words turn up together in one new line, which also covers lines that were joined.
export function missing(before, after) {
  const kept = after.split('\n').map((l) => new Set(words(l)));
  return before
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => !/^#{1,6}\s/.test(l))
    .filter((l) => {
      const w = words(l).filter((x) => x.length > 2);
      return w.length >= 2 && !kept.some((k) => w.filter((x) => k.has(x)).length >= w.length * 0.6);
    });
}
