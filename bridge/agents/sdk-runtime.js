// The Agent SDK form of the runtime (design decision 9): one query per run, read by one loop, behind the contract of
// runtime.js. The SDK is loaded with a dynamic import only when an agent starts (never here at the top), and tests hand in
// a stand-in module. Cards go to the person through `askPerson`; nothing here answers a card by itself.
import path from 'node:path';
import { execFile } from 'node:child_process';
import { checkStartOptions, checkRequest, answerMeaning, PERMISSION_MODES } from './runtime.js';

/** What a person reads when the SDK is missing, and when Claude Code is missing. */
export const NO_SDK = 'The Agent SDK is not installed on the PC. In the folder bridge\\agents\\sdk, run npm install --omit=optional --ignore-scripts, then start the agent again.';
export const NO_CLAUDE = 'Claude Code was not found on the PC. Install Claude Code, or write the full path of claude.exe into agents.claudePath in config.json, then start the agent again.';
/** The words the agent gets back (the agent reads them, the person does not). */
export const DENIED = 'The person said no.';
export const WITHDRAWN = 'The person stopped the agent before answering.';
export const UNANSWERED = 'The person did not answer the question.';
export const UNSHOWABLE = 'The question could not be shown to the person. Ask it again with two to four choices.';
/** How long a stop waits for the program's own end of the turn (A1-16 wants the stop within 2 s). */
export const STOP_MS = 1500;
/** How long a turn may hear nothing from the program before it counts as offline (check S3 saw no end within 15 s). */
export const SILENT_MS = 45_000;
/** The code of the warning the SDK prints when allowed tools shadow `canUseTool`; the room tools are allowed on purpose. */
export const SHADOWED_WARNING = 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED';
const QUIETED = Symbol.for('vr.quietWarnings');
/** Environment keys of Claude Code that the agent program still gets. */
export const KEPT_ENV = Object.freeze(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_GIT_BASH_PATH']);

const ZERO = Object.freeze({ turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
const realTimer = {
  now: () => Date.now(),
  after(ms, fn) {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
};

/**
 * A copy of `env` without the keys that could pick another sign-in than the PC's own.
 * @param {Record<string, string | undefined>} env
 * @returns {Record<string, string | undefined>}
 */
export function childEnv(env) {
  const kept = KEPT_ENV.map((k) => k.toLowerCase());
  const copy = {};
  for (const [key, value] of Object.entries(env ?? {})) {
    if (/^(ANTHROPIC_|CLAUDE)/i.test(key) && !kept.includes(key.toLowerCase())) continue;
    copy[key] = value;
  }
  return copy;
}

const defaultRun = (command, args) => new Promise((resolve) => {
  execFile(command, args, { windowsHide: true, timeout: 15000 }, (err, stdout) => resolve(err ? '' : String(stdout)));
});

/**
 * The Claude Code program on the PATH. A launcher script does not count.
 * @param {{ platform?: string, run?: (command: string, args: string[]) => Promise<string> }} [opts]
 * @returns {Promise<string>} the full path, or '' when there is none
 */
export async function findClaude({ platform = process.platform, run = defaultRun } = {}) {
  const win = platform === 'win32';
  const out = await run(win ? 'where' : 'which', ['claude']);
  const found = String(out ?? '').split(/\r?\n/).map((s) => s.trim()).filter((p) => p && !/\.(cmd|bat|ps1)$/i.test(p));
  return win ? (found.find((p) => /\.exe$/i.test(p)) ?? '') : (found[0] ?? '');
}

const cut = (text) => (text.length <= 600 ? text : `${text.slice(0, 597)}...`);
const text = (v) => (typeof v === 'string' ? v : '');
const FILE_TOOLS = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path', Read: 'file_path' };
const QUIET_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'TodoWrite']);
/** The tools that change a file: a change of the agent program's own settings is always risky, so that no rule covers it. */
const CHANGE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** The tools that search a folder, named in their `path` (missing or empty: the working folder). */
const SEARCH_TOOLS = new Set(['Glob', 'Grep']);
/** A folder of this name holds settings of the agent program; a file of this name lists its tool servers. */
const SETTINGS_FOLDER = '.claude';
const SERVERS_FILE = '.mcp.json';
/** On Windows a part of a path that holds `~` and a digit may be a short name, which can reach any file (`CLAUDE~1`). */
const SHORT_NAME = /~\d/;
/** On Windows a stream name (`::$DATA`) and dots and spaces at the end of a part name the same file without them. */
const winPart = (part) => part.replace(/:.*$/s, '').replace(/[. ]+$/, '');

/**
 * What an approval card says, and whether the action is risky (Deny is then the highlighted button).
 * @param {string} tool
 * @param {object} input
 * @param {{ cwd: string, folders: string[], platform?: string }} where
 * @returns {{ summary: string, detail: string, risky: boolean }}
 */
export function describeTool(tool, input, { cwd, folders, platform = process.platform }) {
  const get = (key) => text(input?.[key]);
  const win = platform === 'win32';
  const P = win ? path.win32 : path.posix;
  const norm = (s) => (win ? s.toLowerCase() : s);
  // The folder of the list that holds the file (the longest that does), or null.
  const homeOf = (file) => {
    const target = norm(P.resolve(cwd, file));
    let home = null;
    for (const dir of [cwd, ...folders]) {
      const base = norm(P.resolve(dir));
      const holds = target === base || target.startsWith(base.endsWith(P.sep) ? base : base + P.sep);
      if (holds && (home === null || base.length > home.length)) home = base;
    }
    return home;
  };
  const inside = (file) => homeOf(file) !== null;
  const name = (file) => file.split(/[\\/]/).pop();
  // A path in a .claude folder, or the .mcp.json file: settings that the agent program reads when a query opens. On
  // Windows also under another spelling of those names, or through a short name below the folder the file lies in.
  const ownSettings = (file) => {
    const target = norm(P.resolve(cwd, file));
    const parts = target.split(/[\\/]/).map((part) => (win ? winPart(part) : part));
    if (parts.includes(SETTINGS_FOLDER) || parts.at(-1) === SERVERS_FILE) return true;
    if (!win) return false;
    const home = homeOf(file);
    const below = home === null ? target : target.slice(home.length);
    return below.split(/[\\/]/).some((part) => SHORT_NAME.test(part));
  };
  // A Glob pattern that names another place by itself: absolute, from the home folder, through `..`, or a drive.
  const patternLeaves = (pattern) => P.isAbsolute(pattern) || pattern.startsWith('~') || pattern.split(/[\\/]/).includes('..')
    || (win && /^[a-z]:/i.test(pattern));
  let summary;
  let detail;
  switch (tool) {
    case 'Write': summary = `Write the file ${name(get('file_path'))}.`; detail = cut(`${get('file_path')}\n\n${get('content')}`); break;
    case 'Edit': case 'MultiEdit': summary = `Change the file ${name(get('file_path'))}.`; detail = get('file_path'); break;
    case 'NotebookEdit': summary = `Change the notebook ${name(get('notebook_path'))}.`; detail = get('notebook_path'); break;
    case 'Read': summary = `Read the file ${name(get('file_path'))}.`; detail = get('file_path'); break;
    case 'Bash': case 'PowerShell': summary = 'Run a command.'; detail = cut(get('command')); break;
    case 'WebFetch': summary = 'Read a web page.'; detail = get('url'); break;
    case 'WebSearch': summary = 'Search the web.'; detail = get('query'); break;
    default: summary = `Use the tool ${tool}.`; detail = cut(JSON.stringify(input ?? {}, null, 2));
  }
  let risky = tool === 'Bash' || tool === 'PowerShell' || !QUIET_TOOLS.has(tool);
  if (!risky && Object.hasOwn(FILE_TOOLS, tool)) risky = !inside(get(FILE_TOOLS[tool]));
  if (!risky && CHANGE_TOOLS.has(tool)) risky = ownSettings(get(FILE_TOOLS[tool]));
  if (!risky && SEARCH_TOOLS.has(tool)) risky = !inside(get('path'));
  if (!risky && tool === 'Glob') risky = patternLeaves(get('pattern'));
  return { summary, detail, risky };
}

const SIGNED_OUT = /not logged in|credential|unauthori[sz]ed|log ?in|\/login|sign(?:ed)? ?in|authenticat|oauth|expired|time limit and cannot be renewed|\b401\b/i;
const OFFLINE = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|fetch failed|network|unable to connect|connection error/i;

/**
 * What went wrong, from what the program said.
 * @param {{ error?: string | null, text?: string, rateLimit?: { status?: string, resetsAt?: number } | null }} signs
 * @returns {{ kind: 'limit' | 'signed_out' | 'offline', resetsAt: string | null } | null}
 */
export function troubleOf({ error, text: said, rateLimit } = {}) {
  if (rateLimit?.status === 'rejected' || error === 'rate_limit') {
    const at = rateLimit?.resetsAt;
    return { kind: 'limit', resetsAt: Number.isFinite(at) ? new Date(at * 1000).toISOString() : null };
  }
  const words = typeof said === 'string' ? said : '';
  if (error === 'authentication_failed' || SIGNED_OUT.test(words)) return { kind: 'signed_out', resetsAt: null };
  if (OFFLINE.test(words)) return { kind: 'offline', resetsAt: null };
  return null;
}

const num = (v) => (Number.isFinite(v) ? v : 0);

/**
 * The usage of one turn from a `result` message. Turns and tokens are per turn, the cost is a running total of the session
 * (checks S3 and S3b), so the cost of the turn is the difference to the last result of the session. A run that does not know
 * the session's total yet (it resumed an earlier session) passes null: that turn costs 0 and the result's numbers become the total.
 * @param {{ turns: number, inputTokens: number, outputTokens: number, costUsd: number } | null} total the numbers of the last result
 * @param {object} result a `result` message
 * @returns {{ usage: object, total: object }}
 */
export function usageStep(total, result) {
  const u = result?.usage ?? {};
  const now = {
    turns: num(result?.num_turns),
    inputTokens: num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens),
    outputTokens: num(u.output_tokens),
    costUsd: num(result?.total_cost_usd),
  };
  const costUsd = total === null ? 0 : now.costUsd >= total.costUsd ? Math.round((now.costUsd - total.costUsd) * 1e6) / 1e6 : now.costUsd;
  return { usage: { turns: now.turns, inputTokens: now.inputTokens, outputTokens: now.outputTokens, costUsd }, total: now };
}

/**
 * Drops the one warning of the SDK about allowed tools; every other warning still goes where it went. Safe to call twice.
 * @param {{ emitWarning: Function }} proc the process
 */
export function quietWarnings(proc) {
  const original = proc.emitWarning;
  if (typeof original !== 'function' || original[QUIETED]) return;
  const wrapper = function emitWarning(...args) {
    let code;
    if (args[0] instanceof Error) code = args[0].code;
    else code = typeof args[1] === 'string' ? args[2] : args[1]?.code;
    if (code === SHADOWED_WARNING) return undefined;
    return original.apply(this, args);
  };
  wrapper[QUIETED] = true;
  proc.emitWarning = wrapper;
}

/**
 * The options handed to the SDK's `query`.
 * @param {object} start the start options of the contract
 * @param {{ model: string, permission: string, claudePath: string, env: object, canUseTool: Function, abortController: AbortController, room?: object | null }} now `room` is the SDK server of the room tools, or null
 * @returns {object}
 */
export function sdkOptions(start, { model, permission, claudePath, env, canUseTool, abortController, room = null }) {
  const options = {
    cwd: start.cwd,
    additionalDirectories: start.folders,
    model,
    effort: start.effort,
    permissionMode: PERMISSION_MODES[permission],
    allowDangerouslySkipPermissions: true,
    includePartialMessages: true,
    settingSources: ['user', 'project', 'local'],
    systemPrompt: start.brief === '' ? { type: 'preset', preset: 'claude_code' } : { type: 'preset', preset: 'claude_code', append: start.brief },
    pathToClaudeCodeExecutable: claudePath,
    env: childEnv(env),
    canUseTool,
    abortController,
  };
  if (start.resume !== null) options.resume = start.resume;
  if (room !== null) {
    // The tools ask the person themselves, at every level, so the program must not ask a second time.
    options.mcpServers = { room };
    options.allowedTools = start.tools.map((tool) => `mcp__room__${tool.name}`);
  }
  return options;
}

const ABORTED = Symbol('aborted');

/**
 * Puts one card to the person and waits for the answer, for as long as it takes: no timer, no default.
 * @param {Function} request the run's `request` callback
 * @param {AbortSignal} signal withdraws the card
 * @param {object} card
 * @returns {Promise<object | null | symbol>} the answer, null when the answer could not be had, ABORTED when the card was withdrawn
 */
const askCard = (request, signal, card) => new Promise((resolve) => {
  const onAbort = () => resolve(ABORTED);
  signal.addEventListener('abort', onAbort, { once: true });
  Promise.resolve().then(() => request(card, { signal })).then(resolve, () => resolve(null))
    .finally(() => signal.removeEventListener('abort', onAbort));
});

/**
 * Gives the person a card for what the SDK asks, and turns the answer into what `canUseTool` answers. A card that is not
 * answered stays open: nothing here answers it. A rejected answer or one that means nothing is a denial, never a yes.
 * @param {{ request: Function, signal: AbortSignal, cwd: string, folders: string[] }} where `request` is the run's `request` callback; `signal` is the run's own
 * @param {string} toolName
 * @param {object} input
 * @returns {Promise<{ behavior: 'allow' | 'deny', updatedInput?: object, message?: string }>}
 */
export async function askPerson({ request, signal, cwd, folders }, toolName, input) {
  const withdrawn = { behavior: 'deny', message: WITHDRAWN };
  const ask = (card) => askCard(request, signal, card);
  if (signal.aborted) return withdrawn;
  if (toolName === 'AskUserQuestion') {
    const list = Array.isArray(input?.questions) ? input.questions : [];
    const answers = {};
    if (list.length === 0) return { behavior: 'deny', message: UNSHOWABLE };
    for (const q of list) {
      const card = {
        kind: 'question', tool: 'AskUserQuestion', summary: text(q?.question), detail: text(q?.header), risky: false,
        choices: Array.isArray(q?.options) ? q.options.map((o) => text(o?.label)) : [],
      };
      if (checkRequest(card) !== null) return { behavior: 'deny', message: UNSHOWABLE };
      const answer = await ask(card);
      if (answer === ABORTED) return withdrawn;
      const meaning = answerMeaning(card, answer);
      if (meaning === null) return { behavior: 'deny', message: UNANSWERED };
      answers[card.summary] = meaning.text;
    }
    return { behavior: 'allow', updatedInput: { questions: input.questions, answers } };
  }
  const card = { kind: 'approval', tool: toolName, ...describeTool(toolName, input, { cwd, folders }), choices: [] };
  const answer = await ask(card);
  if (answer === ABORTED) return withdrawn;
  const meaning = answerMeaning(card, answer);
  if (meaning === null) return { behavior: 'deny', message: DENIED };
  if (meaning.allow) return { behavior: 'allow', updatedInput: input };
  return { behavior: 'deny', message: meaning.text ? `The person said no and wrote: ${meaning.text}` : DENIED };
}

const KIND_OF = { text: (z) => z.string(), flag: (z) => z.boolean(), texts: (z) => z.array(z.string()), number: (z) => z.number(),
  list: (z) => z.array(z.number()), any: (z) => z.any() };

/**
 * The shape of a room tool's input as the SDK wants it: a plain object of zod values, not `z.object`.
 * @param {object} z zod
 * @param {Record<string, string>} input field name to one of TOOL_INPUT_KINDS
 * @returns {Record<string, object>}
 */
export function zodShape(z, input) {
  const shape = {};
  for (const [name, kind] of Object.entries(input)) {
    const optional = kind.endsWith('?');
    const value = KIND_OF[optional ? kind.slice(0, -1) : kind](z);
    shape[name] = optional ? value.optional() : value;
  }
  return shape;
}

const toolText = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });
/** A tool's answer: a text, or { lead?, text, image?: { mime, base64 } }. A lead is a text block of its own ahead of the text. */
const toolAnswer = (answer) => (answer !== null && typeof answer === 'object' && typeof answer.text === 'string'
  ? { content: [...(typeof answer.lead === 'string' ? [{ type: 'text', text: answer.lead }] : []), { type: 'text', text: answer.text }, ...(answer.image ? [{ type: 'image', data: answer.image.base64, mimeType: answer.image.mime }] : [])] }
  : toolText(String(answer)));

