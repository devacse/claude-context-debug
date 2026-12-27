import { ArrowRight, FolderOpen, TriangleAlert, Undo2 } from 'lucide-react';
import { saving } from '@lib/saving.mjs';
import { cn } from '@/lib/cn.js';
import { compact, many, n, pct, usd, when } from '@/lib/format.js';
import { open, openFolder, proposeChange, set, undoChange, useS } from '@/lib/store.js';
import { Button, Card, Empty, Hint } from '@/ui';
import { Meter, Trend, useSize } from '@/ui/charts.jsx';
import ChangeDialog from '@/views/ChangeDialog.jsx';
import Files from '@/views/Instructions.jsx';
import Items, { suggested } from '@/views/Items.jsx';

// Three figures side by side, each with a note in smaller type.
export const Figures = ({ rows }) => (
  <dl className="mt-3 grid grid-cols-3 gap-px overflow-hidden rounded-lg border bg-border max-lg:grid-cols-1">
    {rows.map(([name, value, note]) => (
      <div key={name} className="bg-background px-3 py-2">
        <dt className="text-xs leading-4 text-muted-foreground">{name}</dt>
        <dd>
          <span className="num font-semibold">{value}</span> <span className="text-xs text-muted-foreground">{note}</span>
        </dd>
      </div>
    ))}
  </dl>
);

// One number per card, with a line that says how sure it is.
function Numbers({ p }) {
  const s = p.stats;
  const up = p.startup;
  const moved = up.earlier ? (up.later - up.earlier) / up.earlier : 0;
  const trend = !up.earlier || Math.abs(moved) < 0.03 ? 'steady' : `${moved > 0 ? 'up' : 'down'} ${pct(Math.abs(moved))}`;
  const unpriced = s.unpriced ? `, without ${many(s.unpriced, 'request')} to models with no known price` : '';
  // name, figure, note, what it means and how exact it is, a small chart, red or not
  const cards = [
    ['Conversations', n(s.sessions), many(s.requests, 'request'), 'Conversations with at least one request in the period. Exact.'],
    [
      'Tokens sent',
      compact(s.tokens),
      `${compact(s.output)} out`,
      'Every token sent in every request, and the tokens Claude wrote back, subagents included. Exact, from the usage numbers of each response.',
    ],
    [
      'Cost',
      s.requests > s.unpriced ? usd(s.cost) : '–',
      s.agentCost >= 0.01 ? `${usd(s.agentCost)} agents` : 'list prices',
      `The exact token counts at API list prices${unpriced}. On a subscription, read it as relative weight.`,
    ],
    [
      'Read from cache',
      s.tokens ? pct(s.read / s.tokens) : '–',
      'of tokens sent',
      'Cached tokens cost far less than new ones. Exact.',
      <Meter value={s.tokens ? s.read / s.tokens : 0} max={1} className="bg-success" />,
    ],
    [
      'Cache losses',
      n(s.losses),
      s.losses ? '' : 'none',
      'Requests where most of the earlier context was not read from cache, not counting compactions. Exact count, main conversations only.',
      null,
      s.losses > 0,
    ],
    ['Compactions', n(s.compactions), s.compactions ? '' : 'none', 'Times a conversation was replaced by a summary. Exact.'],
    [
      'Startup',
      up.typical == null ? '–' : compact(up.typical),
      trend,
      'The middle value of the first request of each conversation, exact. The change compares the later half of the period with the earlier half.',
    ],
  ];
  return (
    <div className="grid shrink-0 grid-cols-7 gap-2 max-xl:grid-cols-4 max-lg:grid-cols-2">
      {cards.map(([name, figure, note, tip, chart, bad]) => (
        <Hint key={name} text={tip}>
          <div tabIndex={0} className="panel px-3 pt-2 pb-2.5 outline-none focus-visible:ring-2 focus-visible:ring-brand">
            <span className="block text-xs leading-4 text-muted-foreground">{name}</span>
            <span className="mb-1.5 flex items-baseline gap-2">
              <span className={cn('num !text-xl leading-7 font-semibold', bad && 'text-danger')}>{figure}</span>
              <span className="truncate text-xs text-muted-foreground">{note}</span>
            </span>
            {chart}
          </div>
        </Hint>
      ))}
    </div>
  );
}

