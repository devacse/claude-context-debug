import { editable, get, nextMark, seek, set, show, toggle, toggleNav } from './store.js';

export const keys = { move: null }; // the list on screen sets this
export const SHORTCUTS = [
  ['← →', 'Previous or next request'],
  ['[ ]', 'Previous or next cache loss or compaction'],
  ['↑ ↓', 'Move through items'],
  ['C', 'Compare with the previous request'],
  ['X', 'Remove or keep the selected item'],
  ['/', 'Filter items'],
  ['B', 'Show or hide conversations'],
  ['Ctrl K', 'Open a conversation'],
];
export function onKey(e) {
  const S = get();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    return set({ finder: !S.finder });
  }
  if (S.finder || !S.data || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t.matches?.('textarea,input')) {
    if (e.key === 'Escape') t.blur();
    return;
  }
  if (/Arrow|Page/.test(e.key) && t.closest?.('[role=tablist],[role=separator],[data-scroll]')) return; // tabs, resize handles and text keep their own arrow keys
  const run = {
    ArrowLeft: () => seek(S.at - 1),
    ArrowRight: () => seek(S.at + 1),
    '[': () => nextMark(-1),
    ']': () => nextMark(1),
    ArrowUp: () => keys.move?.(-1),
    ArrowDown: () => keys.move?.(1),
    PageUp: () => keys.move?.(-10),
    PageDown: () => keys.move?.(10),
    b: toggleNav,
    c: () => show(S.tab === 'compare' ? 'composition' : 'compare'),
    x: () => {
      const i = S.focus?.type === 'item' && editable(S.focus.i);
      if (i) toggle(i);
    },
    '/': () => {
      set({ tab: 'composition' });
      requestAnimationFrame(() => document.getElementById('find')?.focus());
    },
  }[e.key];
  if (run) {
    e.preventDefault();
    run();
  }
}