/**
 * The handler of one room tool. A tool that asks first puts a card to the person and runs only after an allow; a refusal
 * of the tool's own card, a deny, an answer that means nothing and a withdrawn card all come back as a failed call.
 * @param {object} tool a room tool of the contract
 * @param {{ request: Function, newSignal: () => { signal: AbortSignal, done: () => void } }} run
 * @returns {(args: object) => Promise<{ content: Array<{ type: 'text', text: string }>, isError?: true }>}
 */
function toolHandler(tool, { request, newSignal }) {
  return async (args) => {
    try {
      if (tool.askFirst) {
        const card = await tool.card(args);
        if (typeof card === 'string') return toolText(card, true);
        const own = newSignal();
        let answer;
        try {
          answer = own.signal.aborted ? ABORTED : await askCard(request, own.signal, {
            kind: 'ask_first', tool: tool.name, summary: card.summary, detail: card.detail, risky: false, choices: [],
          });
        } finally {
          own.done();
        }
        if (answer === ABORTED) return toolText(WITHDRAWN, true);
        const meaning = answerMeaning({ kind: 'ask_first', choices: [] }, answer);
        if (meaning === null || !meaning.allow) return toolText(meaning?.text ? `The person said no and wrote: ${meaning.text}` : DENIED, true);
      }
      return toolAnswer(await tool.run(args));
    } catch (error) {
      return toolText(error instanceof Error ? error.message : String(error), true);
    }
  };
}

