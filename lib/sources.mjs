// Says where a skill, agent, server or plugin that loads in a folder comes from, by looking at the files on disk.
// Everything here only reads.
import fs from 'node:fs';
import path from 'node:path';
import { serverKey } from './session.mjs';

const json = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
const list = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};
// Windows does not tell C:\Work from c:\work, so neither does a comparison of two paths.
const same = (a, b) => {
  const [x, y] = [path.resolve(a), path.resolve(b)];
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
};
const upFrom = (dir) => {
  const out = [dir];
  while (path.dirname(out.at(-1)) !== out.at(-1)) out.push(path.dirname(out.at(-1)));
  return out;
};

// Skills are folders under skills/, and old-style commands are files under commands/. Each is listed as [name, its file].
const skillsIn = (claude) => [
  ...list(path.join(claude, 'skills'))
    .filter((e) => e.isDirectory())
    .map((e) => [e.name, path.join(claude, 'skills', e.name, 'SKILL.md')]),
  ...list(path.join(claude, 'commands')).map((e) => [e.name.replace(/\.md$/, ''), path.join(claude, 'commands', e.name)]),
];
// An agent is named in the first lines of its file; without a name there, the file name is used.
function agentsIn(dir) {
  return list(dir).flatMap((e) => {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) return agentsIn(file);
    if (!e.name.endsWith('.md')) return [];
    let head = '';
    try {
      head = fs.readFileSync(file, 'utf8').slice(0, 2000);
    } catch {
      /* unreadable: fall back to the file name */
    }
    return [[/^name:\s*["']?(.+?)["']?\s*$/m.exec(head)?.[1] || e.name.slice(0, -3), file]];
  });
}

// config: Claude Code's own folder. state: its .claude.json. cwd: the project folder.
// Returns a function from a judged item to { type, id, file }. type is "folder", "user", "plugin", "server", "connector",
// "builtin", or "gone" for an agent that a session listed but that is no longer on disk. file is the item's own file.
export function sourcesOf({ config, state, cwd }) {
  const near = upFrom(cwd)
    .map((d) => path.join(d, '.claude'))
    .filter((d) => !same(d, config));
  const mine = { skill: new Map(skillsIn(config)), agent: new Map(agentsIn(path.join(config, 'agents'))) };
  const here = { skill: new Map(near.flatMap(skillsIn)), agent: new Map(near.flatMap((d) => agentsIn(path.join(d, 'agents')))) };
  const saved = json(state) || {};
  const entry = Object.entries(saved.projects || {}).find(([k]) => same(k, cwd))?.[1];
  const servers = new Map([
    ...Object.keys(saved.mcpServers || {}).map((n) => [serverKey(n), 'user']),
    ...Object.keys(entry?.mcpServers || {}).map((n) => [serverKey(n), 'folder']),
    ...Object.keys(json(path.join(cwd, '.mcp.json'))?.mcpServers || {}).map((n) => [serverKey(n), 'folder']),
  ]);
  // A plugin is switched on or off by its full id, name@marketplace. The list of installed plugins and the settings files hold it.
  const plugins = new Map(
    Object.keys(json(path.join(config, 'plugins', 'installed_plugins.json'))?.plugins || {}).map((id) => [id.split('@')[0], id]),
  );
  for (const file of [
    path.join(config, 'settings.json'),
    path.join(cwd, '.claude', 'settings.json'),
    path.join(cwd, '.claude', 'settings.local.json'),
  ]) {
    for (const id of Object.keys(json(file)?.enabledPlugins || {})) plugins.set(id.split('@')[0], id);
  }
  return (item) => {
    if (item.kind === 'plugin' || item.plugin) return { type: 'plugin', id: plugins.get(item.plugin || item.name) || null };
    if (item.server) return { type: 'server' };
    if (item.kind === 'server') return { type: item.name.startsWith('claude_ai_') ? 'connector' : servers.get(item.name) || 'builtin' };
    if (item.kind === 'tool' || item.kind === 'cap') return { type: 'builtin' };
    if (here[item.kind].has(item.name)) return { type: 'folder', file: here[item.kind].get(item.name) };
    if (mine[item.kind].has(item.name)) return { type: 'user', file: mine[item.kind].get(item.name) };
    // The session says which agents are built in. For skills it does not, so a skill that is not on disk is taken to be.
    return { type: item.kind === 'agent' && item.verdict !== 'core' ? 'gone' : 'builtin' };
  };
}
