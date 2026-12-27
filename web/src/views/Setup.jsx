import { ArrowRight, FileDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { saving } from '@lib/saving.mjs';
import { many, n, slash, usd } from '@/lib/format.js';
import { open, openFolder, post, set, useS } from '@/lib/store.js';
import { Accordion, Button, Card, Code, Empty, Fold } from '@/ui';
import { Meter, Treemap, Trend, useSize } from '@/ui/charts.jsx';
import Items, { suggested } from '@/views/Items.jsx';

function blocksOf(s) {
  const size = (name) => s.groups.find((g) => g.name === name)?.tokens || 0;
  const used = new Map((s.items || []).map((i) => [i.name, i.use?.here.calls]));
  const use = (calls) => (calls == null ? '' : ` · ${calls ? `used here ${many(calls, 'time')} in 30 days` : 'not used here in 30 days'}`);
  const list = (rows, whole) => {
    const items = rows.map((r) => {
      const name = r.name
        .split(/[\\/]/)
        .slice(-2)
        .join('/')
        .replace(/^claude_ai_/, '');
      return { name, tokens: r.tokens, note: name + use(used.get(r.name)) };
    });
    const left = whole - items.reduce((a, i) => a + i.tokens, 0);
    return left > 50 ? [...items, { name: 'Other text', tokens: left }] : items;
  };
  const servers = s.servers.reduce((a, x) => a + x.tokens, 0);
  const rest = size('MCP tool definitions') + size('MCP server instructions') + size('Names of on-demand tools') - servers;
  return [
    [
      'Built-in tools',
      [
        ...list(
          s.tools.filter((t) => !t.name.startsWith('mcp__')),
          size('Built-in tool definitions'),
        ),
        ...(rest > 50 ? [{ name: 'On-demand names', tokens: rest }] : []),
      ],
    ],
    ['MCP servers', list(s.servers, servers)],
    ['Skills', list(s.skills, size('Skill list'))],
    ['System prompt', [{ name: 'System prompt', tokens: size('System prompt') }]],
    ['Agents', list(s.agents, size('Agent list'))],
    ['CLAUDE.md', list(s.files, size('CLAUDE.md and memory'))],
    ['Other', [{ name: 'First prompt and reminders', tokens: size('First prompt, reminders and other text') }]],
  ]
    .map(([name, items], i) => ({ name, items, slot: i + 1 }))
    .filter((g) => g.items.some((i) => i.tokens > 0));
}
// What to leave out, item by item. The choice can be tried in one session through a settings file,
// or made to stick for the folder on its own page.
function Cuts({ s, d }) {
  const { cuts, trim } = useS((x) => x);
  const [busy, setBusy] = useState(false);
  const chosen = cuts || suggested(s.items);
  const saved = saving(s.items, [...chosen]);
  const save = async () => {
    setBusy(true);
    try {
      set({ trim: await post('/api/trim', { id: d.id, items: [...chosen] }) });
    } catch (e) {
      set({ trim: { error: `Could not save the file: ${e.message}` } });
    }
    setBusy(false);
  };
  return (
    <Card className="overflow-hidden">
      <div className="border-b p-4">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-64">
            <h3 className="font-semibold">Leave things out</h3>
            <p className="mt-1 text-[13px]">
              <span className="num !text-2xl font-semibold">{n(s.total - saved)}</span>{' '}
              <span className="text-sm font-normal text-muted-foreground">tokens at startup, down from {n(s.total)}</span>
            </p>
          </div>
          <Button disabled={!chosen.size || busy} onClick={save}>
            <FileDown />
            Try it in one session
          </Button>
          <Button variant="primary" onClick={() => openFolder(d.folder)}>
            Fix it for this folder
            <ArrowRight />
          </Button>
        </div>
        <div className="mt-3">
          <Meter value={s.total - saved} max={s.total} className="bg-success" />
        </div>
        <p className="mt-2 text-muted-foreground">
          Open a group to see exactly what would go. Ticked by default: what this folder did not use in{' '}
          {many(s.history.here, 'conversation')} over the last {n(s.history.days)} days and a setting can switch off.
          {s.history.here < s.history.enough.here &&
            ' That is too little history to call anything unneeded, so nothing is ticked for that reason.'}
        </p>
      </div>
      {trim && (
        <div className="border-b bg-success-soft px-4 py-3">
          {trim.error ? (
            <p className="text-danger">{trim.error}</p>
          ) : (
            <>
              <p>Saved. Your normal settings stay as they are. Try it in one session:</p>
              <Code>{`claude --settings "${slash(trim.file)}"`}</Code>
              <Accordion type="single" collapsible>
                <Fold value="file" head={<span className="flex-1 font-medium">What the file contains</span>}>
                  <Code>{trim.text}</Code>
                </Fold>
              </Accordion>
            </>
          )}
        </div>
      )}
      <Items items={s.items} session={d.id} chosen={chosen} onChange={(next) => set({ cuts: next, trim: null })} />
    </Card>
  );
}
export default function Setup() {
  const d = useS((s) => s.data);
  const starts = useS((s) => s.info?.starts) || [];
  const s = d.startup;
  const [ref, size] = useSize();
  const groups = useMemo(() => (s ? blocksOf(s) : []), [s]);
  if (!s) return <Empty>This session has no completed request yet.</Empty>;
  const src = d.profile.sources.filter((x) => x.cost > 0.005);
  const tables = [
    ['Tool definitions', s.tools],
    ['Instruction files', s.files],
  ].filter(([, r]) => r.length);
  return (
    <div className="h-full space-y-2 overflow-y-auto">
      <Card className="p-4">
        <h3 className="font-semibold">{n(s.total)} tokens load before any work</h3>
        {!s.calibrated && (
          <p className="text-muted-foreground">This session has no full request record, so parts are missing and sizes are rough.</p>
        )}
        <div ref={ref} className="mt-3 h-60">
          <Treemap width={size.w} height={size.h} groups={groups} label="Startup context by source" />
        </div>
      </Card>
      {!s.items ? (
        <Card className="p-4 text-muted-foreground">
          {d.usageState === 'failed' ? 'Could not check past use.' : 'Checking what you used in the last 30 days…'}
        </Card>
      ) : (
        s.items.length > 0 && <Cuts s={s} d={d} />
      )}
      {src.length > 0 && (
        <Card className="p-4">
          <h3 className="mb-2 font-semibold">What setup cost in this session, including every re-send</h3>
          {src.map((x) => (
            <div key={x.name} className="grid grid-cols-[180px_minmax(0,1fr)_56px] items-center gap-4 py-1">
              <span className="truncate text-soft">{x.name}</span>
              <Meter value={x.cost} max={src[0].cost} />
              <span className="num text-right font-medium">{usd(x.cost)}</span>
            </div>
          ))}
        </Card>
      )}
      {starts.length > 1 && (
        <Card className="p-4">
          <h3 className="mb-2 font-semibold">Startup tokens per session, last 30 days</h3>
          <Trend width={size.w} starts={starts} current={d.id} onPick={open} />
        </Card>
      )}
      {tables.length > 0 && (
        <Card className="overflow-hidden">
          <Accordion type="multiple">
            {tables.map(([title, rows]) => (
              <Fold
                key={title}
                value={title}
                className="px-4"
                head={
                  <span className="flex-1 font-medium">
                    {title} <span className="text-muted-foreground">{n(rows.length)}</span>
                  </span>
                }
              >
                <table className="w-full">
                  <thead>
                    <tr className="border-b text-xs text-muted-foreground [&_th]:py-1 [&_th]:font-medium">
                      <th className="text-left">Name</th>
                      <th className="text-right">Tokens</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.name} className="border-b border-border/60">
                        <td className="py-1 break-all">{r.name}</td>
                        <td className="text-right">{n(r.tokens)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Fold>
            ))}
          </Accordion>
        </Card>
      )}
    </div>
  );
}
