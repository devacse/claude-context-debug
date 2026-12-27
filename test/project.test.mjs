import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadout } from '../lib/analyze.mjs';
import { apply, hashOf, undo } from '../lib/changes.mjs';
import { demoDisk, HOME, writeDemo } from '../lib/demo.mjs';
import { fileFor, plan, preview, proposal } from '../lib/plan.mjs';
import { ALL, everywherePage, folderName, keepRows, projectList, projectPage } from '../lib/project.mjs';
import { Session } from '../lib/session.mjs';
import { question, tighten } from '../lib/tighten.mjs';
import { scanFile, summarize } from '../lib/usage.mjs';

// The made-up demo folders give a whole setup to test against: three folders, a config folder and a month of sessions.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ctxproj-'));
test.after(() => fs.rmSync(root, { recursive: true }));
const NOW = Date.UTC(2026, 5, 30);
const disk = demoDisk(root);
const read = (p) => (fs.existsSync(disk(p)) ? fs.readFileSync(disk(p), 'utf8') : null);
let ctx;
test.before(async () => {
  writeDemo(root, NOW);
  const since = NOW - 30 * 864e5;
  const projects = disk(`${HOME}/.claude/projects`);
  const entries = [];
  for (const dir of fs.readdirSync(projects))
    for (const f of fs.readdirSync(path.join(projects, dir)).filter((x) => x.endsWith('.jsonl')))
      entries.push({
        file: path.join(projects, dir, f),
        dir,
        session: f.slice(0, -6),
        main: true,
        scan: await scanFile(path.join(projects, dir, f), since),
      });
  const usage = summarize(entries, 30, since);
  for (const p of usage.projects) p.load = loadout(await Session.head(entries.find((e) => e.session === p.latest).file));
  ctx = {
    usage,
    config: disk(`${HOME}/.claude`),
    configShown: `${HOME}/.claude`,
    state: disk(`${HOME}/.claude/.claude.json`),
    store: path.join(root, 'changes'),
    disk,
    home: HOME,
  };
});
const item = (p, id) => p.items.find((i) => i.id === id);

test('a folder name is the path with every other character turned into a dash', () => {
  assert.equal(folderName('/work/shop'), '-work-shop');
  assert.equal(folderName('C:\\Code\\my app_v2'), 'C--Code-my-app-v2');
});

test('the page adds up the folder and says where each item was used', async () => {
  const p = await projectPage(ctx, '-work-blog');
  assert.deepEqual([p.name, p.path, p.ok, p.days], ['blog', '/work/blog', true, 30]);
  assert.deepEqual([p.stats.sessions, p.history.here, p.history.all], [7, 7, 23]);
  assert.ok(p.stats.requests > 60 && p.stats.tokens > p.stats.read && p.stats.cost > p.stats.startCost && p.stats.startCost > 0);
  assert.equal(p.startup.starts.length, 7);
  assert.ok(p.startup.later < p.startup.earlier); // the later sessions start smaller, after the change in the demo
  assert.deepEqual(
    [
      item(p, 'skill:blog-draft').verdict,
      item(p, 'skill:shop-release').verdict,
      item(p, 'tool:Workflow').verdict,
      item(p, 'tool:Read').verdict,
    ],
    ['here', 'elsewhere', 'unused', 'core'],
  );
  assert.deepEqual(
    item(p, 'skill:shop-release').use.other.map((o) => o.name),
    ['shop', 'admin'],
  );
  assert.equal(item(p, 'skill:blog-images').use.here.calls, 3); // only ever typed as /blog-images
  assert.deepEqual(
    [
      item(p, 'skill:shop-release').source.type,
      item(p, 'skill:init').source.type,
      item(p, 'server:cms').source.type,
      item(p, 'server:claude_ai_Calendar').source.type,
    ],
    ['user', 'builtin', 'user', 'connector'],
  );
  assert.deepEqual(item(p, 'plugin:paperwork').source, { type: 'plugin', id: 'paperwork@office-tools' });
  assert.ok(
    item(p, 'skill:shop-release').fix &&
      !item(p, 'skill:paperwork:invoice').fix &&
      item(p, 'plugin:paperwork').fix &&
      !item(p, 'tool:Read').fix,
  );
  const cost = p.items.filter((i) => !['plugin', 'cap'].includes(i.kind)).reduce((a, i) => a + i.cost, 0);
  assert.ok(cost > 0 && cost < p.stats.startCost); // items are part of the startup, never more than it
});

