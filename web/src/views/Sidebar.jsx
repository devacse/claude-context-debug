import { Command } from 'cmdk';
import { ArrowDown, ArrowUp, ChevronRight, Folder, Folders, Search } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/cn.js';
import { compact, n, when } from '@/lib/format.js';
import { arrange, dayOf, SORTS, sortsFor } from '@/lib/listing.js';
import { open, openFolder, set, setGroup, setOrder, useS } from '@/lib/store.js';
import { Hint, Input, Modal, Segment } from '@/ui';

export const Live = () => (
  <span className="inline-flex items-center gap-1.5 text-success">
    <span className="size-1.5 rounded-full bg-current" />
    Live
  </span>
);

const Row = memo(function Row({ id, title, project, path, live, time, tokens, on }) {
  return (
    <button
      type="button"
      aria-current={on}
      title={`${title || id}\n${path || ''}`}
      onClick={() => open(id)}
      className={cn(
        'block w-full rounded-md px-2.5 py-1.5 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-brand',
        on ? 'bg-brand-soft shadow-[inset_3px_0_var(--brand)]' : 'hover:bg-muted',
      )}
    >
      <span className={cn('block truncate', on ? 'font-semibold' : 'font-medium text-soft')}>{title || id.slice(0, 8)}</span>
      <span className="flex gap-1.5 text-xs leading-4 text-muted-foreground">
        <span className="shrink-0">{live ? <Live /> : time}</span>
        <span className="truncate">{project}</span>
        {tokens && <span className="num ml-auto shrink-0">{tokens}</span>}
      </span>
    </button>
  );
});
const stamp = (s) =>
  new Date(s.mtime).toLocaleString(
    [],
    ['Today', 'Yesterday'].includes(dayOf(s.mtime)) ? { timeStyle: 'short' } : { day: 'numeric', month: 'short' },
  );
