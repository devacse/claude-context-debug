import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, Pencil, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/cn.js';
import { brief, compact, keyOf, labelOf, many, n, nameOf, same, tileName, usd, when } from '@/lib/format.js';
import { keys } from '@/lib/keys.js';
import { continueTrimmed, isNew, look, redoAll, saveAgain, seek, set, showEdited, toggle, toggleAll, undoAll, useS } from '@/lib/store.js';
import { savings } from '@/lib/trim.js';
import { Button, Checkbox, Dot, Empty, Input } from '@/ui';
import { Meter, Treemap, useSize } from '@/ui/charts.jsx';
import { Split } from '@/ui/split.jsx';

const GRID =
  'grid grid-cols-[16px_34px_128px_minmax(0,1fr)_72px_60px_56px] items-center gap-3 px-4 max-lg:grid-cols-[16px_104px_minmax(0,1fr)_56px] max-lg:gap-2 max-lg:[&>:nth-child(2)]:hidden max-lg:[&>:nth-child(5)]:hidden max-lg:[&>:nth-child(7)]:hidden';
const SortBy = ({ by, sort, children, className }) => (
  <button
    type="button"
    aria-pressed={sort === by}
    title={by === 'order' ? 'Show in the order sent' : 'Show the largest first'}
    onClick={() => set({ sort: by })}
    className={cn(
      'flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand aria-pressed:font-semibold aria-pressed:text-foreground',
      className,
    )}
  >
    {sort === by && (by === 'order' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
    {children}
  </button>
);

function List({ items, view, edits, focus, sort }) {
  const most = useMemo(() => Math.max(1, ...items.map((i) => i.tokens)), [items]);
  const box = useRef(null);
  const v = useVirtualizer({ count: items.length, getScrollElement: () => box.current, estimateSize: () => 32, overscan: 10 });
  const at = focus?.type === 'item' ? items.findIndex((i) => same(i, focus.i)) : -1;
  const first = items.findIndex((i) => isNew(view, i));
  useEffect(() => {
    if (sort !== 'order') v.scrollToOffset(0);
    else if (first >= 0) v.scrollToIndex(Math.max(0, first - 2), { align: 'start' });
  }, [view.i, sort]); // open at what this request added
  useEffect(() => {
    if (at >= 0) v.scrollToIndex(at);
  }, [at]);
  useEffect(() => {
    keys.move = (by) => {
      if (items.length) look(items[Math.max(0, Math.min(items.length - 1, at >= 0 ? at + by : Math.max(0, first)))]);
    };
    return () => {
      keys.move = null;
    };
  });
  return (
    <div ref={box} role="listbox" aria-label="Items in the context" className="min-h-0 flex-1 overflow-y-auto">
      <div className="relative" style={{ height: v.getTotalSize() }}>
        {v.getVirtualItems().map((row) => {
          const i = items[row.index];
          const edit = i.edit && edits.get(keyOf(i));
          const gone = edit?.action === 'remove';
          const fresh = isNew(view, i) && view.kept > 0;
          return (
            <div
              key={row.key}
              role="option"
              aria-selected={row.index === at}
              onClick={() => look(i)}
              style={{ transform: `translateY(${row.start}px)` }}
              className={cn(
                GRID,
                'group absolute inset-x-0 top-0 h-8 cursor-pointer border-b border-slate-100',
                row.index === at ? 'bg-brand-soft' : 'hover:bg-canvas',
                fresh && 'shadow-[inset_2px_0_var(--success)]',
              )}
            >
              {i.edit ? (
                <Checkbox
                  tabIndex={-1}
                  aria-label={`Remove ${labelOf(i)}`}
                  checked={!!edit}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggle(i);
                  }}
                  className={cn(!edit && row.index !== at && 'opacity-0 group-hover:opacity-100')}
                />
              ) : (
                <span />
              )}
              <span className="num text-right text-muted-foreground">
                {i.msg < 0 || items[row.index - 1]?.msg === i.msg ? '' : i.msg + 1}
              </span>
              <span className={cn('flex items-center gap-2 font-medium', i.error && 'text-danger', gone && 'line-through opacity-50')}>
                <Dot part={i.part} />
                <span className="truncate">{labelOf(i)}</span>
              </span>
              <span className={cn('flex min-w-0 items-center gap-1.5 text-muted-foreground', gone && 'line-through opacity-60')}>
                {edit?.action === 'replace' && <Pencil className="size-3 shrink-0 text-brand" />}
                <span className="truncate">{i.kind === 'thinking' && i.preview === '(hidden reasoning)' ? 'Hidden' : brief(i)}</span>
              </span>
              <span>{i.tokens > 0 && <Meter value={i.tokens} max={most} className={`bg-${i.part + 1}`} />}</span>
              <span className="num text-right">{i.tokens ? n(i.tokens) : ''}</span>
              <span className="num text-right text-muted-foreground">{i.cost >= 0.01 ? usd(i.cost) : ''}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// What was removed so far. It is saved already; the only thing left to do is to use it.
function Saved() {
  const { data: d, edits, undone, saving, opened, only } = useS((s) => s);
  const [busy, setBusy] = useState(false);
  const { count, saved } = useMemo(() => savings(d, edits), [d, edits]);
  if (!edits.size && !undone && !saving) return null;
  const failed = saving && saving !== 'busy';
  if (opened && !failed && only?.name !== 'Changes') return null; // the work goes on elsewhere; the chip below leads back here
  const total = d.context.exact || d.context.items.reduce((a, i) => a + i.tokens, 0);
  return (
    <div
      role="status"
      className={cn(
        'flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2.5',
        failed ? 'bg-danger-soft' : edits.size ? 'bg-success-soft' : 'bg-canvas',
      )}
    >
      <div className="min-w-0 flex-1 basis-64">
        {failed ? (
          <b className="font-semibold text-danger">Your last change is not saved: {saving}</b>
        ) : edits.size ? (
          <b className="font-semibold">
            {many(count, 'change')}: {compact(total)} → {compact(total - saved)} tokens
          </b>
        ) : (
          <b className="font-semibold">Everything is back</b>
        )}
        {!failed && (
          <p className="text-xs leading-4 text-soft">
            {saving ? 'Saving…' : 'Saved.'}
            {edits.size > 0 &&
              (opened
                ? ` You continued from this version on ${when(opened)}.`
                : ' Continue to use the smaller version. The original stays as it is.')}
          </p>
        )}
      </div>
      {failed ? (
        <Button onClick={saveAgain}>Try again</Button>
      ) : edits.size ? (
        <span className="flex flex-wrap gap-1.5">
          <Button variant="ghost" onClick={showEdited}>
            Show them
          </Button>
          <Button variant="ghost" onClick={undoAll}>
            Put all back
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await continueTrimmed();
              setBusy(false);
            }}
          >
            {busy ? 'Opening…' : opened ? 'Open again' : 'Continue in Claude Code'}
          </Button>
        </span>
      ) : (
        undone && <Button onClick={redoAll}>Remove them again</Button>
      )}
    </div>
  );
}
export default function Composition() {
  const S = useS((s) => s);
  const { data: d, view, edits, focus, part, find, newOnly, only, sort, at } = S;
  const [ref, size] = useSize();
  const all = view?.context?.items;
  const names = d.partNames;
  const parts = useMemo(
    () =>
      all
        ? names
            .map((name, k) => ({ name, k, tokens: all.filter((i) => i.part === k).reduce((a, i) => a + i.tokens, 0) }))
            .filter((p) => p.tokens)
        : [],
    [all],
  );
  const groups = useMemo(
    () =>
      parts.map((p) => ({
        name: p.name,
        slot: p.k + 1,
        items: all
          .filter((i) => i.part === p.k)
          .map((i) => ({
            name: tileName(i),
            tokens: i.tokens,
            note: nameOf(i).slice(0, 140),
            item: i,
            extra: i.cost ? [usd(i.cost), 'Cost so far'] : null,
          })),
      })),
    [parts],
  );
  const items = useMemo(() => {
    let x = all || [];
    if (only) x = x.filter((i) => i.edit && only.keys.has(keyOf(i)));
    if (part != null) x = x.filter((i) => i.part === part);
    if (newOnly) x = x.filter((i) => isNew(view, i));
    if (find) {
      const f = find.toLowerCase();
      x = x.filter((i) => `${i.label} ${i.target} ${i.preview}`.toLowerCase().includes(f));
    }
    return sort === 'order' ? x : [...x].sort((a, b) => (sort === 'cost' ? (b.cost || 0) - (a.cost || 0) : b.tokens - a.tokens));
  }, [all, only, part, newOnly, find, sort]);
  const shown = useMemo(() => new Set(items), [items]);
  if (view?.error)
    return (
      <Empty>
        <p className="text-danger">
          Could not load request {n(at + 1)}: {view.error}.
        </p>
        <Button className="mx-auto" onClick={() => seek(at)}>
          Try again
        </Button>
      </Empty>
    );
  if (!all) return <Empty>Loading…</Empty>;
  const c = view.context;
  const added = all.filter((i) => isNew(view, i)).length;
  const able = only ? items.filter((i) => i.edit) : [];
  const off = able.length > 0 && able.every((i) => edits.has(keyOf(i)));
  const notes = [
    c.source !== 'request record' && 'This session has no request records, so the system prompt and tools are missing.',
    !c.calibrated && 'Sizes are rough estimates.',
    c.unresolved && `${many(c.unresolved, 'message')} could not be matched to its content.`,
    c.stale &&
      at === d.profile.points.length - 1 &&
      'The session was compacted after this request, so its next request will look different.',
  ].filter(Boolean);
  const chip = (on, go, kids, key) => (
    <button
      key={key}
      type="button"
      aria-pressed={on}
      onClick={go}
      className="inline-flex h-7 items-center gap-1.5 rounded-full border bg-background px-2.5 text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-brand/50 aria-pressed:border-brand/40 aria-pressed:bg-brand-soft aria-pressed:text-foreground transition-colors duration-150 pointer-coarse:h-11 [&_b]:font-semibold [&_b]:text-foreground"
    >
      {kids}
    </button>
  );
  return (
    <div className={cn('flex h-full flex-col transition-opacity', S.busy && view.i !== at && 'opacity-50')}>
      <Saved />
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-4 py-2">
        {parts.map((p) =>
          chip(
            part === p.k,
            () => set({ part: part === p.k ? null : p.k }),
            <>
              <Dot part={p.k} />
              {p.name}
              <b>{compact(p.tokens)}</b>
            </>,
            p.k,
          ),
        )}
        {added > 0 &&
          added < all.length &&
          chip(
            newOnly,
            () => set({ newOnly: !newOnly }),
            <>
              <span className="size-2 rounded-[3px] bg-success" />
              New<b>{n(added)}</b>
            </>,
          )}
        {S.opened &&
          edits.size > 0 &&
          only?.name !== 'Changes' &&
          chip(
            false,
            showEdited,
            <>
              Changes<b>{n(edits.size)}</b>
            </>,
            'changes',
          )}
        {only && (
          <>
            {chip(
              true,
              () => set({ only: null }),
              <>
                {only.name}
                <X className="size-3" />
              </>,
            )}
            {able.length > 0 && (
              <Button size="sm" variant={off ? 'outline' : 'primary'} onClick={() => toggleAll(able, off)}>
                {off ? 'Put all back' : `Remove all ${n(able.length)}`}
              </Button>
            )}
          </>
        )}
      </div>
      <Split
        id="map"
        label="Resize map and list"
        vertical
        size="44%"
        min={80}
        max="80%"
        rest={150}
        className="flex-1"
        first={
          <div ref={ref} className="mx-4 mt-2 h-[calc(100%-8px)] overflow-hidden">
            <Treemap
              width={size.w}
              height={size.h}
              groups={groups}
              label="Everything in this request, sized by tokens"
              onPick={look}
              mark={(i) => ({
                dim: !shown.has(i),
                cut: i.edit && edits.get(keyOf(i))?.action === 'remove',
                on: focus?.type === 'item' && same(i, focus.i),
              })}
            />
          </div>
        }
        second={
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-3 px-4 pb-2">
              <Input
                icon={Search}
                id="find"
                type="search"
                aria-label="Filter items"
                placeholder="Filter by file, command or text"
                value={find}
                onChange={(e) => set({ find: e.target.value })}
                className="flex-1"
              />
              <span className="shrink-0 text-xs text-muted-foreground">
                {items.length === all.length ? many(all.length, 'item') : `${n(items.length)} of ${many(all.length, 'item')}`}
              </span>
            </div>
            <div className={cn(GRID, 'border-y bg-muted py-1.5 text-xs text-muted-foreground')}>
              <span />
              <SortBy by="order" sort={sort} className="justify-self-end">
                #
              </SortBy>
              <span>Item</span>
              <span>Content</span>
              <span>Size</span>
              <SortBy by="size" sort={sort} className="justify-self-end">
                Tokens
              </SortBy>
              <SortBy by="cost" sort={sort} className="justify-self-end">
                Cost
              </SortBy>
            </div>
            {items.length ? <List items={items} view={view} edits={edits} focus={focus} sort={sort} /> : <Empty>Nothing matches.</Empty>}
            {notes.length > 0 && <p className="border-t px-4 py-1.5 text-xs text-muted-foreground">{notes.join(' ')}</p>}
          </div>
        }
      />
    </div>
  );
}