test('a folder with two conversations still learns what was clearly made for another folder, and nothing more', async () => {
  const p = await projectPage(ctx, '-work-notes');
  assert.equal(p.history.here, 2);
  const seen = (id) => {
    const i = item(p, id);
    return [i.verdict, i.suggest, i.for?.why, i.for?.folder];
  };
  assert.deepEqual(seen('skill:shop-release'), ['elsewhere', true, 'named', '/work/shop']); // its description names the shop's folder
  assert.deepEqual(seen('skill:shop-refunds'), ['elsewhere', true, 'used', '/work/shop']); // typed in four shop conversations, nowhere else
  assert.deepEqual(seen('skill:shop-stock-check'), ['elsewhere', true, 'used', '/work/shop']); // used in the shop and in its admin folder
  assert.deepEqual(seen('skill:blog-draft'), ['elsewhere', true, 'used', '/work/blog']);
  assert.deepEqual(seen('agent:shop-migrator'), ['elsewhere', true, 'used', '/work/shop']);
  // Used in the shop and the blog: their only common parent holds every folder, so it is a general skill.
  assert.deepEqual(seen('skill:commit-message'), ['thin', false, undefined, undefined]);
  // Never used anywhere, or part of Claude Code: too little history stays the honest answer.
  assert.deepEqual(seen('skill:paperwork:invoice'), ['thin', false, undefined, undefined]);
  assert.deepEqual(seen('skill:code-review'), ['thin', false, undefined, undefined]);
  assert.deepEqual(seen('tool:Workflow').slice(0, 2), ['thin', false]);
  assert.ok(projectList(ctx).find((x) => x.id === '-work-notes').idle > 500);
  assert.ok(projectList(ctx).find((x) => x.id === '-work-blog').idle > 1000);
  // In the shop's own admin folder, what is made for the shop is at home.
  const admin = await projectPage(ctx, '-work-shop-admin');
  assert.deepEqual([item(admin, 'skill:shop-refunds').verdict, item(admin, 'skill:shop-refunds').for.apart], ['thin', false]);
});

test('the change that was made is compared with the next conversation', async () => {
  const [c] = (await projectPage(ctx, '-work-blog')).changes;
  const real = c.startup - c.next.tokens;
  assert.ok(real > 4000 && Math.abs(real - c.predicted) < c.predicted * 0.05, `predicted ${c.predicted}, real ${real}`);
});

test('instruction files are listed with what they cost and what is wrong with them', async () => {
  const p = await projectPage(ctx, '-work-blog');
  assert.deepEqual(
    p.files.map((f) => [f.name, f.kind]),
    [
      [`${HOME}/.claude/CLAUDE.md`, 'User'],
      ['/work/blog/CLAUDE.md', 'Project'],
    ],
  );
  const flags = (f) => f.sections.map((s) => [s.title, s.flags.map((x) => x.kind).join()]);
  assert.deepEqual(flags(p.files[0]), [
    ['Working style', ''],
    ['Commit messages', 'copy'],
    ['Shop workspace', 'elsewhere'],
    ['Reviews', 'long'],
  ]);
  assert.deepEqual(flags(p.files[1]), [
    ['Blog', ''],
    ['Commit messages', 'copy'],
  ]);
  assert.equal(p.files[0].sections[2].flags[0].target, '/work/shop/CLAUDE.local.md');
  assert.ok(p.files[0].cost > p.files[1].cost && p.files[0].tokens > 1000);
  // In the folder the section is about, it is not flagged.
  const shop = await projectPage(ctx, '-work-shop');
  assert.deepEqual(
    shop.files[0].sections.map((s) => s.flags.map((x) => x.kind).join()),
    ['', '', '', 'long'],
  );
});

