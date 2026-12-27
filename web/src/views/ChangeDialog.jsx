import { TriangleAlert } from 'lucide-react';
import { many, n } from '@/lib/format.js';
import { applyChange, proposeChange, set, useS } from '@/lib/store.js';
import { Button, Diff, Modal, Segment } from '@/ui';

// What a kind of change means, said before the diff.
const ABOUT = {
  settings: (r) =>
    `${
      r.shared
        ? 'This goes into the settings file that is shared with the project, so it changes what loads for teammates too.'
        : 'This goes into your personal settings file for this folder. Keep it out of git, and nobody else is affected.'
    } Claude Code reads it when the next conversation starts here.`,
  keep: () =>
    'Your own settings hide these for every folder. Each folder named below gets a line that switches them back on there. The files are written together, and Claude Code reads them when the next conversation starts.',
  move: () =>
    'The section leaves this file and is added to CLAUDE.local.md in the folder it names. That file was seen loading in real sessions of Claude Code 2.1.357 and 2.1.358, there and in the folders under it, but not in a controlled test. After the next conversation there, the folder’s page lists the files that loaded; if this one is missing, use Undo.',
};

// Where each item stays on after a "keep" change, folder by folder.
function Kept({ list }) {
  return (
    <ul className="space-y-1 px-4 pt-2">
      {list.map((k) => (
        <li key={k.name}>
          <b className="font-medium break-all">{k.name}</b>{' '}
          <span className="text-soft">
            {k.folders.length ? `stays on in ${many(k.folders.length, 'folder')}:` : 'is hidden in every folder.'}
          </span>
          {k.folders.map((f) => (
            <span key={f} className="block pl-4 font-mono text-xs break-all text-muted-foreground">
              {f}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

// One file of the change: its name, a warning where one is due, and the lines that change.
function FileDiff({ f }) {
  return (
    <div className="py-3">
      <div className="flex flex-wrap items-baseline gap-x-2 px-4 pb-1.5">
        <b className="min-w-0 font-semibold break-all">{f.file}</b>
        <span className="text-xs text-muted-foreground">{f.isNew ? 'new file' : 'existing file, everything else stays as it is'}</span>
      </div>
      {f.unignored && (
        <p className="mx-4 mb-2 flex gap-2 rounded-lg bg-warning-soft px-3 py-2 text-warning">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          This folder is a git repository, and git does not ignore this file, so it could be committed with your other changes. Add it to
          .gitignore if it should stay yours alone.
        </p>
      )}
      <div className="border-y font-mono text-xs leading-5 break-words whitespace-pre-wrap">
        {f.lines.length ? <Diff lines={f.lines} /> : <p className="px-4 py-2 font-sans text-muted-foreground">The file ends up empty.</p>}
      </div>
    </div>
  );
}

// The one place a file change is approved: the exact lines that would change, per file, before anything is written.
export default function ChangeDialog() {
  const c = useS((s) => s.change);
  if (!c) return null;
  const { request: r, view: v } = c;
  const close = () => set({ change: null });
  return (
    <Modal open onOpenChange={(o) => !o && close()} title="Look at the change" className="top-[6vh] w-[min(820px,94vw)]">
      <div className="flex max-h-[86vh] flex-col">
        <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
          <h3 className="text-sm font-semibold">{v?.title || 'Working out the change…'}</h3>
          {r.kind === 'settings' && (
            <span className="ml-auto">
              <Segment
                value={r.shared ? 'shared' : 'local'}
                onChange={(k) => proposeChange({ ...r, shared: k === 'shared' })}
                options={[
                  ['local', 'Only for me'],
                  ['shared', 'For everyone on the project'],
                ]}
              />
            </span>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {ABOUT[r.kind] && <p className="px-4 pt-3 text-soft">{ABOUT[r.kind](r)}</p>}
          {v?.kept && <Kept list={v.kept} />}
          {v?.files.map((f) => (
            <FileDiff key={f.file} f={f} />
          ))}
          {r.kind === 'settings' && v && (
            <p className="px-4 pb-3 text-xs text-muted-foreground">
              Expected: about {n(v.predicted)} fewer tokens at the start of each conversation here. A skill leaves Claude’s list but still
              runs when you type /name. A server that is switched off may be shown by Claude Code as blocked by policy; that is this
              setting. Checked with Claude Code 2.1.358.
            </p>
          )}
          {c.error && <p className="px-4 py-3 text-danger">{c.error}</p>}
        </div>
        <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
          <span className="mr-auto text-xs text-muted-foreground">A copy of each file is kept first, and Undo takes the change back.</span>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!v || c.busy} onClick={applyChange}>
            {c.busy && v ? 'Writing…' : 'Apply'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
