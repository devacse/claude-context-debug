import { ArrowRight, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/cn.js';
import { compact, madeFor, many, n, usd } from '@/lib/format.js';
import { openFolder, proposeChange, useS } from '@/lib/store.js';
import { Accordion, Badge, Button, Card, Checkbox, Empty, Fold } from '@/ui';
import ChangeDialog from '@/views/ChangeDialog.jsx';
import { Changes, Figures } from '@/views/Project.jsx';

const flip = (set, k) => {
  const x = new Set(set);
  if (!x.delete(k)) x.add(k);
  return x;
};
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);

// Why a row is prefilled the way it is: the folder it was made for, else the folders that used it.
function reason(row, names) {
  if (row.for) return madeFor(row.for);
  const { used } = row;
  if (!used.length) return 'Not used in any folder in the last 30 days';
  const more = used.length > 3 ? ` and ${n(used.length - 3)} more` : '';
  return `Used in ${used
    .slice(0, 3)
    .map((l) => `${names.get(l.folder)} (${n(l.calls)})`)
    .join(', ')}${more}`;
}

// One folder under an item: keep the item there or not, and what happened with it there.
function FolderLine({ f, row, kept, onFlip }) {
  const use = row.used.find((u) => u.folder === f.id);
  const seen = use
    ? `used ${many(use.calls, 'time')} in ${many(use.sessions, 'conversation')}`
    : !row.loads.some((l) => l.folder === f.id)
      ? 'did not load in the latest conversation'
      : `loads, not used in ${many(f.sessions, 'conversation')}`;
  return (
    <label
      className={cn(
        'grid cursor-pointer grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-slate-100 py-1.5 pr-4 pl-11 last:border-b-0 hover:bg-canvas max-lg:grid-cols-[16px_minmax(0,1fr)]',
        row.hidden && 'pointer-events-none opacity-60',
      )}
    >
      <Checkbox aria-label={`Keep ${row.name} in ${f.name}`} checked={kept} onCheckedChange={onFlip} />
      <span className="min-w-0">
        <span className="font-medium">{f.name}</span> <span className="text-xs text-muted-foreground">{f.path}</span>
      </span>
      <span className="text-xs text-muted-foreground max-lg:col-start-2">{seen}</span>
    </label>
  );
}