test('switching items off changes only the folder’s own settings file, and undo puts it back', async () => {
  const p = await projectPage(ctx, '-work-shop');
  const ids = ['skill:blog-draft', 'agent:blog-proofreader', 'server:cms', 'plugin:paperwork', 'tool:Workflow', 'cap'];
  const made = await plan(ctx, '-work-shop', { kind: 'settings', items: ids });
  assert.deepEqual(
    made.edits.map((e) => [e.shown, e.file, e.before]),
    [['/work/shop/.claude/settings.local.json', disk('/work/shop/.claude/settings.local.json'), null]],
  );
  assert.deepEqual(JSON.parse(made.edits[0].text), {
    skillListingMaxDescChars: 200,
    permissions: { deny: ['Workflow', 'Agent(blog-proofreader)'] },
    deniedMcpServers: [{ serverName: 'cms' }],
    enabledPlugins: { 'paperwork@office-tools': false },
    skillOverrides: { 'blog-draft': 'user-invocable-only' },
  });
  assert.ok(made.note.predicted > 3000 && made.note.startup === p.load.total);
  const view = await preview(made);
  assert.ok(view.files[0].isNew && view.files[0].lines.every((l) => l.op === '+') && view.title.startsWith('Switch off'));
  const shared = await plan(ctx, '-work-shop', { kind: 'settings', items: ids, shared: true });
  assert.equal(shared.edits[0].shown, '/work/shop/.claude/settings.json');

  const before = hashOf(read(`${HOME}/.claude/settings.json`));
  const done = await apply(ctx.store, made.edits, made.note);
  assert.equal(hashOf(read(`${HOME}/.claude/settings.json`)), before); // the settings for all folders are never touched
  const now = await projectPage(ctx, '-work-shop');
  assert.ok(item(now, 'skill:blog-draft').off && !item(now, 'skill:blog-draft').fix && !item(now, 'skill:blog-draft').suggest);
  await assert.rejects(
    plan(ctx, '-work-shop', { kind: 'settings', items: ['skill:blog-draft'] }),
    /Choose what to switch off first|already switched off/,
  );
  await undo(ctx.store, done.id);
  assert.equal(read('/work/shop/.claude/settings.local.json'), null);
  assert.equal(fs.existsSync(disk('/work/shop/.claude')), false);
});

test('an existing settings file keeps what it holds, and a broken one is refused', async () => {
  const file = disk('/work/shop/.claude/settings.local.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{\r\n\t"model": "opus",\r\n\t"permissions": { "allow": ["Bash(npm test)"] }\r\n}\r\n');
  const { edits } = await plan(ctx, '-work-shop', { kind: 'settings', items: ['tool:Workflow', 'skill:blog-draft'] });
  assert.equal(
    edits[0].text,
    '{\r\n\t"model": "opus",\r\n\t"permissions": { "allow": ["Bash(npm test)"], "deny": [\r\n\t\t"Workflow"\r\n\t] },\r\n\t"skillOverrides": {\r\n\t\t"blog-draft": "user-invocable-only"\r\n\t}\r\n}\r\n',
  );
  assert.deepEqual(
    (await preview({ edits, note: {} })).files[0].lines.filter((l) => l.op === '-').map((l) => l.text.trim()),
    ['"permissions": { "allow": ["Bash(npm test)"] }'],
  );
  fs.writeFileSync(file, '{ "model": "opus", }');
  await assert.rejects(plan(ctx, '-work-shop', { kind: 'settings', items: ['tool:Workflow'] }), /not valid JSON/);
  fs.rmSync(path.dirname(file), { recursive: true });
});

