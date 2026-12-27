import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn.js';
import { because, many, n, noFix, SOURCES, usd } from '@/lib/format.js';
import { api } from '@/lib/store.js';
import { Accordion, Badge, Checkbox, Fold, Hint } from '@/ui';

const GROUPS = [
  ['plugin', 'Plugins'],
  ['server', 'MCP servers'],
  ['skill', 'Skills'],
  ['agent', 'Agents'],
  ['tool', 'Tools'],
  ['cap', 'Skill descriptions'],
];
const RANK = { dead: 0, elsewhere: 0, unused: 0, cap: 0, thin: 1, here: 2, core: 3 };
const TONE = { dead: 'warning', elsewhere: 'warning', unused: 'warning', thin: 'muted', here: 'success', core: 'muted', cap: 'muted' };
const WORD = {
  dead: 'No tools',
  elsewhere: 'For other folders',
  unused: 'Never used',
  thin: 'Too little history',
  here: 'Used here',
  core: 'Needed',
  cap: 'Your call',
};

// What the cap does to each description: the part that stays, then the part that goes.
function Shortened({ session }) {
  const [got, setGot] = useState(null);
  useEffect(() => {
    let on = true;
    api('/api/skills', { id: session }).then(
      (r) => on && setGot(r),
      (e) => on && setGot({ error: e.message }),
    );
    return () => {
      on = false;
    };
  }, [session]);
  if (!got) return <p className="px-4 text-muted-foreground">Reading the descriptions…</p>;
  if (got.error) return <p className="px-4 text-danger">Could not read the descriptions: {got.error}</p>;
  return (
    <div className="max-h-96 divide-y overflow-y-auto border-t">
      {got.skills.map((s) => (
        <div key={s.name} className="px-4 py-2">
          <div className="font-medium">
            {s.name} <span className="font-normal text-muted-foreground">{n(s.before.length)} characters now</span>
          </div>
          <p className="text-xs leading-5 text-soft">
            {s.after.slice(0, -1)}
            <span className="bg-danger-soft text-danger line-through decoration-danger/40">{s.before.slice(s.after.length - 1)}</span>
          </p>
        </div>
      ))}
    </div>
  );
}

// One item: a box to switch it off (or the reason there is none), what it is, why it is judged that way, and its size.
function Row({ i, kind, ticked, covered, onFlip, cost }) {
  const why = noFix(i);
  const box = i.fix ? (
    <Checkbox className="mt-0.5" aria-label={`Switch off ${i.label || i.name}`} checked={ticked} onCheckedChange={(v) => onFlip(!!v)} />
  ) : (
    <Hint text={why}>
      <span
        tabIndex={0}
        aria-label={why}
        className={cn(
          'mt-0.5 grid size-4 place-items-center rounded border border-dashed border-input text-[10px] text-muted-foreground',
          covered && 'border-solid bg-slate-200',
        )}
      >
        {covered ? '✓' : ''}
      </span>
    </Hint>
  );
  const origin = i.plugin && kind !== 'plugin' ? `Plugin ${i.plugin}` : SOURCES[i.source?.type];
  const facts = [because(i), i.parts && `Holds ${many(i.parts.length, 'item')}`, i.tools && many(i.tools, 'tool')]
    .filter(Boolean)
    .join('. ');
  return (
    <label
      className={cn(
        'grid grid-cols-[16px_minmax(0,1fr)_auto] items-start gap-x-3 border-b border-slate-100 px-4 py-1.5 last:border-b-0',
        i.fix && 'cursor-pointer hover:bg-canvas',
        i.verdict === 'core' && 'text-muted-foreground',
      )}
    >
      {box}
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2">
          <span className="font-medium break-all">{i.label || i.name}</span>
          <Badge tone={i.off ? 'muted' : TONE[i.verdict]}>{i.off ? 'Switched off' : WORD[i.verdict]}</Badge>
          {origin && <span className="text-xs text-muted-foreground">{origin}</span>}
        </span>
        <span className="block text-xs leading-4 text-muted-foreground">{facts}</span>
      </span>
      <span className="text-right">
        <span className="num block font-medium">{i.pending ? '–' : n(i.tokens)}</span>
        {cost && <span className="num block text-xs leading-4 text-muted-foreground">{i.cost >= 0.005 ? usd(i.cost) : ''}</span>}
      </span>
    </label>
  );
}

// Everything that loads at startup, by kind. Each group opens to the exact items: where each comes from, where it was used,
// what it weighs, and a box to switch it off. "session" is the conversation the sizes were read from.
export default function Items({ items, session, chosen, onChange, cost }) {
  const covered = new Set(items.filter((i) => chosen.has(i.id)).flatMap((i) => i.parts || []));
  const flip = (ids, on) => {
    const next = new Set(chosen);
    for (const id of ids)
      if (on) next.add(id);
      else next.delete(id);
    onChange(next);
  };
  const group = ([kind, title]) => {
    const rows = items.filter((i) => i.kind === kind).sort((a, b) => RANK[a.verdict] - RANK[b.verdict] || b.tokens - a.tokens);
    if (!rows.length) return null;
    const idle = rows.filter((i) => i.suggest);
    // The box in front of a group ticks what the evidence calls unneeded, never what is used here.
    const able = rows.filter((i) => i.fix && (i.suggest || chosen.has(i.id) || kind === 'cap'));
    const on = able.filter((i) => chosen.has(i.id)).length;
    const state = on && on === able.length ? true : on ? 'indeterminate' : false;
    const box = (
      <span className="py-2.5 pr-3 pl-4">
        <Checkbox
          aria-label={`Switch off all ${title.toLowerCase()} that are not used here`}
          disabled={!able.length}
          checked={state}
          onCheckedChange={() =>
            flip(
              able.map((i) => i.id),
              on < able.length,
            )
          }
        />
      </span>
    );
    const summary =
      kind === 'cap'
        ? `${n(rows[0].count)} are longer than ${n(rows[0].limit)} characters`
        : `${n(rows.length)} load${idle.length ? `, ${n(idle.length)} not used here` : ''}`;
    const head = (
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <span className="font-medium">{title}</span>
        <span className="truncate text-muted-foreground">{summary}</span>
        <span className="num ml-auto shrink-0 font-medium">{n((kind === 'cap' ? rows : idle).reduce((a, i) => a + i.tokens, 0))}</span>
      </span>
    );
    return (
      <Fold key={kind} value={kind} before={box} className="pr-4" head={head}>
        {kind === 'cap' ? (
          <>
            <p className="px-4 pb-2 text-soft">
              Claude picks a skill by its description. Each one would be cut as shown below. Nothing is removed from the skills themselves.
            </p>
            <Shortened session={session} />
          </>
        ) : (
          <div className="max-h-[420px] overflow-y-auto border-t">
            {rows.map((i) => (
              <Row
                key={i.id}
                i={i}
                kind={kind}
                cost={cost}
                ticked={chosen.has(i.id)}
                covered={covered.has(i.id) || i.off}
                onFlip={(v) => flip([i.id], v)}
              />
            ))}
          </div>
        )}
      </Fold>
    );
  };
  return <Accordion type="multiple">{GROUPS.map(group)}</Accordion>;
}
// What is ticked before the user touches anything: everything the evidence calls unneeded and a setting can switch off.
export const suggested = (items) => new Set(items.filter((i) => i.suggest && i.fix).map((i) => i.id));
