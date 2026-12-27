import { useRef } from 'react';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { cn } from '@/lib/format.js';

// Two panels with a handle between them. The side with a size keeps it between visits; the other takes the rest.
// Leave a side empty to give the other all the room.
const read = (id) => {
  const v = Number(localStorage.getItem(`size:${id}`));
  return v > 0 && v < 100 ? `${v}%` : null;
};
export function Split({ id, label, vertical, sized = 'first', size, min, max, rest, first, second, className }) {
  const ref = useRef(null);
  const save = (layout, meta) => {
    if (meta.isUserInteraction && layout[id]) localStorage.setItem(`size:${id}`, layout[id].toFixed(2));
  };
  const reset = () => {
    localStorage.removeItem(`size:${id}`);
    ref.current?.resize(size);
  };
  const pane = (side, body) =>
    body &&
    (side === sized ? (
      <Panel
        key="sized"
        id={id}
        panelRef={ref}
        defaultSize={read(id) || size}
        minSize={min}
        maxSize={max}
        groupResizeBehavior="preserve-pixel-size"
      >
        {body}
      </Panel>
    ) : (
      <Panel key="rest" id={`${id}-rest`} minSize={rest}>
        {body}
      </Panel>
    ));
  return (
    <Group orientation={vertical ? 'vertical' : 'horizontal'} onLayoutChanged={save} className={cn('min-h-0 min-w-0', className)}>
      {pane('first', first)}
      {first && second && (
        <Separator
          key="handle"
          aria-label={label}
          title={`${label}. Double-click to reset`}
          disableDoubleClick
          onDoubleClick={reset}
          className={cn('group grid shrink-0 place-items-center outline-none', vertical ? 'h-2' : 'w-2')}
        >
          <span
            className={cn(
              'rounded-full bg-slate-300 transition-colors duration-150 group-hover:bg-brand group-focus-visible:bg-brand group-data-[separator=active]:bg-brand',
              vertical ? 'h-1 w-10' : 'h-10 w-1',
            )}
          />
        </Separator>
      )}
      {pane('second', second)}
    </Group>
  );
}