/** The input of one query: texts go in with `push`, and `end` closes it. */
function makeInput() {
  const queue = [];
  let wake = null;
  let done = false;
  async function* gen() {
    for (;;) {
      const next = queue.shift();
      if (next) { yield next; continue; }
      if (done) return;
      await new Promise((resolve) => { wake = resolve; });
      wake = null;
    }
  }
  return {
    iterable: gen(),
    push(content) { queue.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null }); if (wake) wake(); },
    end() { done = true; if (wake) wake(); },
  };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The runtime that talks to the Agent SDK.
 * @param {{ claudePath?: string, env?: object, timer?: { now(): number, after(ms: number, fn: Function): () => void }, loadSdk?: () => Promise<object>, findClaude?: () => Promise<string> }} [opts]
 * @returns {{ name: 'sdk', start(options: object): Promise<object> }}
 */
export function createSdkRuntime({ claudePath = '', env = process.env, timer = realTimer, loadSdk = () => import('./sdk/load.js'), findClaude: find = findClaude, proc = process } = {}) {
  let sdk = null;
  let found = claudePath;
  return {
    name: 'sdk',
    async start(options) {
      const problem = checkStartOptions(options);
      if (problem !== null) throw new TypeError(problem);
      if (sdk === null) {
        try {
          sdk = await loadSdk();
        } catch {
          throw new Error(NO_SDK);
        }
        quietWarnings(proc);
      }
      if (found === '') found = await find();
      if (typeof found !== 'string' || found === '') { found = ''; throw new Error(NO_CLAUDE); }
      return makeRun(options, { sdk, claudePath: found, env, timer });
    },
  };
}

