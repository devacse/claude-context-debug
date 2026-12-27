import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn.js';
import { compact, n, usd } from '@/lib/format.js';
import { squarify, ticks } from '@/lib/math.js';

export function useSize() {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const watch = useRef(null);
  const ref = useCallback((el) => {
    watch.current?.disconnect();
    if (!el) return;
    watch.current = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    watch.current.observe(el);
  }, []);
  return [ref, size];
}

// One tooltip follows the pointer for every chart.
export function useTip() {
  const [tip, setTip] = useState(null);
  const box = useRef(null);
  useEffect(() => {
    const el = box.current;
    if (!el || !tip) return;
    el.style.left = `${Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, tip.x + 14))}px`;
    el.style.top = `${Math.max(8, Math.min(innerHeight - el.offsetHeight - 8, tip.y + 14))}px`;
  });
  const bind = (title, rows) => ({
    onPointerMove: (e) => setTip({ x: e.clientX, y: e.clientY, title, rows }),
    onPointerLeave: () => setTip(null),
  });
  const node =
    tip &&
    createPortal(
      <div
        ref={box}
        className="pointer-events-none fixed z-50 max-w-80 rounded-lg border bg-background px-3 py-2 text-xs leading-5 shadow-lg"
      >
        {tip.title && <div className="font-medium break-words">{tip.title}</div>}
        {tip.rows.map(([v, name, slot], i) => (
          <div key={i} className="flex items-center gap-2">
            {slot && <span className={cn('size-2 shrink-0 rounded-[3px]', `bg-${slot}`)} />}
            <span className="text-muted-foreground">{name}</span>
            <span className="ml-auto pl-4 font-medium">{v}</span>
          </div>
        ))}
      </div>,
      document.body,
    );
  return { bind, node, hide: () => setTip(null), set: setTip };
}

const fit = (text, w) => (text.length * 6.6 + 16 <= w ? text : null);
const shorten = (text, w) => fit(text, w) || (w >= 60 ? `${text.slice(0, Math.floor((w - 16) / 6.6) - 1).replace(/[.\s]+$/, '')}…` : null);

