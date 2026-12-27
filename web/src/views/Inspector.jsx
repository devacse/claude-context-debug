import { GitCompare, Pencil, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn.js';
import { CAUSES, keyOf, labelOf, many, n, pct, slash, toolName, usd, verdict, when } from '@/lib/format.js';
import { currentProblem } from '@/lib/problems.js';
import { savings } from '@/lib/trim.js';
import { api, editable, set, setOpened, show, stage, toggle, useS } from '@/lib/store.js';
import { Badge, Button, Card, Code, Diff, Dot, Kbd, Segment } from '@/ui';
import { AgentDetail, currentAgent } from '@/views/Agents.jsx';
import { ProblemDetail } from '@/views/Problems.jsx';

export const Head = ({ children }) => <header className="flex h-11 shrink-0 items-center gap-2 border-b px-4 text-sm">{children}</header>;
export const Facts = ({ rows }) => (
  <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border bg-border">
    {rows
      .filter(([, v]) => v != null)
      .map(([k, v, wide]) => (
        <div key={k} className={cn('min-w-0 bg-background px-2.5 py-1.5 last:col-end-4', wide && 'col-span-3')}>
          <dt className="text-xs leading-4 text-muted-foreground">{k}</dt>
          <dd
            title={typeof v === 'string' && !wide ? v : undefined}
            className={wide ? 'font-mono text-xs leading-5 break-words' : 'num truncate font-medium'}
          >
            {v}
          </dd>
        </div>
      ))}
  </dl>
);
export const Text = ({ mono, className, ...p }) => (
  <div
    tabIndex={0}
    data-scroll
    className={cn(
      'min-h-0 flex-1 overflow-y-auto border-t px-4 py-3 break-words whitespace-pre-wrap outline-none',
      mono && 'font-mono text-xs leading-5',
      className,
    )}
    {...p}
  />
);

const Tool = ({ b }) => (
  <Card className="my-2 overflow-hidden whitespace-normal shadow-none">
    <h4 className="border-b bg-canvas px-3 py-1.5 font-semibold">{toolName(b.name)}</h4>
    <dl className="space-y-2 p-3">
      {Object.entries(b.input || {}).map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs leading-4 text-muted-foreground">{k.replaceAll('_', ' ')}</dt>
          <dd className="font-mono text-xs leading-5 break-words whitespace-pre-wrap">
            {typeof v === 'string' ? v : JSON.stringify(v, null, 2)}
          </dd>
        </div>
      ))}
    </dl>
  </Card>
);
export function Reply({ content }) {
  const list = (content || []).filter((b) => b.type !== 'thinking' || b.thinking);
  if (!list.length) return <span className="text-muted-foreground">No response was recorded.</span>;
  return list.map((b, i) =>
    b.type === 'text' ? (
      <div key={i}>{b.text}</div>
    ) : b.type === 'tool_use' ? (
      <Tool key={i} b={b} />
    ) : b.type === 'thinking' ? (
      <div key={i} className="text-muted-foreground">
        {b.thinking}
      </div>
    ) : (
      <code key={i} className="font-mono text-xs">
        {JSON.stringify(b, null, 2)}
      </code>
    ),
  );
}
function Request({ r, p, event }) {
  const id = useS((s) => s.id);
  const tab = useS((s) => s.tab);
  const [got, setGot] = useState({});
  const [mode, setMode] = useState('reply');
  useEffect(() => {
    let on = true;
    api('/api/request', { id, request: r.id }).then(
      (body) => on && setGot({ id: r.id, body }),
      (e) => on && setGot({ id: r.id, error: e.message }),
    );
    return () => {
      on = false;
    };
  }, [id, r.id]);
  const ready = got.id === r.id;
  return (
    <>
      <Head>
        <h2 className="truncate font-semibold">{p ? `Request ${n(r.main + 1)}` : `Side call: ${r.source}`}</h2>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">{when(r.time)}</span>
      </Head>
      <div className="shrink-0 space-y-3 p-4">
        {event && (
          <div
            className={cn('rounded-lg border px-3 py-2.5', event.cause === 'compaction' ? 'bg-canvas' : 'border-danger/20 bg-danger-soft')}
          >
            <div className="flex items-center">
              <b className={cn('font-semibold', event.cause !== 'compaction' && 'text-danger')}>{CAUSES[event.cause]}</b>
              {event.cost > 0 && <span className="ml-auto font-semibold">{usd(event.cost)}</span>}
            </div>
            <p className="text-soft">{verdict(event)}</p>
            {tab !== 'compare' && (
              <Button size="sm" className="mt-2" onClick={() => show('compare')}>
                <GitCompare />
                See what changed<Kbd>C</Kbd>
              </Button>
            )}
          </div>
        )}
        <Facts
          rows={[
            ['Context', n(p?.total ?? r.total)],
            ['From cache', p && pct(p.read / Math.max(1, p.total))],
            ['Cost', p && usd(p.cost)],
            ['Processed', p && n(p.fresh)],
            ['Output', n(p?.output ?? r.output)],
            ['Messages', p?.added != null ? `+${n(p.added)}${p.dropped ? `, −${n(p.dropped)}` : ''}` : null],
            ['Ended with', (r.stop || 'no response').replace('_', ' ')],
            ['Effort', r.effort],
            ['Model', (r.model || '–').replace('claude-', '')],
          ]}
        />
        <div className="flex items-center">
          <Segment
            value={mode}
            onChange={setMode}
            options={[
              ['reply', 'Response'],
              ['raw', 'Raw JSON'],
            ]}
          />
        </div>
      </div>
      <Text mono={mode === 'raw'} key={r.id}>
        {!ready ? (
          ''
        ) : got.error ? (
          <span className="text-danger">Could not load this request: {got.error}</span>
        ) : mode === 'raw' ? (
          JSON.stringify(got.body, null, 2)
        ) : (
          <Reply content={got.body.response?.content} />
        )}
      </Text>
    </>
  );
}
const inputText = (o) =>
  Object.entries(o || {})
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? (v.includes('\n') ? `\n${v}\n` : v) : JSON.stringify(v, null, 2)}`)
    .join('\n');
const flat = (c) =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x.text ?? JSON.stringify(x, null, 2)).join('\n') : JSON.stringify(c, null, 2);
async function textOf(id, i) {
  if (!i.refs?.length)
    return i.kind === 'tools' ? 'The definitions are not stored as readable text. Open Setup to see the size of each tool.' : i.preview;
  const { content } = await api('/api/item', { id, refs: i.refs.map((r) => r.join(',')).join(';') });
  const b = content[i.block] ?? content;
  return b.type === 'text'
    ? b.text
    : b.type === 'tool_result'
      ? flat(b.content)
      : b.type === 'tool_use'
        ? inputText(b.input)
        : b.type === 'thinking'
          ? b.thinking || 'Hidden reasoning. Claude Code does not store its text.'
          : JSON.stringify(b, null, 2);
}
function Item({ i }) {
  const id = useS((s) => s.id);
  const edits = useS((s) => s.edits);
  const names = useS((s) => s.data.partNames);
  const [text, setText] = useState(null);
  const [failed, setFailed] = useState(null);
  const [editing, setEditing] = useState(false);
  const area = useRef(null);
  useEffect(() => {
    let on = true;
    textOf(id, i).then(
      (t) => on && setText(t),
      (e) => on && setFailed(e.message),
    );
    return () => {
      on = false;
    };
  }, []);
  useEffect(() => {
    if (editing) area.current?.focus();
  }, [editing]);
  const live = editable(i);
  const edit = live && edits.get(keyOf(live));
  const keep = () => {
    const v = area.current.value;
    if (v.trim()) stage(live, 'replace', v);
    else stage(live, 'remove');
    setEditing(false);
  };
  return (
    <>
      <Head>
        <Dot part={i.part} />
        <h2 className="truncate font-semibold">{labelOf(i)}</h2>
        {edit && <Badge tone={edit.action === 'replace' ? 'brand' : 'danger'}>{edit.action === 'replace' ? 'Changed' : 'Removed'}</Badge>}
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">{names[i.part]}</span>
      </Head>
      <div className="max-h-[55%] shrink-0 space-y-3 overflow-y-auto p-4">
        <Facts
          rows={[
            ['Tokens', `about ${n(i.tokens)}`],
            ['Carried by', i.requests ? many(i.requests, 'request') : null],
            ['Cost', i.cost ? usd(i.cost) : null],
            ['Target', i.target ? i.target.slice(0, 240) : null, true],
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          {editing ? (
            <>
              <Button variant="primary" onClick={keep}>
                Save change
              </Button>
              <Button onClick={() => setEditing(false)}>Cancel</Button>
            </>
          ) : live ? (
            <>
              <Button onClick={() => toggle(live)}>
                {edit ? <Undo2 /> : <Trash2 />}
                {edit ? 'Put back' : i.kind === 'tool_use' ? 'Remove long inputs' : 'Remove'}
                <Kbd>X</Kbd>
              </Button>
              {['text', 'tool_result'].includes(i.kind) && text != null && (
                <Button onClick={() => setEditing(true)}>
                  <Pencil />
                  Change text
                </Button>
              )}
            </>
          ) : i.part === 0 ? (
            <Button onClick={() => show('setup')}>Open Setup</Button>
          ) : (
            <p className="text-muted-foreground">
              This item cannot be edited: a resumed session would not load it, or it is hidden reasoning.
            </p>
          )}
        </div>
      </div>
      {editing ? (
        <textarea
          ref={area}
          aria-label="New content"
          spellCheck={false}
          defaultValue={edit?.text ?? text}
          className="min-h-0 flex-1 resize-none border-t bg-warning-soft px-4 py-3 font-mono text-xs leading-5 outline-none"
        />
      ) : (
        <Text mono={!['text', 'thinking', 'tools', 'system'].includes(i.kind)}>
          {failed ? <span className="text-danger">Could not load this item: {failed}</span> : edit?.action === 'replace' ? edit.text : text}
        </Text>
      )}
    </>
  );
}
function SetupDiff({ f }) {
  const id = useS((s) => s.id);
  const [got, setGot] = useState(null);
  useEffect(() => {
    let on = true;
    api('/api/setup-diff', { id, a: f.c.setupA, b: f.c.setupB, ...(f.x.system ? {} : { name: f.x.name }) }).then(
      (r) => on && setGot(r),
      (e) => on && setGot({ error: e.message }),
    );
    return () => {
      on = false;
    };
  }, [f]);
  return (
    <>
      <Head>
        <h2 className="truncate font-semibold">{toolName(f.x.name)}</h2>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          Request {n(f.c.a + 1)} → {n(f.c.b + 1)}
        </span>
      </Head>
      <Text mono className="border-t-0 px-0">
        {got?.error && <p className="px-4 text-danger">Could not load the difference: {got.error}</p>}
        {got?.lines && <Diff lines={got.lines} />}
      </Text>
    </>
  );
}
const Body = ({ title, children }) => (
  <>
    <Head>
      <h2 className="font-semibold">{title}</h2>
    </Head>
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">{children}</div>
  </>
);
function Continue({ r }) {
  const { data: d, edits, sessions, id, opened } = useS((s) => s);
  const { payback } = savings(d, edits);
  const running = sessions.find((x) => x.id === id)?.live;
  const command = `${r.cwd ? `cd "${slash(r.cwd)}"\n` : ''}claude --resume "${slash(r.file)}"`;
  return (
    <Body title={r.opened ? 'Claude Code is open in a new window' : 'One step left'}>
      {r.opened ? (
        <>
          <p>
            Go on there: it holds this conversation without what you removed. After your first message it also appears in the list here.
          </p>
          {running && (
            <p className="rounded-lg bg-warning-soft px-3 py-2 text-warning">
              Close the old Claude Code window of this conversation. It still has the full context.
            </p>
          )}
        </>
      ) : (
        <>
          {r.why && <p className="rounded-lg bg-warning-soft px-3 py-2 text-warning">Could not open Claude Code for you: {r.why}.</p>}
          <p>Close Claude Code if it has this conversation open. Then copy this into a terminal:</p>
        </>
      )}
      {r.opened && <p className="pt-2 text-muted-foreground">No new window? Run this in a terminal:</p>}
      <Code>{command}</Code>
      {!r.opened && !opened && (
        <Button variant="primary" onClick={setOpened}>
          Done, hide the green bar
        </Button>
      )}
      <p className="pt-2 text-muted-foreground">
        {many(r.applied, 'change')} made.
        {payback && ` They pay back after about ${many(payback, 'request')}, or at once after a long break.`} This is experimental: it
        depends on Claude Code’s internal format, last checked with version 2.1.358, and Claude may lose earlier hidden reasoning. Your
        original conversation is still in the list, unchanged.
      </p>
    </Body>
  );
}
export default function Inspector() {
  const f = useS((s) => s.focus) || { type: 'request' };
  const d = useS((s) => s.data);
  const at = useS((s) => s.at);
  const info = useS((s) => s.info);
  const S = useS((s) => s);
  const problem = S.tab === 'problems' && currentProblem(S);
  const agent = S.tab === 'agents' && currentAgent(S);
  const inner = () => {
    if (problem) return <ProblemDetail p={problem} />;
    if (agent) return <AgentDetail a={agent} key={agent.id} />;
    if (S.tab === 'agents') return <Body title="Agents" />;
    if (f.type === 'item') return <Item key={`${i(f.i)}`} i={f.i} />;
    if (f.type === 'setup-diff') return <SetupDiff f={f} />;
    if (f.type === 'copy') return <Continue r={f.r} />;
    const r = f.type === 'call' ? f.r : d.requests.find((x) => x.main === at);
    if (!r)
      return (
        <Body title="Request">
          <p className="text-muted-foreground">This session has no completed request yet.</p>
        </Body>
      );
    const p = f.type === 'call' ? null : d.profile.points[at];
    return <Request r={r} p={p} event={p?.event == null ? null : d.profile.events[p.event]} />;
  };
  return (
    <aside aria-label="Details" className="panel flex h-full min-w-0 flex-col">
      {inner()}
    </aside>
  );
}
const i = (x) => `${x.kind}:${x.block}:${x.refs?.join()}`;
