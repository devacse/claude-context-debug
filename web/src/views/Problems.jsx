import { ArrowRight, Lightbulb } from 'lucide-react';
import { ADVICE, cn, compact, n, nameOf, pct, usd, when } from '@/lib/format.js';
import { look, seek, show, showRemovable, useS } from '@/lib/store.js';
import { Accordion, Button, Card, Dot, Empty, Fold } from '@/ui';
import { Meter } from '@/ui/charts.jsx';

export default function Problems() {
  const d = useS((s) => s.data);
  const c = d.profile.cost;
  const why = [
    ['Re-reading context', c.reread, 'bg-slate-400'],
    ['New content', c.fresh, 'bg-slate-300'],
    ['Rebuilding lost cache', c.rebuild, 'bg-danger'],
    ['Output', c.output, 'bg-slate-600'],
  ];
  const max = Math.max(...d.problems.map((p) => p.cost || 0), 0.001);
  if (!d.problems.length && !c.total) return <Empty>This session is too short to judge.</Empty>;
  return (
    <div className="h-full space-y-2 overflow-y-auto">
      {c.total > 0 && (
        <Card className="p-4">
          <h3 className="font-semibold">Where {usd(c.total)} went</h3>
          <div className="mt-3 flex h-3 gap-0.5 overflow-hidden rounded-full">
            {why.map(([k, x, cls]) => (
              <span key={k} className={cls} style={{ width: `${(x / c.total) * 100}%` }} />
            ))}
          </div>
          <dl className="mt-3 grid grid-cols-4 gap-4 max-lg:grid-cols-2">
            {why.map(([k, x, cls]) => (
              <div key={k}>
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className={cn('size-2 shrink-0 rounded-[3px]', cls)} />
                  {k}
                </dt>
                <dd className="num !text-lg font-semibold">
                  {usd(x)} <span className="text-xs font-normal text-muted-foreground">{pct(x / c.total)}</span>
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      )}
      {d.problems.length > 0 && (
        <Card className="overflow-hidden">
          <h3 className="border-b px-4 py-2.5 font-semibold">Problems, costliest first</h3>
          <Accordion type="single" collapsible defaultValue={d.problems[0].id} key={d.id}>
            {d.problems.map((p) => {
              const [seen, fix] = ADVICE[p.id](p);
              const at = (p.events || []).map((i) => d.profile.events.find((e) => e.i === i));
              return (
                <Fold
                  key={p.id}
                  value={p.id}
                  className="px-4"
                  head={
                    <span className="grid flex-1 grid-cols-[minmax(0,1fr)_30%_90px] items-center gap-4">
                      <span className="font-medium">{p.title}</span>
                      {p.cost != null ? <Meter value={p.cost} max={max} /> : <span />}
                      <span className="num text-right font-semibold">{p.cost == null ? `${compact(p.tokens)} tokens` : usd(p.cost)}</span>
                    </span>
                  }
                >
                  <p className="max-w-[70ch] text-soft">{seen}</p>
                  <p className="mt-2 flex max-w-[70ch] gap-2 rounded-lg bg-canvas px-3 py-2">
                    <Lightbulb className="mt-0.5 size-4 shrink-0 text-warning" />
                    {fix}
                  </p>
                  {p.id === 'startup' && (
                    <Button className="mt-3" variant="primary" onClick={() => show('setup')}>
                      Choose what to leave out
                      <ArrowRight />
                    </Button>
                  )}
                  {p.id === 'removable' && (
                    <div className="mt-3 flex items-center gap-3">
                      <Button variant="primary" onClick={showRemovable}>
                        Show them
                        <ArrowRight />
                      </Button>
                      <span className="text-muted-foreground">{d.findings.list.map((g) => `${g.title}: ${n(g.count)}`).join(' · ')}</span>
                    </div>
                  )}
                  {at.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {at.slice(0, 24).map((e) => (
                        <Button
                          key={e.i}
                          size="sm"
                          title={`${when(e.time)}, ${n(e.lost)} tokens`}
                          onClick={() => {
                            seek(e.i);
                            show('compare');
                          }}
                        >
                          Request {n(e.i + 1)}
                          <span className="text-muted-foreground">{usd(e.cost)}</span>
                        </Button>
                      ))}
                      {at.length > 24 && <span className="self-center text-muted-foreground">and {n(at.length - 24)} more</span>}
                    </div>
                  )}
                </Fold>
              );
            })}
          </Accordion>
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            Costs of different problems overlap, so do not add them up. They use API list prices.
          </p>
        </Card>
      )}
      {d.costliest.length > 0 && (
        <Card className="overflow-hidden">
          <h3 className="border-b px-4 py-2.5 font-semibold">Costliest messages</h3>
          {d.costliest.map((i, k) => (
            <button
              key={k}
              type="button"
              onClick={() => look(i)}
              className="grid w-full grid-cols-[8px_minmax(0,1fr)_auto_64px] items-center gap-3 px-4 py-1.5 text-left outline-none hover:bg-canvas focus-visible:bg-brand-soft"
            >
              <Dot part={i.part} />
              <span className="truncate font-medium">{nameOf(i)}</span>
              <span className="text-muted-foreground">
                {compact(i.tokens)} tokens × {n(i.requests)} requests
              </span>
              <span className="num text-right font-semibold">{usd(i.cost)}</span>
            </button>
          ))}
        </Card>
      )}
    </div>
  );
}
