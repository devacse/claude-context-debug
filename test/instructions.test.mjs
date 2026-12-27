import test from 'node:test';
import assert from 'node:assert/strict';
import { likeness, LONG, missing, outline, pathsIn, reviewFiles, splice, within } from '../lib/instructions.mjs';

const DOC = `Opening words.

# Style

Two spaces.

## Naming

Short names.

\`\`\`md
# not a heading
## nor this
\`\`\`

~~~
# nor this, in the other kind of fence
~~~

# Tests ##

Run them.
`;

test('sections follow the headings, and a fence hides the lines inside it', () => {
  const s = outline(DOC);
  assert.deepEqual(
    s.map((x) => [x.level, x.title]),
    [
      [0, null],
      [1, 'Style'],
      [2, 'Naming'],
      [1, 'Tests'],
    ],
  );
  assert.equal(DOC.slice(s[1].from, s[1].end), '# Style\n\nTwo spaces.\n\n');
  assert.ok(DOC.slice(s[2].from, s[2].end).includes('# nor this, in the other kind of fence'));
  assert.equal(DOC.slice(s[1].from, s[1].to), DOC.slice(s[1].from, s[3].from)); // a section takes its sub-sections along
  assert.equal(s[0].to, s[0].end); // the opening text does not
  assert.equal(s.at(-1).to, DOC.length);
});
test('a file without headings is one section, and an empty one has none', () => {
  assert.deepEqual(
    outline('just\ntext\n').map((x) => [x.title, x.from, x.to]),
    [[null, 0, 10]],
  );
  assert.deepEqual(
    outline('\n\n# Only\n').map((x) => x.title),
    ['Only'],
  );
  assert.deepEqual(outline(''), []);
});
test('windows line endings do not end up in titles or move the positions', () => {
  const text = '# One\r\n\r\ntext\r\n# Two\r\n';
  const s = outline(text);
  assert.deepEqual(
    s.map((x) => x.title),
    ['One', 'Two'],
  );
  assert.equal(text.slice(s[1].from), '# Two\r\n');
});

test('finds absolute folders in text and leaves web addresses and routes to the folder check', () => {
  assert.deepEqual(pathsIn('In C:\\Work\\Shop, and (R:/code/api). Also ~/notes/todo.md and /srv/www/site; not ./here.'), [
    'C:\\Work\\Shop',
    'R:/code/api',
    '~/notes/todo.md',
    '/srv/www/site',
  ]);
  assert.ok(within('c:/work/shop/src', 'C:\\Work\\Shop'));
  assert.ok(within('/work/shop', '/work/shop/'));
  assert.ok(!within('/work/shop2', '/work/shop'));
});

const folders = ['/work/shop', '/work/blog', '/work/suite/api', '/work/suite/web'];
const flagsOf = (files, cwd) =>
  reviewFiles(files, {
    cwd,
    folders: [...folders, '/home/sam'],
    skip: ['/home/sam/.claude'],
    expand: (p) => p.replace(/^~/, '/home/sam'),
  }).map((f) => f.map((s) => [s.title, s.flags.map((x) => x.kind).join()]));
