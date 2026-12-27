// Live capture: Claude Code can save the full body of every request and response itself. This switches that on and
// off with one line in the user's settings, and reads what was saved. Checked in Claude Code 2.1.358 against a local
// stand-in for the API: a running session picks the line up without a restart, the same line in a folder's settings
// is ignored, and taking the line out does not stop a running session. Setting it to "0" does, so a stop writes "0"
// first and takes the line out once running sessions have had time to see it.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readText, write } from './changes.mjs';
import { getIn, setIn } from './json-edit.mjs';
import { usageOf } from './session.mjs';
import { change, revert } from './settings.mjs';

const KEY = ['env', 'OTEL_LOG_RAW_API_BODIES'];
const SAVED = /^([\w-]+\.(request|response)\.json|index\.jsonl)$/; // the names Claude Code gives its files
const SHOWN = 300;
const json = async (file) => JSON.parse(await fs.promises.readFile(file, 'utf8'));

export class Capture {
  #sizes = new Map(); // file name -> bytes; a saved body never changes
  #entries = new Map(); // request id -> what the list shows
  #timer = null;

  // "settings" is the user's settings file, "store" this tool's own folder, "grace" how long a stop leaves the "0".
  constructor({ settings, store, limit = 2e9, grace = 10000 }) {
    Object.assign(this, { settings, limit, grace, full: false });
    this.dir = path.join(store, 'raw');
    this.stateFile = path.join(store, 'capture.json');
    this.value = `file:${this.dir.replaceAll('\\', '/')}`;
  }

  async #state() {
    return JSON.parse((await readText(this.stateFile)) || 'null');
  }

  // The settings file decides, not our own notes: the user may have edited it.
  async isOn() {
    const text = await readText(this.settings);
    return !!text && getIn(text, KEY) === this.value;
  }

  async start() {
    await this.finish(); // a stop that is still under way
    if (await this.isOn()) return;
    const was = await readText(this.settings);
    const now = was && getIn(was, KEY);
    if (now && now !== '0') throw new Error(`Your settings already save requests somewhere else: ${now}`);
    const { text, done } = change(was, [{ set: KEY, to: this.value }]);
    await fs.promises.mkdir(this.dir, { recursive: true });
    await write(this.stateFile, JSON.stringify({ since: new Date().toISOString(), created: was == null, steps: done }));
    await write(this.settings, text);
    this.full = false;
  }

  async stop() {
    if (!(await this.isOn())) return;
    const state = (await this.#state()) || { steps: [{ set: KEY, to: this.value, existed: 0 }] };
    await write(this.stateFile, JSON.stringify({ ...state, stopping: true, steps: state.steps.map((s) => ({ ...s, to: '0' })) }));
    await write(this.settings, setIn(await readText(this.settings), KEY, '0'));
    this.#timer = setTimeout(() => this.finish().catch(console.error), this.grace).unref();
  }

  // Second half of a stop: puts the settings back as they were. Also run at startup, in case we were closed in between.
  async finish() {
    clearTimeout(this.#timer);
    const state = await this.#state();
    if (!state?.stopping) return;
    const now = await readText(this.settings);
    if (now != null) {
      const text = revert(now, state.steps);
      await write(this.settings, state.created && !Object.keys(JSON.parse(text)).length ? null : text);
    }
    await write(this.stateFile, null);
  }

  // For when this tool is closed: Claude Code would go on saving by itself. "0" is written at once; "waiting" is told
  // that the rest takes a moment. If we are cut off before the end, the next start finishes it.
  async close(waiting) {
    await this.stop();
    if (!(await this.#state())?.stopping) return;
    waiting?.();
    await delay(this.grace);
    await this.finish();
  }

  // Deletes what was saved, and nothing else that may be in the folder.
  async clear() {
    for (const name of await this.#files()) await fs.promises.rm(path.join(this.dir, name), { force: true });
    this.#sizes.clear();
    this.#entries.clear();
    this.full = false;
  }

  async #files() {
    return (await fs.promises.readdir(this.dir).catch(() => [])).filter((name) => SAVED.test(name));
  }

  async bytes() {
    const names = await this.#files();
    for (const name of names) {
      if (this.#sizes.has(name) && name !== 'index.jsonl') continue;
      const size = (await fs.promises.stat(path.join(this.dir, name)).catch(() => null))?.size;
      if (size) this.#sizes.set(name, size);
    }
    return [...this.#sizes.values()].reduce((a, b) => a + b, 0);
  }

  // Bodies hold whole conversations, so they add up fast. Past the limit capture stops by itself.
  async guard() {
    if (!(await this.isOn()) || (await this.bytes()) < this.limit) return;
    await this.stop();
    this.full = true;
  }

  #file(name) {
    return path.join(this.dir, path.basename(name || ''));
  }

  // Reads the index Claude Code keeps, one line per answered request. A response is only opened the first time it is seen.
  async #read() {
    for (const line of ((await readText(path.join(this.dir, 'index.jsonl'))) || '').split('\n')) {
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue; // blank or half written
      }
      if (!o.request_id || this.#entries.has(o.request_id)) continue;
      const answer = await json(this.#file(o.response_file)).catch(() => null);
      this.#entries.set(o.request_id, {
        id: o.request_id,
        time: o.timestamp,
        session: o.session_id,
        source: o.query_source,
        model: o.model,
        files: [o.request_file, o.response_file],
        usage: answer?.usage ? usageOf(answer.usage) : null,
        stop: answer?.stop_reason ?? null,
      });
    }
    return this.#entries;
  }

  async status() {
    const [on, bytes, entries, state] = await Promise.all([this.isOn(), this.bytes(), this.#read(), this.#state()]);
    const list = [...entries.values()];
    return {
      on,
      since: on ? (state?.since ?? null) : null,
      full: this.full,
      limit: this.limit,
      bytes,
      count: list.length,
      dir: this.dir,
      line: `"env": { "${KEY[1]}": "${this.value}" }`,
      list: list
        .slice(-SHOWN)
        .reverse()
        .map(({ files, ...e }) => e),
    };
  }

  // One request and its response in full, or null when it was not captured or its files are gone.
  async bodies(id) {
    const e = (await this.#read()).get(id);
    if (!e) return null;
    try {
      const [request, response] = await Promise.all(e.files.map((f) => json(this.#file(f))));
      return { request, response };
    } catch {
      return null;
    }
  }
}
