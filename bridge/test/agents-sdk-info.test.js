// Tests of the account kind and the models for Settings, on the stand-in SDK (the real SDK is never loaded here).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSdkInfo, createTryoutInfo, accountOf, modelsOf, FIXED_MODELS, PROBE_MS, CACHE_MS } from '../agents/sdk-info.js';
import { UNKNOWN_ACCOUNT } from '../agents/service.js';
import { manualTimer } from '../agents/fake-runtime.js';
import { createFakeSdk } from './fake-agent-sdk.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLAN = { kind: 'plan', label: 'Claude Ultra' };
const UNKNOWN = { kind: 'unknown', label: '' };
const DEFAULT_MODELS = [{ id: 'claude-opus-5-5', name: 'Opus 5.5' }, { id: 'claude-fable-5-2', name: 'Fable 5.2' }, { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' }, { id: 'claude-haiku-5-5', name: 'Haiku 5.5' }];

function setup(over = {}) {
  const timer = manualTimer();
  const sdk = createFakeSdk({ timer });
  const info = createSdkInfo({ timer, loadSdk: async () => sdk, claudePath: '/opt/claude/claude', cwd: '/tmp/probe', env: { PATH: '/bin', ANTHROPIC_API_KEY: 'k' }, ...over });
  return { timer, sdk, info };
}

test('constants', () => {
  assert.equal(PROBE_MS, 20_000);
  assert.equal(CACHE_MS, 60_000);
});

test('a Claude plan is named with fixed words, and the person address and organization never leave', async () => {
  const { info } = setup();
  assert.deepEqual(await info.account(), PLAN);
  const all = JSON.stringify([await info.account(), await info.models()]);
  assert.ok(!all.includes('sample-address-text'));
  assert.ok(!all.includes('sample-org-text'));
  assert.ok(!/email|organization/i.test(fs.readFileSync(path.join(HERE, '..', 'agents', 'sdk-info.js'), 'utf8')));
});

test('the kinds of sign-in', () => {
  assert.deepEqual(accountOf({ subscriptionType: 'PRO', apiKeySource: 'none' }), { kind: 'plan', label: 'Claude Pro' });
  assert.deepEqual(accountOf({ subscriptionType: 'family-gold' }), { kind: 'plan', label: '' });
  assert.deepEqual(accountOf({ tokenSource: 'claude.ai' }), { kind: 'plan', label: '' });
  for (const source of ['ANTHROPIC_API_KEY', 'apiKeyHelper', '/login managed key']) {
    assert.deepEqual(accountOf({ apiKeySource: source }), { kind: 'key', label: 'API key' });
    assert.deepEqual(accountOf({ apiKeySource: source, subscriptionType: 'max' }), { kind: 'key', label: 'API key' });
  }
  assert.deepEqual(accountOf({ apiProvider: 'bedrock', apiKeySource: 'none' }), { kind: 'key', label: 'Amazon Bedrock' });
  assert.deepEqual(accountOf({ apiProvider: 'someone' }), { kind: 'key', label: 'Another provider' });
  assert.deepEqual(accountOf({ apiKeySource: 'none' }), { kind: 'none', label: '' });
  assert.deepEqual(accountOf({ apiKeySource: 'none', tokenSource: 'none' }), { kind: 'none', label: '' });
  assert.deepEqual(accountOf({ tokenSource: 'none', apiProvider: 'firstParty' }), { kind: 'none', label: '' });
  assert.deepEqual(accountOf({ email: 'a', organization: 'b', subscriptionType: 'abcdefghijkl', apiProvider: 'firstParty' }), { kind: 'plan', label: '' });
  for (const odd of [null, 'x', [], {}]) assert.deepEqual(accountOf(odd), UNKNOWN);
});

test('signed out, Settings says so', async () => {
  const { info, sdk } = setup();
  sdk.account = { tokenSource: 'none', apiProvider: 'firstParty' };
  assert.deepEqual(await info.account(), { kind: 'none', label: '' });
});

test('a word of the program that every object knows is no provider and no plan', () => {
  for (const word of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const provider = accountOf({ apiProvider: word });
    assert.deepEqual(provider, { kind: 'key', label: 'Another provider' });
    // 'hasOwnProperty' holds the plan word 'pro' (the plan is found by a word inside the text), so it is no test of the lookup
    for (const given of word.toLowerCase().includes('pro') ? [] : [word, word.toUpperCase()]) {
      const plan = accountOf({ subscriptionType: given, apiProvider: 'firstParty' });
      assert.deepEqual(plan, { kind: 'plan', label: '' });
      assert.equal(typeof plan.label, 'string');
    }
    assert.equal(typeof provider.label, 'string');
  }
});

test('the models the program names', async () => {
  const { info } = setup();
  assert.deepEqual(await info.models(), DEFAULT_MODELS);
  assert.deepEqual(
    modelsOf([{ value: 'opus', displayName: 'Opus' }, { value: '', displayName: 'Empty' }, { value: 'x' }, { value: 'opus', displayName: 'Again' }, null]),
    [{ id: 'opus', name: 'Opus' }],
  );
  assert.deepEqual(modelsOf(undefined), []);
});

test('the probe sends no message and leaves no program running', async () => {
  const { info, sdk } = setup();
  await info.account();
  assert.equal(sdk.queries.length, 1);
  const { abortController, ...rest } = sdk.queries[0].options;
  assert.deepEqual(rest, {
    cwd: '/tmp/probe', pathToClaudeCodeExecutable: '/opt/claude/claude', env: { PATH: '/bin' }, settingSources: [], persistSession: false,
    tools: [], permissionMode: 'default',
  });
  assert.equal(sdk.queries[0].prompted, false);
  assert.equal(sdk.queries[0].closed, true);
  assert.equal(abortController.signal.aborted, true);
});

test('one probe answers both, and its answer is kept for a minute', async () => {
  const { info, sdk, timer } = setup();
  await Promise.all([info.account(), info.models(), info.account()]);
  assert.equal(sdk.queries.length, 1);
  await timer.advance(59_000);
  await info.account();
  assert.equal(sdk.queries.length, 1);
  await timer.advance(1_000);
  await info.models();
  assert.equal(sdk.queries.length, 2);
});

test('a probe that fails says so and is asked again', async () => {
  const { info, sdk } = setup();
  sdk.infoError = new Error('Not logged in. Please run /login.');
  assert.deepEqual(await info.account(), { kind: 'none', label: '' });
  assert.deepEqual(await info.models(), []);
  assert.equal(sdk.queries.length, 2);
  assert.ok(sdk.queries.every((q) => q.closed));
  sdk.infoError = new Error('Something else.');
  assert.deepEqual(await info.account(), UNKNOWN_ACCOUNT);
  sdk.infoError = null;
  const before = sdk.queries.length;
  assert.deepEqual(await info.account(), PLAN);
  assert.equal(sdk.queries.length, before + 1);
});

test('a probe that hangs gives up after PROBE_MS', async () => {
  const { info, sdk, timer } = setup();
  sdk.infoHangs = true;
  let answer = null;
  const pending = info.account().then((a) => { answer = a; });
  await timer.advance(19_999);
  assert.equal(answer, null);
  await timer.advance(1);
  await pending;
  assert.deepEqual(answer, UNKNOWN_ACCOUNT);
  assert.equal(sdk.queries[0].closed, true);
});

test('without the SDK or the program, Settings still gets an answer', async () => {
  const noSdk = setup({ loadSdk: async () => { throw new Error('Cannot find package'); } });
  assert.deepEqual(await noSdk.info.account(), UNKNOWN_ACCOUNT);
  assert.deepEqual(await noSdk.info.models(), []);
  const noClaude = setup({ claudePath: '', findClaude: async () => '' });
  assert.deepEqual(await noClaude.info.account(), UNKNOWN_ACCOUNT);
  assert.deepEqual(await noClaude.info.models(), []);
  assert.equal(noClaude.sdk.queries.length, 0);
  let loads = 0;
  const counting = setup({ loadSdk: async () => { loads += 1; return counting.sdk; } });
  assert.equal(loads, 0);
  await counting.info.account();
  assert.equal(loads, 1);
});

test('the try-out world never asks the program', async () => {
  const tryout = createTryoutInfo();
  assert.deepEqual(await tryout.account(), UNKNOWN);
  const models = await tryout.models();
  assert.deepEqual(models, FIXED_MODELS);
  assert.notEqual(models, FIXED_MODELS);
  assert.ok(Object.isFrozen(FIXED_MODELS));
});

test('the plan is found by its word inside the text', () => {
  const label = (given) => accountOf({ subscriptionType: given, apiProvider: 'firstParty' }).label;
  assert.equal(label('claude_ultra'), 'Claude Ultra');
  assert.equal(label('max_20x'), 'Claude Max');
  assert.equal(label('something'), '');
  assert.equal(label('ENTERPRISE-2'), 'Claude Enterprise');
});

test('the model list offers the current models by their full ids', async () => {
  const { info } = setup();
  assert.deepEqual(await info.models(), DEFAULT_MODELS);
  assert.deepEqual(modelsOf([{ value: 'opus', displayName: 'Opus' }, { value: 'claude-opus-4-8', displayName: 'Opus 4.8' }]),
    [{ id: 'opus', name: 'Opus' }, { id: 'claude-opus-4-8', name: 'Opus 4.8' }]);
});

test('a failed probe gives the sentence for an unknown account', async () => {
  assert.equal(UNKNOWN_ACCOUNT.kind, 'unknown');
  assert.equal(UNKNOWN_ACCOUNT.label, 'The bridge could not tell which account is in use.');
  const failed = setup();
  failed.sdk.infoError = new Error('Something else.');
  assert.deepEqual(await failed.info.account(), UNKNOWN_ACCOUNT);
  const late = setup();
  late.sdk.infoHangs = true;
  const pending = late.info.account();
  await late.timer.advance(PROBE_MS);
  assert.deepEqual(await pending, UNKNOWN_ACCOUNT);
  const noSdk = setup({ loadSdk: async () => { throw new Error('Cannot find package'); } });
  const account = await noSdk.info.account();
  assert.deepEqual(account, UNKNOWN_ACCOUNT);
  assert.notEqual(account.label, '');
});
