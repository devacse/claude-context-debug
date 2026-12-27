import { Radio, Square, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn.js';
import { compact, many, n, pct, slash, when } from '@/lib/format.js';
import { api, open, runCapture, useS } from '@/lib/store.js';
import { Button, Code, Empty, Input, Segment } from '@/ui';
import { Split } from '@/ui/split.jsx';
import { Facts, Head, Reply, Text } from '@/views/Inspector.jsx';

const size = (b) => (b >= 1e9 ? `${+(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.ceil(b / 1e3)} KB`);
const time = (t) => new Date(t).toLocaleTimeString([], { timeStyle: 'medium' });
const cached = (u) => (u?.total ? pct(u.read / u.total) : '–');
const GRID =
  'grid w-full grid-cols-[88px_minmax(0,1fr)_110px_72px_64px_64px] items-center gap-3 px-4 text-left max-lg:grid-cols-[76px_minmax(0,1fr)_64px]';

// What capture is doing, with the one button that starts or stops it.
function Control({ t }) {
  const [sure, setSure] = useState(false);
  const act = (action) => {
    setSure(false);
    runCapture(action);
  };
  return (
    <section className="panel shrink-0 p-4 break-words">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-80">
          <h2 className="font-semibold">
            {t.on ? 'Saving every request and response' : 'See exactly what Claude Code sends and receives'}
          </h2>
          <p className="mt-1 text-soft">
            {t.on
              ? `Every Claude Code conversation you run on this computer is saved in full${t.since ? ` since ${when(t.since)}` : ''}, also ones that were already running. It goes on until you press Stop or close the tool with Ctrl+C. Closing this page does not end it.`
              : 'Capture saves the complete body of every request and its response, from all your Claude Code conversations, running ones too. Nothing needs a restart. Requests sent before you start are not included.'}
          </p>
        </div>
        <div className="flex gap-2">
          {t.count > 0 && (
            <Button variant="ghost" disabled={t.busy} onClick={() => (sure ? act('clear') : setSure(true))} onBlur={() => setSure(false)}>
              <Trash2 />
              {sure ? `Delete ${many(t.count, 'request')}?` : 'Delete saved'}
            </Button>
          )}
          <Button variant={t.on ? 'outline' : 'primary'} disabled={t.busy} onClick={() => act(t.on ? 'stop' : 'start')}>
            {t.on ? <Square /> : <Radio />}
            {t.on ? 'Stop' : 'Start capture'}
          </Button>
        </div>
      </div>
      {!t.on && (
        <div className="mt-3 space-y-2">
          <p className="text-soft">Start adds this line to {slash(t.settings)}, and Stop takes it out again:</p>
          <Code>{t.line}</Code>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        {t.count > 0 && `${many(t.count, 'request')}, ${size(t.bytes)} in ${slash(t.dir)}. `}
        The files hold your whole conversations and stay on this computer until you delete them. Capture stops by itself at {size(t.limit)},
        as long as this tool is running. HTTP headers and Claude’s hidden reasoning are not saved.
      </p>
      {t.full && <p className="mt-2 text-warning">Capture stopped because the saved files reached {size(t.limit)}.</p>}
      {t.error && <p className="mt-2 text-danger">{t.error}</p>}
    </section>
  );
}

// One captured request: what came back, and both bodies exactly as saved.
function Detail({ e, title }) {
  const [got, setGot] = useState({});
  const [mode, setMode] = useState('reply');
  useEffect(() => {
    let on = true;
    api('/api/captured', { request: e.id }).then(
      (body) => on && setGot({ id: e.id, body }),
      (x) => on && setGot({ id: e.id, error: x.message }),
    );
    return () => {
      on = false;
    };
  }, [e.id]);
  const body = got.id === e.id ? got.body : null;
  return (
    <aside aria-label="Captured request" className="panel flex h-full min-w-0 flex-col">
      <Head>
        <h2 className="truncate font-semibold">{title || 'Request'}</h2>
        {title && (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => open(e.session)}>
            Open conversation
          </Button>
        )}
      </Head>
      <div className="shrink-0 space-y-3 p-4">
        <Facts
          rows={[
            ['Context', n(e.usage?.total)],
            ['From cache', cached(e.usage)],
            ['Output', n(e.usage?.output)],
            ['Messages', n(body?.request.messages?.length)],
            ['Tools', n(body?.request.tools?.length ?? (body ? 0 : null))],
            ['Ended with', (e.stop || '–').replace('_', ' ')],
          ]}
        />
        <Segment
          value={mode}
          onChange={setMode}
          options={[
            ['reply', 'Response'],
            ['request', 'Request JSON'],
            ['response', 'Response JSON'],
          ]}
        />
      </div>
      <Text mono={mode !== 'reply'} key={`${e.id}${mode}`}>
        {got.id === e.id && got.error ? (
          <span className="text-danger">Could not load this request: {got.error}</span>
        ) : !body ? (
          ''
        ) : mode === 'reply' ? (
          <Reply content={body.response.content} />
        ) : (
          JSON.stringify(body[mode], null, 2)
        )}
      </Text>
    </aside>
  );
}

export default function Traffic() {
  const t = useS((s) => s.page);
  const sessions = useS((s) => s.sessions);
  const [picked, setPicked] = useState(null);
  const [find, setFind] = useState('');
  if (!t) return <Empty>Loading…</Empty>;
  if (!t.list)
    return (
      <Empty>
        <TriangleAlert className="mx-auto size-5 text-danger" />
        <p className="text-danger">{t.error}</p>
      </Empty>
    );
  const titles = new Map(sessions.map((s) => [s.id, s.title || s.id.slice(0, 8)]));
  const nameOf = (e) => titles.get(e.session) || 'Unlisted conversation';
  const rows = t.list.filter((e) => `${nameOf(e)} ${e.source} ${e.model}`.toLowerCase().includes(find.toLowerCase()));
  const chosen = t.list.find((e) => e.id === picked);
  const table = (
    <section aria-label="Captured requests" className="panel flex h-full min-w-0 flex-col">
      <div className="flex items-center gap-3 border-b p-2.5">
        <Input
          type="search"
          aria-label="Filter captured requests"
          placeholder="Filter by conversation, source or model"
          value={find}
          onChange={(x) => setFind(x.target.value)}
          className="flex-1"
        />
        <span className="shrink-0 text-xs text-muted-foreground">
          {t.count > t.list.length ? `Newest ${n(t.list.length)} of ${n(t.count)}` : many(rows.length, 'request')}
        </span>
      </div>
      <div className={cn(GRID, 'border-b bg-canvas py-1.5 text-xs font-medium text-muted-foreground')}>
        <span>Time</span>
        <span>Conversation</span>
        <span className="max-lg:hidden">Model</span>
        <span className="text-right">Context</span>
        <span className="text-right max-lg:hidden">Cached</span>
        <span className="text-right max-lg:hidden">Output</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.map((e) => (
          <button
            key={e.id}
            type="button"
            aria-current={e.id === picked}
            onClick={() => setPicked(e.id)}
            className={cn(
              GRID,
              'border-b border-slate-100 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset',
              e.id === picked ? 'bg-brand-soft shadow-[inset_3px_0_var(--brand)]' : 'hover:bg-canvas',
            )}
          >
            <span className="num text-xs text-muted-foreground">{time(e.time)}</span>
            <span className="min-w-0">
              <span className="block truncate font-medium">{nameOf(e)}</span>
              <span className="block truncate text-xs leading-4 text-muted-foreground">{e.source}</span>
            </span>
            <span className="truncate text-xs max-lg:hidden">{(e.model || '–').replace('claude-', '')}</span>
            <span className="num text-right">{e.usage ? compact(e.usage.total) : '–'}</span>
            <span className="num text-right max-lg:hidden">{cached(e.usage)}</span>
            <span className="num text-right max-lg:hidden">{e.usage ? compact(e.usage.output) : '–'}</span>
          </button>
        ))}
        {!rows.length && (
          <p className="p-8 text-center text-muted-foreground">
            {find
              ? 'Nothing matches.'
              : t.on
                ? 'Waiting for the next request. Send a message in any Claude Code conversation.'
                : 'Nothing captured yet.'}
          </p>
        )}
      </div>
    </section>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <Control t={t} />
      {(t.on || t.count > 0) && (
        <Split
          id="traffic"
          label="Resize request details"
          sized="second"
          size="42%"
          min={280}
          max="70%"
          rest={320}
          className="flex-1 max-lg:min-h-[70vh]"
          first={table}
          second={chosen && <Detail e={chosen} title={titles.get(chosen.session)} />}
        />
      )}
    </div>
  );
}
