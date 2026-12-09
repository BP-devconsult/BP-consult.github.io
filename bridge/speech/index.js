// The bridge's ears and voice. The speech engine runs in a process of its own (worker.js), so that a crash or a long
// calculation there never stops the bridge: a request then fails, the engine is started again, and typed chat goes on.
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { missing } from './models.js';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'worker.js');
const require = createRequire(import.meta.url);

/** What the room is told when no engine is set up on this computer. */
export const NOT_SET_UP = 'Voice is not set up on this computer. In the bridge folder run: npm install, then npm run voice-setup';
const SWITCHED_OFF = 'Voice is switched off in the bridge\'s config.json.';
/** state().problem while the engine loads its models. */
export const STARTING = 'The speech engine is starting. Try again in a moment.';
const STOPPED = 'The speech engine stopped. It is starting again.';
const KEEPS_STOPPING = 'The speech engine keeps stopping. Restart the bridge to try again.';
const TOO_LONG = 'The speech engine took too long.';
const CLOSED = 'The speech engine is closed.';
const CANNOT = { transcribe: 'The speech engine on this computer cannot hear.', speak: 'The speech engine on this computer cannot speak.' };

/** After this many ends within a minute the engine is left off. */
const MAX_ENDS_A_MINUTE = 5;
const DEFAULT_LIMITS = { hearMs: 60_000, speakMs: 120_000, restartMs: 1000 };

/**
 * Which engine a bridge runs, from the `speech` entry of its config.json.
 *   engine 'auto' (the default) or 'sherpa': the real engine when all its model files are in `modelsDir`, else none,
 *     with the reason that says how to set voice up
 *   engine 'none': no voice
 *   any other value: the path of an engine module, loaded with `speech.settings` (the tests' stand-in)
 * `threads` (1 to 16) is how many processor threads each model may use. Unless it is set: half of this computer's
 * threads, at least 2 and at most 4. On the PC (8 threads), on battery, 4 heard 15 to 18 % faster than 2, and 8 were
 * no faster than 4 (2026-12-09).
 * @param lacking      (dir) => the model files that are not there: models.js's `missing`, or a test's stand-in
 * @param parallelism  how many threads this computer's processor runs at once
 * @returns {{ engine: string, settings: object, reason: string }}  what createSpeech takes
 */
export function resolveEngine(speech, modelsDir, lacking = missing, { parallelism = os.availableParallelism() } = {}) {
  const wanted = (speech && speech.engine) || 'auto';
  if (wanted === 'none') return { engine: 'none', settings: {}, reason: SWITCHED_OFF };
  if (wanted !== 'auto' && wanted !== 'sherpa') return { engine: String(wanted), settings: speech.settings || {}, reason: '' };
  if (lacking(modelsDir).length > 0) return { engine: 'none', settings: {}, reason: NOT_SET_UP };
  const threads = speech && Number.isInteger(speech.threads) && speech.threads >= 1 && speech.threads <= 16 ? speech.threads
    : Math.min(4, Math.max(2, Math.floor(parallelism / 2)));
  return { engine: 'sherpa', settings: { modelsDir, threads }, reason: '' };
}

/**
 * The environment for the engine's process: `env`, with the folders of the two packages' native parts in front of
 * the path where the system looks for libraries. Linux only finds the libraries a native part needs there
 * (LD_LIBRARY_PATH, read when a process starts: one more reason for a process of its own); on Windows they lie
 * beside it and the path is a second chance. Answers `env` itself when neither package is installed.
 */
export function engineEnv(env = process.env, { platform = process.platform, arch = process.arch, resolve = require.resolve, delimiter = path.delimiter, dirname = path.dirname } = {}) {
  const system = platform === 'win32' ? 'win' : platform; // the packages say win, not win32
  const folders = [];
  for (const name of [`sherpa-onnx-${system}-${arch}`, `piper-phonemize-${system}-${arch}`]) {
    try { folders.push(dirname(resolve(name + '/package.json'))); } catch { /* not installed */ }
  }
  if (folders.length === 0) return env;
  // Windows has one path whatever its capitals (Path, PATH): write to the name that is there, never a second one.
  const key = platform === 'win32' ? Object.keys(env).find((name) => name.toUpperCase() === 'PATH') || 'Path' : 'LD_LIBRARY_PATH';
  return { ...env, [key]: [...folders, ...(env[key] ? [env[key]] : [])].join(delimiter) };
}

/**
 * @param engine    'none', 'sherpa', or the path of an engine module
 * @param settings  handed to the engine's createEngine
 * @param reason    what state().problem says when engine is 'none'
 * @param log       (line) => void: what the engine's process prints, and what happens to it
 * @param onState   (state) => void: called whenever state() changes
 * @param limits    { hearMs, speakMs, restartMs }: how long one request may take, and the first pause before a restart
 * @param env       the engine process's environment (default: this process's, plus where the native parts lie)
 * @returns {{
 *   state(): { hear: boolean, speak: boolean, problem: string },
 *   transcribe(pcm: Int16Array, rate: number): Promise<string>,
 *   speak(text: string, onAudio: (pcm: Int16Array, rate: number) => void): { done: Promise<void>, stop(): void },
 *   close(): Promise<void>,
 * }}
 */
