// One question about git, asked before a personal file is written into a repository: would git leave it out?
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const up = (dir) => (path.dirname(dir) === dir ? [dir] : [dir, ...up(path.dirname(dir))]);

// True only when the file is inside a git repository and git would not ignore it, so it could be committed by accident.
// Without git, or outside a repository, the answer is false: there is nothing to warn about.
export function couldBeCommitted(file) {
  const above = up(path.dirname(path.resolve(file)));
  if (!above.some((d) => fs.existsSync(path.join(d, '.git')))) return Promise.resolve(false);
  const cwd = above.find((d) => fs.existsSync(d));
  // "check-ignore" ends with 1 when no rule matches, also for a file that does not exist yet.
  return new Promise((resolve) =>
    execFile('git', ['check-ignore', '-q', '--', path.resolve(file)], { cwd, timeout: 5000, windowsHide: true }, (e) =>
      resolve(e?.code === 1),
    ),
  );
}
