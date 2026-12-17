// Tests of the Agent SDK form of the runtime, on the stand-in SDK module (the real SDK is never loaded here).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createSdkRuntime, findClaude, childEnv, describeTool, troubleOf, usageStep, sdkOptions, zodShape, quietWarnings,
  NO_SDK, NO_CLAUDE, UNSHOWABLE, STOP_MS, SILENT_MS, SHADOWED_WARNING, KEPT_ENV,
} from '../agents/sdk-runtime.js';
import { manualTimer, START_MS } from '../agents/fake-runtime.js';
import { createFakeSdk } from './fake-agent-sdk.js';
import { createRoomTools } from '../agents/room-tools.js';
import { runtimeContract, events, until } from './runtime-contract.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OK = { ok: true, stopped: false };
const CWD = '/home/you/projects/room';

runtimeContract('the SDK form', () => {
  const timer = manualTimer();
  const sdk = createFakeSdk({ timer });
  return {
    runtime: createSdkRuntime({ timer, loadSdk: async () => sdk, claudePath: '/opt/claude/claude', env: { PATH: '/bin' } }),
    advance: (ms) => timer.advance(ms),
    cues: {
      short: 'hello', approval: 'approve', question: 'question', forever: 'forever',
      trouble: { signed_out: 'signed out', offline: 'offline', limit: 'limit', crashed: 'crash' },
    },
  };
});

function setup(over = {}) {
  const timer = manualTimer();
  const { proc, ...rest } = over;
  const sdk = createFakeSdk(proc ? { timer, proc } : { timer });
  const runtime = createSdkRuntime({ timer, loadSdk: async () => sdk, claudePath: '/opt/claude/claude', env: { PATH: '/bin' }, ...(proc ? { proc } : {}), ...rest });
  return { timer, sdk, runtime, advance: (ms) => timer.advance(ms) };
}
const optionsFor = (on, over = {}) => ({ cwd: CWD, folders: [], model: 'claude-opus-5-5', effort: 'medium', permission: 'ask', resume: null, brief: '', on, ...over });
async function begin(m, handlers, over) {
  const ev = events(handlers);
  const run = await m.runtime.start(optionsFor(ev.on, over));
  return { run, ...ev };
}
const ends = (list) => list.filter(([name]) => name === 'turnEnd');
const names = (list, name) => list.filter(([n]) => n === name).map(([, v]) => v);
/** Answers cards by hand: `pending` holds each card with the function that answers it. */
function byHand() {
  const pending = [];
  return { pending, request: (card) => new Promise((resolve) => pending.push({ card, answer: resolve })) };
}

test('the SDK folder has its own package, and the SDK is loaded only when an agent starts', async () => {
  const dir = path.join(HERE, '..', 'agents');
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'sdk', 'package.json'), 'utf8'));
  assert.deepEqual(pkg, {
    name: 'vr-bridge-agent-sdk', private: true, type: 'module',
    description: 'The Claude Agent SDK for the bridge. Install on the PC with: npm install --omit=optional --ignore-scripts',
    dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.347', zod: '^4.0.0' },
  });
  const load = fs.readFileSync(path.join(dir, 'sdk', 'load.js'), 'utf8').replace(/\r\n/g, '\n'); // a Windows checkout may hold CRLF
  assert.ok(load.includes("export * from '@anthropic-ai/claude-agent-sdk';\n"));
  assert.ok(load.includes("export { z } from 'zod';\n"));
  const bridge = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8'));
  for (const key of ['dependencies', 'devDependencies', 'optionalDependencies']) assert.ok(!Object.hasOwn(bridge[key] ?? {}, '@anthropic-ai/claude-agent-sdk'), key);
  assert.ok(!/^\s*import\b.*(claude-agent-sdk|\.\/sdk\/)/m.test(fs.readFileSync(path.join(dir, 'sdk-runtime.js'), 'utf8')));
  let loads = 0;
  const m = setup({ loadSdk: async () => { loads += 1; return m.sdk; } });
  assert.equal(loads, 0);
  await begin(m);
  assert.equal(loads, 1);
  await begin(m);
  assert.equal(loads, 1);
});

test('without the SDK or Claude Code the start says what to do', async () => {
  const noSdk = setup({ loadSdk: async () => { throw new Error('Cannot find package'); } });
  await assert.rejects(begin(noSdk), { message: NO_SDK });
  const noClaude = setup({ claudePath: '', findClaude: async () => '' });
  await assert.rejects(begin(noClaude), { message: NO_CLAUDE });
  let asked = 0;
  const found = setup({ claudePath: '', findClaude: async () => { asked += 1; return '/usr/bin/claude'; } });
  const first = await begin(found);
  await begin(found);
  assert.equal(asked, 1);
  first.run.send('hello');
  await until(found.advance, () => ends(first.list).length > 0);
  assert.equal(found.sdk.queries[0].options.pathToClaudeCodeExecutable, '/usr/bin/claude');
  let loads = 0;
  const bad = setup({ loadSdk: async () => { loads += 1; return bad.sdk; } });
  await assert.rejects(begin(bad, {}, { permission: 'all' }), { name: 'TypeError' });
  assert.equal(loads, 0);
  assert.equal(NO_SDK.includes('bridge\\agents\\sdk'), true);
});

test('the program on the PATH is found, and a launcher script does not count', async () => {
  const calls = [];
  const run = (answer) => async (command, args) => { calls.push([command, args]); return answer; };
  assert.equal(
    await findClaude({ platform: 'win32', run: run('C:\\Users\\you\\AppData\\Roaming\\npm\\claude.cmd\r\nC:\\Users\\you\\.local\\bin\\claude.exe\r\n') }),
    'C:\\Users\\you\\.local\\bin\\claude.exe',
  );
  assert.deepEqual(calls[0], ['where', ['claude']]);
  assert.equal(await findClaude({ platform: 'linux', run: run('/usr/local/bin/claude\n') }), '/usr/local/bin/claude');
  assert.deepEqual(calls[1], ['which', ['claude']]);
  assert.equal(await findClaude({ platform: 'linux', run: run('') }), '');
  assert.equal(await findClaude({ platform: 'win32', run: run('C:\\x\\claude.cmd\r\n') }), '');
});

