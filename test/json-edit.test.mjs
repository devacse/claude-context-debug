import test from 'node:test';
import assert from 'node:assert/strict';
import { addTo, getIn, removeFrom, removeIn, setIn } from '../lib/json-edit.mjs';
import { change, revert } from '../lib/settings.mjs';

test('a missing or empty file becomes a new settings file', () => {
  assert.equal(setIn('', ['skillOverrides', 'release'], 'off'), '{\n  "skillOverrides": {\n    "release": "off"\n  }\n}\n');
  assert.equal(
    addTo('  \n', ['permissions', 'deny'], ['Agent(x)']),
    '{\n  "permissions": {\n    "deny": [\n      "Agent(x)"\n    ]\n  }\n}\n',
  );
  assert.equal(setIn('{}', ['a'], 1), '{\n  "a": 1\n}');
});

test('existing keys stay exactly as they were written', () => {
  const before =
    '{\n    "model": "opus",\n    "permissions": {\n        "allow": ["Bash(npm test)",   "Read"],\n        "deny": [\n            "WebFetch"\n        ]\n    },\n    "env": { "A": "1" }\n}\n';
  const after = addTo(setIn(before, ['skillOverrides', 'release'], 'off'), ['permissions', 'deny'], ['Agent(x)', 'WebFetch']);
  assert.equal(
    after,
    '{\n    "model": "opus",\n    "permissions": {\n        "allow": ["Bash(npm test)",   "Read"],\n        "deny": [\n            "WebFetch",\n            "Agent(x)"\n        ]\n    },\n    "env": { "A": "1" },\n    "skillOverrides": {\n        "release": "off"\n    }\n}\n',
  );
  // Every line of the old file is still there, in order, apart from the commas a new neighbour needs.
  const kept = before.split('\n').map((l) => l.replace(/,$/, ''));
  const now = after.split('\n').map((l) => l.replace(/,$/, ''));
  let at = 0;
  for (const l of kept) {
    at = now.indexOf(l, at);
    assert.notEqual(at, -1, l);
    at++;
  }
});

test('line endings, tabs and one-line lists are kept', () => {
  const before = '{\r\n\t"permissions": { "deny": ["x"], "allow": [] },\r\n\t"enabledPlugins": {}\r\n}\r\n';
  let t = addTo(before, ['permissions', 'deny'], ['y']);
  t = addTo(t, ['permissions', 'allow'], ['q']);
  t = setIn(t, ['enabledPlugins', 'a@b'], false);
  assert.equal(
    t,
    '{\r\n\t"permissions": { "deny": ["x", "y"], "allow": [\r\n\t\t"q"\r\n\t] },\r\n\t"enabledPlugins": {\r\n\t\t"a@b": false\r\n\t}\r\n}\r\n',
  );
  assert.ok(!/[^\r]\n/.test(t));
});

test('a value that is already set is replaced in place, and a list never gets an entry twice', () => {
  assert.equal(
    setIn('{ "skillOverrides": { "a": "name-only", "b": "off" } }', ['skillOverrides', 'a'], 'off'),
    '{ "skillOverrides": { "a": "off", "b": "off" } }',
  );
  const same = '{\n  "deniedMcpServers": [\n    { "serverName": "tracker" }\n  ]\n}\n';
  assert.equal(addTo(same, ['deniedMcpServers'], [{ serverName: 'tracker' }]), same);
  assert.equal(addTo('{"a":["x"]}', ['a'], ['y', 'y']), '{"a":["x", "y"]}');
});

test('strings with braces, quotes and escapes do not confuse it', () => {
  const before = '{ "hooks": "say \\"{ok}\\" [x], \\\\", "list": ["}", "]"] }';
  const after = addTo(setIn(before, ['z'], true), ['list'], ['{']);
  assert.deepEqual(JSON.parse(after), { hooks: 'say "{ok}" [x], \\', list: ['}', ']', '{'], z: true });
});

test('a byte order mark at the start is kept', () => {
  const after = setIn('\uFEFF{\n  "a": 1\n}\n', ['b'], 2);
  assert.equal(after, '\uFEFF{\n  "a": 1,\n  "b": 2\n}\n');
});

test('a file that is not a JSON object is refused, and so is a path through something that is not one', () => {
  assert.throws(() => setIn('{ "a": 1, }', ['b'], 2), /not valid JSON/);
  assert.throws(() => setIn('// my settings\n{}', ['b'], 2), /not valid JSON/);
  assert.throws(() => setIn('[1]', ['b'], 2), /does not hold a JSON object/);
  assert.throws(() => setIn('{ "permissions": "all" }', ['permissions', 'deny'], []), /"permissions" is not an object/);
  assert.throws(() => addTo('{ "permissions": { "deny": "none" } }', ['permissions', 'deny'], ['x']), /"permissions.deny" is not a list/);
});

