// Turns chosen items into the settings steps that switch them off, in one folder or everywhere but a few folders.
// Only what was checked in Claude Code 2.1.358 is offered: a session started with the setting no longer loaded the item.
// Left out because the check failed or could not be made: single skills of a marketplace plugin, permission rules
// for skills or whole servers, and anything that belongs to the folder itself.
import { CAP } from './analyze.mjs';

// A skill is taken out of Claude's list but still runs when typed as /name, so a wrong call costs little.
// That saved exactly what "off" saved. A skill somebody already switched off altogether stays that way.
const HIDDEN = 'user-invocable-only';
const personal = (i) => ['user', 'builtin'].includes(i.source.type) || (i.source.type === 'plugin' && !i.source.id);

const OFF = {
  skill: (i) => personal(i) && { set: ['skillOverrides', i.name], to: HIDDEN, unless: ['off'] },
  plugin: (i) => i.source.id && { set: ['enabledPlugins', i.source.id], to: false },
  agent: (i) => i.source.type === 'user' && { add: ['permissions', 'deny'], values: [`Agent(${i.name})`] },
  tool: (i) => ({ add: ['permissions', 'deny'], values: [i.name] }),
  server: (i) => ['user', 'connector'].includes(i.source.type) && { add: ['deniedMcpServers'], values: [{ serverName: i.label }] },
  cap: () => ({ set: ['skillListingMaxDescChars'], to: CAP }),
};
// The step that switches an item off, or null when there is no proven one. Claude Code's own tools and agents are never offered.
export const fixOf = (item) => (item.verdict !== 'core' && OFF[item.kind]?.(item)) || null;

// The steps for a list of items. An item without a proven setting is an error, not something to skip quietly.
export function stepsFor(items) {
  return items.map((i) => {
    const step = fixOf(i);
    if (!step) throw new Error(`${i.name} cannot be switched off with a setting`);
    return step;
  });
}

// Switching an item off for every folder and back on in a few only works where a folder's entry beats the user's:
// skill overrides and plugins. Deny lists add up across files and cannot be taken back by a folder, so agents,
// tools and servers are not offered this way. Returns the step for the user's settings and the one for a kept folder.
export function keepOf(item) {
  if (item.kind === 'skill' && item.source.type === 'user')
    return { everywhere: OFF.skill(item), folder: { set: ['skillOverrides', item.name], to: 'on' } };
  if (item.kind === 'plugin' && item.source.id)
    return { everywhere: OFF.plugin(item), folder: { set: ['enabledPlugins', item.source.id], to: true } };
  return null;
}
