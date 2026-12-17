// The one description of every record and message that the room and the bridge send each other (protocol 2).
// Both sides check what they get against it and say why when it does not fit. No import but shape.js.
import { check, either, fields, listOf, nullable, oneOf, optional } from './shape.js';

/** The version of the protocol that this description holds. */
export const PROTOCOL = 2;

const usage = fields({ turns: 'int', inputTokens: 'int', outputTokens: 'int', costUsd: 'number' });
const roomState = oneOf('open', 'archived', 'trashed');
const permission = oneOf('ask', 'edits', 'none');
const owner = fields({ type: oneOf('agent', 'you'), id: nullable('string') });
const grantRight = oneOf('close_windows', 'page_input', 'change_space', 'open_many', 'start_helpers');
// What the viewer shows of a pointed-at spot in an item: a line range, a cell, or a box on a picture.
const selection = fields({ itemId: 'id:item', version: 'int', kind: oneOf('lines', 'cell', 'box'),
  lines: optional(fields({ from: 'int', to: 'int' })), cell: optional(fields({ row: 'int', col: 'int' })),
  box: optional(fields({ x: 'number', y: 'number', w: 'number', h: 'number' })), picture: optional('string') });

/** The records that travel in messages (and are kept on disk), each as a shape. */
export const RECORDS = Object.freeze({
  Room: fields({ id: 'id:room', name: 'string', space: 'string', home: 'bool',
    startedFrom: nullable(fields({ roomId: 'id:room', summary: 'string', itemIds: listOf('id:item') })),
    state: roomState, createdAt: 'time', lastUsedAt: 'time' }),
  Agent: fields({ id: 'id:agent', name: 'string', color: 'string', voice: 'string', model: 'string', permission,
    role: oneOf('lead', 'helper'), leadId: nullable('id:agent'), canStartHelpers: 'bool', cwd: 'string', folders: optional(listOf('string')),
    state: oneOf('active', 'retired'), createdAt: 'time' }),
  Session: fields({ id: 'id:session', agentId: 'id:agent', roomId: 'id:room', sdkSessionId: nullable('string'),
    state: oneOf('idle', 'working', 'blocked', 'done', 'trouble', 'stopped'), stateSince: 'time', lastLine: 'string',
    usage, createdAt: 'time', lastActiveAt: 'time' }),
  Placement: fields({ id: 'id:placement', roomId: 'id:room',
    what: fields({ type: oneOf('item', 'chat', 'shelf', 'board', 'rooms', 'files', 'settings'), id: nullable('string') }),
    pos: 'pos', rot: 'rot', size: 'size', scroll: 'number', textSize: 'number', state: oneOf('open', 'minimized'),
    pinned: 'bool', private: 'bool', owner, openedAt: 'time' }),
  Request: fields({ id: 'id:request', t: 'time', roomId: 'id:room', sessionId: 'id:session',
    kind: oneOf('approval', 'question', 'ask_first'), tool: 'string', summary: 'string', detail: 'string', risky: 'bool',
    choices: listOf('string'), state: oneOf('waiting', 'allowed', 'denied', 'answered', 'withdrawn'),
    answer: nullable('any'), answeredAt: nullable('time'), answeredFrom: nullable(oneOf('headset', 'phone')) }),
  Preferences: fields({ settings: 'object', defaultSpots: 'object',
    rules: listOf(fields({ id: 'string', agentId: 'id:agent', tool: 'string', folder: 'string' })),
    grants: listOf(fields({ id: 'id:grant', agentId: 'id:agent',
      right: grantRight, until: 'time' })),
    handsOff: 'bool' }),
  Device: fields({ id: 'id:device', kind: oneOf('headset', 'phone'), name: 'string', tokenHash: 'string',
    pairedAt: 'time', expiresAt: 'time', lastSeenAt: 'time' }),
  Item: fields({ id: 'id:item', roomId: 'id:room',
    kind: oneOf('text', 'markdown', 'code', 'image', 'table', 'diff', 'pdf', 'page', 'video', 'screen', 'model', 'scene', 'chart', 'map',
      'taskboard', 'sketch', 'note', 'file'),
    title: 'string', madeBy: owner, sessionId: nullable('id:session'),
    source: fields({ type: oneOf('copy', 'link', 'url', 'inline'), path: optional('string'), url: optional('string') }),
    language: nullable('string'), bytes: 'int',
    versions: listOf(fields({ n: 'int', at: 'time', by: owner, file: 'string' })), current: 'int', private: 'bool',
    createdAt: 'time', updatedAt: 'time', trashedAt: nullable('time') }),
  ChatMessage: fields({ id: 'int', role: oneOf('you', 'agent', 'notice'), text: 'string', at: 'time', requestId: optional('id:request') }),
});
const R = RECORDS;
const device = fields({ kind: oneOf('headset', 'phone'), name: 'string' });
const room = (map) => ({ from: 'room', fields: map });
const bridge = (map) => ({ from: 'bridge', fields: map });
const both = (map) => ({ from: 'both', fields: map });

