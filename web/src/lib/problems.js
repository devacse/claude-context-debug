// Which problem is open, and which requests it touches.
export const currentProblem = (d, id) => d.problems.find((p) => p.id === id) || d.problems.find((p) => !p.normal) || d.problems[0];

// Neighbouring requests as [first, last] pairs. Empty when a problem has no place of its own.
export function placesOf(d, p) {
  const at = p.events || (p.id === 'long' ? d.profile.points.flatMap((x, i) => (x.total > p.above ? [i] : [])) : []);
  const out = [];
  for (const i of at) {
    if (out.length && out.at(-1)[1] === i - 1) out.at(-1)[1] = i;
    else out.push([i, i]);
  }
  return out;
}