export function createSpeech({ engine = 'none', settings = {}, reason = NOT_SET_UP, log = () => {}, onState = null, limits = {}, env = engineEnv() } = {}) {
  const limit = { ...DEFAULT_LIMITS, ...limits };
  let state = { hear: false, speak: false, problem: engine === 'none' ? reason : STARTING };
  let child = null;     // the engine's process
  let ready = false;    // it has loaded its engine
  let unusable = false; // it said that it cannot load: starting again would not help
  let closed = false;
  let running = null;   // the request the engine is working on
  const queue = [];     // the requests behind it
  const ends = [];      // when the process ended by itself, for the last minute
  let nextId = 1;
  let gone = Promise.resolve(); // resolves when the current process has ended

  function setState(next) {
    if (next.hear === state.hear && next.speak === state.speak && next.problem === state.problem) return;
    state = next;
    if (onState) { try { onState({ ...state }); } catch { /* a listener's problem is not the engine's */ } }
  }

  function settle(request, error, value) {
    clearTimeout(request.timer);
    if (running === request) running = null;
    if (error) request.reject(error); else request.resolve(value);
  }

  function failAll(message) {
    const waiting = running ? [running, ...queue] : [...queue];
    queue.length = 0;
    for (const request of waiting) settle(request, new Error(message));
  }

  function pump() {
    if (running || !ready || queue.length === 0) return;
    const request = running = queue.shift();
    child.send({ op: request.op, id: request.id, ...request.payload });
    request.timer = setTimeout(() => {
      // The engine is stuck on this one: take it down. Its end starts a new one.
      log(`speech: no answer after ${request.op === 'transcribe' ? limit.hearMs : limit.speakMs} ms, stopping the engine`);
      settle(request, new Error(TOO_LONG));
      if (child) child.kill('SIGKILL');
    }, request.op === 'transcribe' ? limit.hearMs : limit.speakMs);
  }

  function fromEngine(m) {
    if (!m || typeof m !== 'object') return;
    if (m.op === 'ready') {
      if (m.problem) { unusable = true; setState({ hear: false, speak: false, problem: String(m.problem) }); log('speech: the engine cannot load: ' + m.problem); return; }
      ready = true;
      setState({ hear: !!m.hear, speak: !!m.speak, problem: '' });
      log(`speech: the engine is ready (hear: ${!!m.hear}, speak: ${!!m.speak})`);
      return pump();
    }
    if (!running || m.id !== running.id) return;
    if (m.op === 'audio') {
      if (!running.stopped) { try { running.onAudio(m.pcm, m.rate); } catch { /* a listener's problem is not the engine's */ } }
      return;
    }
    if (m.op === 'text') settle(running, null, String(m.text ?? ''));
    else if (m.op === 'done') settle(running, null, undefined);
    else if (m.op === 'failed') settle(running, new Error(String(m.message || 'The speech engine failed.')));
    pump();
  }

  function printed(stream) {
    let rest = '';
    stream.setEncoding('utf8');
    stream.on('data', (text) => {
      const lines = (rest + text).split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) if (line.trim()) log('speech: ' + line);
    });
    stream.on('end', () => { if (rest.trim()) log('speech: ' + rest); });
  }

  function ended(code, signal) {
    child = null;
    ready = false;
    if (closed) return;
    failAll(unusable ? state.problem : STOPPED);
    if (unusable) return;
    const now = Date.now();
    ends.push(now);
    while (ends.length && now - ends[0] > 60_000) ends.shift();
    log(`speech: the engine's process ended (${signal || 'code ' + code})`);
    if (ends.length >= MAX_ENDS_A_MINUTE) return setState({ hear: false, speak: false, problem: KEEPS_STOPPING });
    setState({ hear: false, speak: false, problem: STOPPED });
    setTimeout(start, Math.min(30_000, limit.restartMs * 2 ** (ends.length - 1)));
  }

  function start() {
    if (closed || child) return;
    // execArgv: [] so that the engine's process does not take over the bridge's own node switches (--inspect would
    // ask for a port that is taken, --eval has nothing to run).
    child = fork(WORKER, [], { serialization: 'advanced', stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env, execArgv: [] });
    printed(child.stdout);
    printed(child.stderr);
    child.on('message', fromEngine);
    gone = new Promise((done) => child.once('exit', (code, signal) => { ended(code, signal); done(); }));
    child.on('error', (e) => log('speech: ' + e.message));
    child.send({ op: 'start', engine, settings });
  }

  /** Why a request cannot be taken right now, or '' when it can. */
  function refusal(op) {
    if (closed) return CLOSED;
    if (!ready) return state.problem || STARTING;
    if (!(op === 'transcribe' ? state.hear : state.speak)) return CANNOT[op];
    return '';
  }

  function ask(op, payload, onAudio) {
    const request = { id: nextId++, op, payload, onAudio, stopped: false, timer: null };
    const done = new Promise((resolve, reject) => { request.resolve = resolve; request.reject = reject; });
    const no = refusal(op);
    if (no) request.reject(new Error(no));
    else { queue.push(request); pump(); }
    return { request, done };
  }

  if (engine !== 'none') start();

  return {
    state: () => ({ ...state }),

    transcribe(pcm, rate) { return ask('transcribe', { pcm, rate }).done; },

    speak(text, onAudio) {
      const { request, done } = ask('speak', { text: String(text) }, onAudio);
      return {
        done,
        /** Ends the text early: nothing more reaches onAudio, and `done` resolves once the engine has let go. */
        stop() {
          if (request.stopped) return;
          request.stopped = true;
          const waiting = queue.indexOf(request);
          if (waiting >= 0) { queue.splice(waiting, 1); request.resolve(); }
          else if (running === request && child) child.send({ op: 'stop', id: request.id });
        },
      };
    },

    /** Ends the engine's process. Resolves when it is gone. */
    close() {
      if (!closed) {
        closed = true;
        failAll(CLOSED);
        if (child) child.kill();
      }
      return gone;
    },
  };
}
