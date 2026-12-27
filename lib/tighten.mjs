// Asks the local Claude Code program for a shorter version of one instruction file.
// It runs only when the user asks, sends that one file and nothing else, and its answer is only ever a proposal.
import { spawn } from 'node:child_process';

const TASK = `This is an instruction file that Claude Code loads into every conversation, so every word costs tokens each time.
Rewrite each numbered section so it says the same in fewer words.
- Keep every instruction, limit, name, path, command and number. Add nothing.
- Join instructions that repeat each other. Drop only text that instructs nothing.
- Keep each section's heading line exactly as it is.
- A section that is already tight comes back unchanged.
Answer with JSON only, without a code fence:
{"sections":[{"n":1,"text":"the whole new section, heading included","dropped":["every sentence or instruction you removed, word for word"],"merged":["every place where you joined instructions, in a few words"]}]}`;

export const question = (sections) =>
  `${TASK}\n\n${sections.map((s, i) => `<section n="${i + 1}">\n${s.trim()}\n</section>`).join('\n\n')}\n`;

// Safe mode loads no CLAUDE.md, skills, plugins, servers or hooks, so the request is small and only holds the file.
// The question goes in through stdin: nothing of the file ends up on a command line or in a saved session.
function run(prompt, { timeout = 240000 } = {}) {
  return new Promise((resolve, reject) => {
    // One fixed command line through the shell, which also finds a claude installed as a script.
    const child = spawn('claude -p --safe-mode --no-session-persistence --model sonnet --output-format json --tools ""', {
      shell: true,
      windowsHide: true,
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Claude took too long to answer'));
    }, timeout);
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      err += d;
    });
    child.on('error', () => {
      clearTimeout(timer);
      reject(new Error('Could not start the claude program. Is Claude Code installed and on your PATH?'));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`Claude stopped with an error: ${(err || out).trim().slice(-300) || `exit code ${code}`}`));
    });
    child.stdin.end(prompt);
  });
}

// sections: the texts to tighten, in order. Returns Claude's answer as { sections: [{ n, text, dropped, merged }] }.
export async function tighten(sections, ask = run) {
  const reply = JSON.parse(await ask(question(sections)));
  if (reply.is_error) throw new Error(`Claude could not answer: ${String(reply.result).slice(0, 300)}`);
  const body = String(reply.result ?? '');
  try {
    return JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1));
  } catch {
    throw new Error('Claude did not answer in the form that was asked for. Try again.');
  }
}
