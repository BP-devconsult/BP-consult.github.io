// Tests for the Agents page's words and rules (src/agents/setup-view.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SETUP_WORDS, RULE_ROWS, folderName, setupLines, ruleRows, createForget } from '../src/agents/setup-view.js';

const result = {
  folders: [{ path: 'C:\\Users\\you\\projects', name: 'projects' }],
  account: { kind: 'plan', label: 'Claude Max' },
  models: [{ id: 'claude-opus-5-5', name: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' }],
};
const ready = (patch) => ({ status: 'ready', result: { ...result, ...patch } });

test('the sign-in line says how Claude Code is signed in, never a secret', () => {
  const lines = setupLines(ready({}));
  assert.deepEqual(lines, { signIn: 'Claude Code on your computer is signed in with your Claude plan: Claude Max.', models: 'Agents can use these models: Opus 5.5, Sonnet 5.5.' });
  assert.ok(!JSON.stringify(lines).includes('projects'));
  assert.ok(!JSON.stringify(lines).includes('claude-opus-5-5'));
  assert.equal(setupLines(ready({ account: { kind: 'plan', label: '' } })).signIn, SETUP_WORDS.plan(''));
  assert.equal(setupLines(ready({ account: { kind: 'key', label: 'x' } })).signIn, SETUP_WORDS.key);
  assert.equal(setupLines(ready({ account: { kind: 'none', label: '' } })).signIn, SETUP_WORDS.none);
  assert.equal(setupLines(ready({ account: { kind: 'unknown', label: '' } })).signIn, SETUP_WORDS.unknown);
  assert.equal(setupLines(ready({ account: { kind: 'odd', label: '' } })).signIn, SETUP_WORDS.unknown);
  assert.equal(setupLines({ status: 'ready', result: { folders: [], models: [] } }).signIn, SETUP_WORDS.unknown);
});

test('asking, offline and a refusal each say what to do next', () => {
  assert.deepEqual(setupLines({ status: 'asking' }), { signIn: 'Asking the bridge. One moment.', models: '' });
  assert.deepEqual(setupLines({ status: 'offline' }), { signIn: SETUP_WORDS.offline, models: '' });
  assert.deepEqual(setupLines({ status: 'refused', reason: 'The bridge is busy.' }), { signIn: 'The bridge is busy. Press Refresh to try again.', models: '' });
  assert.equal(setupLines(ready({ models: [] })).models, 'The bridge named no models. Press Refresh to ask again.');
});

test('a rule reads as a sentence, with the folder by its name', () => {
  const rule = { id: 'r1', agentId: 'ag_aaaaaaaaaa', tool: 'Edit', folder: 'C:\\Users\\you\\projects\\notes' };
  assert.deepEqual(ruleRows([rule], (id) => (id === 'ag_aaaaaaaaaa' ? 'Ada' : null)), { rows: [{ id: 'r1', text: 'Ada may use Edit in notes without asking.' }], note: '' });
  assert.equal(ruleRows([rule], () => null).rows[0].text, 'An agent may use Edit in notes without asking.');
});

test('three rules are shown and the rest are counted', () => {
  const make = (n) => Array.from({ length: n }, (_, i) => ({ id: 'r' + i, agentId: 'a', tool: 'Edit', folder: '/tmp/x' }));
  assert.equal(RULE_ROWS, 3);
  const five = ruleRows(make(5), () => 'Ada');
  assert.equal(five.rows.length, 3);
  assert.equal(five.note, 'There are 2 more. Remove one to see the next.');
  assert.equal(ruleRows(make(4), () => 'Ada').note, 'There is 1 more. Remove one to see it.');
  assert.deepEqual(ruleRows([], () => 'Ada'), { rows: [], note: 'No tool is always allowed. A card offers this when an agent asks for your OK.' });
});

test('folderName takes the last part of a path', () => {
  assert.equal(folderName('C:\\Users\\you\\projects\\notes'), 'notes');
  assert.equal(folderName('C:\\Users\\you\\projects\\notes\\'), 'notes');
  assert.equal(folderName('/tmp/a/b'), 'b');
  assert.equal(folderName('C:\\'), 'C:\\');
  assert.equal(folderName('notes'), 'notes');
});

test('forgetting all devices takes two steps', () => {
  const f = createForget();
  assert.deepEqual(f.view(), { note: '', buttons: ['Forget all devices'] });
  assert.equal(f.press(), false);
  assert.deepEqual(f.view(), { note: SETUP_WORDS.forgetAsk, buttons: ['Yes, forget them', 'Keep them'] });
  f.keep();
  assert.equal(f.state, 'idle');
  assert.equal(f.yes(), false);
  f.press();
  assert.equal(f.yes(), true);
  assert.equal(f.state, 'asking');
  assert.deepEqual(f.view().buttons, ['Stop waiting']);
  assert.equal(f.yes(), false);
  f.reset();
  assert.equal(f.state, 'asking');
  f.answer(true);
  assert.equal(f.state, 'done');
  assert.equal(f.view().note, SETUP_WORDS.forgetDone);
  f.press();
  assert.equal(f.yes(), true);
  f.answer(false, 'Only a headset can do this.');
  assert.equal(f.state, 'refused');
  assert.equal(f.view().note, 'Only a headset can do this. Nothing was forgotten.');
});

test('nothing here waits on a clock', () => {
  const source = fs.readFileSync(new URL('../src/agents/setup-view.js', import.meta.url), 'utf8');
  assert.ok(!source.includes('setTimeout'));
  assert.ok(!source.includes('setInterval'));
});

/** A forget whose ask has been sent and not answered: the state 'asking'. */
function asking() {
  const f = createForget();
  f.press();
  assert.equal(f.yes(), true);
  return f;
}

/** A forget the person gave up waiting for: the state 'unsure'. */
function unsure() {
  const f = asking();
  assert.equal(f.press(), false);
  assert.equal(f.state, 'unsure');
  return f;
}

test('a forget that gets no answer has a way out', () => {
  const f = asking();
  assert.deepEqual(f.view(), { note: 'Asking the bridge. One moment.', buttons: ['Stop waiting'] });
  f.keep();
  assert.equal(f.state, 'asking');
  f.reset();
  assert.equal(f.state, 'asking');
  assert.equal(f.yes(), false);
  assert.equal(f.press(), false);
  assert.equal(f.state, 'unsure');
  assert.deepEqual(f.view(), { note: SETUP_WORDS.forgetUnsure, buttons: ['Forget all devices'] });
  assert.equal(f.yes(), false);
  assert.equal(f.press(), false);
  assert.equal(f.state, 'confirm');
});

test('an answer that comes late still counts', () => {
  const f = unsure();
  f.answer(true);
  assert.equal(f.state, 'done');
  assert.equal(f.view().note, SETUP_WORDS.forgetDone);
  const g = unsure();
  g.answer(false, 'The bridge is busy.');
  assert.equal(g.state, 'refused');
  assert.equal(g.view().note, 'The bridge is busy. Nothing was forgotten.');
});

test('opening the page again clears a forget that was given up', () => {
  const f = unsure();
  f.reset();
  assert.equal(f.state, 'idle');
  const g = unsure();
  g.keep();
  assert.equal(g.state, 'idle');
});

test('the two new texts read as plain words', () => {
  assert.equal(SETUP_WORDS.forgetStop, 'Stop waiting');
  const text = SETUP_WORDS.forgetUnsure;
  assert.ok(text.endsWith('.'));
  assert.ok(!/[\u2013\u2014\u2192]/.test(text));
  assert.ok(!text.includes('undefined') && !text.includes('null'));
});