// A folder's name opens its page. The arrow shows or hides its conversations, so a long list stays short.
function FolderGroup({ id, name, list, info, on, holds, shown, flip, current, byTokens }) {
  const marked = on || (holds && !shown); // closed, it stands in for the open conversation inside it
  return (
    <section>
      <div className={cn('mt-1 flex items-center rounded-md', marked && 'bg-brand-soft shadow-[inset_3px_0_var(--brand)]')}>
        <button
          type="button"
          aria-expanded={shown}
          aria-label={`${shown ? 'Hide' : 'Show'} conversations in ${name}`}
          onClick={() => flip(id, !shown)}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand pointer-coarse:size-11"
        >
          <ChevronRight className={cn('size-3.5 transition-transform', shown && 'rotate-90')} />
        </button>
        <button
          type="button"
          aria-current={on}
          title={`${info?.path || list[0].path}\nOpen this folder’s page`}
          onClick={() => openFolder(id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1.5 pr-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand"
        >
          <Folder className="size-3.5 shrink-0 text-muted-foreground" />
          <span className={cn('truncate', on || holds ? 'font-semibold' : 'font-medium text-soft')}>{name}</span>
          <span className="num shrink-0 text-xs text-muted-foreground">{n(list.length)}</span>
          {byTokens && info?.tokens > 0 && (
            <span className="num ml-auto shrink-0 text-xs text-muted-foreground">{compact(info.tokens)}</span>
          )}
          {!byTokens && info?.idle > 0 && (
            <Hint text={`${n(info.idle)} tokens load here in every conversation without being used here`}>
              <span className="num ml-auto shrink-0 rounded-full bg-warning-soft px-1.5 text-xs leading-5 text-warning">
                {compact(info.idle)}
              </span>
            </Hint>
          )}
        </button>
      </div>
      {shown && (
        <div className="ml-3 border-l pl-1">
          {list.map((s) => (
            <Row
              key={s.id}
              id={s.id}
              title={s.title}
              project=""
              path={s.path}
              live={s.live}
              on={s.id === current}
              time={stamp(s)}
              tokens={byTokens && s.tokens ? compact(s.tokens) : ''}
            />
          ))}
        </div>
      )}
    </section>
  );
}
export default function Sidebar() {
  const sessions = useS((s) => s.sessions);
  const folders = useS((s) => s.info?.projects);
  const group = useS((s) => s.group);
  const folder = useS((s) => s.folder);
  const id = useS((s) => (s.folder ? null : s.id?.split('/')[0]));
  const [find, setFind] = useState('');
  const [choices, setChoices] = useState(new Map()); // folder -> open or closed, where the user used its arrow
  const order = useS((s) => s.order);
  const turned = useS((s) => s.turned);
  const scroller = useRef(null);
  const groups = useMemo(
    () => arrange({ sessions, projects: folders, find, group, sort: order, turned }),
    [sessions, folders, find, group, order, turned],
  );
  const here = folder || sessions.find((s) => s.id === id)?.folder;
  const choose = (k, shown) => setChoices((was) => new Map(was).set(k, shown));
  const byTokens = order === 'tokens';
  const Way = (SORTS[order][1] === 'down') !== turned ? ArrowDown : ArrowUp;
  // Whatever was opened, here or anywhere else on the page, is shown in the list: its folder open and its row in view.
  useEffect(() => {
    setChoices((was) => (was.get(here) === false ? new Map([...was].filter(([k]) => k !== here)) : was));
  }, [id, here]);
  useEffect(() => {
    scroller.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  }, [id, here, group, order, turned]);
  return (
    <nav aria-label="Conversations" className="panel flex h-full flex-col">
      <h2 className="flex h-11 items-center justify-between px-3.5 text-sm font-semibold">
        Conversations<span className="num font-normal text-muted-foreground">{sessions.length}</span>
      </h2>
      <Input
        icon={Search}
        type="search"
        aria-label="Search conversations"
        placeholder="Search by name or project"
        value={find}
        onChange={(e) => setFind(e.target.value)}
        className="mx-3"
      />
      <div className="mx-3 mt-2 [&>div]:flex [&_button]:flex-1">
        <Segment
          value={group}
          onChange={setGroup}
          options={[
            ['date', 'One list'],
            ['folder', 'By folder'],
          ]}
        />
      </div>
      <div className="mx-3 mt-2 flex items-center gap-1 text-xs text-muted-foreground">
        <label className="flex min-w-0 flex-1 items-center gap-1.5">
          Sort by
          <select
            value={sortsFor(group).includes(order) ? order : 'time'}
            onChange={(e) => setOrder(e.target.value)}
            className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-1.5 font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-brand/50 pointer-coarse:h-11"
          >
            {sortsFor(group).map((k) => (
              <option key={k} value={k}>
                {SORTS[k][0]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          aria-label="Turn the order around"
          title="Turn the order around"
          onClick={() => setOrder(order, !turned)}
          className="grid size-7 shrink-0 place-items-center rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand pointer-coarse:size-11"
        >
          <Way className="size-3.5" />
        </button>
      </div>
      {byTokens && <p className="mx-3 mt-1 text-xs text-muted-foreground">Tokens sent in the last 30 days, subagents included.</p>}
      <div ref={scroller} className="mt-1 min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <button
          type="button"
          aria-current={folder === '*'}
          title="What you installed for every folder, and where it is really used"
          onClick={() => openFolder('*')}
          className={cn(
            'mt-1 flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand',
            folder === '*' ? 'bg-brand-soft font-semibold shadow-[inset_3px_0_var(--brand)]' : 'font-medium text-soft hover:bg-muted',
          )}
        >
          <Folders className="size-3.5 shrink-0 text-muted-foreground" />
          All folders
        </button>
        {/* The folder in view is open and the others closed, until an arrow says otherwise. A search opens them all. */}
        {group === 'folder'
          ? groups.map(({ id: k, name, list, info }) => (
              <FolderGroup
                key={k}
                id={k}
                list={list}
                name={name}
                info={info}
                on={k === folder}
                holds={k === here}
                current={id}
                flip={choose}
                shown={!!find || (choices.get(k) ?? k === here)}
                byTokens={byTokens}
              />
            ))
          : groups.map(({ id: day, list }) => (
              <section key={day}>
                {day && <h3 className="px-2.5 pt-4 pb-1 text-xs font-medium text-muted-foreground">{day}</h3>}
                {list.map((s) => (
                  <Row
                    key={s.id}
                    id={s.id}
                    title={s.title}
                    project={s.project}
                    path={s.path}
                    live={s.live}
                    on={s.id === id}
                    time={stamp(s)}
                    tokens={byTokens && s.tokens ? compact(s.tokens) : ''}
                  />
                ))}
              </section>
            ))}
        {!groups.length && <p className="p-4 text-center text-muted-foreground">Nothing matches.</p>}
      </div>
    </nav>
  );
}
export function Finder() {
  const on = useS((s) => s.finder);
  const sessions = useS((s) => s.sessions);
  return (
    <Modal open={on} onOpenChange={(finder) => set({ finder })} title="Open a conversation">
      <Command loop>
        <div className="flex items-center gap-2.5 border-b px-4">
          <Search className="size-4 text-muted-foreground" />
          <Command.Input
            autoFocus
            placeholder="Open a conversation…"
            className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <Command.List className="max-h-[52vh] overflow-y-auto p-1.5">
          <Command.Empty className="p-6 text-center text-muted-foreground">Nothing matches.</Command.Empty>
          {sessions.map((s) => (
            <Command.Item
              key={s.id}
              value={s.id}
              keywords={[s.title || '', s.project || '']}
              onSelect={() => open(s.id)}
              className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 data-[selected=true]:bg-accent"
            >
              <span className="truncate font-medium">{s.title || s.id.slice(0, 8)}</span>
              <span className="max-w-40 truncate text-xs text-muted-foreground">{s.project}</span>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">{s.live ? <Live /> : when(s.mtime)}</span>
            </Command.Item>
          ))}
        </Command.List>
      </Command>
    </Modal>
  );
}