// The fix: what loads here without being used here, and one button that switches it off for this folder only.
function NotNeeded({ p }) {
  const cuts = useS((s) => s.cuts);
  const chosen = cuts || suggested(p.items);
  const idle = saving(
    p.items,
    p.items.filter((i) => i.suggest).map((i) => i.id),
  );
  const saved = saving(p.items, [...chosen]);
  const share = p.load.total ? saved / p.load.total : 0;
  const used = p.items.filter((i) => chosen.has(i.id) && i.use?.here.calls);
  const usedNames =
    used
      .slice(0, 4)
      .map((i) => i.label || i.name)
      .join(', ') + (used.length > 4 ? ` and ${n(used.length - 4)} more` : '');
  const h = p.history;
  return (
    <Card className="overflow-hidden">
      <div className="border-b p-4">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1 basis-80">
            <h3 className="font-semibold">
              {idle
                ? `${n(idle)} tokens load here in every conversation without being used here`
                : 'Nothing loads here that the records call unneeded'}
            </h3>
            <p className="mt-1 text-soft">
              Skills, servers, agents and plugins set up for all folders load in this one too. Tick what this folder does not need. Only
              this folder changes.
            </p>
          </div>
          <Button
            variant="primary"
            disabled={!chosen.size}
            onClick={() => proposeChange({ kind: 'settings', items: [...chosen], shared: false })}
          >
            Switch off in this folder
            <ArrowRight />
          </Button>
        </div>
        {chosen.size > 0 && (
          <Figures
            rows={[
              [
                'Each conversation starts with',
                `${n(p.load.total - saved)} tokens`,
                `down from ${n(p.load.total)}, and every later request carries ${n(saved)} fewer`,
              ],
              [
                'Over 30 days here',
                `${compact(saved * p.stats.requests)} tokens`,
                `from ${many(p.stats.sessions, 'conversation')} and ${many(p.stats.requests, 'request')}`,
              ],
              ['At API list prices', `about ${usd(p.stats.startCost * share)}`, 'a month, if this folder is used as it was'],
            ]}
          />
        )}
        {used.length > 0 && (
          <p className="mt-2 flex gap-2 text-warning">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            You ticked {many(used.length, 'item')} that this folder used in the last 30 days: {usedNames}.
          </p>
        )}
      </div>
      <Items items={p.items} session={p.load.session} chosen={chosen} onChange={(next) => set({ cuts: next })} cost />
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">
        Judged from {many(h.here, 'conversation')} here and {n(h.all)} in all folders over the last {n(h.days)} days. A skill typed as /name
        counts as use, and so does use inside a subagent. With fewer than {n(h.enough.here)} conversations here, or fewer than{' '}
        {n(h.enough.all)} in all, an item is only called unneeded when it was clearly made for another folder: its description names that
        folder, or it was used in at least 3 conversations, all of them there. Sizes are estimates from the conversation that started{' '}
        {when(p.load.time)}
        {p.load.calibrated ? '' : ', which has no full request record, so they are rough'}. Costs are each item’s share of what the startup
        context cost here.
      </p>
    </Card>
  );
}

// What a settings change predicted, against the first conversation that started after it.
function Outcome({ c }) {
  if (c.predicted == null) return null;
  if (!c.next)
    return (
      <div className="mt-1 text-soft">
        Predicted {n(c.predicted)} fewer tokens at startup. Start a conversation in this folder to see what it really saves.
      </div>
    );
  const real = c.startup - c.next.tokens;
  const Num = ({ v }) => <b className="num font-semibold">{n(v)}</b>;
  return (
    <div className="mt-1 text-soft">
      Predicted <Num v={c.predicted} /> fewer tokens at startup. The next conversation started with <Num v={c.next.tokens} />,{' '}
      <Num v={Math.abs(real)} /> {real >= 0 ? 'fewer' : 'more'} than the {n(c.startup)} before.{' '}
      <button
        type="button"
        className="text-brand underline-offset-2 outline-none hover:underline focus-visible:underline"
        onClick={() => open(c.next.id)}
      >
        Open it
      </button>
    </div>
  );
}

// Changes on record, each with Undo. Shared with the page across all folders.
export function Changes({ p }) {
  if (!p.changes.length) return null;
  return (
    <Card className="overflow-hidden">
      <h3 className="border-b px-4 py-2.5 font-semibold">Changes made here</h3>
      {p.undoError && <p className="border-b bg-danger-soft px-4 py-2 text-danger">Could not undo: {p.undoError}</p>}
      {p.changes.map((c) => (
        <div key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2.5 last:border-b-0">
          <div className="min-w-0 flex-1">
            <div className="font-medium">
              {c.title} <span className="font-normal text-muted-foreground">{when(c.time)}</span>
            </div>
            <div className="truncate text-xs leading-4 text-muted-foreground" title={c.files.join('\n')}>
              {c.files.join(', ')}
            </div>
            <Outcome c={c} />
          </div>
          <Button onClick={() => undoChange(c.id)}>
            <Undo2 />
            Undo
          </Button>
        </div>
      ))}
    </Card>
  );
}

export default function Project() {
  const p = useS((s) => s.page);
  const folder = useS((s) => s.folder);
  const [ref, size] = useSize();
  if (!p || p.scanning) return <Empty>{p ? 'Reading the last 30 days of conversations…' : 'Loading…'}</Empty>;
  if (p.empty) return <Empty>No conversation in this folder had a request in the last 30 days, so there is nothing to show.</Empty>;
  if (p.error)
    return (
      <Empty>
        <TriangleAlert className="mx-auto size-5 text-danger" />
        <p className="text-danger">Could not load this folder: {p.error}</p>
        <Button className="mx-auto" onClick={() => openFolder(folder)}>
          Try again
        </Button>
      </Empty>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <Numbers p={p} />
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto max-lg:overflow-visible">
        <p className="px-1 text-xs text-muted-foreground">
          Last {n(p.days)} days. Counts and tokens are exact: they are the usage numbers Claude Code saved with each response. Cost and
          everything about single items are estimates.
        </p>
        {!p.ok && (
          <Card className="flex gap-2 p-4 text-warning">
            <FolderOpen className="mt-0.5 size-4 shrink-0" />
            The folder {p.path || 'of these conversations'} was not found on this computer, so nothing can be changed for it here.
          </Card>
        )}
        {p.load && p.items.length > 0 ? (
          <NotNeeded p={p} />
        ) : (
          <Card className="p-4 text-muted-foreground">
            None of this folder’s conversations has a readable start, so there is nothing to judge.
          </Card>
        )}
        <Changes p={p} />
        {p.load && <Files p={p} />}
        {p.startup.starts.length > 1 && (
          <Card className="p-4">
            <h3 className="mb-2 font-semibold">Startup tokens of each conversation here</h3>
            <div ref={ref}>
              <Trend width={size.w} starts={p.startup.starts} onPick={open} />
            </div>
          </Card>
        )}
      </div>
      <ChangeDialog />
    </div>
  );
}
