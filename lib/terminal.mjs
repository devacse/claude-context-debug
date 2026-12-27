// Opens Claude Code in a new terminal window. Only Windows so far; elsewhere the page shows the command to run.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

export const canOpen = process.platform === 'win32';

// When this tool was itself started by Claude Code, the new window must not take itself for a part of that session.
const INNER =
  /^(CLAUDECODE|AI_AGENT|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_(BRIDGE|CHILD|ENTRYPOINT|EXECPATH|MESSAGING|SESSION|SSE|STARTER)\w*)$/;
export const outerEnv = (env) => (env.CLAUDECODE ? Object.fromEntries(Object.entries(env).filter(([k]) => !INNER.test(k))) : env);

// "file" is always one this tool named. The folder comes from the conversation, so it never becomes part of the command.
export async function openClaude({ cwd, file, program = 'claude' }) {
  if (!fs.existsSync(cwd || '')) throw new Error(`The folder ${cwd || 'of this conversation'} no longer exists`);
  if (/["%\r\n]/.test(file)) throw new Error('The path of the smaller version cannot be used in a command');
  const child = spawn('cmd.exe', ['/d', '/s', '/c', `"start "Claude Code" cmd /k ${program} --resume "${file}""`], {
    cwd,
    env: outerEnv(process.env),
    stdio: 'ignore',
    windowsHide: true,
    windowsVerbatimArguments: true,
  });
  const code = await new Promise((resolve, reject) => child.once('error', reject).once('exit', resolve));
  if (code) throw new Error('Windows could not open a terminal window');
}