test('a key or a list entry is taken out with its comma, and nothing else moves', () => {
  const text = '{\n  "a": 1,\n  "list": [\n    "x",\n    "y",\n    "z"\n  ],\n  "one": { "only": true },\n  "last": [ "p", "q" ]\n}\n';
  assert.equal(removeIn(text, ['a']), text.replace('  "a": 1,\n', ''));
  assert.equal(removeIn(text, ['last']), text.replace(',\n  "last": [ "p", "q" ]', ''));
  assert.equal(removeIn(text, ['one', 'only']), text.replace('{ "only": true }', '{}'));
  assert.equal(removeFrom(text, ['list'], ['y']), text.replace('    "y",\n', ''));
  assert.equal(removeFrom(text, ['list'], ['z', 'x']), text.replace('    "x",\n', '').replace(',\n    "z"', ''));
  assert.equal(removeFrom(text, ['last'], ['p']), text.replace('"p", ', ''));
  assert.equal(removeFrom(text, ['last'], ['q', 'p']), text.replace('[ "p", "q" ]', '[]'));
  for (const same of [
    removeIn(text, ['nope']),
    removeIn(text, ['a', 'deeper']),
    removeFrom(text, ['list'], ['w']),
    removeFrom(text, ['a'], ['x']),
  ])
    assert.equal(same, text);
  assert.deepEqual([getIn(text, ['one', 'only']), getIn(text, ['list', 'x']), getIn('', ['a'])], [true, undefined, undefined]);
});

const steps = [
  { set: ['skillOverrides', 'release'], to: 'user-invocable-only', unless: ['off'] },
  { set: ['skillOverrides', 'draft'], to: 'user-invocable-only', unless: ['off'] },
  { add: ['permissions', 'deny'], values: ['Agent(x)', 'Workflow'] },
  { add: ['deniedMcpServers'], values: [{ serverName: 'tracker' }] },
  { set: ['enabledPlugins', 'p@m'], to: false },
];
test('a settings change is taken back to the byte when nothing else happened', () => {
  for (const before of [
    '{\n  "model": "opus",\n  "permissions": {\n    "allow": ["Read"]\n  },\n  "skillOverrides": { "release": "name-only" }\n}\n',
    '{\r\n\t"permissions": { "deny": ["WebFetch"] }\r\n}\r\n',
    '{}',
    '{ "enabledPlugins": { "p@m": true, "q@m": true } }\n',
  ]) {
    const made = change(before, steps);
    assert.notEqual(made.text, before);
    assert.equal(revert(made.text, made.done), before);
  }
  const fresh = change(null, steps);
  assert.equal(revert(fresh.text, fresh.done), '{}\n'); // a file the change created holds nothing afterwards
});
test('taking a change back leaves alone what was written to the file since', () => {
  const before = '{\n  "permissions": {\n    "allow": ["Read"]\n  },\n  "skillOverrides": { "release": "name-only" }\n}\n';
  const made = change(before, steps);
  // Claude Code added an "always allow" and a deny rule of its own, and the user switched another skill off by hand.
  const later = made.text
    .replace('"Read"', '"Read", "Bash(npm test)"')
    .replace('"Workflow"', '"Workflow",\n      "WebFetch"')
    .replace('"draft": "user-invocable-only"', '"draft": "user-invocable-only", "mine": "off"');
  assert.equal(
    revert(later, made.done),
    '{\n  "permissions": {\n    "allow": ["Read", "Bash(npm test)"],\n    "deny": [\n      "WebFetch"\n    ]\n  },\n  "skillOverrides": { "release": "name-only", "mine": "off" }\n}\n',
  );
  // A value that was changed again after the change is no longer ours to put back.
  const moved = made.text.replace('"release": "user-invocable-only"', '"release": "off"').replace('"p@m": false', '"p@m": true');
  const back = JSON.parse(revert(moved, made.done));
  assert.deepEqual([back.skillOverrides, back.enabledPlugins], [{ release: 'off' }, { 'p@m': true }]);
});
test('a step that changes nothing is not recorded, so it is not taken back either', () => {
  const before =
    '{ "skillOverrides": { "release": "off", "draft": "user-invocable-only" }, "permissions": { "deny": ["Workflow", "Agent(x)"] }, "deniedMcpServers": [{ "serverName": "tracker" }], "enabledPlugins": { "p@m": false } }';
  assert.deepEqual(change(before, steps), { text: before, done: [] });
  const part = change('{ "permissions": { "deny": ["Workflow"] } }', steps.slice(2, 3));
  assert.deepEqual(part.done, [{ add: ['permissions', 'deny'], values: ['Agent(x)'], existed: 2 }]);
  assert.equal(revert(part.text, part.done), '{ "permissions": { "deny": ["Workflow"] } }');
});
