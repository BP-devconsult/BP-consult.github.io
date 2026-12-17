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
// Stage 3A.2: the viewer.
const NAMES_3A2 = ['item', 'item_removed', 'item_open', 'item_remove', 'item_render', 'render', 'hands', 'grant', 'grant_end', 'undo'];

test('the description is protocol 2 and holds every message of stages 3A.1 and 3A.2', () => {
  assert.equal(PROTOCOL, 2);
  assert.equal(NAMES.length, 60);
  assert.equal(NAMES_3A2.length, 10);
  assert.deepEqual(Object.keys(MESSAGES).sort(), [...NAMES, ...NAMES_3A2].sort());
});

test('no message of a later stage is in it', () => {
  for (const type of ['browser_open', 'board_get', 'look', 'map', 'screen_open', 'agent_retire']) {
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

test('the viewer messages of stage 3A.2: who sends them and what they hold', () => {
  const T = '2026-12-15T02:03:00.000Z';
  const item = { id: 'it_aaaaaaaaaa', roomId: 'rm_aaaaaaaaaa', kind: 'markdown', title: 'Plan', madeBy: { type: 'agent', id: 'ag_aaaaaaaaaa' },
    sessionId: 'ss_aaaaaaaaaa', source: { type: 'copy', path: 'plan.md' }, language: null, bytes: 12,
    versions: [{ n: 1, at: T, by: { type: 'agent', id: 'ag_aaaaaaaaaa' }, file: 'plan.md' }], current: 1, private: false,
    createdAt: T, updatedAt: T, trashedAt: null };
  const ok = (message, from) => assert.equal(checkMessage(message, from), null, JSON.stringify(message));
  ok({ type: 'item', item }, 'bridge');
  ok({ type: 'item', item: { ...item, trashedAt: T, sessionId: null, language: 'js', source: { type: 'url', url: 'https://example.com/a' } } }, 'bridge');
  assert.equal(checkMessage({ type: 'item', item: { ...item, kind: 'poem' } }, 'bridge'), 'In the message "item", the field "item.kind" must be one of: text, markdown, code, image, table, diff, pdf, page, video, screen, model, scene, chart, map, taskboard, sketch, note, file.');
  assert.equal(checkMessage({ type: 'item', item: { ...item, trashedAt: undefined } }, 'bridge'), 'The message "item" has no field "item.trashedAt".');
  assert.equal(checkMessage({ type: 'item', item: { ...item, extra: 1 } }, 'bridge'), 'The message "item" has a field that the description does not list: "item.extra".');
  assert.equal(checkMessage({ type: 'item', item: { ...item, versions: [{ n: 1, at: T, by: item.madeBy }] } }, 'bridge'), 'The message "item" has no field "item.versions[0].file".');
  ok({ type: 'item_removed', itemId: 'it_aaaaaaaaaa' }, 'bridge');
  ok({ type: 'item_open', rid: 'r1', itemId: 'it_aaaaaaaaaa' }, 'room');
  ok({ type: 'item_open', rid: 'r1', itemId: 'it_aaaaaaaaaa', at: { pos: [0, 1.4, -1], rot: [0, 0, 0, 1] } }, 'room');
  ok({ type: 'item_remove', rid: 'r1', itemId: 'it_aaaaaaaaaa' }, 'room');
  ok({ type: 'item_render', rid: 'r1', itemId: 'it_aaaaaaaaaa', version: 1, textSize: 1, width: 1024 }, 'room');
  ok({ type: 'render', rid: 'r1', itemId: 'it_aaaaaaaaaa', version: 1, pageHeight: 3000, tiles: [{ n: 0, url: '/api/items/it_aaaaaaaaaa/v/1/tile/0.png', w: 1024, h: 1024 }] }, 'bridge');
  ok({ type: 'hands', off: true }, 'room');
  ok({ type: 'grant', agentId: 'ag_aaaaaaaaaa', right: 'close_windows', minutes: 60 }, 'room');
  ok({ type: 'grant_end', grantId: 'gr_aaaaaaaaaa' }, 'room');
  ok({ type: 'undo' }, 'room');
  for (const type of NAMES_3A2) {
    const from = MESSAGES[type].from;
    assert.ok(from === 'room' || from === 'bridge', type);
    assert.ok(GOOD.some((g) => g.message.type === type && g.from === from), 'no good sample: ' + type);
  }
  assert.equal(checkMessage({ type: 'item', item }, 'room'), 'The message "item" is not one the room sends.');
  assert.equal(checkMessage({ type: 'undo', now: 1 }, 'room'), 'The message "undo" has a field that the description does not list: "now".');
  assert.equal(checkMessage({ type: 'grant', agentId: 'ag_aaaaaaaaaa', right: 'fly', minutes: 5 }, 'room'),
    'In the message "grant", the field "right" must be one of: close_windows, page_input, change_space, open_many, start_helpers.');
  assert.equal(checkMessage({ type: 'render', rid: 'r1', itemId: 'it_aaaaaaaaaa', version: 1, pageHeight: 10, tiles: [{ n: 0, url: 'u', w: 1 }] }, 'bridge'),
    'The message "render" has no field "tiles[0].h".');
});

test('focus takes an optional pointer; chat selection stays a text or nothing and may also say what was pointed at', () => {
  const P = 'pl_aaaaaaaaaa';
  assert.equal(checkMessage({ type: 'focus', placementId: P }, 'room'), null);
  assert.equal(checkMessage({ type: 'focus', placementId: P, pointer: { placementId: P, u: 0.25, v: 0.5 } }, 'room'), null);
  assert.equal(checkMessage({ type: 'focus', placementId: null, pointer: { placementId: P, u: 0.25 } }, 'room'), 'The message "focus" has no field "pointer.v".');
  assert.equal(checkMessage({ type: 'focus', placementId: P, pointer: { placementId: P, u: 0, v: 0, w: 1 } }, 'room'),
    'The message "focus" has a field that the description does not list: "pointer.w".');
  const chat = (selection) => ({ type: 'chat', text: 'Why?', context: { focus: P, selection } });
  assert.equal(checkMessage(chat(null), 'room'), null);
  assert.equal(checkMessage(chat('a line of text'), 'room'), null);
  assert.equal(checkMessage(chat({ itemId: 'it_aaaaaaaaaa', version: 2, kind: 'lines', lines: { from: 3, to: 5 } }), 'room'), null);
  assert.equal(checkMessage(chat({ itemId: 'it_aaaaaaaaaa', version: 2, kind: 'cell', cell: { row: 1, col: 2 } }), 'room'), null);
  assert.equal(checkMessage(chat({ itemId: 'it_aaaaaaaaaa', version: 2, kind: 'box', box: { x: 0.1, y: 0.1, w: 0.5, h: 0.4 }, picture: '/api/x.png' }), 'room'), null);
  assert.notEqual(checkMessage(chat({ itemId: 'nope', version: 2, kind: 'lines' }), 'room'), null);
  assert.notEqual(checkMessage(chat(5), 'room'), null);
});
