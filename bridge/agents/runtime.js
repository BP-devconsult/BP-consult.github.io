// The runtime adapter: the one interface between the bridge and any agent program. This file holds the contract
// that every form of the runtime keeps (the Agent SDK form, the scripted stand-in, the command-line form), its names,
// and the small checks the bridge uses on what it hands over and gets back. It imports only the shared shape helpers.
//
// A runtime is { name: 'fake' | 'sdk' | 'cli', start(options): Promise<Run> }.
//
// options of start, all required:
//   cwd         absolute folder, non-empty text
//   folders     list of texts: further folders the agent may work in (may be empty)
//   model       non-empty text, for example 'claude-opus-5-5'
//   effort      non-empty text, for example 'medium'
//   permission  'ask' | 'edits' | 'none'
//   resume      null, or the non-empty text an earlier run gave to sdkSession
//   brief       text, may be empty: the words that go before the agent's own instructions
//   tools       optional: a list of room tools (see below); absent means no room tools
//   on          an object with the seven callbacks below, each a function
//
// tools: each room tool is exactly { name, description, input, askFirst, card, run }. name matches /^[a-z][a-z_]*$/ and no
//   two are alike; description is a non-empty text; input is a plain object whose every value is one of TOOL_INPUT_KINDS
//   (a text, a yes or no, a list of texts, a number, a list of numbers, or anything; a trailing ? means it may be left out); askFirst is a boolean;
//   card(input) answers { summary, detail } for the card an ask_first request shows, or a text that refuses the call
//   without asking; run(input) answers the text that goes back to the agent (a rejection goes back as a failed call), or
//   { text, image: { mime, base64 } } when a picture goes back with it. An answer may also hold lead (a text): a block of its own ahead of text.
//   The stand-in runtime takes them and ignores them. A tool with `askFirst` is asked through `request` with
//   `kind: 'ask_first'` at every permission level, and runs only after an allow.
//
// A run has exactly five methods:
//   send(text)             a turn for this text. Texts sent while a turn runs wait and run one after the other, each with
//                          its own turnEnd. After the run ended itself (trouble 'crashed') it throws
//                          Error('The agent program has ended.').
//   interrupt()            ends the running turn at once with turnEnd({ ok: false, stopped: true }) and resolves after
//                          that turnEnd was called. With no turn running it resolves and calls nothing. Waiting texts are
//                          not dropped: they run after it.
//   setModel(model)        from the next tool call on.
//   setPermission(level)   from the next tool call on.
//   close()                ends the run. No callback is called after it resolves. A running turn gets no turnEnd.
//
// The callbacks (options.on), in the order a turn gives them:
//   sdkSession(id)         the program's own session id, once known, at the latest before the first turnEnd.
//                          A run started with resume: X gives X.
//   delta(text)            the next piece of the answer as it is written.
//   message(text)          the whole text of one message of the agent: the deltas since the last message, joined.
//                          A turn may hold several messages. When a turn is stopped, the deltas written so far are first
//                          closed with a message, so the chat keeps them. A stopped turn without deltas gives none.
//   request(request, { signal }) -> Promise<answer>
//                          the agent asks the person. request is { kind, tool, summary, detail, risky, choices }
//                          (REQUEST_SHAPE). An approval has no choices; a question has two to four. answer is
//                          { choice: 'allow' | 'deny' | 'always' | number, text? }, as the message "answer" carries it.
//                          The promise may never settle: the run then waits, and nothing in it answers by itself.
//                          signal aborts when the request no longer counts (a stop, a close): the bridge withdraws the card.
//   usage(usage)           once before every turnEnd: { turns, inputTokens, outputTokens, costUsd } for THAT turn only.
//   trouble(trouble)       { kind, resetsAt }: kind is one of TROUBLE_KINDS, resetsAt a time in UTC for 'limit' when the
//                          program names one, else null. A turn with trouble then ends with turnEnd({ ok: false,
//                          stopped: false }). After 'crashed' the run has ended itself.
//   turnEnd({ ok, stopped }) { ok: true, stopped: false } for a turn that ended well (also when the person denied a card);
//                          { ok: false, stopped: true } after interrupt; { ok: false, stopped: false } after trouble.
import { check, fields, listOf, oneOf } from '../../shared/shape.js';

/** The forms a runtime comes in. */
export const RUNTIME_NAMES = Object.freeze(['sdk', 'fake', 'cli']);
/** The permission levels: ask first, accept edits, automatic. */
export const PERMISSIONS = Object.freeze(['ask', 'edits', 'none']);
/** The mode of the Agent SDK that each permission level stands for. */
export const PERMISSION_MODES = Object.freeze({ ask: 'default', edits: 'acceptEdits', none: 'bypassPermissions' });
/** What can go wrong with an agent: not signed in, no internet, plan limit reached, agent crashed. */
export const TROUBLE_KINDS = Object.freeze(['signed_out', 'offline', 'limit', 'crashed']);
/** The callbacks a run is given in options.on. */
export const CALLBACKS = Object.freeze(['delta', 'message', 'request', 'usage', 'sdkSession', 'trouble', 'turnEnd']);
/** The methods of a run. */
export const RUN_METHODS = Object.freeze(['send', 'interrupt', 'setModel', 'setPermission', 'close']);