/** Every message: who sends it (`from`: room, bridge or both) and the fields besides `type`. */
export const MESSAGES = Object.freeze({
  // The link. `protocol` and `device` are optional so that an older room can still be told to update.
  pair: room({ protocol: optional('int'), code: 'string', device: optional(device), agent: optional(oneOf('fake')) }),
  hello: room({ protocol: optional('int'), token: 'string', agent: optional(oneOf('fake')) }),
  paired: bridge({ token: 'string', deviceId: 'id:device', expiresAt: 'time' }),
  auth_failed: bridge({ locked: optional('bool') }),
  ready: bridge({ protocol: 'int', bridge: 'string', platform: 'string', features: listOf('string'), roomId: 'id:room' }),
  upgrade: bridge({ have: 'int', want: 'int' }),
  ping: both({ t: 'number' }),
  pong: both({ t: 'number' }),
  show_text: bridge({ title: 'string', body: 'string', level: optional(oneOf('info', 'trouble')) }),
  set_environment: bridge({ name: 'string' }),
  ok: bridge({ rid: 'string', result: optional('object') }),
  refused: bridge({ rid: 'string', reason: 'string' }),
  setup_get: room({ rid: 'string' }),
  devices_forget: room({ rid: 'string' }),
  // Rooms.
  rooms_list: room({ rid: 'string' }),
  rooms: bridge({ rid: 'string', rooms: listOf(fields({ id: 'id:room', name: 'string', home: 'bool', state: roomState,
    lastUsedAt: 'time', agents: 'int', waiting: 'int' })) }),
  room_open: room({ rid: 'string', roomId: 'id:room' }),
  room_state: bridge({ rid: 'string', room: R.Room, placements: listOf(R.Placement), sessions: listOf(R.Session),
    agents: listOf(R.Agent), items: listOf('object'), requests: listOf(R.Request), preferences: R.Preferences }),
  room_create: room({ rid: 'string', name: 'string',
    context: nullable(fields({ fromRoomId: 'id:room', summary: 'string', itemIds: listOf('id:item') })) }),
  room_rename: room({ rid: 'string', roomId: 'id:room', name: 'string' }),
  room_duplicate: room({ rid: 'string', roomId: 'id:room', name: optional('string') }),
  room_archive: room({ rid: 'string', roomId: 'id:room' }),
  room_delete: room({ rid: 'string', roomId: 'id:room' }),
  room_summary: room({ rid: 'string', roomId: 'id:room' }),
  // Windows.
  place: room({ placement: R.Placement }),
  place_remove: room({ placementId: 'id:placement' }),
  placement: bridge({ placement: R.Placement }),
  placement_removed: bridge({ placementId: 'id:placement' }),
  focus: room({ placementId: nullable('id:placement'), pointer: optional(fields({ placementId: 'id:placement', u: 'number', v: 'number' })),
    // where the head is and the way it faces, in meters: the bridge keeps agents' places 0.6 m from the head and in front (X-2)
    head: optional(fields({ pos: 'pos', forward: 'pos' })),
    // the name of the space the room shows now: the bridge puts back this one when it undoes an agent's space change
    space: optional('string') }),
  hands: room({ off: 'bool' }),
  grant: room({ agentId: 'id:agent', right: grantRight, minutes: 'number' }),
  grant_end: room({ grantId: 'id:grant' }),
  undo: room({}),
  // Items, the shelf and drawn pages (stage 3A.2).
  item: bridge({ item: R.Item }),
  item_removed: bridge({ itemId: 'id:item' }),
  item_open: room({ rid: 'string', itemId: 'id:item', at: optional(fields({ pos: 'pos', rot: 'rot', size: optional('size') })) }),
  item_remove: room({ rid: 'string', itemId: 'id:item' }),
  item_render: room({ rid: 'string', itemId: 'id:item', version: 'int', textSize: 'number', width: 'int' }),
  render: bridge({ rid: 'string', itemId: 'id:item', version: 'int', pageHeight: 'number',
    tiles: listOf(fields({ n: 'int', url: 'string', w: 'int', h: 'int' })),
    // Where the source lines (kind 'lines') or the rows and columns of a table (kind 'rows') lie on the page, in picture pixels at
    // 1024 wide: lineTops[i - 1] is the top of source line i (it ends where the next begins, the last at pageHeight); rowTops[0] is the
    // header row; rowBottom and colRight are the table's lower and right edge. 'none': this page has no geometry. Older bridges leave it out.
    layout: optional(fields({ kind: oneOf('lines', 'rows', 'none'), lineTops: optional(listOf('number')), rowTops: optional(listOf('number')),
      colLefts: optional(listOf('number')), rowBottom: optional('number'), colRight: optional('number') })) }),
  // Chat and agents.
  chat: room({ sessionId: optional('id:session'), text: 'string',
    context: optional(fields({ focus: nullable('id:placement'), selection: nullable(either('string', selection)) })) }),
  chat_delta: bridge({ sessionId: 'id:session', messageId: 'int', text: 'string' }),
  chat_message: bridge({ sessionId: 'id:session', message: R.ChatMessage }),
  chat_more: room({ rid: 'string', sessionId: 'id:session', before: nullable('int') }),
  chat_history: bridge({ rid: 'string', sessionId: 'id:session', messages: listOf(R.ChatMessage), more: 'bool' }),
  say: bridge({ sessionId: optional('id:session'), agent: 'string', text: 'string' }),
  session: bridge({ session: R.Session }),
  agent: bridge({ agent: R.Agent }),
  agent_removed: bridge({ agentId: 'id:agent' }),
  agent_start: room({ rid: 'string', name: 'string', cwd: 'string', model: 'string', permission, roomId: 'id:room' }),
  agent_set: room({ agentId: 'id:agent', name: optional('string'), model: optional('string'), permission: optional(permission),
    color: optional('string'), voice: optional('string') }),
  agent_folder_open: room({ rid: 'string', agentId: 'id:agent', path: 'string' }),
  agent_stop: room({ sessionId: optional('id:session'), all: optional(oneOf(true)) }),
  agent_fresh: room({ sessionId: 'id:session' }),
  request: bridge({ request: R.Request }),
  answer: room({ requestId: 'id:request', choice: either(oneOf('allow', 'deny', 'always'), 'int'), text: optional('string') }),
  request_closed: bridge({ requestId: 'id:request', state: oneOf('allowed', 'denied', 'answered', 'withdrawn') }),
  prefs: both({ preferences: 'object' }),
  command: bridge({ name: 'string', args: 'object' }),
  // Sound, as stages 2B and 2C send it. `sessionId` is new and optional.
  talk_start: room({ id: 'int', rate: 'number', sessionId: optional('id:session') }),
  talk_end: room({ id: 'int' }),
  talk_cancel: room({ id: 'int' }),
  voice_stop: room({}),
  voices_list: room({}),
  voice_set: room({ voiceId: 'string' }),
  voice_sample: room({ voiceId: 'string' }),
  heard: bridge({ id: 'int', text: 'string', problem: optional('string') }),
  voice: bridge({ hear: 'bool', speak: 'bool', problem: optional('string') }),
  voices: bridge({ voices: listOf(fields({ id: 'string', name: 'string' })), voiceId: 'string' }),
  voice_start: bridge({ id: 'int', rate: 'number', agent: optional('string'), sessionId: optional('id:session') }),
  voice_end: bridge({ id: 'int', problem: optional('string') }),
});

