// Tests of the rules of the Folders page (Task 413a): what it offers, what it asks the bridge and what it says.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as picked from '../src/agents/folder-picker.js';
import { SETUP_ASK_MS, REASONS } from '../src/link.js';
import { TOOL_WORDS } from '../src/agents/agent-tools.js';

const { OPEN_SLOTS, FOLDER_WORDS, createFolderPicker } = picked;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ADA = 'ag_aaaaaaaaaa';
const LIST = [{ path: 'C:\\Users\\you\\projects', name: 'projects' }, { path: 'C:\\Users\\you\\notes', name: 'notes' }, { path: 'D:\\work', name: '' }];
const OWN = 'C:\\Users\\you\\projects';

function setup(record = { id: ADA, name: 'Ada', cwd: OWN }) {
  const listeners = new Set();
  const roster = {
    record,
    agentRecord: (id) => (id === ADA ? roster.record : null),
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    tell: (kind, id) => { for (const fn of listeners) fn(kind, id); },
  };
  const sent = [];
  const waiting = [];
  const ask = (message) => { sent.push(message); return new Promise((resolve) => waiting.push(resolve)); };
  const picker = createFolderPicker({ ask, roster });
  const answer = async (value) => { waiting.shift()(value); await new Promise((resolve) => setImmediate(resolve)); };
  return { picker, roster, sent, answer };
}
const ok = (folders) => ({ ok: true, message: { result: { folders } } });
async function loaded(over, list = LIST) {
  const m = setup(over);
  const done = m.picker.load(ADA);
  await m.answer(ok(list));
  await done;
  return m;
}

test('the page asks the bridge for its folders and marks the agent\'s own', async () => {
  const m = setup();
  const done = m.picker.load(ADA);
  assert.deepEqual(m.sent, [{ type: 'setup_get' }]);
  assert.equal(m.picker.view().note, 'Asking the bridge for the folders. One moment.');
  assert.equal(m.picker.view().busy, true);
  await m.answer(ok(LIST));
  await done;
  assert.equal(m.picker.agentId, ADA);
  assert.deepEqual(m.picker.view(), {
    title: 'Folders for Ada',
    folders: [{ text: 'projects, its own folder', state: 'own' }, { text: 'notes', state: 'closed' }, { text: 'work', state: 'closed' }],
    busy: false,
    note: 'Pick a folder to open to Ada. It then works there as it does in its own folder.',
  });
});

test('a folder opened before shows as open', async () => {
  const m = await loaded({ id: ADA, name: 'Ada', cwd: OWN, folders: ['C:\\Users\\you\\notes'] });
  assert.deepEqual(m.picker.view().folders[1], { text: 'notes, open', state: 'open' });
});

test('pressing a closed folder asks the bridge to open it', async () => {
  const m = await loaded();
  m.sent.length = 0;
  const pending = m.picker.open(1);
  assert.deepEqual(m.sent, [{ type: 'agent_folder_open', agentId: ADA, path: 'C:\\Users\\you\\notes' }]);
  assert.equal(m.picker.view().note, 'Opening the folder. One moment.');
  await m.answer({ ok: true, message: {} });
  assert.equal(await pending, true);
  assert.equal(m.picker.view().folders[1].text, 'notes, open');
  assert.equal(m.picker.view().note, 'The folder notes is open to Ada now. It works there from your next message.');
});

test('the own folder, an open one and a slot that is not shown send nothing', async () => {
  const m = await loaded();
  m.sent.length = 0;
  assert.equal(await m.picker.open(0), false);
  const first = m.picker.open(1);
  await m.answer({ ok: true, message: {} });
  await first;
  m.sent.length = 0;
  for (const i of [1, 3, -1, 1.5]) assert.equal(await m.picker.open(i), false);
  assert.deepEqual(m.sent, []);
  const one = m.picker.open(2);
  assert.equal(await m.picker.open(2), false);
  assert.equal(m.sent.length, 1);
  await m.answer({ ok: true, message: {} });
  await one;
});

test('a refused open says why and can be tried again', async () => {
  const m = await loaded();
  m.sent.length = 0;
  const reason = 'Only the headset can open a folder to an agent. Put on the headset and open it there.';
  const pending = m.picker.open(1);
  await m.answer({ ok: false, reason });
  assert.equal(await pending, false);
  assert.equal(m.picker.view().note, `${reason} Press the folder to try again.`);
  assert.equal(m.picker.view().folders[1].state, 'closed');
  const again = m.picker.open(1);
  assert.equal(m.sent.length, 2);
  await m.answer({ ok: true, message: {} });
  await again;
});