// Groups are strips in a fixed order; items are tiles inside a strip. `mark` returns 'dim', 'cut' and 'on' flags.
export function Treemap({ width, height, groups, label, onPick, mark }) {
  const tip = useTip();
  const tiles = useMemo(() => {
    const shown = groups.filter((g) => g.items.some((i) => i.tokens > 0));
    const total = shown.reduce((a, g) => a + g.items.reduce((b, i) => b + i.tokens, 0), 0);
    let x = 0;
    return shown.map((g) => {
      const sum = g.items.reduce((a, i) => a + i.tokens, 0);
      const w = (sum / total) * width;
      let items = g.items.filter((i) => i.tokens > 0).sort((a, b) => b.tokens - a.tokens);
      if (items.length > 90) {
        const rest = items.slice(89);
        items = [...items.slice(0, 89), { name: `${rest.length} smaller items`, tokens: rest.reduce((a, i) => a + i.tokens, 0) }];
      }
      const out = {
        g,
        x,
        w,
        sum,
        tiles: squarify(
          items.map((i) => i.tokens),
          x,
          22,
          w,
          height - 22,
        ).map((r, k) => ({ r, it: items[k] })),
      };
      x += w;
      return out;
    });
  }, [groups, width, height]);
  if (width < 40 || height < 40) return null;
  return (
    <>
      <svg width={width} height={height} role="img" aria-label={label} className="block">
        {tiles.map(({ g, x, w, sum, tiles: list }) => (
          <g key={g.name}>
            <text x={x + 1} y={13} className="fill-foreground text-[12px] font-semibold">
              {fit(`${g.name} ${compact(sum)}`, w) ? (
                <>
                  {g.name}
                  <tspan dx={6} className="fill-muted-foreground font-medium">
                    {compact(sum)}
                    {w > 190 && ` · ${Math.round((w / width) * 100)}%`}
                  </tspan>
                </>
              ) : (
                fit(compact(sum), w)
              )}
            </text>
            {list.map(({ r, it }, k) => {
              const m = (it.item && mark?.(it.item)) || {};
              const text = r.h >= 22 && shorten(it.name, r.w);
              const ink = m.cut ? 'fill-danger line-through' : g.slot === 1 ? 'fill-white' : 'fill-slate-900';
              return (
                <g
                  key={k}
                  className={cn(
                    'transition-opacity',
                    it.item && onPick && 'cursor-pointer',
                    m.dim && 'opacity-20',
                    !m.dim && 'hover:brightness-108',
                  )}
                  onClick={
                    it.item && onPick
                      ? () => {
                          tip.hide();
                          onPick(it.item);
                        }
                      : undefined
                  }
                  {...tip.bind(it.note || it.name, [[n(it.tokens), 'tokens', g.slot], ...(it.extra ? [it.extra] : [])])}
                >
                  <rect
                    x={r.x + 1}
                    y={r.y + 1}
                    width={Math.max(0.5, r.w - 2)}
                    height={Math.max(0.5, r.h - 2)}
                    rx={Math.min(5, r.w / 4, r.h / 4)}
                    className={m.cut ? 'fill-danger-soft stroke-danger [stroke-dasharray:3_2]' : `fill-${g.slot}`}
                  />
                  {m.on && (
                    <rect
                      x={r.x + 2}
                      y={r.y + 2}
                      width={Math.max(0.5, r.w - 4)}
                      height={Math.max(0.5, r.h - 4)}
                      rx={Math.min(4, r.w / 4, r.h / 4)}
                      className="fill-none stroke-foreground stroke-[2.5]"
                    />
                  )}
                  {text && (
                    <text x={r.x + 8} y={r.y + 17} className={cn('pointer-events-none text-[12px] font-medium', ink)}>
                      {text}
                    </text>
                  )}
                  {text && r.h >= 40 && (
                    <text x={r.x + 8} y={r.y + 33} className={cn('pointer-events-none text-[11.5px] opacity-80', ink)}>
                      {compact(it.tokens)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        ))}
      </svg>
      {tip.node}
    </>
  );
}

const tickText = (t, max) => (max >= 1e4 ? (t ? (t >= 1e6 ? `${+(t / 1e6).toFixed(2)}M` : `${+(t / 1e3).toFixed(1)}K`) : '0') : n(t));
const Frame = ({ width, L, R, max, Y, count }) =>
  ticks(max, count).map((t) => (
    <g key={t}>
      <line x1={L} x2={width - R} y1={Y(t)} y2={Y(t)} className={t ? 'stroke-slate-100' : 'stroke-slate-300'} />
      <text x={L - 8} y={Y(t) + 4} textAnchor="end" className="fill-muted-foreground text-xs">
        {tickText(t, max)}
      </text>
    </g>
  ));

// What the context held at every request, with a mark wherever the cache was lost. Click or drag to move.
function Fade({ places, calm, X, from, to, top, height }) {
  const wide = places.map(([a, b]) => [Math.max(from, X(a) - 7), Math.min(to, X(b) + 7)]); // a single request would be too thin to see
  const gaps = [];
  let x = from;
  for (const [a, b] of [...wide, [to, to]]) {
    if (a > x) gaps.push([x, a]);
    x = Math.max(x, b);
  }
  return (
    <>
      {gaps.map(([a, b]) => (
        <rect key={a} x={a} y={top} width={b - a} height={height} className="fill-background" opacity={0.75} />
      ))}
      {wide.map(([a, b]) => (
        <rect
          key={a}
          x={a}
          y={top}
          width={b - a}
          height={height}
          className={calm ? 'fill-brand/10 stroke-brand/60' : 'fill-danger/10 stroke-danger/50'}
        />
      ))}
    </>
  );
}
// "spot" keeps one part bright and fades the rest: { places: [[first, last]] } or { layer }. "calm" places are not a problem.
export function Timeline({ width, height: H, points, names, events, at, base, spot, onPick }) {
  const tip = useTip();
  const [over, setOver] = useState(null);
  const [L, R, T, B] = [66, 14, 26, 38]; // the lane under the areas shows what had to be processed
  const top = useMemo(() => ticks(Math.max(1, ...points.map((p) => p.total)), 3).at(-1), [points]);
  const X = (i) => L + (points.length > 1 ? i / (points.length - 1) : 0.5) * (width - L - R);
  const Y = (v) => H - B - (v / top) * (H - B - T);
  const still = useMemo(() => {
    // Requests without a full record go into a grey layer instead of being guessed.
    const rows = points.map((p) => (p.parts ? [...p.parts, 0] : [...names.map(() => 0), p.total]));
    const sum = points.map(() => 0);
    const pt = (v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`;
    const layers = [];
    const most = Math.max(1, ...points.map((p) => p.fresh || 0));
    const lost = new Set(events.filter((e) => e.cause !== 'compaction').map((e) => e.i));
    const thick = Math.max(2, Math.min(8, ((width - L - R) / points.length) * 0.7));
    const cols = new Map(); // one bar per pixel column, keeping the largest
    points.forEach((p, i) => {
      const x = Math.round(X(i) / 3) * 3;
      const c = cols.get(x);
      if (!c || p.fresh > c.v || lost.has(i)) cols.set(x, { v: Math.max(p.fresh || 0, c?.v || 0), bad: c?.bad || lost.has(i) });
    });
    for (let k = 0; k <= names.length; k++) {
      if (!rows.some((r) => r[k])) continue;
      const low = sum.map(pt).reverse();
      rows.forEach((r, i) => {
        sum[i] += r[k];
      });
      layers.push(
        <path
          key={k}
          d={`M${sum.map(pt).join('L')}L${low.join('L')}Z`}
          opacity={spot?.layer != null && spot.layer !== k ? 0.2 : 1}
          className={cn('stroke-background stroke-[0.75]', k < names.length ? `fill-${k + 1}` : 'fill-slate-300')}
        />,
      );
    }
    return (
      <>
        <Frame width={width} L={L} R={R} max={top} Y={Y} count={3} />
        {layers}
        {spot?.places && <Fade places={spot.places} calm={spot.calm} X={X} from={L} to={width - R} top={T} height={H - B - T} />}
        <text x={L - 8} y={H - 8} textAnchor="end" className="fill-muted-foreground text-xs">
          Processed
        </text>
        <line x1={L} x2={width - R} y1={H - 3} y2={H - 3} className="stroke-slate-300" />
        {[...cols].map(([x, c]) => {
          const h = Math.max(1, (c.v / most) * 24);
          return (
            <rect key={x} x={x - thick / 2} y={H - 3 - h} width={thick} height={h} className={c.bad ? 'fill-danger' : 'fill-slate-400'} />
          );
        })}
        {events.map((e) => (
          <g key={e.i} className={e.cause === 'compaction' ? 'text-slate-400' : 'text-danger'}>
            <line x1={X(e.i)} x2={X(e.i)} y1={T - 2} y2={H - B} stroke="currentColor" opacity={0.45} />
            <path d={`M${X(e.i) - 4.5},${T - 9}h9l-4.5,7z`} fill="currentColor" />
          </g>
        ))}
      </>
    );
  }, [points, events, width, H, top, spot]);
  const near = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - box.left - L) / (width - L - R)) * (points.length - 1))));
    if (e.clientY - box.top > T) return i;
    const reach = Math.ceil((8 * points.length) / (width - L - R)); // over the marks, snap to the nearest one
    return events.filter((x) => Math.abs(x.i - i) <= reach).sort((a, b) => Math.abs(a.i - i) - Math.abs(b.i - i))[0]?.i ?? i;
  };
  const move = (e) => {
    const i = near(e);
    if (e.buttons & 1) onPick(i);
    const p = points[i];
    const lost = events.find((x) => x.i === i);
    setOver(i);
    tip.set({
      x: e.clientX,
      y: e.clientY,
      title: `Request ${n(i + 1)}${lost ? ` · ${lost.title}` : ''}`,
      rows: [
        [n(p.total), 'Total'],
        ...(p.parts || []).map((v, k) => [n(v), names[k], k + 1]).filter((r) => r[0] !== '0'),
        [n(p.fresh), 'Processed, not from cache'],
        [usd(p.cost), 'Cost'],
      ],
    });
  };
  if (width < 80) return null;
  const tag = n(at + 1);
  const w = tag.length * 7 + 14;
  const x = Math.max(w / 2 + 1, Math.min(width - 1 - w / 2, X(at)));
  return (
    <>
      <svg
        width={width}
        height={H}
        role="img"
        aria-label="Context by type at each request"
        className="block cursor-ew-resize touch-none select-none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          onPick(near(e));
        }}
        onPointerMove={move}
        onPointerLeave={() => {
          setOver(null);
          tip.hide();
        }}
      >
        {still}
        {over != null && <line x1={X(over)} x2={X(over)} y1={T} y2={H - B} className="stroke-foreground/40" />}
        {base != null && base !== at && (
          <g transform={`translate(${X(base)},0)`}>
            <line y1={18} y2={H - B} className="stroke-slate-600 stroke-[1.5] [stroke-dasharray:3_3]" />
            <rect x={-9} y={H - B - 21} width={18} height={18} rx={5} className="fill-slate-600" />
            <text y={H - B - 8} textAnchor="middle" className="fill-white text-xs font-semibold">
              A
            </text>
          </g>
        )}
        <line x1={X(at)} x2={X(at)} y1={17} y2={H - B} className="stroke-foreground stroke-[1.5]" />
        <rect x={x - w / 2} y={0} width={w} height={18} rx={5} className="fill-foreground" />
        <text x={x} y={13} textAnchor="middle" className="fill-white text-xs font-semibold">
          {tag}
        </text>
      </svg>
      {tip.node}
    </>
  );
}

// The request in the order it was sent, over what was unchanged and what the cache returned.
export function PrefixChart({ width, c, names }) {
  const tip = useTip();
  const L = 112;
  const W = width - L;
  if (W < 60) return null;
  const X = (v) => L + Math.min(1, v / Math.max(1, c.sent)) * W;
  const got = Math.min(c.sent, (c.read / Math.max(1, c.exactB)) * c.sent);
  const cut = X(c.same);
  let at = 0;
  const bar = (y, v, name, cls, note) => (
    <g
      {...tip.bind(note, [
        [n(v), 'Tokens'],
        [n(c.sent - v), 'After that'],
      ])}
    >
      <text x={0} y={y + 14} className="fill-muted-foreground text-[12px]">
        {name}
      </text>
      <rect x={L} y={y} width={W} height={20} rx={4} className="fill-slate-100" />
      <rect x={L} y={y} width={Math.max(0, X(v) - L)} height={20} rx={4} className={cls} />
    </g>
  );
  return (
    <>
      <svg width={width} height={102} role="img" aria-label="Unchanged and cached parts of the request">
        <text x={0} y={14} className="fill-muted-foreground text-[12px]">
          Sent, in order
        </text>
        {c.strip.map((s, i) => {
          const x = X(at);
          at += s.tokens;
          return (
            <rect
              key={i}
              x={x}
              y={0}
              width={Math.max(0.4, X(at) - x)}
              height={20}
              className={`fill-${s.part + 1}`}
              {...tip.bind(names[s.part], [[n(s.tokens), 'Tokens in this stretch', s.part + 1]])}
            />
          );
        })}
        {bar(26, c.same, 'Unchanged', 'fill-slate-400', 'Same as request A, from the start')}
        {bar(52, got, 'Read from cache', 'fill-success', 'Read from cache')}
        {c.same < c.sent * 0.995 && (
          <>
            <line x1={cut} x2={cut} y1={0} y2={80} className={cn('stroke-[1.5]', c.breaksAt ? 'stroke-danger' : 'stroke-slate-500')} />
            <text
              x={cut}
              y={95}
              textAnchor={cut > L + W * 0.7 ? 'end' : cut < L + 70 ? 'start' : 'middle'}
              className="fill-foreground text-[12px] font-medium"
            >
              {c.breaksAt ? 'First difference' : 'New content'} at {compact(c.same)}
            </text>
          </>
        )}
      </svg>
      {tip.node}
    </>
  );
}

// One dot per session, to see whether startup size is going up or down.
export function Trend({ width, starts, current, onPick }) {
  const tip = useTip();
  const [H, L, R, T, B] = [180, 46, 12, 12, 26];
  if (width < 80) return null;
  const t0 = Date.parse(starts[0].time);
  const t1 = Math.max(t0 + 1, Date.parse(starts.at(-1).time));
  const top = ticks(Math.max(...starts.map((p) => p.tokens))).at(-1);
  const X = (t) => L + 8 + ((Date.parse(t) - t0) / (t1 - t0)) * (width - L - R - 8);
  const Y = (v) => H - B - (v / top) * (H - B - T);
  const day = (t) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
  return (
    <>
      <svg width={width} height={H} role="img" aria-label="Startup tokens of each session">
        <Frame width={width} L={L} R={R} max={top} Y={Y} />
        {[...starts]
          .sort((a, b) => (a.id === current) - (b.id === current))
          .map((p) => (
            <circle
              key={p.id}
              cx={X(p.time)}
              cy={Y(p.tokens)}
              r={p.id === current ? 7 : 4.5}
              className={cn('cursor-pointer stroke-background stroke-2', p.id === current ? 'fill-foreground' : 'fill-1 opacity-75')}
              onClick={() => onPick(p.id)}
              {...tip.bind(`${day(p.time)}${p.cwd ? ` · ${p.cwd.split(/[\\/]/).slice(-2).join('/')}` : ''}`, [
                [n(p.tokens), 'Tokens at startup'],
              ])}
            />
          ))}
        <text x={L} y={H - 6} className="fill-muted-foreground text-xs">
          {day(starts[0].time)}
        </text>
        <text x={width - R} y={H - 6} textAnchor="end" className="fill-muted-foreground text-xs">
          {day(starts.at(-1).time)}
        </text>
      </svg>
      {tip.node}
    </>
  );
}
export const Meter = ({ value, max, className }) => (
  <span className="block h-1.5 overflow-hidden rounded-full bg-slate-100">
    <span
      className={cn('block h-full rounded-full bg-foreground', className)}
      style={{ width: `${Math.max(1, (value / Math.max(max, 1e-9)) * 100)}%` }}
    />
  </span>
);
