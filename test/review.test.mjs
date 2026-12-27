import test from 'node:test';
import assert from 'node:assert/strict';
import { CLEAR_USE, judge, madeFor, MIN_ALL, MIN_HERE, placeItems, review } from '../lib/analyze.mjs';
import { wideFor } from '../lib/instructions.mjs';
import { fixOf, keepOf, stepsFor } from '../lib/fix.mjs';
import { change } from '../lib/settings.mjs';
import { saving } from '../lib/saving.mjs';

const use = (here, other = []) => ({ here: { calls: here, sessions: here ? 1 : 0 }, other });
const enough = { here: MIN_HERE, all: MIN_ALL, days: 30 };

test('every judgement rests on where the item was used', () => {
  assert.equal(judge(use(3), enough), 'here');
  assert.equal(judge(use(0, [{ id: 'shop', calls: 9 }]), enough), 'elsewhere');
  assert.equal(judge(use(0), enough), 'unused');
});
test('thin history never calls an item unneeded', () => {
  assert.equal(judge(use(0, [{ id: 'shop', calls: 9 }]), { ...enough, here: MIN_HERE - 1 }), 'thin'); // too few conversations here
  assert.equal(judge(use(0), { ...enough, all: MIN_ALL - 1 }), 'thin'); // too few anywhere to say "never used"
  assert.equal(judge(use(1), { here: 1, all: 1, days: 30 }), 'here'); // use is use, however little history
});

const load = {
  total: 20000,
  servers: [
    { name: 'tracker', label: 'tracker', tools: 2, loaded: 2, tokens: 900 },
    { name: 'claude_ai_Calendar', label: 'claude.ai Calendar', tools: 0, loaded: 0, tokens: 300 },
    { name: 'claude_ai_Mail', label: 'claude.ai Mail', tools: 0, loaded: 0, tokens: 0, pending: true },
    { name: 'plugin_paperwork_forms', tools: 1, loaded: 0, tokens: 100 },
  ],
  skills: [
    { name: 'shop-release', tokens: 200, cut: 130 },
    { name: 'blog-draft', tokens: 150, cut: 80 },
    { name: 'paperwork:invoice', tokens: 170, cut: 100 },
    { name: 'tracker:triage', tokens: 60, cut: 0 },
    { name: 'init', tokens: 40, cut: 0 },
  ],
  agents: [
    { name: 'shop-migrator', tokens: 110 },
    { name: 'Explore', tokens: 70, builtIn: true },
    { name: 'paperwork:clerk', tokens: 90 },
  ],
  tools: [
    { name: 'Bash', tokens: 1700 },
    { name: 'Workflow', tokens: 2100 },
    { name: 'mcp__tracker__search', tokens: 500 },
  ],
};
const by = (calls, sessions = 1) => ({ calls, sessions });
const usage = {
  days: 30,
  sessionCount: 24,
  projects: [
    { id: 'blog', path: '/work/blog', sessions: 7 },
    { id: 'shop', path: '/work/shop', sessions: 15 },
    { id: 'notes', path: 'C:\\work\\notes', sessions: 2 },
  ],
  used: {
    'skill:shop-release': { by: { shop: by(6, 4) } },
    'skill:blog-draft': { by: { blog: by(1) } },
    'skill:draft': { by: {} },
    'skill:invoice': { by: { notes: by(2) } },
    'agent:shop-migrator': { by: { shop: by(3, 2) } },
    'tool:mcp__tracker__search': { by: { shop: by(9, 5) } },
    'tool:mcp__tracker__update': { by: { shop: by(1) } },
    'tool:Bash': { by: { blog: by(30, 7), shop: by(80, 15) } },
  },
};
const judged = (dir = 'blog') => Object.fromEntries(review(load, usage, dir).items.map((i) => [i.id, i]));

