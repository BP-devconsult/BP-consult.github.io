// Tests of the shared description of messages (shared/protocol.js and shared/cases.js). The same file is in room/test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGES, PROTOCOL, checkMessage, typesFrom } from '../../shared/protocol.js';
import { BAD, GOOD } from '../../shared/cases.js';

const NAMES = [
  'pair', 'hello', 'paired', 'auth_failed', 'ready', 'upgrade', 'ping', 'pong', 'show_text', 'set_environment', 'ok', 'refused',
  'setup_get', 'devices_forget',
  'rooms_list', 'rooms', 'room_open', 'room_state', 'room_create', 'room_rename', 'room_duplicate', 'room_archive', 'room_delete', 'room_summary',
  'place', 'place_remove', 'placement', 'placement_removed', 'focus',
  'chat', 'chat_delta', 'chat_message', 'chat_more', 'chat_history', 'say', 'session', 'agent', 'agent_removed', 'agent_start',
  'agent_set', 'agent_folder_open', 'agent_stop', 'agent_fresh', 'request', 'answer', 'request_closed', 'prefs', 'command',
  'talk_start', 'talk_end', 'talk_cancel', 'voice_stop', 'voices_list', 'voice_set', 'voice_sample', 'heard', 'voice', 'voices',
  'voice_start', 'voice_end',
];

test('the description is protocol 2 and holds every message of stage 3A.1', () => {
  assert.equal(PROTOCOL, 2);
  assert.equal(NAMES.length, 60);
  assert.deepEqual(Object.keys(MESSAGES).sort(), [...NAMES].sort());
});

test('no message of a later stage is in it', () => {
  for (const type of ['item', 'item_open', 'browser_open', 'board_get', 'hands', 'grant', 'undo', 'look', 'map', 'screen_open', 'agent_retire']) {
    assert.equal(Object.hasOwn(MESSAGES, type), false, type);
  }
});

test('every good sample fits', () => {
  for (const { from, message } of GOOD) assert.equal(checkMessage(message, from), null, `${message.type} from ${from}`);
  for (const [type, spec] of Object.entries(MESSAGES)) {
    const sides = new Set(GOOD.filter((g) => g.message.type === type).map((g) => g.from));
    for (const side of spec.from === 'both' ? ['room', 'bridge'] : [spec.from]) assert.ok(sides.has(side), `${type} has no sample from ${side}`);
  }
});

test('every bad sample is refused with its reason', () => {
  assert.ok(BAD.length >= 25);
  for (const kind of ['type', 'sender', 'missing', 'extra', 'kind']) assert.ok(BAD.some((b) => b.problem === kind), kind);
  for (const { from, message, problem, path } of BAD) {
    const answer = checkMessage(message, from);
    assert.equal(typeof answer, 'string', JSON.stringify(message));
    if (['missing', 'extra', 'kind'].includes(problem)) assert.ok(answer.includes('"' + path + '"'), answer);
    if (problem === 'sender') assert.ok(answer.endsWith('sends.'), answer);
    if (problem === 'type') assert.ok(answer.startsWith('The message'), answer);
  }
});

test('a reason never repeats what was sent', () => {
  assert.ok(!checkMessage({ type: 'chat', text: 5, sessionId: 'my secret words' }, 'room').includes('my secret words'));
  assert.equal(checkMessage({ type: 'chat', text: 'hi', ['x'.repeat(200)]: 1 }, 'room'), 'The message "chat" has a field that the description does not list.');
  assert.equal(checkMessage({ type: 'A'.repeat(300) }, 'room'), 'The message type is not known.');
});

test('the exact sentences', () => {
  assert.equal(checkMessage({}, 'room'), 'The message has no type.');
  assert.equal(checkMessage({ type: 'nope' }, 'room'), 'The message type "nope" is not known.');
  assert.equal(checkMessage({ type: 'ready' }, 'room'), 'The message "ready" is not one the room sends.');
  assert.equal(checkMessage({ type: 'chat' }, 'bridge'), 'The message "chat" is not one the bridge sends.');
  assert.equal(checkMessage({ type: 'chat' }, 'room'), 'The message "chat" has no field "text".');
  assert.equal(checkMessage({ type: 'chat', text: 'hi', color: 1 }, 'room'), 'The message "chat" has a field that the description does not list: "color".');
  assert.equal(checkMessage({ type: 'answer', requestId: 'rq_aaaaaaaaaa', choice: 'maybe' }, 'room'),
    'In the message "answer", the field "choice" must be one of: allow, deny, always or a whole number.');
});

