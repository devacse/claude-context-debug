// shadcn/ui style components: Radix for behaviour, Tailwind for looks.
import { cva } from 'class-variance-authority';
import { Accordion as A, Checkbox as C, Dialog as D, Popover as P, Tabs as T, Tooltip as Tip } from 'radix-ui';
import { Check, ChevronDown, Copy, Minus } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/format.js';

const button = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap outline-none transition-colors duration-150 pointer-coarse:min-h-11 pointer-coarse:min-w-11 focus-visible:ring-2 focus-visible:ring-brand/50 disabled:opacity-40 [&_svg]:size-3.5 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground shadow-xs hover:bg-primary/88',
        outline: 'border border-input bg-background shadow-xs hover:bg-accent',
        ghost: 'text-muted-foreground hover:bg-accent hover:text-foreground',
        active: 'bg-brand-soft text-brand',
      },
      size: { md: 'h-8 px-3', sm: 'h-7 px-2.5 text-xs', icon: 'size-7' },
    },
    defaultVariants: { variant: 'outline', size: 'md' },
  },
);
export const Button = ({ variant, size, className, ...p }) => (
  <button type="button" className={cn(button({ variant, size }), className)} {...p} />
);
export const Kbd = ({ className, ...p }) => (
  <kbd
    className={cn(
      'inline-flex h-5 min-w-5 items-center justify-center rounded border bg-muted px-1 font-sans text-xs text-muted-foreground',
      className,
    )}
    {...p}
  />
);
const badge = cva('inline-flex items-center gap-1 rounded-full px-2 text-xs leading-5 font-medium whitespace-nowrap', {
  variants: {
    tone: {
      muted: 'bg-muted text-muted-foreground',
      danger: 'bg-danger-soft text-danger',
      success: 'bg-success-soft text-success',
      warning: 'bg-warning-soft text-warning',
      brand: 'bg-brand-soft text-brand',
    },
  },
  defaultVariants: { tone: 'muted' },
});
export const Badge = ({ tone, className, ...p }) => <span className={cn(badge({ tone }), className)} {...p} />;
export const Card = ({ className, ...p }) => <section className={cn('rounded-[10px] border bg-background', className)} {...p} />;
export const Dot = ({ part, className }) => (
  <span className={cn('inline-block size-2 shrink-0 rounded-[3px]', `bg-${part + 1}`, className)} />
);
export const Input = ({ className, icon: Icon, ...p }) => (
  <span className={cn('relative block', className)}>
    {Icon && <Icon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />}
    <input
      className={cn(
        'h-8 w-full rounded-md border border-input bg-background pr-2 pointer-coarse:h-11 shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/25',
        Icon ? 'pl-8' : 'pl-2.5',
      )}
      {...p}
    />
  </span>
);
export const Checkbox = ({ className, ...p }) => (
  <C.Root
    className={cn(
      'grid size-4 shrink-0 place-items-center rounded border border-input bg-background shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-brand/50 disabled:opacity-40 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground',
      className,
    )}
    {...p}
  >
    <C.Indicator>
      {p.checked === 'indeterminate' ? <Minus className="size-3" strokeWidth={3} /> : <Check className="size-3" strokeWidth={3} />}
    </C.Indicator>
  </C.Root>
);

export const TooltipProvider = Tip.Provider;
export const Hint = ({ text, side = 'bottom', children }) =>
  text ? (
    <Tip.Root>
      <Tip.Trigger asChild>{children}</Tip.Trigger>
      <Tip.Portal>
        <Tip.Content
          side={side}
          sideOffset={6}
          className="pop z-50 max-w-72 rounded-md bg-primary px-2.5 py-1.5 text-xs leading-4 text-primary-foreground shadow-md"
        >
          {text}
        </Tip.Content>
      </Tip.Portal>
    </Tip.Root>
  ) : (
    children
  );
