// What a set of chosen items takes off the startup size. No imports: the page uses this file too.
// A plugin stands for its parts, and the description cap only counts the skills that stay.
export function saving(items, chosen) {
  const on = new Set(chosen);
  const gone = new Set(items.filter((i) => on.has(i.id)).flatMap((i) => [i.id, ...(i.parts || [])]));
  let tokens = 0;
  for (const i of items) {
    if (i.kind === 'plugin' || i.kind === 'cap') continue;
    if (gone.has(i.id)) tokens += i.tokens;
    else if (on.has('cap') && i.kind === 'skill') tokens += i.cut || 0;
  }
  return tokens;
}