test('the agent program gets no other sign-in from the bridge', () => {
  assert.deepEqual(KEPT_ENV, ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_GIT_BASH_PATH']);
  assert.deepEqual(
    childEnv({
      PATH: '/bin', ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'u', CLAUDE_CODE_OAUTH_TOKEN: 't', CLAUDECODE: '1',
      claude_code_entrypoint: 'x', CLAUDE_CONFIG_DIR: '/c', CLAUDE_CODE_GIT_BASH_PATH: '/g',
    }),
    { PATH: '/bin', CLAUDE_CONFIG_DIR: '/c', CLAUDE_CODE_GIT_BASH_PATH: '/g' },
  );
});

test('the options handed to the SDK', async () => {
  const m = setup({ env: { PATH: '/bin', ANTHROPIC_API_KEY: 'k' } });
  const { run, list } = await begin(m, {}, { folders: ['/home/you/notes'], permission: 'edits', brief: 'You work in a room.' });
  assert.equal(m.sdk.queries.length, 0);
  run.send('hello');
  await until(m.advance, () => ends(list).length > 0);
  const { canUseTool, abortController, env, ...rest } = m.sdk.queries[0].options;
  assert.deepEqual(rest, {
    cwd: CWD, additionalDirectories: ['/home/you/notes'], model: 'claude-opus-5-5', effort: 'medium', permissionMode: 'acceptEdits',
    allowDangerouslySkipPermissions: true, includePartialMessages: true, settingSources: ['user', 'project', 'local'],
    systemPrompt: { type: 'preset', preset: 'claude_code', append: 'You work in a room.' }, pathToClaudeCodeExecutable: '/opt/claude/claude',
  });
  assert.equal(typeof canUseTool, 'function');
  assert.ok(abortController instanceof AbortController);
  assert.deepEqual(env, { PATH: '/bin' });
  const plain = setup();
  const a = await begin(plain);
  a.run.send('hello');
  await until(plain.advance, () => ends(a.list).length > 0);
  assert.deepEqual(plain.sdk.queries[0].options.systemPrompt, { type: 'preset', preset: 'claude_code' });
  assert.ok(!Object.hasOwn(plain.sdk.queries[0].options, 'resume'));
  const again = setup();
  const b = await begin(again, {}, { resume: 'sdk-session-7' });
  b.run.send('hello');
  await until(again.advance, () => ends(b.list).length > 0);
  assert.equal(again.sdk.queries[0].options.resume, 'sdk-session-7');
  assert.deepEqual(names(b.list, 'sdkSession'), ['sdk-session-7']);
  assert.equal(sdkOptions({ cwd: CWD, folders: [], effort: 'low', brief: '', resume: null }, {
    model: 'm', permission: 'none', claudePath: 'p', env: {}, canUseTool: null, abortController: null,
  }).permissionMode, 'bypassPermissions');
});

test('the SDK gets the next text only after the turn before it ended', async () => {
  const m = setup();
  const { run, list } = await begin(m);
  run.send('hello');
  run.send('hello');
  await until(m.advance, () => ends(list).length >= 2);
  assert.deepEqual(m.sdk.queries[0].sent, ['hello', 'hello']);
  assert.equal(m.sdk.queries[0].overlap, false);
  assert.equal(m.sdk.queries.length, 1);
});

test('usage per turn: tokens as reported, the cost from the running total', async () => {
  const zero = { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const first = usageStep(zero, { num_turns: 1, usage: { input_tokens: 3, cache_read_input_tokens: 10, output_tokens: 4 }, total_cost_usd: 0.000378 });
  assert.deepEqual(first.usage, { turns: 1, inputTokens: 13, outputTokens: 4, costUsd: 0.000378 });
  const second = usageStep(first.total, { num_turns: 2, usage: { input_tokens: 5, cache_creation_input_tokens: 100, output_tokens: 250 }, total_cost_usd: 0.263289 });
  assert.deepEqual(second.usage, { turns: 2, inputTokens: 105, outputTokens: 250, costUsd: 0.262911 });
  const third = usageStep(second.total, { num_turns: 1, usage: { input_tokens: 2, output_tokens: 4 }, total_cost_usd: 0.275866 });
  assert.deepEqual(third.usage, { turns: 1, inputTokens: 2, outputTokens: 4, costUsd: 0.012577 });
  assert.deepEqual(usageStep(third.total, { num_turns: 1, usage: { output_tokens: 1 }, total_cost_usd: 0.1 }).usage, { turns: 1, inputTokens: 0, outputTokens: 1, costUsd: 0.1 });
  assert.deepEqual(usageStep(zero, { num_turns: 1 }).usage, { turns: 1, inputTokens: 0, outputTokens: 0, costUsd: 0 });
  const m = setup();
  const { run, list } = await begin(m);
  run.send('hello');
  run.send('hello');
  await until(m.advance, () => ends(list).length >= 2);
  assert.deepEqual(names(list, 'usage'), [
    { turns: 1, inputTokens: 10, outputTokens: 5, costUsd: 0.25 },
    { turns: 1, inputTokens: 10, outputTokens: 5, costUsd: 0.25 },
  ]);
});

test('the level and the model reach the SDK, also while it runs', async () => {
  const m = setup();
  const { run, list } = await begin(m);
  run.send('hello');
  await until(m.advance, () => ends(list).length > 0);
  await run.setPermission('none');
  await run.setModel('claude-sonnet-5-5');
  assert.deepEqual(m.sdk.queries[0].modes, ['bypassPermissions']);
  assert.deepEqual(m.sdk.queries[0].models, ['claude-sonnet-5-5']);
  run.send('which model');
  await until(m.advance, () => ends(list).length > 1);
  assert.equal(names(list, 'message').at(-1), 'Model claude-sonnet-5-5, mode bypassPermissions.');
  const edits = setup();
  const e = await begin(edits, {}, { permission: 'edits' });
  e.run.send('approve');
  await until(edits.advance, () => ends(e.list).length > 0);
  assert.deepEqual(names(e.list, 'request'), []);
  assert.deepEqual(names(e.list, 'message'), ['I would like to write notes.txt.', 'I wrote notes.txt.']);
});

test('an approval card says what and where, and the answer goes back as the SDK wants it', async () => {
  const input = { file_path: `${CWD}/notes.txt`, content: 'Hello.' };
  for (const [answer, decision, last] of [
    [{ choice: 'allow' }, { behavior: 'allow', updatedInput: input }, 'I wrote notes.txt.'],
    [{ choice: 'always' }, { behavior: 'allow', updatedInput: input }, 'I wrote notes.txt.'],
    [{ choice: 'deny', text: 'Use the docs folder.' }, { behavior: 'deny', message: 'The person said no and wrote: Use the docs folder.' },
      'I did not write notes.txt. The person said no and wrote: Use the docs folder.'],
    [{ choice: 'deny' }, { behavior: 'deny', message: 'The person said no.' }, 'I did not write notes.txt. The person said no.'],
    [{ choice: 'maybe' }, { behavior: 'deny', message: 'The person said no.' }, 'I did not write notes.txt. The person said no.'],
    [null, { behavior: 'deny', message: 'The person said no.' }, 'I did not write notes.txt. The person said no.'],
  ]) {
    const m = setup();
    const { run, list } = await begin(m, { request: () => (answer === null ? Promise.reject(new Error('x')) : Promise.resolve(answer)) });
    run.send('approve');
    await until(m.advance, () => ends(list).length > 0);
    assert.deepEqual(names(list, 'request')[0], {
      kind: 'approval', tool: 'Write', summary: 'Write the file notes.txt.', detail: `${CWD}/notes.txt\n\nHello.`, risky: false, choices: [],
    });
    assert.deepEqual(m.sdk.queries[0].decisions, [decision]);
    assert.ok(!Object.hasOwn(m.sdk.queries[0].decisions[0], 'updatedPermissions'));
    assert.equal(names(list, 'message').at(-1), last);
  }
});

test('what a card says, and which tools are risky', () => {
  const where = { cwd: CWD, folders: ['/home/you/notes'], platform: 'linux' };
  assert.deepEqual(describeTool('Bash', { command: 'rm -rf old-build' }, where), { summary: 'Run a command.', detail: 'rm -rf old-build', risky: true });
  assert.equal(describeTool('Write', { file_path: 'a.txt', content: 'x' }, where).risky, false);
  assert.equal(describeTool('Write', { file_path: '/home/you/notes/b.txt', content: 'x' }, where).risky, false);
  const hosts = describeTool('Write', { file_path: '/etc/hosts', content: 'x' }, where);
  assert.equal(hosts.risky, true);
  assert.equal(hosts.summary, 'Write the file hosts.');
  assert.equal(describeTool('Read', { file_path: '/home/you/projects/room2/c.txt' }, where).risky, true);
  assert.equal(describeTool('Edit', { file_path: `${CWD}/../room/d.txt` }, where).risky, false);
  assert.deepEqual(describeTool('Edit', { file_path: `${CWD}/d.txt` }, where), { summary: 'Change the file d.txt.', detail: `${CWD}/d.txt`, risky: false });
  assert.deepEqual(describeTool('NotebookEdit', { notebook_path: `${CWD}/n.ipynb` }, where), { summary: 'Change the notebook n.ipynb.', detail: `${CWD}/n.ipynb`, risky: false });
  const grep = describeTool('Grep', { pattern: 'x' }, where);
  assert.equal(grep.summary, 'Use the tool Grep.');
  assert.equal(grep.risky, false);
  const other = describeTool('mcp__other__thing', { a: 1 }, where);
  assert.equal(other.summary, 'Use the tool mcp__other__thing.');
  assert.equal(other.risky, true);
  assert.deepEqual(describeTool('WebFetch', { url: 'https://example.com' }, where), { summary: 'Read a web page.', detail: 'https://example.com', risky: false });
  assert.deepEqual(describeTool('WebSearch', { query: 'rooms' }, where), { summary: 'Search the web.', detail: 'rooms', risky: false });
  const long = describeTool('Write', { file_path: 'a.txt', content: 'a'.repeat(1000) }, where);
  assert.equal(long.detail.length, 600);
  assert.ok(long.detail.endsWith('...'));
  const win = { cwd: 'C:\\Users\\you\\projects\\room', folders: [], platform: 'win32' };
  assert.equal(describeTool('Write', { file_path: 'c:\\users\\YOU\\projects\\room\\a.txt', content: '' }, win).risky, false);
  assert.equal(describeTool('Write', { file_path: 'C:\\Users\\you\\projects\\room2\\a.txt', content: '' }, win).risky, true);
});

test('a question is one card per question, in turn, and the answers go back by question', async () => {
  const m = setup();
  const hand = byHand();
  const { run, list } = await begin(m, { request: hand.request });
  run.send('two questions');
  await until(m.advance, () => hand.pending.length === 1);
  assert.deepEqual(hand.pending[0].card, { kind: 'question', tool: 'AskUserQuestion', summary: 'Which color?', detail: 'Color', risky: false, choices: ['Blue', 'Green', 'Orange'] });
  await m.advance(10_000);
  assert.equal(hand.pending.length, 1);
  hand.pending[0].answer({ choice: 1 });
  await until(m.advance, () => hand.pending.length === 2);
  assert.equal(hand.pending[1].card.summary, 'Which size?');
  assert.deepEqual(hand.pending[1].card.choices, ['Small', 'Large']);
  hand.pending[1].answer({ choice: -1, text: 'Large, please' });
  await until(m.advance, () => ends(list).length > 0);
  assert.deepEqual(m.sdk.queries[0].decisions[0].updatedInput.answers, { 'Which color?': 'Green', 'Which size?': 'Large, please' });
  assert.equal(names(list, 'message').at(-1), 'You chose Green and Large, please.');

  const bad = setup();
  const one = await begin(bad, { request: () => Promise.resolve({ choice: 9 }) });
  one.run.send('question');
  await until(bad.advance, () => ends(one.list).length > 0);
  assert.equal(names(one.list, 'request').length, 1);
  assert.deepEqual(bad.sdk.queries[0].decisions, [{ behavior: 'deny', message: 'The person did not answer the question.' }]);

  const single = setup();
  const s = await begin(single, { request: () => Promise.resolve({ choice: 0 }) });
  s.run.send('one choice');
  await until(single.advance, () => ends(s.list).length > 0);
  assert.deepEqual(names(s.list, 'request'), []);
  assert.deepEqual(single.sdk.queries[0].decisions, [{ behavior: 'deny', message: UNSHOWABLE }]);
});

test('a card is never answered by the run, and a stop withdraws it without a yes', async () => {
  const m = setup();
  const { run, list, signals } = await begin(m, { request: () => new Promise(() => {}) });
  run.send('approve');
  await until(m.advance, () => list.some(([n]) => n === 'request'));
  await m.advance(10 * 60_000);
  assert.deepEqual(m.sdk.queries[0].decisions, []);
  assert.equal(ends(list).length, 0);
  await run.interrupt();
  assert.equal(signals[0].aborted, true);
  assert.deepEqual(m.sdk.queries[0].decisions, [{ behavior: 'deny', message: 'The person stopped the agent before answering.' }]);
  assert.ok(m.sdk.queries.every((q) => q.decisions.every((d) => d.behavior !== 'allow')));
  assert.deepEqual(list.at(-1), ['turnEnd', { ok: false, stopped: true }]);
});

test('a stop the program does not answer ends the turn within STOP_MS, and the next text resumes the session', async () => {
  assert.equal(STOP_MS, 1500);
  const m = setup();
  const { run, list } = await begin(m);
  run.send('deaf');
  await until(m.advance, () => names(list, 'delta').length >= 3);
  const before = list.length;
  const stop = run.interrupt();
  let resolved = false;
  stop.then(() => { resolved = true; });
  await m.advance(1_499);
  assert.equal(ends(list).length, 0);
  assert.equal(resolved, false);
  await m.advance(1);
  const after = list.slice(before);
  assert.deepEqual(after.map(([n]) => n), ['message', 'usage', 'turnEnd']);
  assert.equal(after[0][1], names(list, 'delta').join(''));
  assert.deepEqual(after[1][1], { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
  assert.deepEqual(after[2][1], { ok: false, stopped: true });
  await stop;
  assert.equal(m.sdk.queries[0].closed, true);
  run.send('hello');
  await until(m.advance, () => ends(list).length > 1);
  assert.equal(m.sdk.queries[1].options.resume, 'sdk-session-1');
  assert.deepEqual(list.at(-1), ['turnEnd', OK]);
  assert.equal(names(list, 'sdkSession').length, 1);
});

test('trouble is read from what the program says', async () => {
  const out = { kind: 'signed_out', resetsAt: null };
  assert.deepEqual(troubleOf({ error: 'authentication_failed' }), out);
  assert.deepEqual(troubleOf({ text: 'this login reached its time limit and cannot be renewed' }), out);
  assert.deepEqual(troubleOf({ text: 'Please run /login.' }), out);
  assert.deepEqual(troubleOf({ text: 'Invalid credentials.' }), out);
  assert.deepEqual(troubleOf({ text: 'Request was unauthorized.' }), out);
  assert.equal(troubleOf({ text: 'There is an issue with the selected model (claude-none-0-0). It may not exist or you may not have access to it.' }), null);
  assert.deepEqual(troubleOf({ text: 'Unable to connect to the API (ECONNREFUSED).' }), { kind: 'offline', resetsAt: null });
  assert.deepEqual(troubleOf({ text: 'fetch failed' }), { kind: 'offline', resetsAt: null });
  assert.deepEqual(troubleOf({ rateLimit: { status: 'rejected', resetsAt: 1797436800 } }), { kind: 'limit', resetsAt: '2026-12-16T16:00:00.000Z' });
  assert.deepEqual(troubleOf({ error: 'rate_limit' }), { kind: 'limit', resetsAt: null });
  assert.equal(troubleOf({ rateLimit: { status: 'allowed_warning', resetsAt: 1797436800 } }), null);
  assert.equal(troubleOf({ text: 'Something else went wrong.' }), null);
  assert.equal(troubleOf({}), null);

  const m = setup();
  const { run, list } = await begin(m);
  run.send('signed out');
  await until(m.advance, () => ends(list).length > 0);
  assert.deepEqual(names(list, 'trouble'), [out]);
  assert.ok(!JSON.stringify([...names(list, 'delta'), ...names(list, 'message')]).toLowerCase().includes('login'));
  run.send('hello');
  await until(m.advance, () => ends(list).length > 1);
  assert.deepEqual(list.at(-1), ['turnEnd', OK]);
  assert.equal(m.sdk.queries.length, 2);
  assert.equal(m.sdk.queries[1].options.resume, 'sdk-session-1');

  const expired = setup();
  const x = await begin(expired);
  x.run.send('login expired');
  await until(expired.advance, () => ends(x.list).length > 0);
  assert.deepEqual(names(x.list, 'trouble'), [out]);
  x.run.send('hello');
  await until(expired.advance, () => ends(x.list).length > 1);
  assert.equal(expired.sdk.queries.length, 1);

  const limited = setup();
  const l = await begin(limited);
  l.run.send('limit');
  await until(limited.advance, () => ends(l.list).length > 0);
  assert.equal(START_MS, Date.parse('2026-12-16T12:00:00.000Z'));
  assert.deepEqual(names(l.list, 'trouble'), [{ kind: 'limit', resetsAt: '2026-12-16T14:00:00.000Z' }]);
});

test('a program that quits while idle is opened again with its session', async () => {
  const m = setup();
  const { run, list } = await begin(m);
  run.send('hello');
  await until(m.advance, () => ends(list).length > 0);
  const length = list.length;
  m.sdk.queries[0].end();
  await m.advance(100);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(list.length, length);
  run.send('hello');
  await until(m.advance, () => ends(list).length > 1);
  assert.equal(m.sdk.queries[1].options.resume, 'sdk-session-1');
  assert.deepEqual(list.at(-1), ['turnEnd', OK]);
  assert.deepEqual(names(list, 'trouble'), []);
});

test('close ends the program and nothing is called after it', async () => {
  const m = setup();
  const { run, list } = await begin(m);
  run.send('hello');
  await until(m.advance, () => ends(list).length > 0);
  await run.close();
  assert.equal(m.sdk.queries[0].closed, true);
  assert.equal(m.sdk.queries[0].options.abortController.signal.aborted, true);
  const length = list.length;
  await m.advance(60_000);
  assert.equal(list.length, length);
});

// The room tools: a stand-in for the rooms of the world, and a run that has them.
function withTools(createRejects = null) {
  const calls = { create: [], open: [] };
  const rooms = {
    list: async () => [{ id: 'rm_home000000', name: 'Home' }, { id: 'rm_launch0000', name: 'Launch plan' }],
    create: async (arg) => { calls.create.push(arg); if (createRejects) throw createRejects; return { id: 'rm_new0000000', name: arg.name }; },
  };
  const tools = createRoomTools({ roomId: 'rm_home000000', rooms, openRoom: async (id) => { calls.open.push(id); } });
  return { calls, tools };
}
const callText = (name, args) => `call ${name} ${JSON.stringify(args)}`;

test('the room tools are offered as the room server and need no second card from the program', async () => {
  const m = setup();
  const { tools } = withTools();
  const { run, list } = await begin(m, {}, { tools });
  run.send('hello');
  await until(m.advance, () => ends(list).length > 0);
  const options = m.sdk.queries[0].options;
  assert.equal(options.mcpServers.room.name, 'room');
  assert.deepEqual(options.mcpServers.room.tools.map((t) => t.name), ['room_new', 'room_open']);
  assert.deepEqual(options.allowedTools, ['mcp__room__room_new', 'mcp__room__room_open']);
  const shape = options.mcpServers.room.tools[0].shape;
  assert.deepEqual(Object.keys(shape), ['name', 'withContext', 'summary']);
  assert.deepEqual([shape.name.kind, shape.name.isOptional], ['string', false]);
  assert.deepEqual([shape.withContext.kind, shape.withContext.isOptional], ['boolean', false]);
  assert.deepEqual([shape.summary.kind, shape.summary.isOptional], ['string', true]);
  const z = m.sdk.z;
  const made = zodShape(z, { a: 'texts', b: 'texts?', c: 'flag?' });
  assert.deepEqual([made.a.kind, made.a.item.kind, made.a.isOptional], ['array', 'string', false]);
  assert.deepEqual([made.b.kind, made.b.item.kind, made.b.isOptional], ['array', 'string', true]);
  assert.deepEqual([made.c.kind, made.c.isOptional], ['boolean', true]);
  for (const over of [{}, { tools: [] }]) {
    const plain = setup();
    const p = await begin(plain, {}, over);
    p.run.send('hello');
    await until(plain.advance, () => ends(p.list).length > 0);
    assert.ok(!Object.hasOwn(plain.sdk.queries[0].options, 'mcpServers'));
    assert.ok(!Object.hasOwn(plain.sdk.queries[0].options, 'allowedTools'));
  }
});

test('room_open asks first, then goes', async () => {
  const m = setup();
  const { tools, calls } = withTools();
  const hand = byHand();
  const { run, list } = await begin(m, { request: hand.request }, { tools });
  run.send(callText('room_open', { name: 'Launch plan' }));
  await until(m.advance, () => hand.pending.length === 1);
  assert.deepEqual(hand.pending[0].card, { kind: 'ask_first', tool: 'room_open', summary: 'Go to the room Launch plan.', detail: '', risky: false, choices: [] });
  assert.deepEqual(calls.open, []);
  hand.pending[0].answer({ choice: 'allow' });
  await until(m.advance, () => ends(list).length > 0);
  assert.deepEqual(calls.open, ['rm_launch0000']);
  assert.equal(names(list, 'message').at(-1), 'The tool said: The person is going to the room Launch plan.');
  assert.deepEqual(m.sdk.queries[0].asked, []);
});

test('a deny keeps the room as it is and tells the agent', async () => {
  const m = setup();
  const { tools, calls } = withTools();
  const { run, list } = await begin(m, { request: async () => ({ choice: 'deny', text: 'Not now.' }) }, { tools });
  run.send(callText('room_new', { name: 'Launch', withContext: false }));
  await until(m.advance, () => ends(list).length > 0);
  assert.deepEqual(calls.create, []);
  assert.deepEqual(m.sdk.queries[0].toolResults[0], { content: [{ type: 'text', text: 'The person said no and wrote: Not now.' }], isError: true });
});

test('a call the tool refuses asks nobody', async () => {
  const m = setup();
  const { tools } = withTools();
  const { run, list } = await begin(m, {}, { tools });
  run.send(callText('room_open', { name: 'Garden' }));
  await until(m.advance, () => ends(list).length > 0);
  assert.deepEqual(names(list, 'request'), []);
  const result = m.sdk.queries[0].toolResults[0];
  assert.equal(result.isError, true);
  assert.equal(result.content[0].text, 'There is no such room. The rooms are: Home, Launch plan.');
});

test('ask first holds at every permission level', async () => {
  const m = setup();
  const { tools, calls } = withTools();
  const hand = byHand();
  const { run, list } = await begin(m, { request: hand.request }, { tools, permission: 'none' });
  run.send(callText('room_new', { name: 'Launch', withContext: false }));
  await until(m.advance, () => hand.pending.length === 1);
  assert.equal(hand.pending[0].card.kind, 'ask_first');
  assert.deepEqual(calls.create, []);
  hand.pending[0].answer({ choice: 'allow' });
  await until(m.advance, () => ends(list).length > 0);
  assert.deepEqual(calls.create, [{ name: 'Launch', context: null }]);
});

test('a room card is never answered by the run, and a stop withdraws it without a yes', async () => {
  const m = setup();
  const { tools, calls } = withTools();
  const { run, list, signals } = await begin(m, { request: () => new Promise(() => {}) }, { tools });
  run.send(callText('room_new', { name: 'Launch', withContext: false }));
  await until(m.advance, () => signals.length === 1);
  await m.advance(10 * 60_000);
  assert.deepEqual(calls.create, []);
  assert.deepEqual(ends(list), []);
  await run.interrupt();
  assert.equal(signals[0].aborted, true);
  assert.deepEqual(calls.create, []);
  assert.deepEqual(list.at(-1), ['turnEnd', { ok: false, stopped: true }]);
});

test('a tool that fails says why', async () => {
  const m = setup();
  const { tools } = withTools(new Error('A room by that name exists already. Pick another name.'));
  const { run, list } = await begin(m, { request: async () => ({ choice: 'allow' }) }, { tools });
  run.send(callText('room_new', { name: 'Launch', withContext: false }));
  await until(m.advance, () => ends(list).length > 0);
  assert.deepEqual(m.sdk.queries[0].toolResults[0], { content: [{ type: 'text', text: 'A room by that name exists already. Pick another name.' }], isError: true });
  assert.deepEqual(ends(list)[0][1], OK);
});

test('a stop is a stop however the program ends the turn, and the text written so far stays', async () => {
  for (const how of ['result', 'throw', 'end']) {
    const m = setup();
    m.sdk.onInterrupt = how;
    const { run, list } = await begin(m);
    run.send('forever');
    await until(m.advance, () => names(list, 'delta').length >= 3);
    const before = list.length;
    await run.interrupt();
    const after = list.slice(before);
    assert.deepEqual(after.map(([n]) => n), ['message', 'usage', 'turnEnd'], how);
    assert.equal(after[0][1], names(list, 'delta').join(''), how);
    assert.deepEqual(list.at(-1), ['turnEnd', { ok: false, stopped: true }], how);
    assert.deepEqual(names(list, 'trouble'), [], how);
    run.send('hello');
    await until(m.advance, () => ends(list).length > 1);
    assert.deepEqual(list.at(-1), ['turnEnd', OK], how);
    if (how === 'result') assert.equal(m.sdk.queries.length, 1);
    else assert.equal(m.sdk.queries[1].options.resume, 'sdk-session-1', how);
    assert.equal(names(list, 'sdkSession').length, 1, how);
  }
});

test('a program that stays silent is reported offline after SILENT_MS, and the next text resumes', async () => {
  assert.equal(SILENT_MS, 45_000);
  const m = setup();
  const { run, list } = await begin(m);
  run.send('offline');
  await new Promise((resolve) => setImmediate(resolve)); // lets the stand-in take the text and start the session
  await m.advance(44_999);
  assert.deepEqual(names(list, 'trouble'), []);
  assert.deepEqual(ends(list), []);
  const before = list.length;
  await m.advance(1);
  assert.deepEqual(list.slice(before), [
    ['trouble', { kind: 'offline', resetsAt: null }],
    ['usage', { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }],
    ['turnEnd', { ok: false, stopped: false }],
  ]);
  assert.equal(m.sdk.queries[0].closed, true);
  run.send('hello');
  await until(m.advance, () => ends(list).length > 1);
  assert.equal(m.sdk.queries[1].options.resume, 'sdk-session-1');
  assert.deepEqual(list.at(-1), ['turnEnd', OK]);

  const waiting = setup();
  const w = await begin(waiting, { request: () => new Promise(() => {}) });
  w.run.send('approve');
  await until(waiting.advance, () => names(w.list, 'request').length === 1);
  await waiting.advance(10 * 60_000);
  assert.deepEqual(names(w.list, 'trouble'), []);
  assert.deepEqual(ends(w.list), []);
});

test('a model the program does not know ends the run as crashed', async () => {
  const m = setup();
  const { run, list } = await begin(m, {}, { model: 'claude-none-0-0' });
  run.send('hello');
  await until(m.advance, () => ends(list).length > 0);
  assert.deepEqual(names(list, 'trouble'), [{ kind: 'crashed', resetsAt: null }]);
  assert.deepEqual(list.at(-1), ['turnEnd', { ok: false, stopped: false }]);
  assert.throws(() => run.send('hello'));
});

test('a limit seen before the program quits is a limit, not a crash', async () => {
  const m = setup();
  const { run, list } = await begin(m);
  run.send('limit then quit');
  await until(m.advance, () => ends(list).length > 0);
  assert.deepEqual(names(list, 'trouble'), [{ kind: 'limit', resetsAt: '2026-12-16T14:00:00.000Z' }]);
  assert.doesNotThrow(() => run.send('hello'));
});

test('the warning of the SDK about allowed tools stays out of the window', async () => {
  const seen = [];
  const proc = { emitWarning(...args) { seen.push(args); } };
  quietWarnings(proc);
  proc.emitWarning('x', { code: SHADOWED_WARNING });
  proc.emitWarning('x', 'Warning', SHADOWED_WARNING);
  proc.emitWarning(Object.assign(new Error('x'), { code: SHADOWED_WARNING }));
  assert.deepEqual(seen, []);
  proc.emitWarning('other', { code: 'OTHER' });
  assert.deepEqual(seen, [['other', { code: 'OTHER' }]]);
  const once = proc.emitWarning;
  quietWarnings(proc);
  assert.equal(proc.emitWarning, once);

  const seen2 = [];
  const p = { emitWarning(...args) { seen2.push(args); } };
  const m = setup({ proc: p });
  const { tools } = withTools();
  const { run, list } = await begin(m, {}, { tools });
  run.send('hello');
  await until(m.advance, () => ends(list).length > 0);
  assert.equal(m.sdk.warnings, 1);
  assert.deepEqual(seen2, []);
});

test('a level or a model the open query does not take is never hidden', async () => {
  const lastMessage = (list) => names(list, 'message').at(-1);
  // the level, no turn under way
  let m = setup();
  let h = await begin(m, {}, { permission: 'none' });
  h.run.send('hello');
  await until(m.advance, () => ends(h.list).length > 0);
  m.sdk.failSet = 'level';
  await h.run.setPermission('ask');
  assert.equal(m.sdk.queries[0].closed, true);
  m.sdk.failSet = null;
  h.run.send('which model');
  await until(m.advance, () => ends(h.list).length > 1);
  assert.equal(m.sdk.queries.length, 2);
  assert.equal(m.sdk.queries[1].options.permissionMode, 'default');
  assert.equal(m.sdk.queries[1].options.resume, 'sdk-session-1');
  assert.equal(lastMessage(h.list), 'Model claude-opus-5-5, mode default.');
  // the level, a turn under way
  m = setup();
  h = await begin(m, {}, { permission: 'none' });
  h.run.send('forever');
  await until(m.advance, () => names(h.list, 'delta').length >= 3);
  m.sdk.failSet = 'level';
  const before = h.list.length;
  await h.run.setPermission('ask');
  const after = h.list.slice(before);
  assert.deepEqual(after.map(([n]) => n), ['message', 'usage', 'turnEnd']);
  assert.equal(after[0][1], names(h.list, 'delta').join(''));
  assert.deepEqual(h.list.at(-1), ['turnEnd', { ok: false, stopped: true }]);
  assert.deepEqual(names(h.list, 'trouble'), []);
  assert.equal(m.sdk.queries[0].closed, true);
  m.sdk.failSet = null;
  h.run.send('which model');
  await until(m.advance, () => ends(h.list).length > 1);
  assert.equal(lastMessage(h.list), 'Model claude-opus-5-5, mode default.');
  assert.equal(m.sdk.queries[1].options.resume, 'sdk-session-1');
  // the model, no turn under way
  m = setup();
  h = await begin(m);
  h.run.send('hello');
  await until(m.advance, () => ends(h.list).length > 0);
  m.sdk.failSet = 'model';
  await h.run.setModel('claude-sonnet-5-5');
  assert.equal(m.sdk.queries[0].closed, true);
  m.sdk.failSet = null;
  h.run.send('which model');
  await until(m.advance, () => ends(h.list).length > 1);
  assert.equal(m.sdk.queries[1].options.model, 'claude-sonnet-5-5');
  assert.equal(m.sdk.queries[1].options.resume, 'sdk-session-1');
  // the model, a turn under way
  m = setup();
  h = await begin(m);
  m.sdk.failSet = 'model';
  h.run.send('hello');
  await h.run.setModel('claude-sonnet-5-5');
  assert.deepEqual(ends(h.list), []);
  await until(m.advance, () => ends(h.list).length > 0);
  assert.deepEqual(ends(h.list)[0], ['turnEnd', OK]);
  assert.equal(m.sdk.queries[0].closed, true);
  m.sdk.failSet = null;
  h.run.send('which model');
  await until(m.advance, () => ends(h.list).length > 1);
  assert.equal(lastMessage(h.list), 'Model claude-sonnet-5-5, mode default.');
});

test('a file in a folder that was opened later is a risky card, and the program still gets that folder', async () => {
  const ELSEWHERE = path.join(path.dirname(CWD), 'notes');
  const m = setup();
  const { run, list } = await begin(m, { request: async () => ({ choice: 'allow' }) }, { folders: [ELSEWHERE] });
  run.send('approve elsewhere');
  await until(m.advance, () => ends(list).length > 0);
  assert.deepEqual(m.sdk.queries[0].options.additionalDirectories, [ELSEWHERE]);
  assert.equal(names(list, 'request')[0].tool, 'Write');
  assert.equal(names(list, 'request')[0].risky, true);
  run.send('approve');
  await until(m.advance, () => ends(list).length > 1);
  assert.equal(names(list, 'request')[1].risky, false);
});

test('a tool result starts no silence timer while another tool of the same message is open', async () => {
  const m = setup();
  const hand = byHand();
  const { run, list } = await begin(m, { request: hand.request });
  run.send('two tools');
  await until(m.advance, () => hand.pending.length === 1);
  await new Promise((resolve) => setImmediate(resolve)); // lets the first tool's result reach the run
  await m.advance(SILENT_MS);
  assert.deepEqual(names(list, 'trouble'), []);
  assert.deepEqual(ends(list), []);
  assert.equal(m.sdk.queries[0].closed, false);
  hand.pending[0].answer({ choice: 'allow' }); // the second tool's result then arms the timer, and the answer ends the turn
  await until(m.advance, () => ends(list).length > 0);
  assert.deepEqual(names(list, 'trouble'), []);
  assert.deepEqual(ends(list).map(([, v]) => v), [OK]);
  assert.equal(names(list, 'message').at(-1), 'I wrote notes.txt.');
});

test('retries with no answer end the turn as offline', async () => {
  const m = setup();
  const { run, list } = await begin(m);
  run.send('retries');
  await until(m.advance, () => m.sdk.queries[0]?.sent.length === 1);
  await m.advance(300); // the stand-in thinks, writes one word and tries again: from here on 45 s count
  await new Promise((resolve) => setImmediate(resolve));
  await m.advance(SILENT_MS - 1);
  assert.deepEqual(names(list, 'trouble'), []);
  await m.advance(1);
  assert.deepEqual(names(list, 'trouble'), [{ kind: 'offline', resetsAt: null }]);
  assert.deepEqual(ends(list).map(([, v]) => v), [{ ok: false, stopped: false }]);
  run.send('hello');
  await until(m.advance, () => ends(list).length > 1);
  assert.equal(m.sdk.queries.length, 2);
  assert.deepEqual(list.at(-1), ['turnEnd', OK]);

  // a retry that comes later never moves the end that is already set
  const later = setup();
  const l = await begin(later);
  l.run.send('retries');
  await until(later.advance, () => later.sdk.queries[0]?.sent.length === 1);
  await later.advance(300);
  await new Promise((resolve) => setImmediate(resolve));
  await later.advance(44_000);
  later.sdk.queries[0].push({ type: 'system', subtype: 'api_retry', attempt: 4, max_retries: 10, retry_delay_ms: 1000, error_status: null, error: 'unknown', session_id: 'sdk-session-1', uuid: 'retry-4' });
  await later.advance(999);
  assert.deepEqual(names(l.list, 'trouble'), []);
  await later.advance(1);
  assert.deepEqual(names(l.list, 'trouble'), [{ kind: 'offline', resetsAt: null }]);
});

test('the cost of a turn after the query was opened again is the difference to the session total', async () => {
  const m = setup();
  const { run, list } = await begin(m);
  run.send('hello');
  await until(m.advance, () => ends(list).length >= 1);
  run.send('offline'); // the program goes quiet: the query is dropped, the next text opens it again with the session
  await new Promise((resolve) => setImmediate(resolve));
  await m.advance(SILENT_MS);
  run.send('hello');
  await until(m.advance, () => ends(list).length >= 3);
  assert.equal(m.sdk.queries[1].options.resume, 'sdk-session-1');
  assert.deepEqual(names(list, 'usage').map((u) => u.costUsd), [0.25, 0, 0.25]);
});

test('a run that resumes an earlier session counts no cost for its first turn', async () => {
  const m = setup();
  m.sdk.costStart = 0.5;
  const { run, list } = await begin(m, undefined, { resume: 'sess-1' });
  run.send('hello');
  await until(m.advance, () => ends(list).length >= 1);
  run.send('hello');
  await until(m.advance, () => ends(list).length >= 2);
  assert.deepEqual(names(list, 'usage').map((u) => u.costUsd), [0, 0.25]);
  assert.deepEqual(usageStep(null, { num_turns: 1, total_cost_usd: 0.75 }), { usage: { turns: 1, inputTokens: 0, outputTokens: 0, costUsd: 0 }, total: { turns: 1, inputTokens: 0, outputTokens: 0, costUsd: 0.75 } });
});

test('the program ends while a card waits: the card is withdrawn', async () => {
  const m = setup();
  const { run, list, signals } = await begin(m);
  run.send('ask then end');
  await until(m.advance, () => ends(list).length > 0);
  assert.equal(names(list, 'request').length, 1);
  assert.equal(signals[0].aborted, true);
  assert.deepEqual(names(list, 'trouble'), [{ kind: 'crashed', resetsAt: null }]);
  assert.deepEqual(list.at(-1), ['turnEnd', { ok: false, stopped: false }]);
});

test('a silent program with a card open: the card is withdrawn when the turn ends as offline', async () => {
  const m = setup();
  m.sdk.askEnds = 'silence';
  const { run, list, signals } = await begin(m);
  run.send('ask then end');
  await until(m.advance, () => names(list, 'request').length === 1);
  assert.equal(signals[0].aborted, false);
  await m.advance(SILENT_MS);
  assert.deepEqual(names(list, 'trouble'), [{ kind: 'offline', resetsAt: null }]);
  assert.deepEqual(ends(list).map(([, v]) => v), [{ ok: false, stopped: false }]);
  assert.equal(signals[0].aborted, true);
});

test('a write into .claude is risky, also inside the agent\'s own folder', () => {
  const where = { cwd: CWD, folders: ['/home/you/notes'], platform: 'linux' };
  const inputOf = (tool, file) => (tool === 'NotebookEdit' ? { notebook_path: file } : { file_path: file, content: 'x' });
  for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) {
    for (const file of [`${CWD}/.claude/settings.local.json`, `${CWD}/sub/.claude/commands/x.md`, `${CWD}/.mcp.json`, '.claude/settings.json', '/home/you/notes/.claude/settings.json']) {
      assert.equal(describeTool(tool, inputOf(tool, file), where).risky, true, `${tool} ${file}`);
    }
    const win = { cwd: 'C:\\work\\app', folders: [], platform: 'win32' };
    assert.equal(describeTool(tool, inputOf(tool, 'C:\\work\\app\\.CLAUDE\\settings.json'), win).risky, true, `${tool} on win32`);
    assert.equal(describeTool(tool, inputOf(tool, 'C:\\work\\app\\.MCP.JSON'), win).risky, true, `${tool} .mcp.json on win32`);
  }
  // what the card says does not change
  assert.deepEqual(describeTool('Edit', { file_path: `${CWD}/.claude/settings.json` }, where), { summary: 'Change the file settings.json.', detail: `${CWD}/.claude/settings.json`, risky: true });
});

test('a file that only has claude in its name is not risky', () => {
  const where = { cwd: CWD, folders: [], platform: 'linux' };
  for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) {
    for (const file of [`${CWD}/claude-notes.md`, `${CWD}/.claudeignore`, `${CWD}/docs/mcp.json`, `${CWD}/claude/a.md`]) {
      const input = tool === 'NotebookEdit' ? { notebook_path: file } : { file_path: file, content: 'x' };
      assert.equal(describeTool(tool, input, where).risky, false, `${tool} ${file}`);
    }
  }
  assert.equal(describeTool('Read', { file_path: `${CWD}/.claude/settings.json` }, where).risky, false, 'reading the settings stays an ordinary card');
});

test('Glob and Grep outside the folders are risky; inside, in an opened folder and with no path they are not', () => {
  const where = { cwd: CWD, folders: ['/home/you/notes'], platform: 'linux' };
  for (const tool of ['Glob', 'Grep']) {
    assert.equal(describeTool(tool, { pattern: 'x', path: '/etc' }, where).risky, true, `${tool} /etc`);
    assert.equal(describeTool(tool, { pattern: 'x', path: '/home/you' }, where).risky, true, `${tool} above the folder`);
    assert.equal(describeTool(tool, { pattern: 'x', path: `${CWD}/../room2` }, where).risky, true, `${tool} through ..`);
    assert.equal(describeTool(tool, { pattern: 'x', path: `${CWD}/src` }, where).risky, false, `${tool} inside`);
    assert.equal(describeTool(tool, { pattern: 'x', path: 'src' }, where).risky, false, `${tool} relative`);
    assert.equal(describeTool(tool, { pattern: 'x', path: '/home/you/notes/a' }, where).risky, false, `${tool} opened folder`);
    assert.equal(describeTool(tool, { pattern: 'x' }, where).risky, false, `${tool} no path`);
    assert.equal(describeTool(tool, { pattern: 'x', path: '' }, where).risky, false, `${tool} empty path`);
    const win = { cwd: 'C:\\Users\\you\\projects\\room', folders: [], platform: 'win32' };
    assert.equal(describeTool(tool, { pattern: 'x', path: 'c:\\users\\YOU\\projects\\room\\src' }, win).risky, false, `${tool} win32 inside`);
    assert.equal(describeTool(tool, { pattern: 'x', path: 'C:\\Users\\you' }, win).risky, true, `${tool} win32 outside`);
    assert.equal(describeTool(tool, { pattern: 'x', path: '/etc' }, where).summary, `Use the tool ${tool}.`);
  }
});

test('other Windows spellings of the settings files are risky', () => {
  const win = { cwd: 'C:\\work\\app', folders: [], platform: 'win32' };
  const files = ['C:\\work\\app\\.mcp.json.', 'C:\\work\\app\\.mcp.json ', 'C:\\work\\app\\.mcp.json::$DATA', 'C:\\work\\app\\.claude.\\settings.json',
    'C:\\work\\app\\.claude \\settings.json', 'C:\\work\\app\\.CLAUDE::$INDEX_ALLOCATION\\settings.json', 'C:\\work\\app\\CLAUDE~1\\settings.json', 'C:\\work\\app\\MCP~1.JSO'];
  for (const tool of ['Write', 'Edit']) {
    for (const file of files) assert.equal(describeTool(tool, { file_path: file, content: 'x' }, win).risky, true, `${tool} ${file}`);
  }
  assert.equal(describeTool('Write', { file_path: 'C:\\work\\app\\notes.txt', content: 'x' }, win).risky, false);
  // what the card says does not change
  const card = describeTool('Edit', { file_path: 'C:\\work\\app\\.mcp.json::$DATA' }, win);
  assert.deepEqual([card.detail, card.risky], ['C:\\work\\app\\.mcp.json::$DATA', true]);
});

test('on other systems those spellings are other files', () => {
  const where = { cwd: '/work/app', folders: [], platform: 'linux' };
  for (const tool of ['Write', 'Edit']) {
    for (const file of ['/work/app/.mcp.json.', '/work/app/CLAUDE~1/settings.json']) {
      assert.equal(describeTool(tool, { file_path: file, content: 'x' }, where).risky, false, `${tool} ${file}`);
    }
  }
});

test("a short-looking name in the path of the agent's own folder changes nothing", () => {
  const win = { cwd: 'C:\\PROGRA~1\\work', folders: [], platform: 'win32' };
  assert.equal(describeTool('Write', { file_path: 'C:\\PROGRA~1\\work\\a.txt', content: 'x' }, win).risky, false);
  assert.equal(describeTool('Write', { file_path: 'C:\\PROGRA~1\\work\\SUB~1\\a.txt', content: 'x' }, win).risky, true);
});

test('a Glob whose pattern leaves the folder is risky', () => {
  const posix = { cwd: '/work/app', folders: [], platform: 'linux' };
  const win = { cwd: 'C:\\work\\app', folders: [], platform: 'win32' };
  for (const pattern of ['/etc/**', '../../**', 'src/../../x/*', '~/x/**']) assert.equal(describeTool('Glob', { pattern }, posix).risky, true, `posix ${pattern}`);
  for (const pattern of ['C:/Users/you/**/*.json', '\\Users\\**', 'C:x\\**', '..\\..\\**']) assert.equal(describeTool('Glob', { pattern }, win).risky, true, `win32 ${pattern}`);
  for (const where of [posix, win]) {
    for (const pattern of ['src/**/*.js', '**/*.md', 'a..b/*.txt']) assert.equal(describeTool('Glob', { pattern }, where).risky, false, `${where.platform} ${pattern}`);
    assert.equal(describeTool('Grep', { pattern: 'x', glob: '../*.js' }, where).risky, false, `${where.platform} Grep glob`);
  }
});

test('a compaction longer than the silence time is not offline', async () => {
  const m = setup();
  const { run, list } = await begin(m);
  run.send('compact');
  await until(m.advance, () => m.sdk.endCompaction !== null);
  await new Promise((resolve) => setImmediate(resolve)); // lets the status reach the run
  await m.advance(3 * SILENT_MS);
  assert.deepEqual(names(list, 'trouble'), []);
  assert.deepEqual(ends(list), []);
  assert.equal(m.sdk.queries[0].closed, false);
  m.sdk.endCompaction(true);
  await until(m.advance, () => ends(list).length > 0, SILENT_MS - 1_000);
  assert.deepEqual(names(list, 'trouble'), []);
  assert.deepEqual(ends(list).map(([, v]) => v), [OK]);
  assert.equal(names(list, 'message').at(-1), 'Hello after the compaction.');
  assert.deepEqual(names(list, 'delta').join(''), 'Hello after the compaction.', 'nothing new is shown for the compaction');
});

test('after the compaction the silence time counts again', async () => {
  const m = setup();
  const { run, list } = await begin(m);
  run.send('compact');
  await until(m.advance, () => m.sdk.endCompaction !== null);
  await new Promise((resolve) => setImmediate(resolve));
  await m.advance(2 * SILENT_MS);
  m.sdk.endCompaction(false);
  await new Promise((resolve) => setImmediate(resolve)); // lets the boundary reach the run
  await m.advance(SILENT_MS - 1);
  assert.deepEqual(names(list, 'trouble'), []);
  await m.advance(1);
  assert.deepEqual(names(list, 'trouble'), [{ kind: 'offline', resetsAt: null }]);
  assert.deepEqual(ends(list).map(([, v]) => v), [{ ok: false, stopped: false }]);

  // a status that is not `compacting` arms it again too
  const s = setup();
  const b = await begin(s);
  b.run.send('compact');
  await until(s.advance, () => s.sdk.endCompaction !== null);
  await new Promise((resolve) => setImmediate(resolve));
  await s.advance(2 * SILENT_MS);
  s.sdk.queries[0].push({ type: 'system', subtype: 'status', status: null, compact_result: 'failed', compact_error: 'x', uuid: 'status-2', session_id: 'sdk-session-1' });
  await new Promise((resolve) => setImmediate(resolve));
  await s.advance(SILENT_MS - 1);
  assert.deepEqual(names(b.list, 'trouble'), []);
  await s.advance(1);
  assert.deepEqual(names(b.list, 'trouble'), [{ kind: 'offline', resetsAt: null }]);
});

test('a retry while compacting can still end as offline', async () => {
  const m = setup();
  const { run, list } = await begin(m);
  run.send('compact');
  await until(m.advance, () => m.sdk.endCompaction !== null);
  await new Promise((resolve) => setImmediate(resolve));
  await m.advance(2 * SILENT_MS);
  m.sdk.queries[0].push({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 1000, error_status: null, error: 'unknown', session_id: 'sdk-session-1', uuid: 'retry-1' });
  await new Promise((resolve) => setImmediate(resolve));
  await m.advance(SILENT_MS - 1);
  assert.deepEqual(names(list, 'trouble'), []);
  await m.advance(1);
  assert.deepEqual(names(list, 'trouble'), [{ kind: 'offline', resetsAt: null }]);
  assert.deepEqual(ends(list).map(([, v]) => v), [{ ok: false, stopped: false }]);
  assert.equal(m.sdk.queries[0].closed, true);

  // and a stop during the compaction ends the turn as stopped
  const s = setup();
  const b = await begin(s);
  b.run.send('compact');
  await until(s.advance, () => s.sdk.endCompaction !== null);
  await new Promise((resolve) => setImmediate(resolve));
  const stopped = b.run.interrupt();
  await until(s.advance, () => ends(b.list).length > 0, STOP_MS + 1_000);
  await stopped;
  assert.deepEqual(ends(b.list).map(([, v]) => v), [{ ok: false, stopped: true }]);
  assert.deepEqual(names(b.list, 'trouble'), []);
});

test('a turn that someone else started shows its words and its end, and never counts as a text of the room', async () => {
  const m = setup();
  const ev = events({ outsideStart: undefined });
  const seen = [];
  ev.on.outsideStart = (text) => { seen.push(text); };
  const run = await m.runtime.start(optionsFor(ev.on));
  run.send('hello');
  await until(m.advance, () => ends(ev.list).length === 1);
  const q = m.sdk.queries[0];
  q.push({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: 'Please read the log.' } });
  q.push({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Reading it now.' } } });
  q.push({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'text', text: 'Reading it now.' }] } });
  q.push({ type: 'result', subtype: 'success', is_error: false, result: 'Reading it now.', session_id: 's1', total_cost_usd: 0, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 } });
  await until(m.advance, () => ends(ev.list).length === 2);
  assert.deepEqual(seen, ['Please read the log.']);
  assert.deepEqual(names(ev.list, 'message').at(-1), 'Reading it now.');
  assert.deepEqual(ends(ev.list)[1][1], { ok: true, stopped: false, outside: true });
  await run.close();
});
