// Writes made-up sessions and the folders around them, so people can try the dashboard (and take screenshots)
// without showing private data. Everything lands under one folder, and nothing outside it is ever touched.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { hashOf } from './changes.mjs';
import { folderName } from './project.mjs';
import { hashMessage } from './session.mjs';
import { change } from './settings.mjs';

export const HOME = '/home/sam';
// Where a made-up path such as /work/shop really is on this computer.
export const demoDisk = (root) => (p) => path.join(root, 'files', p);

const LINES = [
  'The retry handler charges again when the first response is slow.',
  'Each event carries an order ID and a payment ID.',
  'The ledger stores one row for every charge.',
  'Stock is checked before the payment is taken.',
  'A receipt goes out once the ledger row is written.',
  'Two workers can pick up the same event after a restart.',
  'The queue keeps an event until a worker confirms it.',
  'Refunds use the same table with a negative amount.',
  'The test covers a slow response but not a repeated one.',
  'Search reads from a copy that can lag by a few seconds.',
  'Failed jobs are tried again three times, then set aside.',
];
const text = (seed, chars) => {
  let out = '';
  for (let i = seed; out.length < chars; i++)
    out += `${LINES[(i * 3 + Math.floor(i / 11)) % LINES.length]}${(i - seed) % 3 === 2 ? '\n' : ' '}`;
  return out.slice(0, chars);
};
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const uuid = (s) => sha(s).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/, '$1-$2-$3-$4-$5');

// What is installed for every folder: [name, what it is for, length of its description].
const HOW =
  ' Covers what to check first, which files to change, the commands to run and what to report when the work is done. Follow the steps in order and stop to ask when a step fails twice.';
const describe = ([name, use, size]) => `- ${name}: ${(use + HOW.repeat(4)).slice(0, size)}`;
const SKILLS = [
  ['shop-release', 'Use when shipping a new version of the shop in /work/shop: version bump, changelog, tag and deploy.', 620],
  ['shop-refunds', 'Use for refund requests in the shop: find the order, check the ledger and write the reversal.', 540],
  ['shop-stock-check', 'Use to compare stock levels in the shop database with the warehouse export.', 480],
  ['blog-draft', 'Use when writing a post for the blog: outline, draft, links and front matter.', 420],
  ['blog-images', 'Use to resize and name images for a blog post and add alt text.', 380],
  ['commit-message', 'Use when writing a commit message from the staged changes.', 300],
  ['paperwork:invoice', 'Use to make an invoice from a list of hours and rates.', 520],
  ['paperwork:expense-report', 'Use to turn receipts into a monthly expense report.', 500],
  ['paperwork:contract', 'Use to fill a contract template with names, dates and amounts.', 460],
  ['code-review', 'Review the current changes for bugs and risky edits.', 700],
  ['security-review', 'Check the pending changes for security problems.', 300],
  ['simplify', 'Look for code that can be made shorter or clearer.', 260],
  ['init', 'Write a first CLAUDE.md for this folder.', 120],
];
const AGENTS = [
  ['shop-migrator', 'Writes and checks database migrations for the shop.', 330],
  ['blog-proofreader', 'Reads a post for spelling, tone and broken links.', 300],
  ['api-designer', 'Designs request and response shapes for a new endpoint.', 320],
  ['load-tester', 'Plans and reads load tests.', 280],
  ['release-notes', 'Collects merged changes into release notes.', 260],
  ['general-purpose', 'Researches questions and carries out tasks of several steps.', 240],
  ['Explore', 'Searches a codebase and reports what it finds.', 220],
  ['Plan', 'Designs a plan before code is written.', 200],
];
const BUILT_IN = new Set(['general-purpose', 'Explore', 'Plan', 'code-review', 'security-review', 'simplify', 'init']);
const TOOLS = [
  ['Bash', 5200],
  ['Read', 2600],
  ['Edit', 2100],
  ['Agent', 6200],
  ['Grep', 3000],
  ['Skill', 1800],
  ['Workflow', 7000],
  ['NotebookEdit', 2400],
  ['mcp__tracker__search', 5200],
  ['mcp__tracker__update', 6100],
];
// Servers whose tools are only named at startup: [name as shown, tool names, length of its instructions].
const SERVERS = [
  ['tracker', [], 4200],
  ['cms', ['mcp__cms__publish', 'mcp__cms__list_posts', 'mcp__cms__upload'], 2600],
  [
    'claude.ai Calendar',
    ['mcp__claude_ai_Calendar__list_events', 'mcp__claude_ai_Calendar__create_event', 'mcp__claude_ai_Calendar__find_time'],
    1900,
  ],
];