export const Popover = ({ trigger, children, className, align = 'end' }) => (
  <P.Root>
    <P.Trigger asChild>{trigger}</P.Trigger>
    <P.Portal>
      <P.Content
        align={align}
        sideOffset={6}
        className={cn('pop z-50 rounded-lg border bg-background p-3 shadow-lg outline-none', className)}
      >
        {children}
      </P.Content>
    </P.Portal>
  </P.Root>
);
export const Modal = ({ open, onOpenChange, title, children, className }) => (
  <D.Root open={open} onOpenChange={onOpenChange}>
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-40 bg-slate-950/40" />
      <D.Content
        aria-describedby={undefined}
        className={cn(
          'pop fixed top-[12vh] left-1/2 z-50 w-[min(640px,94vw)] -translate-x-1/2 overflow-hidden rounded-xl border bg-background shadow-2xl outline-none',
          className,
        )}
      >
        <D.Title className="sr-only">{title}</D.Title>
        {children}
      </D.Content>
    </D.Portal>
  </D.Root>
);

export const Tabs = T.Root;
// After a mouse click the tab gives up focus, so the arrow keys keep moving through requests.
export const TabsList = ({ className, ...p }) => <T.List className={cn('flex items-center gap-1', className)} {...p} />;
export const Tab = ({ icon: Icon, count, rail, children, ...p }) => (
  <T.Trigger
    onClick={(e) => e.detail && e.currentTarget.blur()}
    className={cn(
      'relative flex items-center font-medium text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand data-[state=active]:bg-primary data-[state=active]:text-primary-foreground',
      rail
        ? 'w-full flex-col gap-1 rounded-lg px-1 py-2 text-xs leading-4'
        : 'h-9 gap-1.5 rounded-md px-3 whitespace-nowrap pointer-coarse:h-11',
    )}
    {...p}
  >
    <Icon className={rail ? 'size-5' : 'size-4'} strokeWidth={1.75} />
    {children}
    {count != null && (
      <span className={cn('num rounded-full bg-slate-200 px-1.5 leading-4 text-soft', rail && 'absolute top-1 right-1 text-[11px]')}>
        {count}
      </span>
    )}
  </T.Trigger>
);
export const Segment = ({ value, onChange, options }) => (
  <div role="group" className="inline-flex rounded-md bg-muted p-0.5">
    {options.map(([v, t]) => (
      <button
        key={v}
        type="button"
        aria-pressed={v === value}
        onClick={() => onChange(v)}
        className="rounded-[5px] px-2.5 text-xs leading-6 font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/50 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
      >
        {t}
      </button>
    ))}
  </div>
);

export const Accordion = ({ className, ...p }) => <A.Root className={cn('divide-y', className)} {...p} />;
// "before" sits in front of the row without being part of the button that opens it, so it can hold a checkbox.
export const Fold = ({ value, head, before, children, className }) => (
  <A.Item value={value}>
    <A.Header className="flex items-center">
      {before}
      <A.Trigger
        className={cn(
          'group flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left outline-none hover:bg-canvas focus-visible:ring-2 focus-visible:ring-brand/50 focus-visible:ring-inset',
          className,
        )}
      >
        {head}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
      </A.Trigger>
    </A.Header>
    <A.Content className={cn('pb-4', className)}>{children}</A.Content>
  </A.Item>
);

export function Code({ children }) {
  const [done, setDone] = useState(false);
  return (
    <div className="group relative my-2 rounded-lg border bg-canvas">
      <pre className="overflow-x-auto p-3 pr-11 font-mono text-xs leading-5 break-words whitespace-pre-wrap">{children}</pre>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Copy"
        className="absolute top-1.5 right-1.5"
        onClick={() =>
          navigator.clipboard.writeText(children).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          })
        }
      >
        {done ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}
// Lines of a diff as the server sends them: added, removed, unchanged, and a mark where unchanged lines were left out.
export const Diff = ({ lines }) =>
  lines.map((l, i) => (
    <div key={i} className={cn('px-4', { '+': 'bg-success-soft', '-': 'bg-danger-soft', '…': 'bg-canvas text-muted-foreground' }[l.op])}>
      {l.op === '…' ? '⋯' : `${l.op} ${l.text}`}
    </div>
  ));
export const Empty = ({ children, className }) => (
  <div className={cn('grid h-full place-content-center gap-2 p-8 text-center text-muted-foreground', className)}>{children}</div>
);
