// A change to a settings file as a list of small steps, so it can be taken back later without touching what was
// added to the file in the meantime. Claude Code itself writes to these files, for example on "always allow".
// A step is { set: path, to: value, unless: [values] } or { add: path, values: [...] }.
import { addTo, getIn, removeFrom, removeIn, setIn } from './json-edit.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// How many keys of a path already exist, so taking a step back can also take away what it had to create around it.
const depthOf = (text, path) => {
  let n = 0;
  while (n < path.length && getIn(text, path.slice(0, n + 1)) !== undefined) n++;
  return n;
};

// Applies the steps. Returns the new text and the steps that changed something, each with what it replaced.
export function change(text, steps) {
  const done = [];
  let now = text ?? '';
  for (const s of steps) {
    const path = s.set || s.add;
    const had = getIn(now, path);
    const existed = depthOf(now, path);
    if (s.set) {
      if (same(had, s.to) || s.unless?.some((v) => same(had, v))) continue;
      now = setIn(now, path, s.to);
      done.push({ set: path, to: s.to, existed, ...(had !== undefined && { had }) });
    } else {
      const fresh = s.values.filter((v) => !(Array.isArray(had) && had.some((x) => same(x, v))));
      if (!fresh.length) continue;
      now = addTo(now, path, fresh);
      done.push({ add: path, values: fresh, existed });
    }
  }
  return { text: now, done };
}

const empty = (v) => v && typeof v === 'object' && !Object.keys(v).length;
// Removes the objects and lists a step created, innermost first, as long as nothing else has moved into them.
function prune(text, path, existed) {
  let now = text;
  for (let n = path.length; n > existed && empty(getIn(now, path.slice(0, n))); n--) now = removeIn(now, path.slice(0, n));
  return now;
}

// Takes the steps back, last first. A value that was changed again since is left as it is now.
export function revert(text, done) {
  let now = text;
  for (const s of [...done].reverse()) {
    if (s.add) now = prune(removeFrom(now, s.add, s.values), s.add, s.existed);
    else if (same(getIn(now, s.set), s.to))
      now = 'had' in s ? setIn(now, s.set, s.had) : prune(removeIn(now, s.set), s.set.slice(0, -1), s.existed);
  }
  return now;
}