test('nothing outside the folders the scan knows can be named for a change', async () => {
  for (const id of ['-work-nowhere', '../-work-shop', '', undefined])
    await assert.rejects(plan(ctx, id, { kind: 'settings', items: ['tool:Workflow'] }), /not known/);
  await assert.rejects(plan(ctx, '-work-shop', { kind: 'settings', items: ['tool:Workflow', 'tool:Nope'] }), /Choose what to switch off/);
  await assert.rejects(plan(ctx, '-work-shop', { kind: 'settings', items: ['tool:Bash'] }), /cannot be switched off/);
  for (const file of ['/etc/hosts', disk('/work/shop/package.json'), '/work/blog/../../etc/passwd', `${HOME}/.claude/settings.json`]) {
    await assert.rejects(plan(ctx, '-work-blog', { kind: 'remove', file, section: 'x' }), /not one of the instruction files/);
    assert.equal(await fileFor(ctx, '-work-blog', file), null);
  }
  await assert.rejects(
    plan(ctx, '-work-blog', { kind: 'remove', file: '/work/blog/CLAUDE.md', section: 'no-such-section' }),
    /no longer in the file/,
  );
  await assert.rejects(
    plan(ctx, '-work-blog', { kind: 'format-disk', file: '/work/blog/CLAUDE.md', section: 'x' }),
    /no longer in the file|Unknown change/,
  );
  // A session that claims a folder its name does not match is shown, but never written to.
  const odd = {
    ...ctx,
    usage: { ...ctx.usage, projects: ctx.usage.projects.map((p) => (p.id === '-work-shop' ? { ...p, path: '/work/blog' } : p)) },
  };
  assert.equal((await projectPage(odd, '-work-shop')).ok, false);
  await assert.rejects(plan(odd, '-work-shop', { kind: 'settings', items: ['tool:Workflow'] }), /not known/);
  assert.equal(await projectPage(ctx, '-work-nowhere'), null);
});

test('a section moves to the folder it is about, and a repeated one is removed from the file that was chosen', async () => {
  const p = await projectPage(ctx, '-work-blog');
  const rules = `${HOME}/.claude/CLAUDE.md`;
  const shopSection = p.files[0].sections[2];
  const move = await plan(ctx, '-work-blog', { kind: 'move', file: rules, section: shopSection.key });
  assert.deepEqual(
    move.edits.map((e) => e.shown),
    [rules, '/work/shop/CLAUDE.local.md'],
  );
  assert.ok(
    !move.edits[0].text.includes('Shop workspace') &&
      move.edits[0].text.includes('# Commit messages') &&
      move.edits[0].text.includes('# Reviews'),
  );
  assert.ok(move.edits[1].text.startsWith('# Shop workspace\n\n- Applies to every task in /work/shop.') && move.edits[1].before === null);
  const was = read(rules);
  const done = await apply(ctx.store, move.edits, move.note);
  assert.equal(read('/work/shop/CLAUDE.local.md'), move.edits[1].text);
  const lines = (t) =>
    t
      .split('\n')
      .filter((l) => l.trim())
      .sort();
  assert.deepEqual(lines(read(rules) + move.edits[1].text), lines(was)); // every line went to one file or the other
  await undo(ctx.store, done.id);
  assert.deepEqual([read(rules), read('/work/shop/CLAUDE.local.md')], [was, null]);

  await assert.rejects(plan(ctx, '-work-blog', { kind: 'move', file: rules, section: p.files[0].sections[0].key }), /no folder to move/);
  const copy = p.files[1].sections[1];
  const remove = await plan(ctx, '-work-blog', { kind: 'remove', file: '/work/blog/CLAUDE.md', section: copy.key });
  assert.equal(
    remove.edits[0].text,
    '# Blog\n\n- Posts are Markdown files in posts/, one folder per year.\n- Run npm run build to check that every link works.\n',
  );
  assert.equal(remove.edits.length, 1);
});

