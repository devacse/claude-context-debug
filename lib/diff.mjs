// Compares two requests of one session the way the prompt cache does: byte order, from the start.
// The cache can only reuse the part before the first difference, so that point explains most lost caches.
import { contextView } from './analyze.mjs';
import { profile } from './profile.mjs';

const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
const shared = (a, b, same = (x, y) => x === y) => {
  let i = 0;
  while (i < a.length && i < b.length && same(a[i], b[i])) i++;
  return i;
};

export function compare(session, ia, ib) {
  const main = session.mainRequests();
  const [ra, rb] = [main[ia], main[ib]];
  if (!ra || !rb) return null;
  const { carry, points, events } = profile(session);
  const [ca, cb] = [session.context(ra), session.context(rb)];
  if (!ca.hashes || !cb.hashes || !ca.shape || !cb.shape) return { a: ia, b: ib, missing: true };
  const [va, vb] = [contextView(session, ra, carry), contextView(session, rb, carry)];
  const tok = (chars) => Math.round(chars / cb.charsPerToken);

  // Tools are sent first, then the system prompt, then messages.
  const live = (s) => s.tools.filter((t) => !t.deferred);
  const [ta, tb] = [live(ca.shape), live(cb.shape)];
  const [sa, sb] = [ca.shape.system, cb.shape.system];
  const eq = (x, y) => x.digest === y.digest && x.name === y.name;
  const toolsKept = shared(ta, tb, eq);
  const toolsSame = toolsKept === ta.length && toolsKept === tb.length;
  const sysKept = toolsSame ? shared(sa, sb, eq) : 0;
  const setupSame = toolsSame && sysKept === sa.length && sysKept === sb.length;
  const kept = setupSame ? shared(ca.hashes, cb.hashes) : 0;
  const toolTokens = sum(tb, (t) => t.chars);
  const sent = sum(vb.items, (i) => i.tokens);

  let same = tok(sum(tb.slice(0, toolsKept), (t) => t.chars));
  let breaksAt = null;
  if (!toolsSame) breaksAt = { kind: 'tools', name: (tb[toolsKept] || ta[toolsKept]).name };
  else {
    same = tok(toolTokens + sum(sb.slice(0, sysKept), (s) => s.chars));
    if (!setupSame) breaksAt = { kind: 'system' };
    else {
      same += sum(vb.items, (i) => (i.msg >= 0 && i.msg < kept ? i.tokens : 0));
      if (kept < ca.hashes.length) breaksAt = { kind: 'messages', msg: kept };
    }
  }

  const was = new Map(ta.map((t) => [t.name, t]));
  const now = new Map(tb.map((t) => [t.name, t]));
  const setup = [
    ...tb.filter((t) => !was.has(t.name)).map((t) => ({ op: 'added', name: t.name, now: tok(t.chars), was: 0 })),
    ...ta.filter((t) => !now.has(t.name)).map((t) => ({ op: 'removed', name: t.name, now: 0, was: tok(t.chars) })),
    ...tb
      .filter((t) => was.has(t.name) && was.get(t.name).digest !== t.digest)
      .map((t) => ({ op: 'changed', name: t.name, now: tok(t.chars), was: tok(was.get(t.name).chars) })),
  ];
  const sys = (s) => s.map((x) => x.digest).join();
  if (sys(sa) !== sys(sb))
    setup.unshift({ op: 'changed', name: 'System prompt', system: true, now: tok(cb.shape.systemChars), was: tok(ca.shape.systemChars) });
  if (!toolsSame && !setup.some((x) => !x.system))
    setup.push({ op: 'moved', name: 'Tool order', now: tok(toolTokens), was: tok(toolTokens) });

  // A message that only moved, such as one kept through a compaction, is neither added nor removed.
  const [ha, hb] = [new Set(ca.hashes), new Set(cb.hashes)];
  const parts = (v) =>
    v.items.reduce(
      (a, i) => {
        a[i.part] += i.tokens;
        return a;
      },
      [0, 0, 0, 0, 0, 0],
    );
  const point = points[ib];
  // The strip shows request B in the order it was sent; neighbours of one type are merged.
  const strip = [];
  for (const i of [...vb.items].sort((x, y) => x.msg - y.msg || (y.kind === 'tools') - (x.kind === 'tools'))) {
    const end = strip.at(-1);
    if (end && end.part === i.part) end.tokens += i.tokens;
    else strip.push({ part: i.part, tokens: i.tokens });
  }
  return {
    a: ia,
    b: ib,
    exactA: ra.usage.total,
    exactB: rb.usage.total,
    sent,
    same: Math.min(same, sent),
    read: rb.usage.read,
    breaksAt,
    event: ib === ia + 1 && point.event != null ? events[point.event] : null,
    cost: point.cost,
    partsA: parts(va),
    partsB: parts(vb),
    strip,
    setup,
    setupA: ra.shapeHash,
    setupB: rb.shapeHash,
    removed: va.items.filter((i) => i.msg >= 0 && !hb.has(ca.hashes[i.msg])).map((i) => ({ ...i, edit: null })),
    added: vb.items.filter((i) => i.msg >= 0 && !ha.has(cb.hashes[i.msg])),
  };
}

// Line diff with two lines of context. Returns [{ op: ' ' | '+' | '-' | '…', text }].
export function lineDiff(a, b, around = 2) {
  const [x, y] = [a.split('\n'), b.split('\n')];
  const head = shared(x, y);
  const tail = Math.min(shared([...x].reverse(), [...y].reverse()), x.length - head, y.length - head);
  const [p, q] = [x.slice(head, x.length - tail), y.slice(head, y.length - tail)];
  const mid = [];
  if (p.length * q.length > 4e6) mid.push(...p.map((text) => ({ op: '-', text })), ...q.map((text) => ({ op: '+', text })));
  else {
    const w = q.length + 1;
    const len = new Uint32Array((p.length + 1) * w);
    for (let i = p.length - 1; i >= 0; i--)
      for (let j = q.length - 1; j >= 0; j--)
        len[i * w + j] = p[i] === q[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < p.length || j < q.length) {
      if (i < p.length && j < q.length && p[i] === q[j]) {
        mid.push({ op: ' ', text: p[i++] });
        j++;
      } else if (i < p.length && (j === q.length || len[(i + 1) * w + j] >= len[i * w + j + 1])) mid.push({ op: '-', text: p[i++] });
      else mid.push({ op: '+', text: q[j++] });
    }
  }
  const all = [
    ...x.slice(0, head).map((text) => ({ op: ' ', text })),
    ...mid,
    ...x.slice(x.length - tail).map((text) => ({ op: ' ', text })),
  ];
  const near = new Uint8Array(all.length);
  all.forEach((l, i) => {
    if (l.op !== ' ') near.fill(1, Math.max(0, i - around), i + around + 1);
  });
  const out = [];
  all.forEach((l, i) => {
    if (near[i]) out.push(l);
    else if (out.at(-1)?.op !== '…') out.push({ op: '…', text: '' });
  });
  return out;
}

// The full text of one tool or of the system prompt, read back from the session file.
export async function setupText(session, hash, name) {
  const ref = session.shapes.get(hash)?.ref;
  if (!ref) return null;
  const { shape } = await session.read(ref);
  if (name == null) return (shape.system || []).map((s) => s.text || '').join('\n\n');
  const t = (shape.tools || []).find((x) => x.name === name);
  if (!t) return '';
  const { description = '', ...rest } = t;
  return `${description}\n\n${JSON.stringify(rest, null, 2)}`;
}