function makeRun(start, { sdk, claudePath, env, timer }) {
  const { on } = start;
  let model = start.model;
  let permission = start.permission;
  let sessionId = start.resume;
  let given = null; // the session id last handed to sdkSession
  let closed = false;
  let ended = false;
  let q = null; // the open query: { query, input, abort }
  let turn = null; // { deltas, error, rateLimit, stopping, stopPromise, resolveStop, cancelStop }
  let total = start.resume === null ? ZERO : null; // the running cost total of the session; null while this run does not know it
  const openTools = new Set(); // the ids of the tool calls of the assistant that no result has answered yet
  const queue = [];
  const controllers = new Set(); // the signals of waiting requests

  const call = (name, ...args) => (closed ? undefined : on[name](...args));
  const giveSession = () => {
    if (sessionId !== null && sessionId !== given) { given = sessionId; call('sdkSession', sessionId); }
  };
  let room = null; // the SDK server of the room tools, made on the first query
  const newSignal = () => {
    const own = new AbortController();
    controllers.add(own);
    return { signal: own.signal, done: () => controllers.delete(own) };
  };
  const abortRequests = () => { for (const c of [...controllers]) c.abort(); controllers.clear(); };

  const canUseTool = async (toolName, input, { signal } = {}) => {
    const own = new AbortController();
    controllers.add(own);
    if (signal?.aborted) own.abort();
    else signal?.addEventListener('abort', () => own.abort(), { once: true });
    try {
      return await askPerson({ request: (card, extra) => call('request', card, extra), signal: own.signal, cwd: start.cwd,
        // The agent's own folder only: a file in a folder opened later is a risky card, so that an "always allow in this
        // folder" rule never reaches into it (design decision 50).
        folders: [] }, toolName, input);
    } finally {
      controllers.delete(own);
    }
  };

  const disarm = (t) => { t.silence?.(); t.silence = null; };
  // One timer while the program owes the turn something: from a text pushed, the last open tool's result, a retry or the end of a
  // compaction, until it says anything. A compaction that the program has announced takes the timer off (design decision 54).
  function arm(t) {
    disarm(t);
    t.silence = timer.after(SILENT_MS, () => {
      t.silence = null;
      if (turn !== t || closed || t.stopping) return;
      abortRequests(); // every card of this run is withdrawn here: the bridge does not rely on the SDK to do it
      dropQuery();
      closeDeltas(t);
      call('trouble', { kind: 'offline', resetsAt: null });
      endTurn(t, { ...ZERO }, { ok: false, stopped: false });
    });
  }

  function closeDeltas(t) {
    if (t.deltas.length > 0) { const whole = t.deltas.join(''); t.deltas = []; call('message', whole); }
  }

  function endTurn(t, usage, end) {
    t.cancelStop?.();
    disarm(t);
    turn = null;
    openTools.clear();
    if (t.dropAfter) dropQuery(); // the program refused a model: the next text opens a query that has it
    call('usage', usage);
    call('turnEnd', t.outside ? { ...end, outside: true } : end);
    if (t.resolveStop) t.resolveStop();
    pump();
  }

  function onResult(message) {
    const t = turn;
    if (t === null) return;
    if (sessionId === null && typeof message.session_id === 'string') sessionId = message.session_id;
    giveSession();
    const step = usageStep(total, message);
    total = step.total;
    closeDeltas(t);
    if (t.stopping) return endTurn(t, step.usage, { ok: false, stopped: true });
    if (message.is_error !== true) return endTurn(t, step.usage, { ok: true, stopped: false });
    const said = [message.result, ...(Array.isArray(message.errors) ? message.errors : [])].filter((s) => typeof s === 'string' && s !== '').join(' ');
    const trouble = troubleOf({ error: t.error, text: said, rateLimit: t.rateLimit });
    if (trouble) call('trouble', trouble);
    return endTurn(t, step.usage, { ok: false, stopped: false });
  }

  const newTurn = (outside) => ({ deltas: [], error: null, rateLimit: null, stopping: false, silence: null, compacting: false, dropAfter: false, stopPromise: null, resolveStop: null, cancelStop: null, outside });

  // The words of a message that someone else sent to this session (another Claude session): kept until its turn starts.
  let outsideText = '';
  const textOf = (message) => {
    const c = message.message?.content;
    if (typeof c === 'string') return c;
    return (Array.isArray(c) ? c : []).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
  };

  function handle(message) {
    if (message.type === 'system' && message.subtype === 'init') {
      if (typeof message.session_id === 'string') sessionId = message.session_id;
      giveSession();
      return;
    }
    if (turn === null && !closed && !ended) {
      // Nothing was sent from the room, yet the program speaks: a message from outside started a turn. Show it like any other.
      if (message.type === 'user' && !message.isReplay) {
        const text = textOf(message).trim();
        if (text !== '') outsideText = text;
        return;
      }
      if (['stream_event', 'assistant'].includes(message.type) && message.parent_tool_use_id === null) {
        const t = newTurn(true);
        turn = t;
        on.outsideStart?.(outsideText);
        outsideText = '';
        arm(t);
      }
    }
    const t = turn;
    if (t === null) return;
    if (message.type === 'system' && message.subtype === 'status' && message.status === 'compacting') {
      // The program said it compacts its context: no "offline" while it does, however long that takes.
      t.compacting = true;
      disarm(t);
      return;
    }
    if (message.type === 'system' && t.compacting && (message.subtype === 'compact_boundary' || message.subtype === 'status')) {
      // The compaction is over: from here the program owes the turn its answer within the silence time again.
      t.compacting = false;
      if (!t.stopping) arm(t);
      return;
    }
    if (message.type === 'system' && message.subtype === 'api_retry') {
      // The program is trying again with no answer yet: the wait may end, but a wait that runs is never moved.
      if (!t.stopping && t.silence === null) arm(t);
      return;
    }
    if (message.type === 'user') {
      for (const block of Array.isArray(message.message?.content) ? message.message.content : []) {
        if (block?.type === 'tool_result') openTools.delete(block.tool_use_id);
      }
      if (!t.stopping && openTools.size === 0) arm(t);
      return;
    }
    if (message.type === 'assistant' && message.parent_tool_use_id === null) {
      for (const block of Array.isArray(message.message?.content) ? message.message.content : []) {
        if (block?.type === 'tool_use' && typeof block.id === 'string') openTools.add(block.id);
      }
    }
    if (['stream_event', 'assistant', 'result', 'rate_limit_event'].includes(message.type)) disarm(t);
    if (t.stopping && (message.type === 'stream_event' || message.type === 'assistant')) return; // the person asked to stop: no more text
    if (message.type === 'stream_event') {
      const event = message.event;
      if (message.parent_tool_use_id === null && event?.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
        giveSession();
        t.deltas.push(event.delta.text);
        call('delta', event.delta.text);
      }
    } else if (message.type === 'assistant') {
      if (message.error) { t.error = message.error; return; }
      if (message.parent_tool_use_id !== null) return;
      const blocks = (message.message?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text);
      if (blocks.length === 0) return;
      if (t.deltas.length === 0) { giveSession(); call('delta', blocks.join('')); t.deltas.push(blocks.join('')); }
      closeDeltas(t);
    } else if (message.type === 'rate_limit_event') {
      if (message.rate_limit_info?.status === 'rejected') t.rateLimit = message.rate_limit_info;
    } else if (message.type === 'result') {
      onResult(message);
    }
  }

  function dropQuery() {
    const open = q;
    q = null;
    openTools.clear();
    if (open) { open.input.end(); try { open.query.close?.(); } catch { /* the program is gone already */ } open.abort.abort(); }
  }

  function programEnded(mine, error) {
    if (q !== mine || closed) return;
    q = null;
    mine.input.end();
    abortRequests(); // nothing of the ended program can act on a card any more: every card of this run is withdrawn
    const t = turn;
    if (t === null) return;
    closeDeltas(t);
    if (t.stopping) { endTurn(t, { ...ZERO }, { ok: false, stopped: true }); return; }
    const trouble = troubleOf({ error: t.error, text: error?.message, rateLimit: t.rateLimit }) ?? { kind: 'crashed', resetsAt: null };
    if (trouble.kind === 'crashed') { ended = true; queue.length = 0; }
    call('trouble', trouble);
    endTurn(t, { ...ZERO }, { ok: false, stopped: false });
  }

  async function read(mine) {
    try {
      for await (const message of mine.query) {
        if (q !== mine || closed) return;
        handle(message);
      }
      programEnded(mine, null);
    } catch (error) {
      programEnded(mine, error);
    }
  }

  function open() {
    const abort = new AbortController();
    const input = makeInput();
    if (room === null && Array.isArray(start.tools) && start.tools.length > 0) {
      const handlerParts = { request: (card, extra) => call('request', card, extra), newSignal };
      room = sdk.createSdkMcpServer({
        name: 'room', version: '1.0.0',
        tools: start.tools.map((tool) => sdk.tool(tool.name, tool.description, zodShape(sdk.z, tool.input), toolHandler(tool, handlerParts))),
      });
    }
    const options = sdkOptions({ ...start, resume: sessionId ?? start.resume }, { model, permission, claudePath, env, canUseTool, abortController: abort, room });
    const mine = { query: sdk.query({ prompt: input.iterable, options }), input, abort };
    q = mine;
    read(mine);
  }

  // The open query did not take a change that the run has kept (design decision 54): it must never go on with the old value
  // unseen. A refused level ends the turn as a stop does; a refused model waits for the turn to end.
  function refused(mine, level) {
    if (q !== mine || closed) return;
    const t = turn;
    if (t === null) { dropQuery(); return; }
    if (!level) { t.dropAfter = true; return; }
    abortRequests();
    dropQuery();
    closeDeltas(t);
    endTurn(t, { ...ZERO }, { ok: false, stopped: true });
  }

  function pump() {
    if (closed || ended || turn !== null || queue.length === 0) return;
    const content = queue.shift();
    turn = newTurn(false);
    if (q === null) open();
    q.input.push(content);
    arm(turn);
  }

  return {
    send(content) {
      if (ended || closed) throw new Error('The agent program has ended.');
      queue.push(content);
      pump();
    },
    async interrupt() {
      if (closed || turn === null) return undefined;
      const t = turn;
      if (t.stopping) return t.stopPromise;
      t.stopping = true;
      t.stopPromise = new Promise((resolve) => { t.resolveStop = resolve; });
      t.cancelStop = timer.after(STOP_MS, () => {
        if (turn !== t || closed) return;
        dropQuery();
        closeDeltas(t);
        endTurn(t, { ...ZERO }, { ok: false, stopped: true });
      });
      abortRequests();
      await tick(); // lets the denials of the withdrawn cards reach the SDK before the stop does
      const open = q;
      if (open && turn === t) Promise.resolve().then(() => open.query.interrupt()).catch(() => {});
      return t.stopPromise;
    },
    async setModel(next) {
      model = next;
      const mine = q;
      if (mine && !closed) { try { await mine.query.setModel(next); } catch { refused(mine, false); } }
    },
    async setPermission(level) {
      permission = level;
      const mine = q;
      if (mine && !closed) { try { await mine.query.setPermissionMode(PERMISSION_MODES[level]); } catch { refused(mine, true); } }
    },
    async close() {
      if (closed) return;
      abortRequests();
      closed = true;
      queue.length = 0;
      turn?.cancelStop?.();
      if (turn) disarm(turn);
      turn?.resolveStop?.();
      turn = null;
      dropQuery();
    },
  };
}
