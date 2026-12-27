import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, hashOf, history, undo, replace } from '../lib/changes.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctxchg-'));
test.after(() => fs.rmSync(dir, { recursive: true }));
const store = path.join(dir, 'store');
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);

test('a change is backed up, written whole, recorded, and undone to the byte', async () => {
  const file = path.join(dir, 'a', 'settings.json');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, '{\r\n  "a": 1\r\n}\r\n');
  const r = await apply(store, [{ file, before: hashOf('{\r\n  "a": 1\r\n}\r\n'), text: '{\r\n  "a": 2\r\n}\r\n' }], {
    project: 'p',
    kind: 'settings',
  });
  assert.equal(read(file), '{\r\n  "a": 2\r\n}\r\n');
  assert.equal(read(r.files[0].backup), '{\r\n  "a": 1\r\n}\r\n');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['settings.json']); // no half-written file left next to it
  assert.deepEqual(
    (await history(store)).map((x) => [x.id, x.project, x.kind]),
    [[r.id, 'p', 'settings']],
  );
  await undo(store, r.id);
  assert.equal(read(file), '{\r\n  "a": 1\r\n}\r\n');
  assert.ok((await history(store))[0].undone);
  await assert.rejects(undo(store, r.id), /already undone/);
});

test('a file that did not exist is created with its folder, and undo takes both away again', async () => {
  const file = path.join(dir, 'b', '.claude', 'settings.local.json');
  fs.mkdirSync(path.join(dir, 'b'));
  const r = await apply(store, [{ file, before: null, text: '{}\n' }], {});
  assert.equal(read(file), '{}\n');
  assert.equal(r.files[0].backup, null);
  await undo(store, r.id);
  assert.equal(fs.existsSync(path.join(dir, 'b', '.claude')), false);
  assert.equal(fs.existsSync(path.join(dir, 'b')), true);
});

test('nothing is written when a file changed since the preview', async () => {
  const [one, two] = ['c1.md', 'c2.md'].map((n) => path.join(dir, n));
  fs.writeFileSync(one, 'one');
  fs.writeFileSync(two, 'two, edited by hand after the preview');
  const logged = (await history(store)).length;
  await assert.rejects(
    apply(
      store,
      [
        { file: one, before: hashOf('one'), text: 'ONE' },
        { file: two, before: hashOf('two'), text: 'TWO' },
      ],
      {},
    ),
    /c2\.md has changed since the preview/,
  );
  assert.deepEqual([read(one), read(two)], ['one', 'two, edited by hand after the preview']);
  assert.equal((await history(store)).length, logged);
  // A file that appeared, or went away, since the preview counts as changed too.
  await assert.rejects(apply(store, [{ file: one, before: null, text: 'x' }], {}), /has changed/);
  await assert.rejects(apply(store, [{ file: path.join(dir, 'gone.md'), before: hashOf('was here'), text: 'x' }], {}), /has changed/);
});

test('undo refuses when the file was changed again, and says where the copy is', async () => {
  const file = path.join(dir, 'd.md');
  fs.writeFileSync(file, 'first');
  const r = await apply(store, [{ file, before: hashOf('first'), text: 'second' }], {});
  fs.writeFileSync(file, 'third, by hand');
  await assert.rejects(
    undo(store, r.id),
    (e) => e.message.includes('d.md has changed since this change was made') && e.message.includes(r.files[0].backup),
  );
  assert.equal(read(file), 'third, by hand');
  await assert.rejects(undo(store, 'no-such-change'), /not on record/);
});

test('a change to two files is all or nothing', async () => {
  const one = path.join(dir, 'e1.md');
  const blocked = path.join(dir, 'e2.md');
  fs.writeFileSync(one, 'one');
  fs.writeFileSync(blocked, 'a file where a folder would have to be'); // so the second file cannot be written
  await assert.rejects(
    apply(
      store,
      [
        { file: one, before: hashOf('one'), text: 'ONE' },
        { file: path.join(blocked, 'child.md'), before: null, text: 'TWO' },
      ],
      {},
    ),
  );
  assert.equal(read(one), 'one');
  assert.deepEqual(
    fs.readdirSync(dir).filter((n) => n.includes('.tmp')),
    [],
  );
});

test('undoing a settings change takes out only what it added, even after the file was written to again', async () => {
  const { change } = await import('../lib/settings.mjs');
  const file = path.join(dir, 'f', 'settings.local.json');
  fs.mkdirSync(path.dirname(file));
  const before = '{\n  "permissions": {\n    "allow": ["Read"]\n  }\n}\n';
  fs.writeFileSync(file, before);
  const made = change(before, [
    { set: ['skillOverrides', 'release'], to: 'user-invocable-only' },
    { add: ['permissions', 'deny'], values: ['Workflow'] },
  ]);
  const r = await apply(store, [{ file, before: hashOf(before), text: made.text, steps: made.done }], {});
  fs.writeFileSync(file, read(file).replace('"Read"', '"Read", "Bash(git status)"')); // "always allow", picked in Claude Code
  await undo(store, r.id);
  assert.equal(read(file), before.replace('"Read"', '"Read", "Bash(git status)"'));
});
test('a settings file the change created goes away on undo, unless something else was put in it', async () => {
  const { change } = await import('../lib/settings.mjs');
  const made = change(null, [{ set: ['skillOverrides', 'release'], to: 'on' }]);
  const [gone, kept] = ['g1', 'g2'].map((n) => path.join(dir, n, '.claude', 'settings.local.json'));
  for (const f of [gone, kept]) fs.mkdirSync(path.dirname(path.dirname(f)));
  const one = await apply(store, [{ file: gone, before: null, text: made.text, steps: made.done }], {});
  const two = await apply(store, [{ file: kept, before: null, text: made.text, steps: made.done }], {});
  fs.writeFileSync(kept, made.text.replace('"release": "on"', '"release": "on",\n    "mine": "off"'));
  await undo(store, one.id);
  await undo(store, two.id);
  assert.equal(fs.existsSync(path.join(dir, 'g1', '.claude')), false);
  assert.deepEqual(JSON.parse(read(kept)), { skillOverrides: { mine: 'off' } });
  // A file that was deleted in the meantime needs nothing; one that is no longer JSON is refused, not guessed at.
  const three = await apply(store, [{ file: gone, before: null, text: made.text, steps: made.done }], {});
  fs.rmSync(gone);
  await undo(store, three.id);
  const four = await apply(store, [{ file: gone, before: null, text: made.text, steps: made.done }], {});
  fs.writeFileSync(gone, '{ broken');
  await assert.rejects(undo(store, four.id), /not valid JSON/);
  assert.equal(read(gone), '{ broken');
});

test('a file that is held for a moment is still saved, and a real refusal is reported', async () => {
  const refuse = (times, code) => {
    let left = times;
    return async () => {
      if (left-- > 0) throw Object.assign(new Error(code), { code });
      return 'saved';
    };
  };
  assert.equal(await replace('a', 'b', refuse(3, 'EPERM')), 'saved');
  await assert.rejects(replace('a', 'b', refuse(1, 'ENOSPC')), /ENOSPC/);
  await assert.rejects(replace('a', 'b', refuse(99, 'EBUSY')), /EBUSY/);
});