test('a rewrite by Claude is only a proposal: it shows what went missing and is applied section by section', async () => {
  const f = await fileFor(ctx, '-work-blog', '/work/blog/CLAUDE.md');
  const texts = f.sections.map((s) => f.text.slice(s.from, s.end));
  assert.ok(question(texts).includes('<section n="2">\n# Commit messages'));
  const ask = async (prompt) => {
    assert.ok(prompt.includes('Start with a verb'));
    return JSON.stringify({
      result:
        'Here you go:\n{"sections":[{"n":1,"text":"' +
        texts[0].trim().replace(/\n/g, '\\n') +
        '","dropped":[],"merged":[]},{"n":2,"text":"# Commit messages\\n\\n- Start with a present-tense verb, first line under 60 characters.","dropped":["Say why the change was made, not what the diff already shows."],"merged":["verb and length"]},{"n":9,"text":"# Made up"}]}',
    });
  };
  const offer = proposal(f, await tighten(texts, ask));
  assert.deepEqual(
    offer.map((s) => s.title),
    ['Commit messages'],
  ); // unchanged sections and ones Claude made up are left out
  assert.deepEqual(offer[0].dropped, ['Say why the change was made, not what the diff already shows.']);
  // Found by this tool, whatever Claude says: here it also notices the examples that went missing without a word.
  assert.deepEqual(offer[0].unmatched, [
    '- Start with a verb in the present tense: Add, Fix, Remove.',
    '- Say why the change was made, not what the diff already shows.',
  ]);
  assert.ok(offer[0].saved > 0 && offer[0].lines.some((l) => l.op === '-'));
  const made = await plan(ctx, '-work-blog', {
    kind: 'rewrite',
    file: '/work/blog/CLAUDE.md',
    sections: [{ key: offer[0].key, text: offer[0].text }],
  });
  assert.equal(
    made.edits[0].text,
    `${texts[0].trim()}\n\n# Commit messages\n\n- Start with a present-tense verb, first line under 60 characters.\n`,
  );
  await assert.rejects(
    plan(ctx, '-work-blog', { kind: 'rewrite', file: '/work/blog/CLAUDE.md', sections: [{ key: 'stale', text: 'x' }] }),
    /has changed since Claude read it/,
  );
  await assert.rejects(
    plan(ctx, '-work-blog', { kind: 'rewrite', file: '/work/blog/CLAUDE.md', sections: [{ key: offer[0].key, text: '  ' }] }),
    /has changed since Claude read it/,
  );
  await assert.rejects(
    tighten(texts, async () => JSON.stringify({ result: 'Sorry, I cannot.' })),
    /did not answer in the form/,
  );
  await assert.rejects(
    tighten(texts, async () => JSON.stringify({ is_error: true, result: 'Not logged in' })),
    /Not logged in/,
  );
});

test('the view across all folders lists your own skills and plugins with the folders each belongs in', async () => {
  const page = await everywherePage(ctx);
  assert.deepEqual(page.folders.map((f) => f.id).sort(), ['-work-blog', '-work-notes', '-work-shop', '-work-shop-admin']);
  const row = (id) => page.rows.find((r) => r.id === id);
  assert.ok(page.rows.every((r) => ['skill', 'plugin'].includes(r.kind) && !('steps' in r))); // no agents, tools or servers: a folder cannot take back a deny
  assert.ok(!row('skill:code-review') && !row('skill:paperwork:invoice') && row('plugin:paperwork'));
  // Made for the shop: kept in both of its start folders, also where it was not used yet.
  assert.deepEqual(
    [row('skill:shop-release').for.why, row('skill:shop-release').keep.sort(), row('skill:shop-release').suggest],
    ['named', ['-work-shop', '-work-shop-admin'], true],
  );
  assert.deepEqual(
    [row('skill:shop-refunds').for.why, row('skill:shop-refunds').keep.sort(), row('skill:shop-refunds').suggest],
    ['used', ['-work-shop', '-work-shop-admin'], true],
  );
  assert.deepEqual([row('skill:blog-draft').keep, row('skill:blog-draft').suggest], [['-work-blog'], true]);
  // A general skill is kept where it was used, but nothing says it belongs only there, so it is not ticked.
  assert.deepEqual(
    [row('skill:commit-message').for, row('skill:commit-message').keep.sort(), row('skill:commit-message').suggest],
    [null, ['-work-blog', '-work-shop'], false],
  );
  assert.deepEqual([row('plugin:paperwork').keep, row('plugin:paperwork').suggest], [[], false]);
  assert.ok(row('skill:shop-release').loads.find((l) => l.folder === '-work-notes').cost > 0);
});

