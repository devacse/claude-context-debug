import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canOpen, openClaude, outerEnv } from '../lib/terminal.mjs';

test('the new window is not part of the Claude Code session that started this tool', () => {
  const own = { PATH: 'x', CLAUDE_CONFIG_DIR: 'y', CLAUDE_CODE_USE_BEDROCK: '1' };
  assert.deepEqual(outerEnv({ ...own, CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_CODE_ENTRYPOINT: 'cli', AI_AGENT: 'a' }), own);
  assert.deepEqual(outerEnv(own), own);
});
test('a folder that is gone, or a path that could break the command, is refused', async () => {
  await assert.rejects(openClaude({ cwd: '/no/such/folder', file: 'a.jsonl' }), /no longer exists/);
  await assert.rejects(openClaude({ file: 'a.jsonl' }), /no longer exists/);
  await assert.rejects(openClaude({ cwd: os.tmpdir(), file: 'a" & calc "' }), /cannot be used/);
});
test('a window opens in the folder with the file', { skip: (!canOpen || !!process.env.CI) && 'Needs a Windows desktop' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx & term-'));
  const out = path.join(dir, 'out.txt');
  fs.writeFileSync(
    path.join(dir, 'stand-in.cmd'),
    '@echo off\r\n(echo "%CD%"\r\necho %*\r\necho [%CLAUDECODE%])> out.tmp\r\nmove out.tmp out.txt >nul\r\nexit\r\n',
  );
  await openClaude({ cwd: dir, file: 'C:/some folder/a.jsonl', program: '.\\stand-in.cmd' });
  for (let i = 0; i < 100 && !fs.existsSync(out); i++) await new Promise((r) => setTimeout(r, 100));
  const [cwd, args, inner] = fs.readFileSync(out, 'utf8').split(/\r?\n/);
  assert.equal(fs.realpathSync(JSON.parse(cwd.replaceAll('\\', '/'))), fs.realpathSync(dir));
  assert.equal(args, '--resume "C:/some folder/a.jsonl"');
  assert.equal(inner, '[]');
  await new Promise((r) => setTimeout(r, 300)); // the window still has the folder open for a moment
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