test('a folder sees what it used, what only other folders used and what nobody used', () => {
  const i = judged();
  assert.equal(i['skill:blog-draft'].verdict, 'here');
  assert.equal(i['skill:shop-release'].verdict, 'elsewhere');
  assert.deepEqual(i['skill:shop-release'].use.other, [{ id: 'shop', name: 'shop', path: '/work/shop', calls: 6, sessions: 4 }]);
  assert.equal(i['server:tracker'].verdict, 'elsewhere'); // judged by the calls to its tools
  assert.deepEqual(
    i['server:tracker'].use.other.map((o) => [o.name, o.calls, o.sessions]),
    [['shop', 10, 5]],
  );
  assert.equal(i['agent:shop-migrator'].verdict, 'elsewhere');
  assert.equal(i['tool:Workflow'].verdict, 'unused');
  assert.equal(i['skill:init'].verdict, 'unused');
  // Suggested: everything not used here that the history is long enough to judge. Never what was used here or what Claude Code needs.
  assert.deepEqual(
    Object.values(i)
      .filter((x) => x.suggest)
      .map((x) => x.id)
      .sort(),
    [
      'agent:paperwork:clerk',
      'agent:shop-migrator',
      'plugin:paperwork',
      'server:claude_ai_Calendar',
      'server:claude_ai_Mail',
      'server:plugin_paperwork_forms',
      'server:tracker',
      'skill:init',
      'skill:paperwork:invoice',
      'skill:shop-release',
      'skill:tracker:triage',
      'tool:Workflow',
    ],
  );
  assert.equal(judged('shop')['skill:shop-release'].verdict, 'here');
});
test('a skill of a plugin counts as used under its short name too, and names the folder by its last part', () => {
  const i = judged();
  assert.equal(i['skill:paperwork:invoice'].verdict, 'elsewhere');
  assert.deepEqual(
    i['skill:paperwork:invoice'].use.other.map((o) => [o.name, o.calls]),
    [['notes', 2]],
  );
});
test('a folder with little history gets no verdict of unneeded', () => {
  const i = judged('notes');
  assert.equal(i['skill:shop-release'].verdict, 'thin');
  assert.equal(i['tool:Workflow'].verdict, 'thin');
  assert.equal(i['skill:paperwork:invoice'].verdict, 'here');
  assert.ok(!Object.values(i).some((x) => x.suggest && x.verdict === 'thin'));
});
test('what Claude Code needs is never judged, and a server without tools is dead weight', () => {
  const i = judged();
  assert.equal(i['tool:Bash'].verdict, 'core');
  assert.equal(i['agent:Explore'].verdict, 'core');
  assert.equal(i['server:claude_ai_Calendar'].verdict, 'dead');
  assert.equal(i['server:claude_ai_Mail'].verdict, 'unused'); // still connecting at startup: judged by use like any other
  assert.ok(!i['tool:mcp__tracker__search']); // a server's tools belong to the server
});
test('plugins hold their skills, agents and servers; a server holds the skills it serves', () => {
  const i = judged();
  assert.deepEqual(i['plugin:paperwork'].parts.sort(), [
    'agent:paperwork:clerk',
    'server:plugin_paperwork_forms',
    'skill:paperwork:invoice',
  ]);
  assert.equal(i['plugin:paperwork'].tokens, 170 + 90 + 100);
  assert.equal(i['plugin:paperwork'].verdict, 'elsewhere');
  assert.equal(i['skill:tracker:triage'].server, 'tracker');
  assert.equal(i['skill:tracker:triage'].plugin, undefined);
});
test('the saving counts a plugin once and caps only the skills that stay', () => {
  const { items } = review(load, usage, 'blog');
  assert.equal(saving(items, ['skill:shop-release', 'tool:Workflow']), 200 + 2100);
  assert.equal(saving(items, ['plugin:paperwork', 'skill:paperwork:invoice']), 360);
  assert.equal(items.find((i) => i.id === 'cap').tokens, 310);
  assert.equal(saving(items, ['cap']), 310);
  assert.equal(saving(items, ['cap', 'skill:shop-release', 'plugin:paperwork']), 200 + 360 + 80);
  assert.equal(saving(items, []), 0);
});