test('a section that names another folder is flagged there, and not in the folder it is about', () => {
  const rules = {
    path: '/home/sam/.claude/CLAUDE.md',
    text: '# General\n\nBe brief. See https://example.com/work/shop and GET /tasks/:id.\n\n# Shop\n\nApplies in /work/shop/src only.\n\n# Suite\n\nEverything under /work/suite follows the style guide.\n\n# Tools\n\nSkills are in ~/.claude/skills.\n',
  };
  assert.deepEqual(flagsOf([rules], '/work/blog')[0], [
    ['General', ''],
    ['Shop', 'elsewhere'],
    ['Suite', 'elsewhere'],
    ['Tools', ''],
  ]);
  assert.deepEqual(flagsOf([rules], '/work/shop')[0], [
    ['General', ''],
    ['Shop', ''],
    ['Suite', 'elsewhere'],
    ['Tools', ''],
  ]);
  assert.deepEqual(
    flagsOf([rules], '/work/suite/api')[0].map((x) => x[1]),
    ['', 'elsewhere', '', ''],
  ); // a workspace's rules belong to every folder in it
  const [sections] = reviewFiles([rules], { cwd: '/work/blog', folders });
  assert.equal(sections[1].flags[0].folder, '/work/shop'); // a path inside a project moves to the project
  assert.equal(sections[2].flags[0].folder, '/work/suite'); // a workspace moves to the workspace
});
test('repeated and nearly repeated sections are flagged in both files, long ones by their own text', () => {
  const rule = '- Start with a verb in the present tense.\n- Keep the first line under sixty characters.\n- Say why the change was made.\n';
  const a = { path: 'a', text: `# Commits\n\n${rule}\n# Other\n\nNothing alike in here at all, just different words.\n` };
  const b = { path: 'b', text: `# Commit messages\n\n${rule.replace('sixty', '60')}\n# Long\n\n${'word '.repeat(LONG / 5 + 1)}\n` };
  const [fa, fb] = reviewFiles([a, b], { cwd: '/work/blog', folders });
  assert.deepEqual(
    fa[0].flags.map((x) => [x.kind, x.exact, x.file, x.title]),
    [['copy', false, 1, 'Commit messages']],
  );
  assert.ok(fa[0].flags[0].like >= 0.8 && fa[0].flags[0].like < 1);
  assert.deepEqual(fa[1].flags, []);
  assert.deepEqual(
    fb.map((s) => s.flags.map((x) => x.kind)),
    [['copy'], ['long']],
  );
  assert.equal(likeness(rule, rule.toUpperCase().replace(/-/g, '*')), 1); // case and punctuation do not matter
  assert.equal(likeness(rule, 'Completely unrelated sentence about the weather today.'), 0);
});

test('a section is cut out with one blank line left at the seam, and nothing else moves', () => {
  const s = outline(DOC);
  assert.equal(splice(DOC, s[1].from, s[1].to), 'Opening words.\n\n# Tests ##\n\nRun them.\n');
  assert.equal(splice(DOC, s[3].from, s[3].to), DOC.slice(0, s[3].from).trimEnd() + '\n');
  assert.equal(splice(DOC, s[0].from, s[0].end), DOC.slice(s[1].from));
  assert.equal(splice('# Only\n\ntext\n', 0, 13), '');
});
test('a moved section arrives whole, fence included, in the line endings of the file it joins', () => {
  const s = outline(DOC);
  const block = DOC.slice(s[1].from, s[1].to);
  assert.equal(splice('', Infinity, Infinity, block), block.trimEnd() + '\n');
  const joined = splice('# Local\r\n\r\nMine.\r\n', Infinity, Infinity, block);
  assert.ok(joined.startsWith('# Local\r\n\r\nMine.\r\n\r\n# Style\r\n\r\nTwo spaces.\r\n'));
  assert.ok(joined.includes('```md\r\n# not a heading\r\n## nor this\r\n```'));
  assert.ok(!/[^\r]\n/.test(joined) && joined.endsWith('~~~\r\n'));
  // Cut from one file and added to the other, no line is lost or doubled.
  const left = splice(DOC, s[1].from, s[1].to);
  const lines = (t) =>
    t
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .sort();
  assert.deepEqual(lines(left + joined), lines(DOC + '# Local\nMine.'));
});
test('a rewritten section replaces the old one in place', () => {
  const s = outline(DOC);
  assert.equal(splice(DOC, s[3].from, s[3].end, '# Tests ##\n\nRun `npm test`.\n\n'), DOC.replace('Run them.', 'Run `npm test`.'));
});

test('lines a rewrite lost are listed, and reworded or joined ones are not', () => {
  const before =
    '# Tests\n\n- Always run the tests with npm test before finishing.\n- Never push to the main branch.\n- Thank you for being careful!\n';
  assert.deepEqual(missing(before, '# Tests\n\n- Run npm test before finishing; never push to the main branch.\n'), [
    '- Thank you for being careful!',
  ]);
  assert.deepEqual(missing(before, before), []);
  assert.deepEqual(missing(before, '# Tests\n'), [
    '- Always run the tests with npm test before finishing.',
    '- Never push to the main branch.',
    '- Thank you for being careful!',
  ]);
});
