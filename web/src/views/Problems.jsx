import { ArrowRight, Check, CircleAlert, CircleCheck, GitCompare, Lightbulb, Undo2 } from 'lucide-react';
import { cn } from '@/lib/cn.js';
import { ADVICE, compact, many, n, nameOf, pct, usd, verdict, when } from '@/lib/format.js';
import { currentProblem, placesOf, problemsOf } from '@/lib/problems.js';
import { finishProblem, look, seek, set, show, showRemovable, useS } from '@/lib/store.js';
import { suggestions } from '@/lib/trim.js';
import { Button, Card, Dot, Empty } from '@/ui';
import { suggested } from '@/views/Items.jsx';

const price = (p) => (p.fixed ? '' : p.cost == null ? `${compact(p.tokens)} tokens` : usd(p.cost));
const Finish = ({ p, closed, className }) => (
  <Button
    size="sm"
    className={className}
    title={closed ? 'Count it as a problem again' : 'Take it off the list. It comes back if it happens again'}
    onClick={() => finishProblem(p, !closed)}
  >
    {closed ? <Undo2 /> : <Check />}
    {closed ? 'Reopen' : 'Mark as done'}
  </Button>
);

export default function Problems() {
  const S = useS((s) => s);
  const d = S.data;
  const chosen = currentProblem(S)?.id;
  const c = d.profile.cost;
  if (!d.problems.length && !c.total) return <Empty>This session is too short to judge.</Empty>;
  const { open, done, normal } = problemsOf(S);
  const row = (p) => {
    const { title, note } = ADVICE[p.id](p);
    const closed = done.includes(p);
    const Icon = p.normal || closed ? CircleCheck : CircleAlert;
    return (
      <div
        key={p.id}
        className={cn(
          'flex items-start gap-2 border-b pr-3 last:border-b-0',
          p.id === chosen ? 'bg-brand-soft shadow-[inset_3px_0_0_var(--color-brand)]' : 'hover:bg-canvas',
        )}
      >
        <button
          type="button"
          aria-pressed={p.id === chosen}
          onClick={() => set({ problem: p.id })}
          className="grid min-w-0 flex-1 grid-cols-[20px_minmax(0,1fr)_auto] gap-3 py-3 pl-4 text-left outline-none focus-visible:bg-brand-soft"
        >
          <Icon className={cn('mt-0.5 size-5', p.normal ? 'text-muted-foreground' : closed ? 'text-success' : 'text-danger')} />
          <span className="min-w-0">
            <span className="block font-semibold">{title}</span>
            <span className="block text-soft">{note}</span>
          </span>
          <span className="text-right">
            <span className="num block font-semibold">{price(p)}</span>
            {p.cost != null && c.total > 0 && <span className="block text-xs text-muted-foreground">{pct(p.cost / c.total)} of cost</span>}
          </span>
        </button>
        {!p.normal && !p.fixed && <Finish p={p} closed={closed} className="mt-2.5" />}
      </div>
    );
  };
  return (
    <div className="h-full space-y-2 overflow-y-auto">
      <Card className="overflow-hidden">
        <h3 className="border-b px-4 py-2.5 font-semibold">
          {open.length
            ? `${many(open.length, 'problem')} in this conversation`
            : done.length
              ? 'No open problems'
              : 'No problems found in this conversation'}
        </h3>
        {open.map(row)}
        {!open.length && !done.length && (
          <p className="flex items-center gap-2 px-4 py-3 text-soft">
            <CircleCheck className="size-5 shrink-0 text-success" />
            No avoidable cache losses, no very long context, and nothing to leave out of the setup.
          </p>
        )}
      </Card>
      {done.length > 0 && (
        <Card className="overflow-hidden">
          <h3 className="border-b px-4 py-2.5 font-semibold">Done</h3>
          {done.map(row)}
        </Card>
      )}
      {normal.length > 0 && (
        <Card className="overflow-hidden">
          <h3 className="border-b px-4 py-2.5 font-semibold">Normal costs, nothing to fix</h3>
          {normal.map(row)}
        </Card>
      )}
      {c.total > 0 && <Spending cost={c} />}
      {d.costliest.length > 0 && (
        <Card className="overflow-hidden">
          <h3 className="border-b px-4 py-2.5 font-semibold">Costliest messages</h3>
          {d.costliest.map((i, k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                show('composition');
                look(i);
              }}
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
      <p className="px-4 pb-2 text-xs text-muted-foreground">
        Costs of different problems overlap, so do not add them up. They use API list prices.
      </p>
    </div>
  );
}

function Spending({ cost }) {
  const parts = [
    ['Re-reading context', cost.reread, 'bg-slate-400'],
    ['New content', cost.fresh, 'bg-slate-300'],
    ['Rebuilding lost cache', cost.rebuild, 'bg-danger'],
    ['Output', cost.output, 'bg-slate-600'],
  ];
  return (
    <Card className="p-4">
      <h3 className="font-semibold">Where {usd(cost.total)} went</h3>
      <div className="mt-3 flex h-3 gap-0.5 overflow-hidden rounded-full">
        {parts.map(([k, x, cls]) => (
          <span key={k} className={cls} style={{ width: `${(x / cost.total) * 100}%` }} />
        ))}
      </div>
      <dl className="mt-3 grid grid-cols-4 gap-4 max-lg:grid-cols-2">
        {parts.map(([k, x, cls]) => (
          <div key={k}>
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={cn('size-2 shrink-0 rounded-[3px]', cls)} />
              {k}
            </dt>
            <dd className="num !text-lg font-semibold">
              {usd(x)} <span className="text-xs font-normal text-muted-foreground">{pct(x / cost.total)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

// The panel beside the list: what the chosen problem is, exactly where it is, and what to do about it.
const Part = ({ title, children }) => (
  <section>
    <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">{title}</h3>
    {children}
  </section>
);
const Row = ({ name, note, value, onClick, active }) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      {...(onClick && { type: 'button', onClick, 'aria-pressed': active })}
      className={cn(
        'flex w-full gap-3 border-b px-3 py-2 text-left outline-none last:border-b-0',
        onClick && 'hover:bg-canvas focus-visible:bg-brand-soft',
        active && 'bg-brand-soft',
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{name}</span>
        <span className="block text-xs text-soft">{note}</span>
      </span>
      <span className="num shrink-0">{value}</span>
    </Tag>
  );
};
const SHOWN = 12;
export function ProblemDetail({ p }) {
  const { data: d, at, edits } = useS((s) => s);
  const { title, note, fix } = ADVICE[p.id](p);
  const { points, events } = d.profile;
  let heading = 'Where it happened';
  let rows = [];
  if (p.events)
    rows = p.events.map((i) => {
      const e = events.find((x) => x.i === i);
      return { name: `Request ${n(i + 1)} · ${when(e.time)}`, note: verdict(e), value: usd(e.cost), i };
    });
  else if (p.id === 'long')
    rows = placesOf(d, p).map(([a, b]) => ({
      name: a === b ? `Request ${n(a + 1)}` : `Requests ${n(a + 1)} to ${n(b + 1)}`,
      note: when(points[a].time),
      value: `up to ${compact(Math.max(...points.slice(a, b + 1).map((x) => x.total)))}`,
      i: a,
    }));
  else if (p.id === 'startup' && !p.normal) {
    heading = `The ${n(p.unused)} unused items`;
    const ids = suggested(d.startup.items);
    rows = d.startup.items
      .filter((i) => ids.has(i.id))
      .sort((a, b) => b.tokens - a.tokens)
      .map((i) => ({
        name: i.label || i.name,
        note: `${i.kind[0].toUpperCase()}${i.kind.slice(1)}, ${i.verdict === 'never' ? 'not used in any folder' : 'not used in this folder'}`,
        value: n(i.tokens),
      }));
  } else if (p.id === 'removable') {
    heading = 'What can go';
    rows = suggestions(d, edits).map((g) => ({
      name: `${g.title} (${n(g.count)})`,
      note: g.detail,
      value: n(g.tokens),
      go: () => showRemovable(g.title),
    }));
  }
  const spot = p.events && (p.events.includes(at) ? at : p.events[0]);
  return (
    <>
      <div className="flex min-h-11 shrink-0 items-center gap-3 border-b px-4 py-2">
        <h2 className="font-semibold">{title}</h2>
        <span className="num ml-auto shrink-0 font-semibold">{price(p)}</span>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <Part title="What is wrong">
          <p>{note}</p>
        </Part>
        <Part title={p.normal ? 'Good to know' : 'How to fix it'}>
          <p className="flex gap-2 rounded-lg bg-canvas px-3 py-2">
            <Lightbulb className="mt-0.5 size-4 shrink-0 text-warning" />
            {fix}
          </p>
          {p.id === 'startup' && (
            <Button className="mt-2" variant={p.normal ? undefined : 'primary'} onClick={() => show('setup')}>
              {p.normal ? 'See what loads' : 'Choose what to leave out'}
              <ArrowRight />
            </Button>
          )}
          {p.id === 'removable' && (
            <Button className="mt-2" variant="primary" onClick={p.fixed ? () => show('composition') : () => showRemovable()}>
              {p.fixed ? 'Go to Composition' : 'Look through them'}
              <ArrowRight />
            </Button>
          )}
        </Part>
        {rows.length > 0 && (
          <Part title={heading}>
            <div className="overflow-hidden rounded-lg border">
              {rows.slice(0, SHOWN).map((r, k) => (
                <Row key={k} {...r} onClick={r.go || (r.i == null ? null : () => seek(r.i))} active={r.i === at} />
              ))}
            </div>
            {rows.length > SHOWN && <p className="mt-1.5 text-xs text-muted-foreground">and {n(rows.length - SHOWN)} more</p>}
            {p.events && (
              <Button
                className="mt-2"
                onClick={() => {
                  seek(spot);
                  show('compare');
                }}
              >
                <GitCompare />
                See what changed at request {n(spot + 1)}
              </Button>
            )}
          </Part>
        )}
      </div>
    </>
  );
}
