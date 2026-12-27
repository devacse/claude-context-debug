import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useMemo, useRef } from 'react';
import { cn } from '@/lib/cn.js';
import { brief, CAUSES, clock, delta, n, pct, usd } from '@/lib/format.js';
import { keys } from '@/lib/keys.js';
import { open, seek, set, useS } from '@/lib/store.js';
import { Badge } from '@/ui';

const GRID = 'grid grid-cols-[36px_40px_minmax(0,1fr)_60px_52px_72px_48px] items-center gap-3 px-4';
// What the reply did: its first tool call, or else what it said.
function Outcome({ r }) {
  const [first] = r.calls;
  const others = r.calls.length - 1 + r.more;
  const all = [r.text, ...r.calls.map((c) => `${c.name}: ${c.target}`)].filter(Boolean).join('\n');
  return (
    <span className="truncate" title={all}>
      {first ? (
        <>
          <b className="font-medium">{first.name.replace(/^mcp__.+?__/, '')}</b> <span className="text-soft">{brief(first)}</span>
          {others > 0 && <span className="text-muted-foreground"> +{others} more</span>}
        </>
      ) : (
        r.text || (r.stop ? 'Reasoning only' : 'No response')
      )}
    </span>
  );
}
export function Requests() {
  const d = useS((s) => s.data);
  const at = useS((s) => s.at);
  const { points, events } = d.profile;
  const marks = useMemo(() => new Map(events.map((e) => [e.i, e])), [events]);
  // Your messages stand between the requests as headings.
  const rows = useMemo(() => d.requests.flatMap((r) => (r.asked ? [{ asked: r.asked }, { r }] : [{ r }])), [d.requests]);
  const box = useRef(null);
  const v = useVirtualizer({ count: rows.length, getScrollElement: () => box.current, estimateSize: () => 32, overscan: 10 });
  const here = rows.findIndex(({ r }) => r?.main === at);
  useEffect(() => {
    if (here >= 0) v.scrollToIndex(here);
  }, [here]);
  useEffect(() => {
    keys.move = (by) => seek(at + by);
    return () => {
      keys.move = null;
    };
  });
  return (
    <div className="flex h-full flex-col overflow-x-auto [&>*]:min-w-[640px]">
      <div className={cn(GRID, 'border-b bg-muted py-1.5 text-xs text-muted-foreground')}>
        {['#', 'Time', 'What Claude did', 'Context', 'Change', 'Cached', 'Cost'].map((t, k) => (
          <span key={t} className={cn((k === 0 || k > 2) && k !== 5 && 'text-right')}>
            {t}
          </span>
        ))}
      </div>
      <div ref={box} role="listbox" aria-label="Requests" className="min-h-0 flex-1 overflow-y-auto">
        <div className="relative" style={{ height: v.getTotalSize() }}>
          {v.getVirtualItems().map((row) => {
            const { asked, r } = rows[row.index];
            const style = { transform: `translateY(${row.start}px)` };
            if (asked)
              return (
                <div
                  key={row.key}
                  role="presentation"
                  title={asked}
                  style={style}
                  className="absolute inset-x-0 top-0 flex h-8 items-center gap-2 border-b bg-muted px-4"
                >
                  <span className="size-2 shrink-0 rounded-full bg-2" />
                  <span className="shrink-0 text-xs text-muted-foreground">You</span>
                  <span className="truncate font-medium">{asked}</span>
                </div>
              );
            const p = r.main == null ? null : points[r.main];
            const e = p && marks.get(r.main);
            const hit = p && p.read / Math.max(1, p.total);
            return (
              <div
                key={row.key}
                role="option"
                aria-selected={row.index === here}
                onClick={() => (p ? seek(r.main) : set({ focus: { type: 'call', r } }))}
                style={style}
                className={cn(
                  GRID,
                  'absolute inset-x-0 top-0 h-8 cursor-pointer border-b border-slate-100',
                  row.index === here ? 'bg-brand-soft' : 'hover:bg-canvas',
                  !p && 'text-muted-foreground',
                )}
              >
                <span className="num text-right text-muted-foreground">{p ? r.main + 1 : ''}</span>
                <span className="num text-muted-foreground">{clock(r.time)}</span>
                <span className="flex min-w-0 items-center gap-2">
                  {e && <Badge tone={e.cause === 'compaction' ? 'muted' : 'danger'}>{CAUSES[e.cause]}</Badge>}
                  {p ? <Outcome r={r} /> : <span className="truncate">Side call: {r.source}</span>}
                </span>
                <span className="num text-right">{n(p?.total ?? r.total)}</span>
                <span className="num text-right text-muted-foreground">{p && r.main ? delta(p.total - points[r.main - 1].total) : ''}</span>
                <span className="flex items-center gap-2">
                  {p && (
                    <>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
                        <span className={cn('block h-full', hit < 0.5 ? 'bg-danger' : 'bg-success')} style={{ width: `${hit * 100}%` }} />
                      </span>
                      <span className="num w-9 text-right">{pct(hit)}</span>
                    </>
                  )}
                </span>
                <span className="num text-right font-medium">{p ? usd(p.cost) : ''}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
export function Agents() {
  const list = useS((s) => s.data.subagents);
  return (
    <div className="h-full overflow-y-auto">
      {list.map((a) => (
        <button
          key={a.id}
          type="button"
          onClick={() => open(a.id)}
          className="flex w-full items-center gap-4 border-b px-4 py-2.5 text-left outline-none hover:bg-canvas focus-visible:bg-brand-soft"
        >
          <span className="min-w-0">
            <span className="block truncate font-medium">{a.name}</span>
            {a.type && <span className="block truncate text-xs text-muted-foreground">{a.type}</span>}
          </span>
          <span className="ml-auto shrink-0 text-muted-foreground">{n(a.size / 1024)} KB</span>
        </button>
      ))}
    </div>
  );
}
