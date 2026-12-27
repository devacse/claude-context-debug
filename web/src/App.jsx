import {
  Bot,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  GitCompare,
  Keyboard,
  Layers,
  LayoutDashboard,
  List,
  PanelLeft,
  Radio,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/cn.js';
import { CAUSES, compact, keyOf, many, n, pct, usd, when } from '@/lib/format.js';
import { onKey, SHORTCUTS } from '@/lib/keys.js';
import { currentProblem, placesOf } from '@/lib/problems.js';
import {
  baseOf,
  createCopy,
  get,
  go,
  nextMark,
  open,
  openFolder,
  openTraffic,
  refreshSessions,
  seek,
  set,
  show,
  stopLeftOn,
  toggleNav,
  TRAFFIC,
  useS,
} from '@/lib/store.js';
import { Badge, Button, Dot, Empty, Hint, Kbd, Popover, Tab, Tabs, TabsList, TooltipProvider } from '@/ui';
import { Meter, Timeline, useSize } from '@/ui/charts.jsx';
import { Split } from '@/ui/split.jsx';
import Compare from '@/views/Compare.jsx';
import Composition from '@/views/Composition.jsx';
import Everywhere from '@/views/Everywhere.jsx';
import Inspector from '@/views/Inspector.jsx';
import Problems from '@/views/Problems.jsx';
import Project from '@/views/Project.jsx';
import { Agents, Requests } from '@/views/Requests.jsx';
import Setup from '@/views/Setup.jsx';
import Sidebar, { Finder, Live } from '@/views/Sidebar.jsx';
import Traffic from '@/views/Traffic.jsx';

function useWide() {
  const [wide, setWide] = useState(() => matchMedia('(min-width:1024px)').matches);
  useEffect(() => {
    const m = matchMedia('(min-width:1024px)');
    const f = () => setWide(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return wide;
}
const VIEWS = {
  composition: ['Composition', LayoutDashboard, Composition],
  compare: ['Compare', GitCompare, Compare],
  problems: ['Problems', CircleAlert, Problems, (d) => d.problems.filter((p) => !p.normal).length],
  requests: ['Requests', List, Requests],
  setup: ['Setup', SlidersHorizontal, Setup],
  agents: ['Agents', Bot, Agents, (d) => d.subagents.length],
};
function Views({ rail }) {
  const d = useS((s) => s.data);
  const tab = useS((s) => (s.folder ? '' : s.tab)); // no view is active while a folder's page is open
  return (
    <Tabs value={tab} onValueChange={show} orientation={rail ? 'vertical' : 'horizontal'}>
      <TabsList aria-label="Views" className={rail ? 'flex-col' : 'overflow-x-auto p-1'}>
        {Object.entries(VIEWS)
          .filter(([k]) => k !== 'agents' || d?.subagents.length > 0)
          .map(([k, [name, icon, , count]]) => (
            <Tab key={k} value={k} icon={icon} rail={rail} disabled={!d} count={(d && count?.(d)) || null}>
              {name}
            </Tab>
          ))}
      </TabsList>
    </Tabs>
  );
}
const Rail = () => (
  <div className="panel flex h-full w-[92px] shrink-0 flex-col items-center gap-3 p-1.5 max-lg:hidden">
    <span title="Context debugger" className="mt-1.5 grid size-9 place-items-center rounded-lg bg-brand text-white">
      <Layers className="size-5" />
    </span>
    <div className="w-full">
      <Views rail />
    </div>
    <div className="mt-auto">
      <Popover
        className="w-80"
        align="start"
        trigger={
          <Button variant="ghost" size="icon" aria-label="Keyboard shortcuts" className="size-9">
            <Keyboard className="!size-5" />
          </Button>
        }
      >
        <h3 className="mb-2 font-semibold">Keyboard shortcuts</h3>
        {SHORTCUTS.map(([k, t]) => (
          <div key={k} className="flex items-center justify-between py-1">
            <span className="text-soft">{t}</span>
            <Kbd>{k}</Kbd>
          </div>
        ))}
      </Popover>
    </div>
  </div>
);
function Header() {
  const { data: d, sessions, id, info, folder, page } = useS((s) => s);
  const s = sessions.find((x) => x.id === id?.split('/')[0]);
  const listed = info?.projects?.find((p) => p.id === folder);
  const here = d?.folder || s?.folder;
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 max-lg:px-1">
      <Hint text="Show or hide conversations (B)">
        <Button variant="ghost" size="icon" aria-label="Show or hide conversations" onClick={toggleNav} className="max-lg:hidden">
          <PanelLeft className="!size-4" />
        </Button>
      </Hint>
      {folder === TRAFFIC ? (
        <div className="min-w-0">
          <h1 className="truncate text-base leading-5 font-semibold">Live capture</h1>
          <p className="truncate text-xs leading-4 text-muted-foreground">Every request to Claude and its response, in full</p>
        </div>
      ) : folder === '*' ? (
        <div className="min-w-0">
          <h1 className="truncate text-base leading-5 font-semibold">All folders</h1>
          <p className="truncate text-xs leading-4 text-muted-foreground">
            What you installed for every folder, and where it is really used
          </p>
        </div>
      ) : folder ? (
        <div className="min-w-0">
          <h1 className="truncate text-base leading-5 font-semibold">{page?.name || listed?.name || 'Folder'}</h1>
          <p className="truncate text-xs leading-4 text-muted-foreground">
            {page?.path || listed?.path || 'Everything Claude Code did in this folder'}
          </p>
        </div>
      ) : (
        <div className="min-w-0">
          <h1 className="truncate text-base leading-5 font-semibold">{d?.title || s?.title || id || 'Context debugger'}</h1>
          <p className="flex gap-2 truncate text-xs leading-4 text-muted-foreground">
            {s?.live && <Live />}
            {here ? (
              <Hint text="Open this folder’s page: what it cost and what loads there">
                <button
                  type="button"
                  onClick={() => openFolder(here)}
                  className="truncate rounded-sm underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-brand"
                >
                  {d?.meta?.cwd || s?.path}
                </button>
              </Hint>
            ) : (
              <span className="truncate">{d?.meta?.cwd || s?.path}</span>
            )}
          </p>
        </div>
      )}
      {info?.demo && <Badge tone="brand">Demo data</Badge>}
      <Button className="ml-auto" aria-label={info?.capturing ? 'Capturing traffic' : 'Live capture'} onClick={openTraffic}>
        {info?.capturing ? <span className="size-2 animate-pulse rounded-full bg-danger motion-reduce:animate-none" /> : <Radio />}
        <span className="max-lg:hidden">{info?.capturing ? 'Capturing' : 'Live capture'}</span>
      </Button>
      <Button aria-label="Open conversation" onClick={() => set({ finder: true })}>
        <Search />
        <span className="max-lg:hidden">Open conversation</span>
        <Kbd className="max-lg:hidden">Ctrl K</Kbd>
      </Button>
    </header>
  );
}
// Capture that outlived the last run. A demo never changes real files, so there it only says what to do.
function LeftOn() {
  const { info } = useS((s) => s);
  const [kept, setKept] = useState(false);
  if (!info?.leftOn || kept) return null;
  return (
    <div role="alert" className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-warning-soft px-4 py-2.5 text-warning">
      <TriangleAlert className="size-4 shrink-0" />
      <p className="min-w-0 flex-1 basis-72">
        <b className="font-semibold">Live capture was left on.</b> Claude Code is still saving your {info.demo && 'real '}conversations in
        full.
        {info.demo && ' To stop it, close this demo, run the tool without --demo and press Stop.'}
      </p>
      {!info.demo && <Button onClick={stopLeftOn}>Stop capture</Button>}
      <Button variant="ghost" onClick={() => setKept(true)}>
        {info.demo ? 'Dismiss' : 'Keep it on'}
      </Button>
    </div>
  );
}
const PartBar = ({ parts }) => {
  const sum = parts.reduce((a, [v]) => a + v, 0) || 1;
  return (
    <span className="flex h-1.5 gap-px overflow-hidden rounded-full">
      {parts.map(([v, cls], k) => v > 0 && <span key={k} className={cls} style={{ width: `${(v / sum) * 100}%` }} />)}
    </span>
  );
};
const Ticks = ({ at, of, cls }) => (
  <span className="relative block h-1.5 rounded-full bg-slate-200">
    {at.map((i) => (
      <span
        key={i}
        className={cn('absolute -top-0.5 h-2.5 w-[3px] rounded-full', cls)}
        style={{ left: `${(i / Math.max(1, of - 1)) * 98.5}%` }}
      />
    ))}
  </span>
);
// Each card answers one question and opens the view that explains it.
function Stats() {
  const d = useS((s) => s.data);
  const { points, events, cost, priced } = d.profile;
  const lost = events.filter((e) => e.cause !== 'compaction');
  const cut = events.filter((e) => e.cause === 'compaction');
  const total = points.reduce((a, p) => a + p.total, 0);
  const hit = total ? points.reduce((a, p) => a + p.read, 0) / total : null;
  const share = d.startup && d.context.exact ? d.startup.total / d.context.exact : null;
  const worst = (list) => () => {
    const e = [...list].sort((a, b) => b.cost - a.cost)[0];
    seek(e.i);
    show('compare');
  };
  const list = [
    [
      'Context now',
      d.context.exact ? compact(d.context.exact) : '–',
      `${n(d.context.messages)} messages`,
      'Tokens in the last request. Exact.',
      <PartBar parts={(points.at(-1)?.parts || []).map((v, k) => [v, `bg-${k + 1}`])} />,
      () => {
        show('composition');
        seek(points.length - 1);
      },
    ],
    [
      'Startup',
      d.startup ? compact(d.startup.total) : '–',
      share == null ? '' : `${pct(share)} of now`,
      'Tokens in the first request, before any work. Exact.',
      <Meter value={Math.min(1, share || 0)} max={1} className="bg-1" />,
      () => show('setup'),
    ],
    [
      'Cost',
      priced ? usd(cost.total) : '–',
      many(points.length, 'request'),
      'At API list prices, main conversation only. On a subscription, read it as relative weight. Red is the part spent on rebuilding lost cache.',
      <PartBar
        parts={[
          [cost.reread, 'bg-slate-400'],
          [cost.fresh, 'bg-slate-300'],
          [cost.output, 'bg-slate-600'],
          [cost.rebuild, 'bg-danger'],
        ]}
      />,
      () => show('problems'),
    ],
    [
      'Read from cache',
      hit == null ? '–' : pct(hit),
      'of tokens sent',
      'Cached tokens cost far less than new ones.',
      <Meter value={hit || 0} max={1} className="bg-success" />,
      () => show('requests'),
    ],
    [
      'Cache losses',
      n(lost.length),
      lost.length ? `cost ${usd(lost.reduce((a, e) => a + e.cost, 0))}` : 'none',
      'Times most of the cache could not be reused, not counting compactions. Click to open the costliest.',
      <Ticks at={lost.map((e) => e.i)} of={points.length} cls="bg-danger" />,
      lost.length ? worst(lost) : null,
      lost.length > 0,
    ],
    [
      'Compactions',
      n(cut.length),
      cut.length ? '' : 'none',
      'Times the conversation was replaced by a summary. Click to open the costliest.',
      <Ticks at={cut.map((e) => e.i)} of={points.length} cls="bg-slate-600" />,
      cut.length ? worst(cut) : null,
    ],
  ];
  return (
    <div className="grid shrink-0 grid-cols-6 gap-2 max-lg:grid-cols-2">
      {list.map(([k, v, note, tip, viz, go, bad]) => (
        <Hint key={k} text={tip}>
          <button
            type="button"
            aria-disabled={!go}
            onClick={() => go?.()}
            className={cn(
              'panel px-3 pt-2 pb-2.5 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-brand',
              go ? 'hover:border-brand/60' : 'cursor-default',
            )}
          >
            <span className="block text-xs leading-4 text-muted-foreground">{k}</span>
            <span className="mb-1.5 flex items-baseline gap-2">
              <span className={cn('num !text-xl leading-7 font-semibold', bad && 'text-danger')}>{v}</span>
              <span className="truncate text-xs text-muted-foreground">{note}</span>
            </span>
            {viz}
          </button>
        </Hint>
      ))}
    </div>
  );
}
function Track() {
  const { data: d, at, tab, base, problem } = useS((s) => s);
  const { points, events } = d.profile;
  // On the Problems page only the part that the chosen problem is about stays bright.
  const spot = useMemo(() => {
    const p = tab === 'problems' && currentProblem(d, problem);
    if (!p) return null;
    const places = placesOf(d, p);
    return p.id === 'startup' ? { layer: 0 } : places.length ? { places } : null;
  }, [d, tab, problem]);
  const [ref, size] = useSize();
  const marks = useMemo(() => events.map((e) => ({ ...e, title: CAUSES[e.cause] })), [events]);
  const used = useMemo(() => new Set(points.flatMap((p) => (p.parts || []).flatMap((v, k) => (v ? [k] : [])))), [points]);
  if (!points.length) return null;
  const nav = (label, Icon, go, off) => (
    <Hint text={label}>
      <Button variant="ghost" size="icon" aria-label={label} disabled={off} onClick={go}>
        <Icon />
      </Button>
    </Hint>
  );
  const here = marks.find((e) => e.i === at);
  return (
    <section aria-label="Timeline" className="panel flex h-full flex-col px-3 pt-1.5 pb-1">
      <div className="flex min-h-8 shrink-0 items-center gap-x-3 max-lg:flex-wrap">
        <h2 className="text-sm font-semibold">
          Request <span className="num">{n(at + 1)}</span>{' '}
          <span className="text-xs font-normal text-muted-foreground">
            of {n(points.length)} · {when(points[at].time)}
          </span>
        </h2>
        {here && <Badge tone={here.cause === 'compaction' ? 'muted' : 'danger'}>{here.title}</Badge>}
        <span className="ml-auto flex gap-3 text-xs text-muted-foreground max-xl:hidden">
          {d.partNames.map(
            (name, k) =>
              used.has(k) && (
                <span key={name} className="flex items-center gap-1.5">
                  <Dot part={k} />
                  {name}
                </span>
              ),
          )}
        </span>
        <span className="flex max-xl:ml-auto">
          {nav('Previous cache loss or compaction ([)', SkipBack, () => nextMark(-1), !events.some((e) => e.i < at))}
          {nav('Previous request (←)', ChevronLeft, () => seek(at - 1), !at)}
          {nav('Next request (→)', ChevronRight, () => seek(at + 1), at >= points.length - 1)}
          {nav('Next cache loss or compaction (])', SkipForward, () => nextMark(1), !events.some((e) => e.i > at))}
        </span>
      </div>
      <div ref={ref} className={cn('min-h-0 flex-1 overflow-hidden', points.length < 2 && 'hidden')}>
        <Timeline
          width={size.w}
          height={size.h}
          points={points}
          names={d.partNames}
          events={marks}
          at={at}
          base={tab === 'compare' ? baseOf({ base, at }) : null}
          spot={spot}
          onPick={seek}
        />
      </div>
    </section>
  );
}
function EditBar() {
  const { edits, data: d, error } = useS((s) => s);
  const [busy, setBusy] = useState(false);
  const list = [...edits.values()];
  if (!list.length && !error) return null;
  const items = d?.context.items || [];
  const saved = list.reduce((a, e) => a + Math.max(0, e.tokens - Math.round((e.text?.length || 25) / 2.5)), 0);
  const first = items.findIndex((i) => i.edit && edits.has(keyOf(i)));
  const after = items.slice(Math.max(0, first)).reduce((a, i) => a + i.tokens, 0) - saved;
  const ratio = d?.findings.readRatio;
  return (
    <div
      role="status"
      className="rise fixed bottom-5 left-1/2 z-30 flex max-w-[94vw] -translate-x-1/2 items-center gap-4 rounded-xl border bg-background py-2 pr-2 pl-4 shadow-xl max-lg:flex-wrap"
    >
      <div>
        {list.length > 0 && (
          <>
            <b className="font-semibold">
              {many(list.length, 'change')}, about {n(saved)} tokens saved
            </b>
            {saved > 0 && !error && (
              <p className="text-xs leading-4 text-muted-foreground">
                Pays back after {many(Math.ceil((after * (2 - ratio)) / (saved * ratio)), 'request')} while the cache is warm, or right away
                after a long break
              </p>
            )}
          </>
        )}
        {error && <p className="text-danger">{error}</p>}
      </div>
      {list.length > 0 ? (
        <span className="ml-auto flex gap-1.5">
          <Button variant="ghost" onClick={() => set({ edits: new Map(), error: null })}>
            Discard
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await createCopy();
              setBusy(false);
            }}
          >
            Create edited copy
          </Button>
        </span>
      ) : (
        <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => set({ error: null })}>
          <X />
        </Button>
      )}
    </div>
  );
}
function Work() {
  const d = useS((s) => s.data);
  const tab = useS((s) => s.tab);
  const wide = useWide();
  const editing = useS((s) => s.edits.size > 0);
  const [name, , View] = VIEWS[tab] || VIEWS.composition;
  const framed = ['composition', 'requests', 'agents'].includes(tab);
  const main = (
    <div className={cn('flex h-full min-w-0 flex-col', framed && 'panel')} key={`${d.id}${tab}`}>
      {['requests', 'agents'].includes(tab) && (
        <h2 className="flex h-11 shrink-0 items-center border-b px-4 text-sm font-semibold max-lg:hidden">{name}</h2>
      )}
      <div className={cn('min-h-0 flex-1', editing && 'pb-20')}>
        <View />
      </div>
    </div>
  );
  if (!wide)
    return (
      <>
        <div className="panel shrink-0">
          <Views />
        </div>
        <div className="h-[85vh] shrink-0">{main}</div>
        <div className="h-[80vh] shrink-0">
          <Inspector />
        </div>
      </>
    );
  return (
    <Split
      id="details"
      label="Resize details"
      sized="second"
      size="32%"
      min={260}
      max="65%"
      rest={380}
      className="h-full"
      first={main}
      second={<Inspector />}
    />
  );
}
export default function App() {
  const ready = useS((s) => !!s.data);
  const info = useS((s) => s.info);
  const failed = useS((s) => s.loadError);
  const id = useS((s) => s.id);
  const folder = useS((s) => s.folder);
  const nav = useS((s) => s.nav);
  const wide = useWide();
  const single = useS((s) => (s.data?.profile.points.length || 0) < 2);
  useEffect(() => {
    const onAddress = () => go(location.hash);
    addEventListener('keydown', onKey);
    addEventListener('popstate', onAddress);
    refreshSessions()
      .then(() => {
        go(location.hash.slice(1) || get().sessions[0]?.id || '');
      })
      .catch((e) => set({ loadError: e.message }));
    const t = setInterval(() => refreshSessions().catch(() => {}), 5000);
    return () => {
      removeEventListener('keydown', onKey);
      removeEventListener('popstate', onAddress);
      clearInterval(t);
    };
  }, []);
  const main = (
    <main className="flex h-full min-w-0 flex-1 flex-col gap-2 max-lg:h-auto">
      <Header />
      <LeftOn />
      {folder === TRAFFIC ? (
        <Traffic />
      ) : folder === '*' ? (
        <Everywhere />
      ) : folder ? (
        <Project />
      ) : ready ? (
        <>
          <Stats />
          {!wide ? (
            <>
              <div className="h-[190px] shrink-0">
                <Track />
              </div>
              <Work />
            </>
          ) : single ? (
            <>
              <div className="shrink-0">
                <Track />
              </div>
              <Work />
            </>
          ) : (
            <Split
              id="timeline"
              label="Resize timeline"
              vertical
              size={192}
              min={130}
              max="60%"
              rest={220}
              className="flex-1"
              first={<Track />}
              second={<Work />}
            />
          )}
        </>
      ) : (
        <Empty>
          {failed ? (
            <>
              <TriangleAlert className="mx-auto size-5 text-danger" />
              <p className="text-danger">Could not read this conversation: {failed}</p>
            </>
          ) : info && !id ? (
            <>
              <p>No Claude Code sessions found in {info.root}.</p>
              <p>Start one with Claude Code, or run this tool with --demo to look around.</p>
            </>
          ) : (
            'Reading conversation…'
          )}
        </Empty>
      )}
    </main>
  );
  return (
    <TooltipProvider delayDuration={350}>
      <div className="flex h-full gap-2 p-2 max-lg:h-auto max-lg:min-h-full">
        <Rail />
        {wide ? (
          <Split
            id="conversations"
            label="Resize conversations"
            size={240}
            min={170}
            max={520}
            rest={620}
            className="h-full flex-1"
            first={nav && <Sidebar />}
            second={main}
          />
        ) : (
          main
        )}
      </div>
      <Finder />
      <EditBar />
    </TooltipProvider>
  );
}