const RULES = `# Working style

- Ask before you delete files.
- Keep answers short.

# Commit messages

- Start with a verb in the present tense: Add, Fix, Remove.
- Keep the first line under 60 characters.
- Say why the change was made, not what the diff already shows.

# Shop workspace

- Applies to every task in /work/shop.
- Run npm test before you say a task is done.
- Orders and payments are kept in the ledger table. Never change a row there; add a reversal.
- Prices are in cents. Never use a floating point number for money.

# Reviews

${Array.from({ length: 16 }, (_, i) => `- When you review code, look at point ${i + 1} of the team checklist and say plainly whether it holds. ${LINES[i % LINES.length]} Quote the line you mean and suggest the smallest change that fixes it.`).join('\n')}
`;
const BLOG_RULES = `# Blog

- Posts are Markdown files in posts/, one folder per year.
- Run npm run build to check that every link works.

# Commit messages

- Start with a verb in the present tense: Add, Fix, Remove.
- Keep the first line under 60 characters.
- Say why the change was made, not what the diff already shows.
`;

// What a session of one folder loads. "off" names what that folder has switched off.
function setupOf(folder, off) {
  const on = (list) => list.filter(([name]) => !off.has(name));
  const [skills, agents, servers] = [on(SKILLS), on(AGENTS), on(SERVERS)];
  const lists = {
    skills: skills.map(describe).join('\n'),
    agents: agents.map(describe),
    notes: servers.map(([name, , size]) => text(name.length, size)),
  };
  const files = [
    { path: `${HOME}/.claude/CLAUDE.md`, type: 'User', content: RULES },
    ...(folder.rules ? [{ path: `${folder.cwd}/CLAUDE.md`, type: 'Project', content: folder.rules }] : []),
  ];
  return {
    blob: `Available agent types for the Agent tool:\n${lists.agents.join('\n')}\nThe following skills are available for use with the Skill tool:\n${lists.skills}\n# MCP Server Instructions\n${lists.notes.join('\n')}\nCodebase and user instructions are shown below.\n${files.map((f) => f.content).join('\n')}`,
    attachments: [
      {
        type: 'agent_listing_delta',
        addedTypes: agents.map(([name]) => name),
        addedLines: lists.agents,
        builtInTypes: agents.map(([name]) => name).filter((n) => BUILT_IN.has(n)),
      },
      { type: 'skill_listing', content: lists.skills },
      { type: 'mcp_instructions_delta', addedNames: servers.map(([name]) => name), addedBlocks: lists.notes },
      {
        type: 'deferred_tools_delta',
        addedNames: servers.flatMap(([, tools]) => tools),
        addedLines: servers.flatMap(([, tools]) => tools),
        pendingMcpServers: [],
      },
      { type: 'instructions', files },
    ],
    tools: TOOLS.filter(([name]) => !off.has(name)),
  };
}
const shape = (tools, extra = []) => ({
  system: [{ type: 'text', text: text(1, 14000) }],
  tools: [...tools, ...extra].map(([name, size]) => ({ name, description: text(name.length, size) })),
});