const src = (type, id) => ({ source: { type, id } });
test('only proven kinds get a setting, and what Claude Code needs gets none', () => {
  const ok = [
    { kind: 'skill', name: 'a', ...src('user') },
    { kind: 'skill', name: 'core:b', ...src('plugin') },
    { kind: 'plugin', name: 'p', ...src('plugin', 'p@market') },
    { kind: 'agent', name: 'Code Reviewer', ...src('user') },
    { kind: 'tool', name: 'Workflow', ...src('builtin') },
    { kind: 'server', name: 'claude_ai_Mail', label: 'claude.ai Mail', ...src('connector') },
    { kind: 'cap', name: 'cap', ...src('builtin') },
  ];
  const settingsText = (text, items) => change(text, stepsFor(items)).text;
  assert.deepEqual(JSON.parse(settingsText(null, ok)), {
    skillOverrides: { a: 'user-invocable-only', 'core:b': 'user-invocable-only' },
    enabledPlugins: { 'p@market': false },
    permissions: { deny: ['Agent(Code Reviewer)', 'Workflow'] },
    deniedMcpServers: [{ serverName: 'claude.ai Mail' }],
    skillListingMaxDescChars: 200,
  });
  // A skill that is already off altogether, or already hidden, is left as it is.
  const set = '{ "skillOverrides": { "a": "off", "core:b": "user-invocable-only", "c": "name-only" } }';
  assert.equal(settingsText(set, ok.slice(0, 2)), set);
  assert.equal(settingsText(set, [{ kind: 'skill', name: 'c', ...src('user') }]), set.replace('name-only', 'user-invocable-only'));
  const no = [
    { kind: 'skill', name: 'p:x', ...src('plugin', 'p@market') },
    { kind: 'skill', name: 'mine', ...src('folder') },
    { kind: 'skill', name: 's:x', ...src('server') },
    { kind: 'plugin', name: 'q', ...src('plugin', null) },
    { kind: 'agent', name: 'p:a', ...src('plugin', 'p@market') },
    { kind: 'agent', name: 'local', ...src('folder') },
    { kind: 'server', name: 'files', label: 'files', ...src('folder') },
    { kind: 'server', name: 'ide', label: 'ide', ...src('builtin') },
    { kind: 'tool', name: 'Bash', verdict: 'core', ...src('builtin') },
    { kind: 'skill', name: 'x', ...src(null) },
  ];
  for (const i of no) {
    assert.equal(fixOf(i), null, i.name);
    assert.throws(() => stepsFor([i]), /cannot be switched off/);
  }
  // Only a skill of your own or a plugin can be hidden everywhere and switched back on in a folder.
  assert.deepEqual(keepOf(ok[0]), {
    everywhere: { set: ['skillOverrides', 'a'], to: 'user-invocable-only', unless: ['off'] },
    folder: { set: ['skillOverrides', 'a'], to: 'on' },
  });
  assert.deepEqual(keepOf(ok[2]), {
    everywhere: { set: ['enabledPlugins', 'p@market'], to: false },
    folder: { set: ['enabledPlugins', 'p@market'], to: true },
  });
  for (const i of [...ok.slice(3), ok[1], ...no]) assert.equal(keepOf(i), null, i.name);
});

// What an item is for, judged without any history in the folder that asks.
const known = ['/work/shop', '/work/shop/admin', '/work/blog', '/work/notes', '/home/sam/play'];
const wide = wideFor('/home/sam');
const usedIn = (...list) => ({
  use: { here: { calls: 0, sessions: 0 }, other: list.map(([path, calls, sessions]) => ({ path, calls, sessions })) },
});
const made = (item, more) => madeFor(item, { cwd: '/work/notes', known, wide, ...more });

