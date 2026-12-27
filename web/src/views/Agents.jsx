import { ArrowRight } from 'lucide-react';
import { cn } from '@/lib/cn.js';
import { compact, many, n, usd, when } from '@/lib/format.js';
import { loadAgents, open, set, useS } from '@/lib/store.js';
import { Button, Card, Empty } from '@/ui';

const model = (a) => (a.model || 'unknown').replace('claude-', '');
export const currentAgent = (S) => S.agents?.list?.find((a) => a.id === S.agent) || S.agents?.list?.[0];

export default function Agents() {
  const S = useS((s) => s);
  const { agents } = S;
  if (agents?.error)
    return (
      <Empty>
        <p className="text-danger">Could not load the agents: {agents.error}.</p>
        <Button className="mx-auto" onClick={loadAgents}>
          Try again
        </Button>
      </Empty>
    );
  if (!agents?.list) return <Empty>Reading what the agents did…</Empty>;
  const { list } = agents;
  if (!list.length) return <Empty>This conversation has not started any agents.</Empty>;
  const chosen = currentAgent(S);
  const cost = list.reduce((a, x) => a + (x.cost || 0), 0);
  return (
    <div className="h-full overflow-y-auto">
      <Card className="overflow-hidden">
        <div className="border-b px-4 py-3">
          <h3 className="font-semibold">
            Claude started {many(list.length, 'agent')} in this conversation{cost > 0.005 && `, for ${usd(cost)}`}
          </h3>
          <p className="text-soft">
            An agent is a helper that Claude hands a task to. It works in a context of its own, so its work does not fill this conversation:
            only its answer comes back. Its cost is not part of the cost above.
          </p>
        </div>
        {list.map((a) => (
          <button
            key={a.id}
            type="button"
            aria-pressed={a === chosen}
            onClick={() => set({ agent: a.id })}
            className={cn(
              'grid w-full grid-cols-[minmax(0,1fr)_auto] gap-4 border-b px-4 py-3 text-left outline-none last:border-b-0 focus-visible:bg-brand-soft',
              a === chosen ? 'bg-brand-soft shadow-[inset_3px_0_0_var(--color-brand)]' : 'hover:bg-canvas',
            )}
          >
            <span className="min-w-0">
              <span className="block truncate font-semibold">{a.name}</span>
              <span className="block truncate text-soft">
                {a.type} on {model(a)}
                {a.by && `, started by the agent “${a.by}”`}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {a.at != null && `After request ${n(a.at + 1)}, `}
                {a.started && when(a.started)}
              </span>
            </span>
            <span className="text-right">
              <span className="num block font-semibold">{a.cost == null ? '–' : usd(a.cost)}</span>
              <span className="block text-xs text-muted-foreground">{many(a.requests, 'request')}</span>
              <span className="block text-xs text-muted-foreground">context up to {compact(a.peak)}</span>
            </span>
          </button>
        ))}
      </Card>
    </div>
  );
}

const Said = ({ title, text, none }) => (
  <section>
    <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">{title}</h3>
    {text ? (
      <p className="max-h-[45vh] overflow-y-auto rounded-lg border px-3 py-2 break-words whitespace-pre-wrap">{text}</p>
    ) : (
      <p className="text-muted-foreground">{none}</p>
    )}
  </section>
);
export function AgentDetail({ a }) {
  return (
    <>
      <div className="flex min-h-11 shrink-0 items-center gap-3 border-b px-4 py-2">
        <h2 className="font-semibold">{a.name}</h2>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <Button variant="primary" onClick={() => open(a.id)}>
          Open everything it did
          <ArrowRight />
        </Button>
        <Said title="What it was asked" text={a.task} none="Its task was not recorded." />
        <Said title="Its last message" text={a.answer} none="It has not answered yet." />
      </div>
    </>
  );
}