// turns: how many requests. marks: what happens at a turn. calls: the tools a turn uses instead of the usual ones.
function session(disk, folder, { name, title, turns, start, marks = {}, calls = {}, typed, off = new Set(), under }) {
  const id = uuid(name);
  const rows = [];
  const cwd = folder.cwd;
  const setup = setupOf(folder, off);
  const shapes = {
    base: shape(setup.tools),
    browser: shape(setup.tools, [
      ['mcp__browser__click', 3500],
      ['mcp__browser__read', 4200],
    ]),
  };
  let shapeKey = 'base';
  let model = 'claude-opus-5-6';
  let now = start;
  let parent = null;
  let messages = [];
  let base = null;
  let sent = 0;
  let cached = 0;
  let count = 0;
  const put = (o) => rows.push({ sessionId: id, ...o });
  const chain = (type, more) => {
    const u = uuid(`${name}${count++}`);
    put({ type, uuid: u, parentUuid: parent, timestamp: new Date(now).toISOString(), cwd, version: '2.1.358', ...more });
    parent = u;
  };
  const say = (role, content) => messages.push({ hash: hashMessage(role, content), size: JSON.stringify(content).length });
  const lists = () => {
    const message = { role: 'system', content: setup.blob };
    const hash = hashMessage(message.role, message.content);
    put({ type: 'api-request-blob', hash, message });
    messages.push({ hash, size: message.content.length });
  };
  const useShape = (k) => {
    shapeKey = k;
    put({ type: 'api-request-shape', shapeHash: sha(k + name), shape: shapes[k] });
  };
  useShape('base');
  lists();
  for (const attachment of setup.attachments) chain('attachment', { attachment });
  const ask = (words) => {
    chain('user', { message: { role: 'user', content: words } });
    say('user', words);
  };
  ask(typed ? `<command-name>/${typed}</command-name>\n${folder.task}` : folder.task);
  for (let i = 0; i < turns; i++) {
    now += 45000 + (i % 5) * 20000;
    const mark = marks[i];
    if (mark === 'break') now += 3 * 36e5;
    if (mark === 'model') model = 'claude-sonnet-5-6';
    if (mark === 'browser') useShape('browser');
    if (mark === 'compact') {
      parent = null;
      chain('system', { subtype: 'compact_boundary', compactMetadata: { trigger: 'auto' } });
      messages = [];
      sent = 0;
      lists();
      ask(`Summary of the work so far.\n${text(i, 9000)}`);
    }
    if (mark || !i) cached = 0;
    const s = shapes[shapeKey];
    const total = Math.round((s.system[0].text.length + JSON.stringify(s.tools).length + messages.reduce((a, m) => a + m.size, 0)) / 3.1);
    const rid = uuid(`${name}r${i}`);
    put({
      type: 'api-request',
      id: rid,
      timestamp: new Date(now).toISOString(),
      base,
      keep: base ? sent : 0,
      tail: messages.slice(sent).map((m) => m.hash),
      querySource: 'repl_main_thread',
      shapeHash: sha(shapeKey + name),
      params: { model, output_config: { effort: 'medium' } },
    });
    base = rid;
    sent = messages.length;
    const last = i === turns - 1;
    const file = `src/${folder.files[i % folder.files.length]}`;
    const usual =
      i % 3 === 2
        ? ['Bash', { command: 'npm test' }]
        : i % 3 === 1
          ? ['Edit', { file_path: file, old_string: text(i, 1200 + (i % 4) * 900), new_string: text(i + 5, 2200 + (i % 4) * 1500) }]
          : ['Read', { file_path: file }];
    const [toolName, input] = calls[i] || usual;
    const tool = { type: 'tool_use', id: `call${i}`, name: toolName, input };
    const content = last ? [{ type: 'text', text: folder.done }] : [{ type: 'text', text: text(i, 700 + (i % 5) * 700) }, tool];
    const usage = {
      input_tokens: 2,
      cache_read_input_tokens: cached,
      cache_creation_input_tokens: total - cached - 2,
      cache_creation: { ephemeral_1h_input_tokens: total - cached - 2, ephemeral_5m_input_tokens: 0 },
      output_tokens: 180 + (i % 7) * 60,
    };
    chain('assistant', {
      requestRef: rid,
      message: { id: `m${i}`, role: 'assistant', model, content, usage, stop_reason: last ? 'end_turn' : 'tool_use' },
    });
    say('assistant', content);
    cached = total;
    if (!last) {
      const failed = tool.name === 'Bash' && i % 6 === 2;
      const result = [
        {
          type: 'tool_result',
          tool_use_id: tool.id,
          content:
            tool.name === 'Edit'
              ? `Updated ${file} (change ${i})`
              : tool.name === 'Bash'
                ? text(i % 6, 2500 + (i % 5) * 900)
                : tool.name === 'Read'
                  ? text(i % 4, 14000 + (i % 4) * 9000)
                  : text(i, 900),
          ...(failed && { is_error: true }),
        },
      ];
      chain('user', { message: { role: 'user', content: result } });
      say('user', result);
    }
  }
  put({ type: 'custom-title', customTitle: title });
  const dir = disk(`${HOME}/.claude/projects/${folderName(cwd)}`);
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, under ? `${uuid(under.of)}/subagents/agent-${name}.jsonl` : `${id}.jsonl`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (under) fs.writeFileSync(out.replace('.jsonl', '.meta.json'), JSON.stringify({ agentType: under.type, description: title }));
  fs.writeFileSync(out, rows.map((r) => JSON.stringify(r) + '\n').join(''));
  fs.utimesSync(out, new Date(now), new Date(now));
  return rows.find((r) => r.type === 'assistant').message.usage.cache_creation_input_tokens + 2; // its size at startup
}