test('an item whose own text names a folder is for that folder, whatever its use', () => {
  assert.deepEqual(made(usedIn(), { named: ['/work/shop/src/orders.ts'] }), { folder: '/work/shop', why: 'named' }); // a path inside a project
  assert.deepEqual(made(usedIn(), { named: ['C:\\tmp', '/work'] }), { folder: '/work', why: 'named' }); // a folder that holds projects
  assert.equal(made(usedIn(), { named: ['/tmp/build', '/usr/bin/node', 'https://example.com/work/shop'] }), null); // not a folder Claude Code worked in
  assert.equal(made(usedIn(), { named: ['/', '/home', '/home/sam', 'C:\\'] }), null); // a root or a home folder says nothing
});
test('all use under one folder, over several conversations, shows where an item belongs', () => {
  assert.deepEqual(made(usedIn(['/work/shop', 9, CLEAR_USE])), { folder: '/work/shop', why: 'used', calls: 9, sessions: CLEAR_USE });
  assert.deepEqual(made(usedIn(['/work/shop', 4, 2], ['/work/shop/admin', 3, 2])), {
    folder: '/work/shop',
    why: 'used',
    calls: 7,
    sessions: 4,
  });
});
test('a general skill is not called project-specific', () => {
  assert.equal(made(usedIn(['/work/shop', 2, CLEAR_USE - 1])), null); // one or two conversations in one project prove nothing
  assert.equal(made(usedIn(['/work/shop', 40, 1])), null); // many calls in a single conversation neither
  assert.equal(made(usedIn(['/work/shop', 5, 3], ['/work/blog', 5, 3])), null); // /work holds most folders: that is not a project
  assert.equal(made(usedIn(['/work/shop', 5, 3], ['/home/sam/play', 5, 3])), null); // only the root in common
  assert.equal(made(usedIn(['/home/sam/play', 5, 3], ['/home/sam/other', 5, 3])), null); // only the home folder in common
  assert.equal(made(usedIn(['/work/shop', 9, 5]), { byUse: false }), null); // what ships with Claude Code is for every folder
  assert.equal(made(usedIn()), null);
});
test('thin history gives way to a clear case, but only outside the folder the item is for', () => {
  const thin = (id, kind, use) => ({ id, kind, verdict: 'thin', suggest: false, ...use });
  const place = (cwd, items) =>
    placeItems(items, {
      cwd,
      known,
      wide,
      evidence: (i) => ({ named: i.id === 'named' ? ['/work/shop'] : [], byUse: i.id !== 'builtin' }),
    });
  const all = () => [
    thin('named', 'skill', usedIn()),
    thin('used', 'agent', usedIn(['/work/shop', 9, 4])),
    thin('twice', 'skill', usedIn(['/work/shop', 2, 2])),
    thin('builtin', 'skill', usedIn(['/work/shop', 9, 4])),
    thin('tool', 'tool', usedIn(['/work/shop', 9, 4])),
  ];
  const out = (cwd) => place(cwd, all()).map((i) => [i.id, i.verdict, i.suggest]);
  assert.deepEqual(out('/work/notes'), [
    ['named', 'elsewhere', true],
    ['used', 'elsewhere', true],
    ['twice', 'thin', false],
    ['builtin', 'thin', false],
    ['tool', 'thin', false],
  ]);
  // In the folder itself, in a folder under it and in the folder above it, nothing is called misplaced.
  for (const cwd of ['/work/shop', '/work/shop/admin', '/work'])
    assert.ok(
      out(cwd).every((x) => x[1] === 'thin' && !x[2]),
      cwd,
    );
  // A verdict that history already gave is not touched, and what Claude Code needs is never looked at.
  const kept = place('/work/notes', [
    { ...thin('named', 'skill', usedIn()), verdict: 'here' },
    { ...thin('named', 'agent', usedIn()), verdict: 'core' },
  ]);
  assert.deepEqual(
    kept.map((i) => [i.verdict, !!i.for]),
    [
      ['here', true],
      ['core', false],
    ],
  );
});