test('keeping items to their folders is one change over several files, and one undo', async () => {
  const before = Object.fromEntries(
    [
      `${HOME}/.claude/settings.json`,
      '/work/shop/.claude/settings.local.json',
      '/work/shop/admin/.claude/settings.local.json',
      '/work/blog/.claude/settings.local.json',
    ].map((f) => [f, read(f)]),
  );
  const items = [
    { id: 'skill:shop-release', keep: ['-work-shop', '-work-shop-admin'] },
    { id: 'skill:blog-draft', keep: ['-work-blog'] },
    { id: 'plugin:paperwork', keep: ['-work-shop'] },
  ];
  const made = await plan(ctx, ALL, { kind: 'keep', items });
  assert.deepEqual(made.edits.map((e) => e.shown).sort(), Object.keys(before).sort());
  assert.equal(made.edits[0].shown, `${HOME}/.claude/settings.json`);
  const parsed = Object.keys(before).map((f) => JSON.parse(made.edits.find((e) => e.shown === f).text));
  assert.deepEqual(parsed[0], {
    permissions: { allow: ['Bash(npm test)'] },
    enabledPlugins: { 'paperwork@office-tools': false },
    skillOverrides: { 'shop-release': 'user-invocable-only', 'blog-draft': 'user-invocable-only' },
  });
  assert.deepEqual(parsed[1], { skillOverrides: { 'shop-release': 'on' }, enabledPlugins: { 'paperwork@office-tools': true } });
  assert.deepEqual(parsed[2], { skillOverrides: { 'shop-release': 'on' } });
  assert.deepEqual(parsed[3].skillOverrides, { 'shop-stock-check': 'user-invocable-only', 'blog-draft': 'on' }); // what the blog already had stays
  const view = await preview(made);
  assert.deepEqual(
    [
      view.title,
      view.files.length,
      view.files
        .filter((f) => f.isNew)
        .map((f) => f.file)
        .sort(),
    ],
    ['Keep 3 items only where they belong', 4, ['/work/shop/.claude/settings.local.json', '/work/shop/admin/.claude/settings.local.json']],
  );
  // The dialog names every folder an item stays on in, by its path.
  assert.deepEqual(view.kept, [
    { name: 'shop-release', folders: ['/work/shop', '/work/shop/admin'] },
    { name: 'blog-draft', folders: ['/work/blog'] },
    { name: 'paperwork', folders: ['/work/shop'] },
  ]);

  const done = await apply(ctx.store, made.edits, { ...made.note, shown: made.edits.map((e) => e.shown) });
  assert.equal(done.files.length, 4);
  assert.ok((await everywherePage(ctx)).rows.find((r) => r.id === 'skill:shop-release').hidden);
  assert.deepEqual(
    (await everywherePage(ctx)).changes.map((c) => [c.id, c.title]),
    [[done.id, 'Kept 3 items only where they belong']],
  );
  await assert.rejects(plan(ctx, ALL, { kind: 'keep', items }), /already kept/);
  // Claude Code writes to the user's settings in the meantime. Undo still takes back exactly this change, in every file.
  fs.writeFileSync(
    disk(`${HOME}/.claude/settings.json`),
    read(`${HOME}/.claude/settings.json`).replace('"Bash(npm test)"', '"Bash(npm test)", "Read"'),
  );
  await undo(ctx.store, done.id);
  assert.equal(
    read(`${HOME}/.claude/settings.json`),
    before[`${HOME}/.claude/settings.json`].replace('"Bash(npm test)"', '"Bash(npm test)", "Read"'),
  );
  assert.deepEqual(
    [
      read('/work/shop/.claude/settings.local.json'),
      read('/work/shop/admin/.claude/settings.local.json'),
      read('/work/blog/.claude/settings.local.json'),
    ],
    [null, null, before['/work/blog/.claude/settings.local.json']],
  );
  fs.writeFileSync(disk(`${HOME}/.claude/settings.json`), before[`${HOME}/.claude/settings.json`]);
});