const write = (file, body) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
};
const skill = (name) => ['Skill', { skill: name }];
const agent = (name) => ['Agent', { subagent_type: name, description: 'Check the change', prompt: 'Check the change and report.' }];

export function writeDemo(root, today = Date.now()) {
  const disk = demoDisk(root);
  const day = 864e5;
  for (const d of ['files', 'changes', 'notes']) fs.rmSync(path.join(root, d), { recursive: true, force: true }); // start clean, also after a change was tried out
  const shop = {
    cwd: '/work/shop',
    task: 'Find out why some orders are charged twice, then fix it.',
    done: 'Fixed. The retry handler now checks the payment ID before it charges again.',
    files: ['orders.ts', 'ledger.ts', 'queue.ts', 'receipt.ts'],
  };
  const blog = {
    cwd: '/work/blog',
    rules: BLOG_RULES,
    task: 'Write the post about the new search and add its pictures.',
    done: 'The post is in posts/ and the build passes.',
    files: ['posts.ts', 'feed.ts', 'images.ts'],
  };
  const admin = {
    cwd: '/work/shop/admin',
    task: 'Add a stock column to the orders screen.',
    done: 'The orders screen shows stock, and the tests pass.',
    files: ['screens.ts', 'tables.ts'],
  };
  const notes = {
    cwd: '/work/notes',
    task: 'Sort the meeting notes by date.',
    done: 'Sorted. Each note now starts with its date.',
    files: ['notes.ts'],
  };

  session(disk, shop, {
    name: 'double',
    title: 'Fix orders charged twice',
    turns: 90,
    start: today - day,
    marks: { 22: 'browser', 41: 'break', 58: 'compact', 74: 'model' },
    typed: 'shop-refunds',
    calls: {
      6: skill('shop-release'),
      12: agent('shop-migrator'),
      18: ['mcp__tracker__search', { query: 'double charge' }],
      30: ['mcp__tracker__update', { id: 'SHOP-41', status: 'In progress' }],
    },
  });
  // The agents that conversation started.
  const helper = (name, type, title, minutes, turns, task, done) =>
    session(disk, { ...shop, task, done }, { name, title, turns, start: today - day + minutes * 6e4, under: { of: 'double', type } });
  helper(
    'migrate',
    'shop-migrator',
    'Check the ledger migration',
    14,
    8,
    'Check that the ledger migration keeps every charge. Report anything that could charge an order twice.',
    'The migration keeps every charge. One risk: the retry job reads the old table until the switch is finished.',
  );
  helper(
    'explore',
    'Explore',
    'Find every place that charges a card',
    20,
    5,
    'List every place in the code that charges a card, with file and line.',
    'Two places charge a card: src/orders.ts when an order is placed, and src/queue.ts when a job is tried again.',
  );
  [
    'Add refund emails',
    'Speed up search',
    'Update the README',
    'Rename the ledger table',
    'Check failed jobs',
    'Write queue tests',
    'Clean up old flags',
    'Show stock on the order page',
    'Move receipts to a queue',
    'Tidy the ledger report',
  ].forEach((title, i) =>
    session(disk, shop, {
      name: `small${i}`,
      title,
      turns: 6 + (i % 7) * 2,
      start: today - (12 - i) * day,
      typed: [null, 'shop-refunds', 'shop-stock-check'][i % 3],
      calls: {
        1: i % 2 ? skill('shop-release') : ['mcp__tracker__search', { query: title }],
        3: i % 2 ? agent('shop-migrator') : skill('commit-message'),
      },
    }),
  );

  // Three days ago the blog switched off part of what only the shop uses. Its two later sessions start smaller.
  const off = ['shop-stock-check', 'shop-migrator', 'tracker', 'mcp__tracker__search', 'mcp__tracker__update'];
  const changed = today - 3 * day;
  const sizes = [
    'Draft the search post',
    'Fix the feed dates',
    'Add alt text to old posts',
    'Post about the new checkout',
    'Move the archive page',
    'Shrink the header images',
    'Check links in old posts',
  ].map((title, i) =>
    session(disk, blog, {
      name: `blog${i}`,
      title,
      turns: 7 + i,
      start: today - [16, 13, 9, 6, 4, 2, 1][i] * day,
      typed: i % 2 ? 'blog-images' : null,
      off: new Set(i > 4 ? off : []),
      calls: {
        1: skill('blog-draft'),
        2: i % 2 ? agent('blog-proofreader') : ['mcp__cms__publish', { post: title }],
        4: skill('commit-message'),
      },
    }),
  );
  // The shop has a second folder that sessions start in. What is kept for the shop has to be kept there too.
  ['Show stock on the orders screen', 'Fix the admin login', 'Export orders as CSV'].forEach((title, i) =>
    session(disk, admin, {
      name: `admin${i}`,
      title,
      turns: 6,
      start: today - (8 - i * 3) * day,
      typed: 'shop-stock-check',
      calls: { 2: skill('shop-release') },
    }),
  );
  ['Sort the meeting notes', 'Find the March action points'].forEach((title, i) =>
    session(disk, notes, { name: `notes${i}`, title, turns: 5, start: today - (5 - i * 3) * day }),
  );

  // The folders and Claude Code's own files, as far as the dashboard reads them.
  for (const f of [shop, admin, blog, notes]) fs.mkdirSync(disk(f.cwd), { recursive: true });
  write(disk(`${HOME}/.claude/CLAUDE.md`), RULES);
  write(disk('/work/blog/CLAUDE.md'), BLOG_RULES);
  write(
    disk(`${HOME}/.claude/settings.json`),
    JSON.stringify({ permissions: { allow: ['Bash(npm test)'] }, enabledPlugins: { 'paperwork@office-tools': true } }, null, 2) + '\n',
  );
  write(
    disk(`${HOME}/.claude/.claude.json`),
    JSON.stringify(
      {
        mcpServers: {
          tracker: { type: 'http', url: 'https://tracker.example/mcp' },
          cms: { type: 'http', url: 'https://cms.example/mcp' },
        },
      },
      null,
      2,
    ) + '\n',
  );
  for (const [name, use] of SKILLS)
    if (!name.includes(':') && !BUILT_IN.has(name))
      write(disk(`${HOME}/.claude/skills/${name}/SKILL.md`), `---\nname: ${name}\ndescription: ${use}\n---\n`);
  for (const [name, use] of AGENTS)
    if (!BUILT_IN.has(name)) write(disk(`${HOME}/.claude/agents/${name}.md`), `---\nname: ${name}\ndescription: ${use}\n---\n`);

  // The record of that change, so the page can compare the prediction with what the next session really loaded.
  const settings = change(null, [
    { set: ['skillOverrides', 'shop-stock-check'], to: 'user-invocable-only' },
    { add: ['permissions', 'deny'], values: ['Agent(shop-migrator)'] },
    { add: ['deniedMcpServers'], values: [{ serverName: 'tracker' }] },
  ]);
  const file = disk('/work/blog/.claude/settings.local.json');
  write(file, settings.text);
  const gone =
    [...SKILLS, ...AGENTS].filter(([name]) => off.includes(name)).reduce((a, x) => a + describe(x).length + 1, 0) +
    4200 +
    JSON.stringify(shape(TOOLS.filter(([name]) => off.includes(name))).tools).length;
  write(
    path.join(root, 'changes', 'log.json'),
    JSON.stringify(
      [
        {
          id: 'demo-change',
          time: new Date(changed).toISOString(),
          project: folderName(blog.cwd),
          kind: 'settings',
          title: 'Switched off 3 items',
          predicted: Math.round(gone / 3.1),
          startup: sizes[4],
          shown: ['/work/blog/.claude/settings.local.json'],
          files: [{ file, backup: null, before: null, after: hashOf(settings.text), made: [], steps: settings.done }],
        },
      ],
      null,
      2,
    ),
  );
}
