import { ArrowRight, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/cn.js';
import { many, n, pct, usd, when } from '@/lib/format.js';
import { post, proposeChange } from '@/lib/store.js';
import { Accordion, Badge, Button, Card, Diff, Fold, Modal } from '@/ui';

// Why a section is flagged: the badge's colour and word, and a sentence that says what was found.
const FLAG = {
  elsewhere: (f) => [
    'warning',
    'About another folder',
    `It names ${f.folder}, which is not this folder, yet it loads here in every conversation.`,
  ],
  copy: (f) => [
    'warning',
    f.exact ? 'Repeated' : 'Nearly repeated',
    `${f.exact ? 'The same text is' : `${pct(f.like)} of this text is also`} in ${f.file}${f.title ? `, under "${f.title}"` : ''}. Both copies load here.`,
  ],
  long: (f) => ['muted', 'Long', `${n(f.chars)} characters of its own. Long sections are worth tightening.`],
};

// Asking first: what is sent, where to, and what it costs the user.
function Consent({ file, state, onSend, onClose }) {
  return (
    <div className="space-y-3 p-4">
      <p>
        This sends the whole file <b className="font-semibold break-all">{file.name}</b> ({n(file.tokens)} tokens) to Claude, through the
        claude program on this computer. It uses your plan, like any message you send. Nothing else is sent, and no conversation is saved.
      </p>
      <p className="text-soft">
        Claude’s answer is shown section by section. Nothing is written until you accept sections and approve the change.
      </p>
      {state.error && <p className="text-danger">{state.error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={state.step === 'wait'} onClick={onSend}>
          <Sparkles />
          {state.step === 'wait' ? 'Waiting for Claude…' : 'Send the file to Claude'}
        </Button>
      </div>
    </div>
  );
}

// One section as Claude would rewrite it, with everything that went missing: what Claude says, and what this tool finds.
function Offer({ s, accepted, onFlip }) {
  const lost = [
    ['Claude says it removed', s.dropped],
    ['Claude says it joined', s.merged],
    ['Lines this tool cannot find in the new text', s.unmatched],
  ];
  return (
    <div className="py-3">
      <label className="flex cursor-pointer items-center gap-3 px-4 pb-2">
        <input type="checkbox" className="size-4 accent-slate-800" checked={accepted} onChange={onFlip} />
        <span className="font-medium">{s.title || 'Opening text'}</span>
        <span className="ml-auto text-muted-foreground">about {n(s.saved)} tokens fewer</span>
      </label>
      <div className="font-mono text-xs leading-5 break-words whitespace-pre-wrap">
        <Diff lines={s.lines} />
      </div>
      {lost.map(
        ([name, lines]) =>
          lines.length > 0 && (
            <div key={name} className="mx-4 mt-2 rounded-lg bg-warning-soft px-3 py-2">
              <b className="font-semibold text-warning">{name}</b>
              <ul className="mt-1 list-disc pl-5 text-soft">
                {lines.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
          ),
      )}
    </div>
  );
}

// What Claude proposes for one file. Nothing is written from here: the accepted sections go to the same approval step as every change.
function Tighter({ ask, onClose }) {
  const [state, setState] = useState({ step: 'ask' });
  const [yes, setYes] = useState(new Set());
  const send = async () => {
    setState({ step: 'wait' });
    try {
      setState({ step: 'show', ...(await post('/api/tighten', { project: ask.project, file: ask.file.name })) });
    } catch (e) {
      setState({ step: 'ask', error: e.message });
    }
  };
  const flip = (k) => {
    const x = new Set(yes);
    if (!x.delete(k)) x.add(k);
    setYes(x);
  };
  const apply = () => {
    onClose();
    proposeChange({
      kind: 'rewrite',
      file: ask.file.name,
      sections: state.sections.filter((s) => yes.has(s.key)).map(({ key, text }) => ({ key, text })),
    });
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Ask Claude for a tighter version" className="top-[6vh] w-[min(820px,94vw)]">
      <div className="flex max-h-[86vh] flex-col">
        <h3 className="border-b px-4 py-3 text-sm font-semibold">A tighter {ask.file.name.split(/[\\/]/).at(-1)}</h3>
        {state.step !== 'show' ? (
          <Consent file={ask.file} state={state} onSend={send} onClose={onClose} />
        ) : (
          <>
            <div className="min-h-0 flex-1 divide-y overflow-y-auto">
              {!state.sections.length && <p className="p-4 text-muted-foreground">Claude found nothing to shorten.</p>}
              {state.sections.map((s) => (
                <Offer key={s.key} s={s} accepted={yes.has(s.key)} onFlip={() => flip(s.key)} />
              ))}
            </div>
            <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
              <span className="mr-auto text-muted-foreground">{many(yes.size, 'section')} accepted</span>
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
              <Button variant="primary" disabled={!yes.size} onClick={apply}>
                See the change
                <ArrowRight />
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

// One section of a file: its title, why it is flagged, and the fix for each flag.
function Section({ s, file }) {
  const fix = (x) => {
    if (x.kind === 'copy')
      return (
        <Button size="sm" onClick={() => proposeChange({ kind: 'remove', file, section: s.key })}>
          Remove this copy
        </Button>
      );
    if (x.kind !== 'elsewhere') return null;
    if (!x.target) return <span className="text-xs text-muted-foreground">That folder is not on this computer.</span>;
    return (
      <Button size="sm" onClick={() => proposeChange({ kind: 'move', file, section: s.key })}>
        Move it to that folder
      </Button>
    );
  };
  return (
    <div className="border-b px-3 py-2 last:border-b-0">
      <div className="flex items-center gap-2">
        <span
          className={cn('min-w-0 truncate', s.flags.length ? 'font-medium' : 'text-soft')}
          style={{ paddingLeft: Math.max(0, s.level - 1) * 12 }}
        >
          {s.title || 'Opening text'}
        </span>
        {s.flags.map((x) => (
          <Badge key={x.kind} tone={FLAG[x.kind](x)[0]}>
            {FLAG[x.kind](x)[1]}
          </Badge>
        ))}
        <span className="num ml-auto shrink-0 text-muted-foreground">{n(s.tokens)}</span>
      </div>
      {s.flags.map((x) => (
        <div key={x.kind} className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="min-w-0 flex-1 text-xs leading-4 text-muted-foreground">{FLAG[x.kind](x)[2]}</p>
          {fix(x)}
        </div>
      ))}
    </div>
  );
}

// Every instruction file that loads in the folder, with its size, what it cost, and the sections worth a look.
export default function Files({ p }) {
  const [ask, setAsk] = useState(null);
  if (!p.files.length) return null;
  const flaggedIn = (f) => (f.sections || []).filter((s) => s.flags.length);
  const head = (f) => (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3">
      <span className="truncate font-medium max-lg:basis-full" title={f.name}>
        {f.name}
      </span>
      {flaggedIn(f).length > 0 && <Badge tone="warning">{many(flaggedIn(f).length, 'section')} to look at</Badge>}
      <span className="ml-auto shrink-0 text-right">
        <span className="num font-medium">{n(f.tokens)}</span>{' '}
        <span className="text-xs text-muted-foreground">tokens{f.cost >= 0.005 ? ` · about ${usd(f.cost)} in 30 days` : ''}</span>
      </span>
    </span>
  );
  const body = (f) => {
    if (!f.sections)
      return (
        <p className="text-muted-foreground">
          {f.kind === 'AutoMem'
            ? 'Claude keeps this memory file itself, so it is not reviewed here.'
            : 'This file could not be read, so it is not reviewed here.'}
        </p>
      );
    return (
      <>
        <div className="overflow-hidden rounded-lg border">
          {f.sections.map((s) => (
            <Section key={s.key} s={s} file={f.name} />
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button onClick={() => setAsk({ project: p.id, file: f })}>
            <Sparkles />
            Ask Claude for a tighter version
          </Button>
          <span className="text-xs text-muted-foreground">
            Optional. Sends this file to Claude and uses your plan. You will be asked first.
          </span>
        </div>
      </>
    );
  };
  return (
    <Card className="overflow-hidden">
      <h3 className="border-b px-4 py-2.5 font-semibold">
        Instruction files that load here{' '}
        <span className="font-normal text-muted-foreground">
          {n(p.files.reduce((a, f) => a + f.tokens, 0))} tokens in every conversation
        </span>
      </h3>
      <Accordion type="multiple" defaultValue={p.files.filter((f) => flaggedIn(f).length).map((f) => f.name)}>
        {p.files.map((f) => (
          <Fold key={f.name} value={f.name} className="px-4" head={head(f)}>
            {body(f)}
          </Fold>
        ))}
      </Accordion>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">
        The list is from the conversation that started {when(p.load.time)}; sizes are estimates. Sections are flagged by three rules: they
        name a folder that is not this one, their text is also in another file that loads here, or they are over {n(p.long)} characters
        long. A moved section goes to CLAUDE.local.md in the folder it names; the change says how far loading there was checked.
      </p>
      {ask && <Tighter ask={ask} onClose={() => setAsk(null)} />}
    </Card>
  );
}
