// Chart sums with no dependencies, so the tests can run without installing anything.
export const compact = (x) => {
  if (x >= 1e9) return `${+(x / 1e9).toFixed(1)}B`;
  if (x >= 1e6) return `${+(x / 1e6).toFixed(1)}M`;
  if (x >= 1e4) return `${Math.round(x / 1e3)}K`;
  if (x >= 1e3) return `${+(x / 1e3).toFixed(1)}K`;
  return String(Math.round(x));
};

// Splits a rectangle into tiles whose areas match the values, keeping them close to square.
export function squarify(values, x, y, w, h) {
  const total = values.reduce((a, b) => a + b, 0);
  const out = [];
  if (!(total > 0) || w <= 0 || h <= 0) return values.map(() => ({ x, y, w: 0, h: 0 }));
  const areas = values.map((v) => (v / total) * w * h);
  let i = 0;
  while (i < areas.length) {
    const side = Math.min(w, h);
    let sum = 0;
    let worst = Infinity;
    let j = i;
    for (; j < areas.length; j++) {
      const next = sum + areas[j];
      const depth = next / side;
      let ratio = 1;
      for (let k = i; k <= j; k++) {
        const l = areas[k] / depth || 1e-9;
        ratio = Math.max(ratio, l / depth, depth / l);
      }
      if (ratio > worst) break;
      worst = ratio;
      sum = next;
    }
    const depth = side ? sum / side : 0;
    let at = 0;
    for (; i < j; i++) {
      const l = depth ? areas[i] / depth : 0;
      out.push(w >= h ? { x, y: y + at, w: depth, h: l } : { x: x + at, y, w: l, h: depth });
      at += l;
    }
    if (w >= h) {
      x += depth;
      w = Math.max(0, w - depth);
    } else {
      y += depth;
      h = Math.max(0, h - depth);
    }
  }
  return out;
}

export function ticks(max, count = 4) {
  const raw = Math.max(1, max) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) * mag);
  return Array.from({ length: Math.ceil(Math.max(1, max) / step) + 1 }, (_, i) => i * step);
}