test('a keep request can only name items and folders the scan knows', async () => {
  const bad = [
    undefined,
    [],
    [{ id: 'skill:shop-release' }],
    [{ id: 'skill:shop-release', keep: ['-work-nowhere'] }],
    [{ id: 'skill:shop-release', keep: ['../../etc'] }],
    [{ id: 'skill:nope', keep: [] }],
    [{ id: 'agent:shop-migrator', keep: [] }],
    [{ id: 'tool:Workflow', keep: [] }],
    [{ id: 'server:tracker', keep: [] }],
    [{ id: 'skill:code-review', keep: [] }],
    [null],
  ];
  for (const items of bad)
    await assert.rejects(plan(ctx, ALL, { kind: 'keep', items }), /Choose what to keep where first/, JSON.stringify(items));
  await assert.rejects(plan(ctx, ALL, { kind: 'settings', items: ['tool:Workflow'] }), /not known/);
  await assert.rejects(
    plan(ctx, '-work-shop', { kind: 'keep', items: [{ id: 'skill:shop-release', keep: [] }] }),
    /not one of the instruction files/,
  );
  // Keeping it nowhere is a choice too: hidden everywhere, and still typed as /name.
  const none = await plan(ctx, ALL, { kind: 'keep', items: [{ id: 'skill:shop-release', keep: [] }] });
  assert.deepEqual((await preview(none)).kept, [{ name: 'shop-release', folders: [] }]);
  assert.deepEqual(
    none.edits.map((e) => e.shown),
    [`${HOME}/.claude/settings.json`],
  );
});

test('a personal file that git would not ignore is pointed out before it is written', async (t) => {
  const git = (...args) => execFileSync('git', args, { cwd: disk('/work/shop'), stdio: 'pipe' });
  try {
    git('init', '-q');
  } catch {
    return t.skip('git is not installed');
  }
  // The answer must come from this repository alone, not from ignore rules set up for the whole computer.
  const own = {
    GIT_CONFIG_GLOBAL: path.join(root, 'no-gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    XDG_CONFIG_HOME: path.join(root, 'no-config'),
  };
  const was = Object.fromEntries(Object.keys(own).map((k) => [k, process.env[k]]));
  fs.writeFileSync(own.GIT_CONFIG_GLOBAL, '');
  Object.assign(process.env, own);
  t.after(() => {
    for (const [k, v] of Object.entries(was))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    fs.rmSync(disk('/work/shop/.git'), { recursive: true, force: true });
  });
  const settings = await plan(ctx, '-work-shop', { kind: 'settings', items: ['tool:Workflow'] });
  const rules = `${HOME}/.claude/CLAUDE.md`;
  const section = (await projectPage(ctx, '-work-blog')).files[0].sections[2].key;
  const move = await plan(ctx, '-work-blog', { kind: 'move', file: rules, section });
  const shared = await plan(ctx, '-work-shop', { kind: 'settings', items: ['tool:Workflow'], shared: true });
  const flags = async (made) => (await preview(made)).files.map((f) => f.unignored);
  assert.deepEqual([await flags(settings), await flags(move), await flags(shared)], [[true], [false, true], [false]]); // the shared file is meant to be committed
  fs.writeFileSync(disk('/work/shop/.gitignore'), '.claude/settings.local.json\nCLAUDE.local.md\n');
  t.after(() => fs.rmSync(disk('/work/shop/.gitignore'), { force: true }));
  assert.deepEqual([await flags(settings), await flags(move)], [[false], [false, false]]);
  // Outside a repository there is nothing to warn about.
  assert.deepEqual(await flags(await plan(ctx, '-work-blog', { kind: 'settings', items: ['tool:Workflow'] })), [false]);
});

test('a skill stays in a folder that used it, even when the latest conversation there did not load it', () => {
  const without = (p) => ({ ...p, load: { ...p.load, skills: p.load.skills.filter((x) => x.name !== 'blog-draft') } });
  const usage = { ...ctx.usage, projects: ctx.usage.projects.map((p) => (p.id === '-work-blog' ? without(p) : p)) };
  const row = keepRows({ ...ctx, usage }).rows.find((r) => r.id === 'skill:blog-draft');
  assert.ok(!row.loads.some((l) => l.folder === '-work-blog'));
  assert.deepEqual(row.used, [{ folder: '-work-blog', calls: 7, sessions: 7 }]);
  assert.ok(row.keep.includes('-work-blog'));
});
