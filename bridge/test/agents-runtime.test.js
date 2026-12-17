// The one interface between the bridge and any agent program: the names, the start options, a request and its answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CALLBACKS, PERMISSIONS, PERMISSION_MODES, REQUEST_SHAPE, RUNTIME_NAMES, RUN_METHODS, TROUBLE_KINDS,
  TOOL_INPUT_KINDS, answerMeaning, checkRequest, checkStartOptions, checkTool,
} from '../agents/runtime.js';
import { check } from '../../shared/shape.js';

const noop = () => {};
function options(over = {}) {
  const on = Object.fromEntries(CALLBACKS.map((name) => [name, noop]));
  return { cwd: 'C:\\Users\\you\\projects\\room', folders: [], model: 'claude-opus-5-5', effort: 'medium', permission: 'ask', resume: null, brief: '', on, ...over };
}
const approval = { kind: 'approval', tool: 'Write', summary: 'Write a file named notes.txt.', detail: 'notes.txt', risky: false, choices: [] };
const question = { kind: 'question', tool: 'AskUserQuestion', summary: 'Which color?', detail: '', risky: false, choices: ['Blue', 'Green', 'Orange'] };

test('the names of the contract', () => {
  assert.deepEqual(RUNTIME_NAMES, ['sdk', 'fake', 'cli']);
  assert.deepEqual(PERMISSIONS, ['ask', 'edits', 'none']);
  assert.deepEqual(PERMISSION_MODES, { ask: 'default', edits: 'acceptEdits', none: 'bypassPermissions' });
  assert.deepEqual(TROUBLE_KINDS, ['signed_out', 'offline', 'limit', 'crashed']);
  assert.deepEqual(CALLBACKS, ['delta', 'message', 'request', 'usage', 'sdkSession', 'trouble', 'turnEnd']);
  assert.deepEqual(RUN_METHODS, ['send', 'interrupt', 'setModel', 'setPermission', 'close']);
  for (const list of [RUNTIME_NAMES, PERMISSIONS, PERMISSION_MODES, TROUBLE_KINDS, CALLBACKS, RUN_METHODS]) assert.ok(Object.isFrozen(list));
});

test('fitting start options pass', () => {
  assert.equal(checkStartOptions(options()), null);
  assert.equal(checkStartOptions(options({ resume: 'a1b2c3', folders: ['C:\\Users\\you\\notes'], brief: 'You work in a room.', permission: 'none' })), null);
});

test('start options that do not fit are named in plain words, never with their value', () => {
  assert.equal(checkStartOptions(null), 'The start options must be a group of fields.');
  assert.equal(checkStartOptions([]), 'The start options must be a group of fields.');
  const { cwd, ...noCwd } = options();
  assert.equal(checkStartOptions(noCwd), 'The start options have no field "cwd".');
  assert.equal(checkStartOptions(options({ cwd: '' })), 'The start option "cwd" must be a folder.');
  assert.equal(checkStartOptions(options({ folders: 'C:\\x' })), 'The start option "folders" must be a list of folders.');
  assert.equal(checkStartOptions(options({ folders: [5] })), 'The start option "folders" must be a list of folders.');
  assert.equal(checkStartOptions(options({ model: '' })), 'The start option "model" must be a model name.');
  assert.equal(checkStartOptions(options({ effort: 3 })), 'The start option "effort" must be an effort name.');
  assert.equal(checkStartOptions(options({ permission: 'secret words' })), 'The start option "permission" must be one of: ask, edits, none.');
  assert.equal(checkStartOptions(options({ resume: '' })), 'The start option "resume" must be nothing or a session id.');
  assert.equal(checkStartOptions(options({ brief: null })), 'The start option "brief" must be a text.');
  assert.equal(checkStartOptions(options({ on: noop })), 'The start option "on" must be a group of callbacks.');
  const on = { ...options().on };
  delete on.turnEnd;
  assert.equal(checkStartOptions(options({ on })), 'The start option "on.turnEnd" must be a function.');
  assert.equal(checkStartOptions(options({ on: { ...options().on, usage: 'x' } })), 'The start option "on.usage" must be a function.');
  assert.equal(checkStartOptions(options({ color: 'red' })), 'The start options have a field that the contract does not list: "color".');
  assert.ok(!checkStartOptions(options({ permission: 'secret words' })).includes('secret words'));
});