test('no other folder means nothing to open, and the page says where to add one', async () => {
  const only = await loaded(undefined, [LIST[0]]);
  assert.equal(only.picker.view().note, FOLDER_WORDS.noFolders);
  const none = await loaded(undefined, []);
  assert.equal(none.picker.view().note, FOLDER_WORDS.noFolders);
  const lost = setup();
  const done = lost.picker.load(ADA);
  await lost.answer({ ok: false, reason: 'The bridge is not connected.' });
  await done;
  assert.deepEqual(lost.picker.view().folders, []);
  assert.equal(lost.picker.view().note, 'The bridge is not connected. Close this page and press "Folders" in the agent\'s chat window again.');
  const missing = setup();
  const d = missing.picker.load(ADA);
  await missing.answer({ ok: true, message: { result: {} } });
  await d;
  assert.equal(missing.picker.view().note, FOLDER_WORDS.noFolders);
});

test('only four folders are shown', async () => {
  const six = Array.from({ length: 6 }, (_, i) => ({ path: `D:\\f${i}`, name: `f${i}` }));
  const m = await loaded(undefined, six);
  assert.equal(OPEN_SLOTS, 4);
  assert.equal(m.picker.view().folders.length, 4);
  assert.equal(m.picker.view().note, 'Only the first four folders are shown. 2 more are in the config file.');
  m.sent.length = 0;
  assert.equal(await m.picker.open(4), false);
  assert.deepEqual(m.sent, []);
});

test('the page shows names, never a path', async () => {
  const seen = [];
  const m = setup();
  const look = () => seen.push(JSON.stringify(m.picker.view()));
  m.picker.onChange(look);
  const done = m.picker.load(ADA);
  await m.answer(ok(LIST));
  await done;
  const o = m.picker.open(2);
  await m.answer({ ok: false, reason: 'No.' });
  await o;
  const p = m.picker.open(1);
  await m.answer({ ok: true, message: {} });
  await p;
  look();
  assert.ok(seen.length >= 5);
  for (const text of seen) assert.ok(!text.includes('\\') && !text.includes('C:'), text);
  assert.deepEqual(Object.keys(picked).sort(), ['FOLDER_WORDS', 'OPEN_SLOTS', 'createFolderPicker']);
  assert.deepEqual(Object.keys(m.picker).sort(), ['agentId', 'load', 'onChange', 'open', 'view']);
  const source = fs.readFileSync(path.join(HERE, '..', 'src', 'agents', 'folder-picker.js'), 'utf8');
  assert.ok(!/prompt|keyboard/i.test(source));
});

test('the record that comes back from the bridge is what counts', async () => {
  const m = await loaded();
  let told = 0;
  m.picker.onChange(() => { told += 1; });
  m.roster.record = { id: ADA, name: 'Ada', cwd: OWN, folders: ['D:\\work'] };
  m.roster.tell('agent', ADA);
  assert.equal(told, 1);
  assert.equal(m.picker.view().folders[2].text, 'work, open');
  m.roster.tell('agent', 'ag_bbbbbbbbbb');
  assert.equal(told, 1);
});

test('every text reads as plain words', () => {
  for (const [key, value] of Object.entries(FOLDER_WORDS)) {
    const texts = typeof value === 'function' ? [value('Ada', 'notes'), value(2, 'Ada'), value('A sentence.', 'Ada')] : [value];
    for (const text of texts) {
      assert.ok(!/—|undefined|null/.test(text), `${key}: ${text}`);
    }
    if (typeof value === 'function' && ['pick', 'moreFolders', 'opened', 'failed'].includes(key)) assert.ok(texts[0].endsWith('.') || key === 'failed', key);
    if (typeof value === 'string' && !['button', 'someAgent'].includes(key)) assert.ok(value.endsWith('.'), key);
  }
});

test('the setup asks wait 30 seconds', async () => {
  const limits = [];
  const roster = { agentRecord: () => ({ id: ADA, name: 'Ada', cwd: OWN }), onChange: () => () => {} };
  const picker = createFolderPicker({ ask: (message, options) => { limits.push([message.type, options]); return Promise.resolve(ok(LIST)); }, roster });
  await picker.load(ADA);
  assert.deepEqual(limits, [['setup_get', { timeoutMs: SETUP_ASK_MS }]]);
  assert.equal(SETUP_ASK_MS, 30000);
});

test('a load that fails says to open the page again', async () => {
  const m = setup();
  const done = m.picker.load(ADA);
  await m.answer({ ok: false, reason: REASONS.timeout });
  await done;
  assert.equal(m.picker.view().note, 'The bridge did not answer in time. Close this page and press "Folders" in the agent\'s chat window again.');
  assert.ok(!m.picker.view().note.includes('Press the folder'));
  assert.equal(FOLDER_WORDS.button, 'Folders');
  assert.equal(TOOL_WORDS.folders, 'Folders');
});

test('one more folder is said with is', async () => {
  const five = Array.from({ length: 5 }, (_, i) => ({ path: `D:\\f${i}`, name: `f${i}` }));
  const m = await loaded(undefined, five);
  assert.equal(m.picker.view().note, 'Only the first four folders are shown. 1 more is in the config file.');
  assert.equal(FOLDER_WORDS.moreFolders(2), 'Only the first four folders are shown. 2 more are in the config file.');
});