test('typesFrom lists who may send what', () => {
  const room = typesFrom('room');
  const bridge = typesFrom('bridge');
  assert.ok(room.includes('chat') && room.includes('ping') && !room.includes('ready'));
  assert.ok(bridge.includes('ready') && bridge.includes('ping') && !bridge.includes('chat'));
  assert.deepEqual(room, [...room].sort());
  assert.deepEqual(bridge, [...bridge].sort());
});

test('the asks and answers of stage 3A.1 round 3 fit', () => {
  const T = '2026-12-15T02:03:00.000Z';
  assert.equal(checkMessage({ type: 'room_summary', rid: 'r1', roomId: 'rm_aaaaaaaaaa' }, 'room'), null);
  assert.equal(checkMessage({ type: 'room_summary', rid: 'r1' }, 'room'), 'The message "room_summary" has no field "roomId".');
  assert.equal(checkMessage({ type: 'room_summary', rid: 'r1', roomId: 'rm_aaaaaaaaaa' }, 'bridge'), 'The message "room_summary" is not one the bridge sends.');
  assert.equal(checkMessage({ type: 'room_summary', rid: 'r1', roomId: 'rm_aaaaaaaaaa', name: 'x' }, 'room'),
    'The message "room_summary" has a field that the description does not list: "name".');
  assert.equal(checkMessage({ type: 'ok', rid: 'r1', result: { summary: 'We planned the launch.' } }, 'bridge'), null);
  assert.equal(checkMessage({ type: 'ok', rid: 'r2', result: { agentId: 'ag_aaaaaaaaaa', sessionId: 'ss_aaaaaaaaaa' } }, 'bridge'), null);
  assert.equal(checkMessage({ type: 'command', name: 'room_open', args: { roomId: 'rm_aaaaaaaaaa' } }, 'bridge'), null);
  assert.equal(checkMessage({ type: 'chat_message', sessionId: 'ss_aaaaaaaaaa', message: { id: 1, role: 'you', text: 'Hello.', at: T } }, 'bridge'), null);
  assert.equal(checkMessage({ type: 'say', agent: 'bridge', text: 'I heard: hello.' }, 'bridge'), null);
  assert.ok(typesFrom('room').includes('room_summary'));
  assert.ok(!typesFrom('bridge').includes('room_summary'));
  for (const type of ['room_summary']) assert.ok(GOOD.some((g) => g.message.type === type && g.from === 'room'), type);
  assert.ok(BAD.some((b) => b.message && b.message.type === 'room_summary' && b.problem === 'kind' && b.path === 'roomId'));
});

test('a folder can be opened to an agent, and the agent record names its opened folders', () => {
  const A = { id: 'ag_aaaaaaaaaa', name: 'Ada', color: 'blue', voice: '', model: 'claude-opus-5-5', permission: 'ask', role: 'lead',
    leadId: null, canStartHelpers: false, cwd: 'C:\\Users\\you\\projects', state: 'active', createdAt: '2026-12-15T02:03:00.000Z' };
  const open = { type: 'agent_folder_open', rid: 'r1', agentId: 'ag_aaaaaaaaaa', path: 'C:\\Users\\you\\notes' };
  assert.equal(checkMessage(open, 'room'), null);
  assert.equal(checkMessage({ type: 'agent_folder_open', rid: 'r1', agentId: 'ag_aaaaaaaaaa' }, 'room'), 'The message "agent_folder_open" has no field "path".');
  assert.equal(checkMessage(open, 'bridge'), 'The message "agent_folder_open" is not one the bridge sends.');
  assert.equal(checkMessage({ ...open, folders: [] }, 'room'),
    'The message "agent_folder_open" has a field that the description does not list: "folders".');
  assert.equal(checkMessage({ type: 'agent', agent: A }, 'bridge'), null);
  assert.equal(checkMessage({ type: 'agent', agent: { ...A, folders: [] } }, 'bridge'), null);
  assert.equal(checkMessage({ type: 'agent', agent: { ...A, folders: ['C:\\Users\\you\\notes', 'D:\\work'] } }, 'bridge'), null);
  assert.notEqual(checkMessage({ type: 'agent', agent: { ...A, folders: [5] } }, 'bridge'), null);
  assert.notEqual(checkMessage({ type: 'agent', agent: { ...A, folders: 'C:\\Users\\you\\notes' } }, 'bridge'), null);
  assert.ok(typesFrom('room').includes('agent_folder_open'));
  assert.ok(!typesFrom('bridge').includes('agent_folder_open'));
  assert.ok(GOOD.some((g) => g.from === 'room' && g.message.type === 'agent_folder_open'));
  assert.ok(GOOD.some((g) => g.message.type === 'agent' && Array.isArray(g.message.agent.folders)));
  assert.ok(BAD.some((b) => b.message && b.message.type === 'agent_folder_open' && b.problem === 'missing' && b.path === 'path'));
});
