// Changes one value in a JSON file's text and leaves every other character as it was:
// key order, indentation, line endings and the spacing of things nobody asked to change.
const sliceIndent = (text, at) => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', at - 1) + 1, at))[0];

// Where every value starts and ends. The text has already passed JSON.parse, so this only needs to walk it.
function scan(text) {
  let i = text.startsWith('\uFEFF') ? 1 : 0;
  const space = () => {
    while (' \t\r\n'.includes(text[i]) && i < text.length) i++;
  };
  const string = () => {
    i++;
    while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    i++;
  };
  const value = () => {
    space();
    const start = i;
    if (text[i] === '{') {
      const keys = new Map();
      let last = null;
      i++;
      for (space(); text[i] !== '}'; space()) {
        const keyStart = i;
        string();
        const key = JSON.parse(text.slice(keyStart, i));
        space();
        i++; // the colon
        last = { keyStart, ...value() };
        keys.set(key, last);
        space();
        if (text[i] === ',') i++;
      }
      i++;
      return { type: 'object', start, end: i, keys, last };
    }
    if (text[i] === '[') {
      const items = [];
      i++;
      for (space(); text[i] !== ']'; space()) {
        items.push(value());
        space();
        if (text[i] === ',') i++;
      }
      i++;
      return { type: 'array', start, end: i, items };
    }
    if (text[i] === '"') string();
    else while (i < text.length && !' \t\r\n,]}'.includes(text[i])) i++;
    return { type: 'value', start, end: i };
  };
  return value();
}

function open(text) {
  const body = text.replace(/^\uFEFF/, '');
  let parsed;
  try {
    parsed = JSON.parse(body.trim() ? body : '{}');
  } catch {
    throw new Error('The file is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The file does not hold a JSON object');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  // An empty or missing file starts as an empty object, written the way Claude Code writes its own.
  const doc = body.trim() ? text : `{}${eol}`;
  return { doc, eol, unit: /\n([ \t]+)"/.exec(doc)?.[1] || '  ' };
}

const render = (value, indent, { eol, unit }) =>
  JSON.stringify(value, null, unit)
    .split('\n')
    .join(eol + indent);
const splice = (text, from, to, piece) => text.slice(0, from) + piece + text.slice(to);

// Adds one entry after the last one of an object or array, in the style the container already has.
function append(doc, node, last, write, style) {
  const base = sliceIndent(doc, node.start);
  const [a, b] = node.type === 'object' ? '{}' : '[]';
  if (!last)
    return splice(doc, node.start, node.end, `${a}${style.eol}${base}${style.unit}${write(base + style.unit)}${style.eol}${base}${b}`);
  if (!doc.slice(node.start, node.end).includes('\n')) return splice(doc, last.end, last.end, `, ${write(base)}`);
  const indent = sliceIndent(doc, last.keyStart ?? last.start);
  return splice(doc, last.end, last.end, `,${style.eol}${indent}${write(indent)}`);
}

// Walks to the object that should hold the last key of "path". Returns the changed text instead when a parent had to be created.
function reach(doc, path, value, style) {
  let node = scan(doc);
  for (const [n, key] of path.entries()) {
    const hit = node.keys.get(key);
    if (n === path.length - 1) return { node, hit };
    if (!hit) {
      const nested = path.slice(n + 1).reduceRight((v, k) => ({ [k]: v }), value);
      return { text: append(doc, node, node.last, (indent) => `${JSON.stringify(key)}: ${render(nested, indent, style)}`, style) };
    }
    if (hit.type !== 'object') throw new Error(`"${path.slice(0, n + 1).join('.')}" is not an object, so nothing can be added to it`);
    node = hit;
  }
  throw new Error('Empty path');
}

// Sets the value at a path of keys, creating the objects on the way.
export function setIn(text, path, value) {
  const style = open(text);
  const at = reach(style.doc, path, value, style);
  if (at.text) return at.text;
  const key = path.at(-1);
  if (at.hit) return splice(style.doc, at.hit.start, at.hit.end, render(value, sliceIndent(style.doc, at.hit.keyStart), style));
  return append(style.doc, at.node, at.node.last, (indent) => `${JSON.stringify(key)}: ${render(value, indent, style)}`, style);
}

// Adds values to the list at a path, skipping the ones it already holds.
export function addTo(text, path, values) {
  const style = open(text);
  const at = reach(style.doc, path, values, style);
  if (at.text) return at.text;
  if (!at.hit) return setIn(text, path, values);
  if (at.hit.type !== 'array') throw new Error(`"${path.join('.')}" is not a list, so nothing can be added to it`);
  let doc = style.doc;
  const have = new Set(at.hit.items.map((i) => JSON.stringify(JSON.parse(doc.slice(i.start, i.end)))));
  for (const v of [...new Set(values.map((x) => JSON.stringify(x)))].filter((x) => !have.has(x)).map((x) => JSON.parse(x))) {
    const list = reach(doc, path, values, style).hit;
    doc = append(doc, list, list.items.at(-1), (indent) => render(v, indent, style), style);
  }
  return doc;
}

// The value at a path of keys, or undefined when there is none.
export function getIn(text, path) {
  open(text);
  const body = text.replace(/^\uFEFF/, '');
  return path.reduce((v, k) => (v && typeof v === 'object' && !Array.isArray(v) ? v[k] : undefined), body.trim() ? JSON.parse(body) : {});
}

// Takes entry "k" out of an object or array, with the comma and the space that belonged to it.
function drop(doc, node, spans, k) {
  if (spans.length === 1) return splice(doc, node.start + 1, node.end - 1, '');
  return k < spans.length - 1 ? splice(doc, spans[k].from, spans[k + 1].from, '') : splice(doc, spans[k - 1].end, spans[k].end, '');
}
const spansOf = (node) =>
  node.type === 'object'
    ? [...node.keys.values()].map((m) => ({ from: m.keyStart, end: m.end }))
    : node.items.map((m) => ({ from: m.start, end: m.end }));
const find = (doc, path) => path.reduce((node, key) => (node?.type === 'object' ? node.keys.get(key) : undefined), scan(doc));

// Removes the key at a path. A path that is not there changes nothing.
export function removeIn(text, path) {
  if (getIn(text, path) === undefined) return text;
  const { doc } = open(text);
  const parent = find(doc, path.slice(0, -1));
  return drop(doc, parent, spansOf(parent), [...parent.keys.keys()].indexOf(path.at(-1)));
}

// Removes values from the list at a path. Values that are not in it change nothing.
export function removeFrom(text, path, values) {
  if (!Array.isArray(getIn(text, path))) return text;
  let { doc } = open(text);
  for (const v of values.map((x) => JSON.stringify(x))) {
    const list = find(doc, path);
    const k = list.items.findIndex((i) => JSON.stringify(JSON.parse(doc.slice(i.start, i.end))) === v);
    if (k !== -1) doc = drop(doc, list, spansOf(list), k);
  }
  return doc;
}