/** The part of a Request record that a runtime knows; the bridge adds the rest. */
export const REQUEST_SHAPE = fields({
  kind: oneOf('approval', 'question', 'ask_first'), tool: 'string', summary: 'string', detail: 'string', risky: 'bool', choices: listOf('string'),
});

/** The kinds of value a room tool's input may name: a text, a yes or no, a list of texts; ? means it may be left out. */
export const TOOL_INPUT_KINDS = Object.freeze(['text', 'text?', 'flag', 'flag?', 'texts', 'texts?', 'number', 'number?', 'list', 'list?', 'any', 'any?']);

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.length > 0;
const isFunction = (v) => typeof v === 'function';

// Each row: the field, what it must pass, and the words for what belongs there.
const ROWS = [
  ['cwd', isText, 'a folder'],
  ['folders', (v) => Array.isArray(v) && v.every((f) => typeof f === 'string'), 'a list of folders'],
  ['model', isText, 'a model name'],
  ['effort', isText, 'an effort name'],
  ['permission', (v) => PERMISSIONS.includes(v), 'one of: ask, edits, none'],
  ['resume', (v) => v === null || isText(v), 'nothing or a session id'],
  ['brief', (v) => typeof v === 'string', 'a text'],
  ['tools', (v) => Array.isArray(v) && v.every((t) => checkTool(t) === null) && new Set(v.map((t) => t.name)).size === v.length, 'a list of room tools', true],
  ['on', isPlain, 'a group of callbacks'],
];

/**
 * Whether a room tool fits the contract.
 * @param {unknown} tool
 * @returns {string | null} null when it fits, else one sentence
 */
export function checkTool(tool) {
  const keys = ['name', 'description', 'input', 'askFirst', 'card', 'run'];
  const fits = isPlain(tool) && Object.keys(tool).length === keys.length && keys.every((k) => Object.hasOwn(tool, k))
    && typeof tool.name === 'string' && /^[a-z][a-z_]*$/.test(tool.name) && isText(tool.description)
    && isPlain(tool.input) && Object.values(tool.input).every((kind) => TOOL_INPUT_KINDS.includes(kind))
    && typeof tool.askFirst === 'boolean' && isFunction(tool.card) && isFunction(tool.run);
  return fits ? null : 'The room tool is not one the contract describes.';
}

/**
 * Whether the options of `start` fit the contract.
 * @param {unknown} options
 * @returns {string | null} null when they fit, else one sentence that never holds a value
 */
export function checkStartOptions(options) {
  if (!isPlain(options)) return 'The start options must be a group of fields.';
  for (const [name, test, want, optional] of ROWS) {
    if (optional && !Object.hasOwn(options, name)) continue;
    if (!Object.hasOwn(options, name)) return `The start options have no field "${name}".`;
    if (!test(options[name])) return `The start option "${name}" must be ${want}.`;
  }
  for (const name of CALLBACKS) {
    if (!isFunction(options.on[name])) return `The start option "on.${name}" must be a function.`;
  }
  const extra = Object.keys(options).find((name) => !ROWS.some(([known]) => known === name));
  return extra === undefined ? null : `The start options have a field that the contract does not list: "${extra}".`;
}

/**
 * Whether a request of a runtime fits the contract.
 * @param {unknown} request
 * @returns {string | null} null when it fits, else one sentence
 */
export function checkRequest(request) {
  if (check(request, REQUEST_SHAPE)) return 'The request is not one the contract describes.';
  if (request.kind === 'question') return request.choices.length >= 2 && request.choices.length <= 4 ? null : 'A question has two to four choices.';
  return request.choices.length === 0 ? null : 'An approval has no choices.';
}

/**
 * What the person's answer means for a request. Anything unclear is null and is never turned into a yes.
 * @param {{ kind: string, choices: string[] }} request
 * @param {unknown} answer
 * @returns {{ allow: boolean, text: string | null } | null}
 */
export function answerMeaning(request, answer) {
  if (!isPlain(answer) || !request) return null;
  const { choice, text } = answer;
  if (request.kind === 'question') {
    if (isText(text)) return { allow: true, text };
    if (Number.isInteger(choice) && choice >= 0 && choice < request.choices.length) return { allow: true, text: request.choices[choice] };
    return null;
  }
  if (choice === 'allow' || choice === 'always') return { allow: true, text: null };
  if (choice === 'deny') return { allow: false, text: isText(text) ? text : null };
  return null;
}
