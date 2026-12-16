// Tests for the form that starts an agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FOLDER_SLOTS, START_WORDS, createStartForm } from '../src/agents/start-form.js';
import { MODELS } from '../src/agents/agent-tools.js';
import { SETUP_ASK_MS, REASONS } from '../src/link.js';

const NOTES = { path: 'C:\\Users\\you\\projects\\notes', name: 'notes' };
const SITE = { path: 'C:\\Users\\you\\projects\\site', name: '' };
const setup = (folders) => ({ ok: true, message: { result: { folders, account: { kind: 'plan', label: '' }, models: MODELS.map((m) => ({ ...m })) } } });

function make() {
  const env = { asked: [], opened: [], answers: [], resolvers: [] };
  const form = createStartForm({
    ask: (message) => { env.asked.push(message); return env.answers.length ? Promise.resolve(env.answers.shift()) : new Promise((resolve) => env.resolvers.push(resolve)); },
    roomId: () => 'rm_aaaaaaaaaa',
    opened: (agentId, name) => env.opened.push([agentId, name]),
  });
  return { form, env };
}

async function loaded(folders) {
  const made = make();
  made.env.answers.push(setup(folders));
  await made.form.load();
  return made;
}

test('the form asks the bridge for its folders and models', async () => {
  const { form, env } = make();
  const loading = form.load();
  assert.deepEqual(env.asked, [{ type: 'setup_get' }]);
  assert.equal(form.view().note, 'Asking the bridge for the folders. One moment.');
  env.resolvers[0](setup([NOTES, SITE]));
  await loading;
  const view = form.view();
  assert.deepEqual(view.folders, [{ text: 'notes', chosen: false }, { text: 'site', chosen: false }]);
  assert.deepEqual(view.models.map((m) => m.chosen), [true, false, false]);
  assert.equal(view.canStart, false);
  assert.equal(view.note, '');
});

test('one folder is picked by itself', async () => {
  const { form } = await loaded([NOTES]);
  assert.equal(form.view().folders[0].chosen, true);
  assert.equal(form.view().canStart, true);
});

test('no folder means no agent, and the form says where to add one', async () => {
  const { form, env } = await loaded([]);
  assert.equal(form.view().note, START_WORDS.noFolders);
  assert.equal(form.view().canStart, false);
  assert.equal(await form.start(), false);
  assert.equal(form.view().note, 'Pick a folder first.');
  assert.equal(env.asked.length, 1);
});

test('only the folders of the list can be picked', async () => {
  const six = Array.from({ length: 6 }, (_, i) => ({ path: 'C:\\Users\\you\\f' + i, name: 'f' + i }));
  const { form } = await loaded(six);
  assert.equal(form.view().folders.length, FOLDER_SLOTS);
  assert.equal(form.view().note, 'Only the first four folders are shown. 2 more are in the config file.');
  for (const i of [4, -1, 1.5]) assert.equal(form.pickFolder(i), false);
  assert.equal(form.pickFolder(3), true);
});

test('Start sends the name, the folder, the model and the level ask', async () => {
  const { form, env } = await loaded([NOTES, SITE]);
  form.pickFolder(0);
  form.pickModel(1);
  form.setName('  Ada  ');
  env.answers.push({ ok: true, message: { result: { agentId: 'ag_aaaaaaaaaa', sessionId: 'ss_aaaaaaaaa1' } } });
  assert.equal(await form.start(), true);
  assert.deepEqual(env.asked.at(-1), { type: 'agent_start', name: 'Ada', cwd: NOTES.path, model: 'claude-sonnet-5-5', permission: 'ask', roomId: 'rm_aaaaaaaaaa' });
  assert.deepEqual(env.opened, [['ag_aaaaaaaaaa', 'Ada']]);
  assert.equal(form.view().note, 'Ada has started. Its chat window is in front of you.');
});

test("a name left empty takes the folder's name", async () => {
  const { form, env } = await loaded([NOTES, SITE]);
  form.pickFolder(1);
  env.answers.push({ ok: true, message: { result: { agentId: 'ag_aaaaaaaaaa', sessionId: 'ss_aaaaaaaaa1' } } });
  await form.start();
  assert.equal(env.asked.at(-1).name, 'site');
});

