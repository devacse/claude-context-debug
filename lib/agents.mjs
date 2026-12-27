// The agents a conversation started: what each was asked, what it answered and what it cost.
import fs from 'node:fs';
import path from 'node:path';
import { profile } from './profile.mjs';
import { Session } from './session.mjs';

const LONG = 20000;
export const agentMeta = (file) =>
  fs.promises
    .readFile(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')
    .then(JSON.parse)
    .catch(() => ({}));

export async function agentFiles(file) {
  const dir = path.join(file.slice(0, -6), 'subagents');
  const names = await fs.promises.readdir(dir).catch(() => []);
  return names.filter((n) => n.endsWith('.jsonl')).map((n) => path.join(dir, n));
}

const textIn = async (session, row) => {
  const c = row && (await session.read(row.ref)).message.content;
  const text = typeof c === 'string' ? c : (c || []).flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n\n');
  return text
    .replace(/^\s*<teammate-message[^>]*>\n?|\n?<\/teammate-message>\s*$/g, '')
    .trim()
    .slice(0, LONG);
};
async function describe(file) {
  const meta = await agentMeta(file);
  const s = new Session(file);
  await s.refresh();
  const { points, cost, priced } = profile(s);
  const rows = [...s.rows.values()].filter((r) => r.entry?.blocks.some((b) => b.type === 'text' && b.preview.trim()));
  return {
    file: path.basename(file, '.jsonl'),
    type: meta.agentType || 'agent',
    name: meta.description || meta.name || path.basename(file, '.jsonl'),
    parent: meta.parentAgentId || null,
    model: s.requests.findLast((r) => r.model)?.model || meta.model || null,
    started: s.requests[0]?.time || null,
    ended: s.requests.at(-1)?.time || null,
    requests: points.length,
    tokens: points.reduce((a, p) => a + p.total, 0),
    peak: Math.max(0, ...points.map((p) => p.total)),
    cost: priced ? cost.total : null,
    task: await textIn(
      s,
      rows.find((r) => r.type === 'user'),
    ),
    answer: await textIn(
      s,
      rows.findLast((r) => r.type === 'assistant'),
    ),
  };
}

const seen = new Map(); // by file, until the file grows
async function once(file) {
  const { size } = await fs.promises.stat(file);
  if (seen.get(file)?.size !== size) seen.set(file, { size, row: await describe(file) });
  return seen.get(file).row;
}
// "times" are those of the conversation's own requests: an agent belongs to the last one before it started.
export async function agentsOf(id, file, times) {
  const list = [];
  for (const f of await agentFiles(file)) list.push(await once(f)); // one at a time, to need less memory
  const names = new Map(list.map((a) => [a.file.replace(/^agent-/, ''), a.name]));
  return list
    .map(({ file: base, parent, ...a }) => ({
      ...a,
      id: `${id}/${base}`,
      by: names.get(parent) || null,
      at: a.started
        ? Math.max(
            0,
            times.findLastIndex((t) => Date.parse(t) <= Date.parse(a.started)),
          )
        : null,
    }))
    .sort((a, b) => Date.parse(a.started || 0) - Date.parse(b.started || 0));
}
