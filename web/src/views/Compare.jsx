import { ArrowRight, Pin } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn.js';
import { brief, CAUSES, compact, delta, labelOf, n, toolName, verdict } from '@/lib/format.js';
import { baseOf, look, set, setBase, useS } from '@/lib/store.js';
import { Button, Card, Dot, Empty } from '@/ui';
import { PrefixChart, useSize } from '@/ui/charts.jsx';

function judge(c) {
  const near = c.b === c.a + 1;
  const where = !c.breaksAt
    ? null
    : c.breaksAt.kind === 'tools'
      ? `the tool ${toolName(c.breaksAt.name)}`
      : c.breaksAt.kind === 'system'
        ? 'the system prompt'
        : `message ${n(c.breaksAt.msg + 1)}`;
  const wasted = near ? Math.max(0, c.same - (c.read / Math.max(1, c.exactB)) * c.sent) : 0;
  if (!near)
    return [
      where ? `First difference: ${where}` : 'Nothing earlier changed',
      where ? 'A cache built for A could only be reused up to that point.' : 'B is A with new messages at the end.',
      'plain',
    ];
  if (c.event?.cause === 'compaction')
    return [
      'Compaction replaced the conversation',
      `${verdict(c.event)} Only the setup at the start stayed the same${wasted > 5000 ? `, and those ${n(wasted)} tokens were not read from cache either` : ''}.`,
      'plain',
    ];
  // Only a break, a model switch or an unknown cause can lose content that had not changed.
  if (!where && wasted > c.same * 0.15 && wasted > 5000)
    return [
      `${n(wasted)} unchanged tokens were paid for again`,
      c.event
        ? `The content was not the reason. ${CAUSES[c.event.cause]}: ${verdict(c.event)}`
        : 'The content was not the reason, and the records do not show what was.',
      'bad',
    ];
  if (where)
    return [`The cache stopped at ${where}`, 'That is the first thing that differs, so everything after it was processed again.', 'bad'];
  return ['The cache worked', 'Everything sent before was reused. Only the new messages were processed.', 'good'];
}
const SIGN = { added: ['+', 'text-success'], removed: ['−', 'text-danger'], changed: ['~', 'text-warning'], moved: ['~', 'text-warning'] };
const Line = ({ op, part, name, note, num, ...p }) => (
  <button
    type="button"
    className="grid w-full grid-cols-[12px_8px_132px_minmax(0,1fr)_60px] items-center gap-2.5 px-4 py-1.5 text-left outline-none hover:bg-canvas focus-visible:bg-brand-soft"
    {...p}
  >
    <span className={cn('text-center font-semibold', SIGN[op][1])}>{SIGN[op][0]}</span>
    <Dot part={part} />
    <span className="truncate font-medium">{name}</span>
    <span className="truncate text-muted-foreground">{note}</span>
    <span className="num text-right">{num}</span>
  </button>
);
function Group({ title, op, items }) {
  if (!items.length) return null;
  const rows = [...items].sort((x, y) => y.tokens - x.tokens);
  return (
    <Card className="overflow-hidden">
      <h3 className="flex border-b px-4 py-2 font-semibold">
        {title}
        <span className="ml-auto font-normal text-muted-foreground">
          {n(items.length)} items, {compact(items.reduce((a, i) => a + i.tokens, 0))} tokens
        </span>
      </h3>
      {rows.slice(0, 60).map((i, k) => (
        <Line key={k} op={op} part={i.part} name={labelOf(i)} note={brief(i)} num={n(i.tokens)} onClick={() => look(i)} />
      ))}
      {rows.length > 60 && <p className="px-4 py-2 text-muted-foreground">{n(rows.length - 60)} smaller ones are not listed.</p>}
    </Card>
  );
}
export default function Compare() {
  const { data: d, cmp: c, at, base } = useS((s) => s);
  const [ref, size] = useSize();
  const from = baseOf({ base, at });
  const [text, setText] = useState('');
  useEffect(() => setText(String(from + 1)), [from]);
  const last = d.profile.points.length - 1;
  const apply = () => {
    const v = Math.round(Number(text));
    if (v >= 1 && v <= last + 1) {
      if (v - 1 !== from) setBase(v - 1);
    } else setText(String(from + 1));
  };
  const body = () => {
    if (!c) return <Empty>Comparing…</Empty>;
    if (c.error || c.missing)
      return (
        <Empty>
          {c.error ? `Could not compare: ${c.error}` : 'One of these requests was not recorded in full, so there is nothing to compare.'}
        </Empty>
      );
    if (c.a === c.b)
      return (
        <Empty>
          {c.a === 0 && base == null
            ? 'This is the first request, so there is nothing before it.'
            : `Request ${n(c.a + 1)} is held as A. Move to another request to compare.`}
        </Empty>
      );
    const [title, why, tone] = judge(c);
    const peak = Math.max(...c.partsA, ...c.partsB, 1);
    return (
      <div className="space-y-2">
        <div
          className={cn(
            'rounded-xl border px-4 py-3',
            { bad: 'border-danger/20 bg-danger-soft', good: 'border-success/20 bg-success-soft', plain: 'bg-background' }[tone],
          )}
        >
          <h3 className={cn('text-[15px] font-semibold tracking-tight', { bad: 'text-danger', good: 'text-success' }[tone])}>{title}</h3>
          <p className="mt-0.5 text-soft">{why}</p>
        </div>
        <Card className="p-4">
          <div ref={ref}>
            <PrefixChart width={size.w} c={c} names={d.partNames} />
          </div>
        </Card>
        <Card className="overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="border-b bg-canvas text-xs text-muted-foreground [&_th]:px-4 [&_th]:py-1.5 [&_th]:text-right [&_th]:font-medium">
                <th className="!text-left">Tokens</th>
                <th>A</th>
                <th>B</th>
                <th>Change</th>
                <th className="w-2/5 max-lg:hidden" />
              </tr>
            </thead>
            <tbody className="[&_td]:px-4 [&_td]:py-1.5 [&_td]:text-right [&_td:not(:first-child)]:font-mono [&_td:not(:first-child)]:text-xs">
              {d.partNames.map((name, k) =>
                c.partsA[k] || c.partsB[k] ? (
                  <tr key={k}>
                    <td className="!text-left">
                      <span className="flex items-center gap-2">
                        <Dot part={k} />
                        {name}
                      </span>
                    </td>
                    <td className="text-muted-foreground">{n(c.partsA[k])}</td>
                    <td>{n(c.partsB[k])}</td>
                    <td className="font-medium">{delta(c.partsB[k] - c.partsA[k])}</td>
                    <td className="max-lg:hidden">
                      <span className="grid gap-0.5">
                        {[c.partsA[k], c.partsB[k]].map((v, j) => (
                          <span
                            key={j}
                            className={cn('h-1.5 rounded-full', `bg-${k + 1}`, !j && 'opacity-35')}
                            style={{ width: `${(v / peak) * 100}%` }}
                          />
                        ))}
                      </span>
                    </td>
                  </tr>
                ) : null,
              )}
              <tr className="border-t font-semibold">
                <td className="!text-left">Total, exact</td>
                <td>{n(c.exactA)}</td>
                <td>{n(c.exactB)}</td>
                <td>{delta(c.exactB - c.exactA)}</td>
                <td className="max-lg:hidden" />
              </tr>
            </tbody>
          </table>
        </Card>
        {c.setup.length > 0 && (
          <Card className="overflow-hidden">
            <h3 className="border-b px-4 py-2 font-semibold">Tools and system prompt</h3>
            {c.setup.map((x) => (
              <Line
                key={x.name}
                op={x.op}
                part={0}
                disabled={x.op === 'moved'}
                name={toolName(x.name)}
                note={x.op === 'moved' ? 'Same tools in another order' : x.op === 'changed' ? 'Text changed. Click to see how' : ''}
                num={x.op === 'changed' ? delta(x.now - x.was) : n(x.now || x.was)}
                onClick={() => set({ focus: { type: 'setup-diff', x, c } })}
              />
            ))}
          </Card>
        )}
        <Group title="Removed" op="removed" items={c.removed} />
        <Group title="Added" op="added" items={c.added} />
      </div>
    );
  };
  return (
    <div className="flex h-full flex-col gap-2">
      <div className="panel flex shrink-0 flex-wrap items-center gap-2 px-4 py-2">
        <h2 className="mr-2 text-sm font-semibold max-lg:hidden">Compare</h2>
        <span className="text-muted-foreground">Request</span>
        <input
          aria-label="Compare from request"
          inputMode="numeric"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={apply}
          onKeyDown={(e) => e.key === 'Enter' && apply()}
          className="h-8 w-16 rounded-md border border-input px-2 text-center font-medium shadow-xs outline-none focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/25"
        />
        <ArrowRight className="size-3.5 text-muted-foreground" />
        <span className="font-semibold">{n(at + 1)}</span>
        <span className="ml-auto flex gap-2">
          {base != null && (
            <Button size="sm" onClick={() => setBase(null)}>
              Use previous request
            </Button>
          )}
          <Button size="sm" onClick={() => setBase(at)}>
            <Pin />
            Hold request {n(at + 1)}
          </Button>
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{body()}</div>
    </div>
  );
}