test('a refused start says why', async () => {
  const { form, env } = await loaded([NOTES]);
  env.answers.push({ ok: false, reason: 'That folder is not on the list.' });
  assert.equal(await form.start(), false);
  assert.equal(form.view().note, 'That folder is not on the list. Press Start to try again.');
  assert.deepEqual(env.opened, []);
});

test('an ok that names no agent opens no window', async () => {
  const { form, env } = await loaded([NOTES]);
  env.answers.push({ ok: true, message: { result: {} } });
  assert.equal(await form.start(), true);
  assert.deepEqual(env.opened, []);
  assert.equal(form.view().note, 'notes has started, but the bridge did not say which agent it is. Open the room again from the room list to see its chat window.');
});

test('a second press while starting sends nothing', async () => {
  const { form, env } = await loaded([NOTES]);
  const first = form.start();
  const second = await form.start();
  assert.equal(second, false);
  assert.equal(env.asked.filter((m) => m.type === 'agent_start').length, 1);
  env.resolvers[0]({ ok: false, reason: 'No.' });
  await first;
});

test('a long name is cut', () => {
  const { form } = make();
  form.setName('x'.repeat(60));
  assert.equal(form.view().name.length, 40);
});

test('a refused chat window is told and nothing throws', async () => {
  const env = { answers: [setup([NOTES]), { ok: true, message: { result: { agentId: 'ag_aaaaaaaaaa' } } }] };
  const form = createStartForm({ ask: () => Promise.resolve(env.answers.shift()), roomId: () => 'rm_aaaaaaaaaa', opened: () => false });
  await form.load();
  form.setName('Ada');
  form.pickFolder(0);
  assert.equal(await form.start(), true);
  assert.equal(form.view().note, START_WORDS.noSpace('Ada'));
  assert.equal(START_WORDS.noSpace('Ada'), 'Ada has started, but its chat window could not open. Close a window you do not need, then open the room again from the room list to see its chat window.');
});

test('an older answer never overwrites a newer load', async () => {
  const { form, env } = make();
  const first = form.load();
  const second = form.load();
  env.resolvers[1](setup([NOTES]));
  await second;
  assert.equal(form.view().busy, false);
  env.resolvers[0](setup([SITE, NOTES, SITE]));
  await first;
  assert.deepEqual(form.view().folders, [{ text: 'notes', chosen: true }]);
  assert.equal(form.view().busy, false);
});

test('the setup asks wait 30 seconds', async () => {
  const limits = [];
  const form = createStartForm({ ask: (message, options) => { limits.push([message.type, options]); return Promise.resolve(setup([NOTES])); }, roomId: () => 'rm_aaaaaaaaaa', opened: () => true });
  await form.load();
  assert.equal(SETUP_ASK_MS, 30000);
  assert.deepEqual(limits, [['setup_get', { timeoutMs: SETUP_ASK_MS }]]);
});

test('a load that fails says to open the page again', async () => {
  const { form, env } = make();
  env.answers.push({ ok: false, reason: REASONS.timeout });
  await form.load();
  assert.equal(form.view().note, 'The bridge did not answer in time. Close this page and press "New agent" again.');
  assert.ok(!form.view().note.includes('Press Start'));
  assert.equal(START_WORDS.button, 'New agent');
  env.answers.push({ ok: false, reason: REASONS.offline });
  await form.load();
  assert.equal(form.view().note, 'The bridge is not connected. Try again when it is connected. Close this page and press "New agent" again.');
});

test('one more folder is said with is', async () => {
  const five = Array.from({ length: 5 }, (_, i) => ({ path: 'C:\\Users\\you\\f' + i, name: 'f' + i }));
  const { form } = await loaded(five);
  assert.equal(form.view().note, 'Only the first four folders are shown. 1 more is in the config file.');
  assert.equal(START_WORDS.moreFolders(3), 'Only the first four folders are shown. 3 more are in the config file.');
});