const SHAPES = new Map(Object.entries(MESSAGES).map(([type, spec]) => [type, fields(spec.fields)]));
const PLAIN_TYPE = /^[a-z_]{1,40}$/;
const PLAIN_PATH = /^[A-Za-z0-9_[\].]{1,80}$/;

/**
 * Whether a message may be sent by `from` and fits its description.
 * The sentence never holds a value that was sent, and holds a name from the message only when it is short and plain.
 * @param {unknown} message
 * @param {'room' | 'bridge'} from who sent it
 * @returns {string | null} null when it fits, else one sentence that says why not
 */
export function checkMessage(message, from) {
  if (message === null || typeof message !== 'object' || Array.isArray(message) || typeof message.type !== 'string') return 'The message has no type.';
  const { type, ...rest } = message;
  if (!SHAPES.has(type)) return PLAIN_TYPE.test(type) ? `The message type "${type}" is not known.` : 'The message type is not known.';
  const sender = MESSAGES[type].from;
  if (sender !== 'both' && sender !== from) return `The message "${type}" is not one the ${from} sends.`;
  const problem = check(rest, SHAPES.get(type));
  if (!problem) return null;
  if (problem.problem === 'missing') return `The message "${type}" has no field "${problem.path}".`;
  if (problem.problem === 'extra') {
    return PLAIN_PATH.test(problem.path)
      ? `The message "${type}" has a field that the description does not list: "${problem.path}".`
      : `The message "${type}" has a field that the description does not list.`;
  }
  return `In the message "${type}", the field "${problem.path}" must be ${problem.want}.`;
}

/**
 * The types that a sender may send, including those marked as sent by both.
 * @param {'room' | 'bridge'} from
 * @returns {string[]} sorted
 */
export function typesFrom(from) {
  return Object.keys(MESSAGES).filter((type) => MESSAGES[type].from === 'both' || MESSAGES[type].from === from).sort();
}