test('a request fits the contract or is refused', () => {
  assert.equal(check(approval, REQUEST_SHAPE), null);
  assert.equal(checkRequest(approval), null);
  assert.equal(checkRequest(question), null);
  assert.equal(checkRequest({ ...approval, kind: 'ask_first' }), null);
  assert.equal(checkRequest({ ...approval, risky: 'yes' }), 'The request is not one the contract describes.');
  assert.equal(checkRequest({ ...approval, extra: 1 }), 'The request is not one the contract describes.');
  assert.equal(checkRequest(null), 'The request is not one the contract describes.');
  assert.equal(checkRequest({ ...approval, choices: ['Yes'] }), 'An approval has no choices.');
  assert.equal(checkRequest({ ...question, choices: ['Blue'] }), 'A question has two to four choices.');
  assert.equal(checkRequest({ ...question, choices: ['a', 'b', 'c', 'd', 'e'] }), 'A question has two to four choices.');
});

test('what an answer means for an approval', () => {
  assert.deepEqual(answerMeaning(approval, { choice: 'allow' }), { allow: true, text: null });
  assert.deepEqual(answerMeaning(approval, { choice: 'always' }), { allow: true, text: null });
  assert.deepEqual(answerMeaning(approval, { choice: 'deny' }), { allow: false, text: null });
  assert.deepEqual(answerMeaning(approval, { choice: 'deny', text: 'Use the docs folder.' }), { allow: false, text: 'Use the docs folder.' });
  assert.deepEqual(answerMeaning(approval, { choice: 'deny', text: '' }), { allow: false, text: null });
  assert.equal(answerMeaning(approval, { choice: 0 }), null);
  assert.equal(answerMeaning(approval, { choice: 'maybe' }), null);
  assert.deepEqual(answerMeaning({ ...approval, kind: 'ask_first' }, { choice: 'allow' }), { allow: true, text: null });
});

test('what an answer means for a question, and nothing becomes a yes by itself', () => {
  assert.deepEqual(answerMeaning(question, { choice: 1 }), { allow: true, text: 'Green' });
  assert.deepEqual(answerMeaning(question, { choice: 0, text: 'Make it purple.' }), { allow: true, text: 'Make it purple.' });
  assert.equal(answerMeaning(question, { choice: 3 }), null);
  assert.equal(answerMeaning(question, { choice: -1 }), null);
  assert.equal(answerMeaning(question, { choice: 1.5 }), null);
  assert.equal(answerMeaning(question, { choice: 'allow' }), null);
  assert.equal(answerMeaning(question, null), null);
  assert.equal(answerMeaning(question, {}), null);
  assert.equal(answerMeaning(approval, undefined), null);
});

test('room tools are an optional start option', () => {
  const tool = { name: 'room_new', description: 'Start a room.', input: { name: 'text', summary: 'text?' }, askFirst: true, card: async () => 'x', run: async () => 'y' };
  const other = { ...tool, name: 'room_open' };
  const sentence = 'The start option "tools" must be a list of room tools.';
  assert.equal(checkStartOptions(options({ tools: [] })), null);
  assert.equal(checkStartOptions(options({ tools: [tool, other] })), null);
  for (const tools of ['x', [{}], [tool, tool], [{ ...tool, input: { a: 'date' } }], [{ ...tool, name: 'Room-New' }], [{ ...tool, extra: 1 }]]) {
    assert.equal(checkStartOptions(options({ tools })), sentence);
  }
  assert.equal(checkTool(tool), null);
  assert.equal(checkTool({}), 'The room tool is not one the contract describes.');
  assert.deepEqual(TOOL_INPUT_KINDS, ['text', 'text?', 'flag', 'flag?', 'texts', 'texts?', 'number', 'number?', 'list', 'list?', 'any', 'any?']);
  assert.ok(Object.isFrozen(TOOL_INPUT_KINDS));
  assert.match(checkStartOptions(options({ tools: 'x', model: '' })), /"model"/);
});