// What you installed for every folder, with the folders each item is really for. One change hides the ticked items
// in your own settings and switches them back on in the folders that are kept.
export default function Everywhere() {
  const p = useS((s) => s.page);
  const [ticked, setTicked] = useState(null); // null until the user ticks something: then the suggestions stand
  const [edited, setEdited] = useState(new Map()); // item -> folders to keep it in, where the user changed them
  if (!p || p.scanning) return <Empty>{p ? 'Reading the last 30 days of conversations…' : 'Loading…'}</Empty>;
  if (p.error)
    return (
      <Empty>
        <TriangleAlert className="mx-auto size-5 text-danger" />
        <p className="text-danger">Could not load this page: {p.error}</p>
        <Button className="mx-auto" onClick={() => openFolder('*')}>
          Try again
        </Button>
      </Empty>
    );
  const names = new Map(p.folders.map((f) => [f.id, f.name]));
  const open = p.rows.filter((r) => !r.hidden);
  const on = ticked || new Set(open.filter((r) => r.suggest).map((r) => r.id));
  const keptFor = (r) => edited.get(r.id) || new Set(r.keep);
  const spared = (r) => r.loads.filter((l) => !keptFor(r).has(l.folder)); // where it would stop loading
  const chosen = open.filter((r) => on.has(r.id));
  const gone = chosen.flatMap(spared);
  const send = () => proposeChange({ kind: 'keep', items: chosen.map((r) => ({ id: r.id, keep: [...keptFor(r)] })) });

  const item = (r) => {
    const keep = keptFor(r);
    const cost = sum(spared(r), (l) => l.cost);
    const kind = r.hidden ? 'Already hidden in your settings' : r.kind === 'plugin' ? `Plugin, ${many(r.parts || 0, 'part')}` : 'Skill';
    const where = keep.size
      ? `Keep in ${[...keep]
          .slice(0, 2)
          .map((f) => names.get(f))
          .join(', ')}${keep.size > 2 ? ` and ${n(keep.size - 2)} more` : ''}`
      : 'Keep nowhere';
    const box = (
      <span className="py-2.5 pr-3 pl-4">
        <Checkbox
          aria-label={`Keep ${r.name} only where it belongs`}
          disabled={r.hidden}
          checked={!r.hidden && on.has(r.id)}
          onCheckedChange={() => setTicked(flip(on, r.id))}
        />
      </span>
    );
    const head = (
      <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 max-lg:grid-cols-1">
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-x-2">
            <span className="font-medium break-all">{r.name}</span>
            <Badge tone={r.hidden ? 'success' : r.for ? 'warning' : 'muted'}>{kind}</Badge>
          </span>
          <span className="block truncate text-xs leading-4 text-muted-foreground">{reason(r, names)}</span>
        </span>
        <span className="text-right max-lg:text-left">
          <span className="block">{where}</span>
          <span className="num block text-xs leading-4 text-muted-foreground">
            {n(r.tokens)} tokens{cost >= 0.005 ? ` · ${usd(cost)} a month elsewhere` : ''}
          </span>
        </span>
      </span>
    );
    return (
      <Fold key={r.id} value={r.id} before={box} className="pr-4" head={head}>
        <div className="border-t">
          {p.folders.map((f) => (
            <FolderLine
              key={f.id}
              f={f}
              row={r}
              kept={keep.has(f.id)}
              onFlip={() => setEdited(new Map(edited).set(r.id, flip(keep, f.id)))}
            />
          ))}
        </div>
      </Fold>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto max-lg:overflow-visible">
        <Card className="overflow-hidden">
          <div className="border-b p-4">
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <div className="min-w-0 flex-1 basis-80">
                <h3 className="font-semibold">Keep each skill and plugin only where it belongs</h3>
                <p className="mt-1 text-soft">
                  What you install for yourself loads in every folder, and in every new one. Tick an item, check the folders it is for, and
                  it is hidden in your own settings and switched back on in just those folders. This is one change, with one Undo.
                </p>
              </div>
              <Button variant="primary" disabled={!chosen.length} onClick={send}>
                Keep only there
                <ArrowRight />
              </Button>
            </div>
            {chosen.length > 0 && (
              <Figures
                rows={[
                  [
                    'Ticked',
                    many(chosen.length, 'item'),
                    `no longer loading in ${many(new Set(gone.map((l) => l.folder)).size, 'folder')} of ${n(p.folders.length)}, nor in new ones`,
                  ],
                  ['Over 30 days', `${compact(sum(gone, (l) => l.tokens))} tokens`, 'not sent, counted from the requests in those folders'],
                  ['At API list prices', `about ${usd(sum(gone, (l) => l.cost))}`, 'a month, if the folders are used as they were'],
                ]}
              />
            )}
          </div>
          {!p.rows.length && (
            <p className="p-4 text-muted-foreground">No skill or plugin of your own loaded in any folder in the last {n(p.days)} days.</p>
          )}
          <Accordion type="multiple">{p.rows.map(item)}</Accordion>
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            From {many(p.sessions, 'conversation')} in {many(p.folders.length, 'folder')} over the last {n(p.days)} days. An item is ticked
            when its own description names a folder, or when it was used in at least 3 conversations and all of that use is under one
            folder. It is kept in every folder under that one, and wherever else it was used. A hidden skill still runs when you type /name.
            A folder you start in later does not load these until you add it here. Agents, tools and servers are not listed: a folder cannot
            take back a rule from your own settings that denies them, so switch those off on a folder’s own page. Costs are estimates.
          </p>
        </Card>
        <Changes p={p} />
      </div>
      <ChangeDialog />
    </div>
  );
}
