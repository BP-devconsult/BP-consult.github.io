// What Settings shows about the Claude Code sign-in and the models: asked of the program through the Agent SDK without
// sending any message (so no turn, no transcript, no cost). Only the kind of sign-in and a fixed plan word leave this file.
import os from 'node:os';
import { childEnv, findClaude as defaultFindClaude, troubleOf } from './sdk-runtime.js';

/** The longest a question to the program may take. */
export const PROBE_MS = 20_000;
/** How long an answer is kept. */
export const CACHE_MS = 60_000;
/** The models that can be picked (design decision 12). */
export const FIXED_MODELS = Object.freeze([
  Object.freeze({ id: 'claude-opus-5-5', name: 'Opus 5.5' }),
  Object.freeze({ id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' }),
  Object.freeze({ id: 'claude-haiku-5-5', name: 'Haiku 5.5' }),
]);

const UNKNOWN = Object.freeze({ kind: 'unknown', label: '' });
/** What Settings gets when the program could not be asked (the probe failed or ran out of time). */
export const UNKNOWN_ACCOUNT = Object.freeze({ kind: 'unknown', label: 'The bridge could not tell which account is in use.' });
const PROVIDERS = { bedrock: 'Amazon Bedrock', vertex: 'Google Vertex AI', foundry: 'Microsoft Foundry' };
const KEY_SOURCES = ['ANTHROPIC_API_KEY', 'apiKeyHelper', '/login managed key'];
const PLANS = { pro: 'Claude Pro', max: 'Claude Max', team: 'Claude Team', enterprise: 'Claude Enterprise', ultra: 'Claude Ultra' };
/** The plan words, in the order they are looked for inside the program's longer text. */
const PLAN_WORDS = ['enterprise', 'team', 'ultra', 'max', 'pro'];
const isText = (v) => typeof v === 'string' && v !== '';
const realTimer = {
  now: () => Date.now(),
  after(ms, fn) {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
};

/**
 * The kind of sign-in, from the SDK's account information. Only four of its fields are read.
 * @param {unknown} info
 * @returns {{ kind: 'plan' | 'key' | 'none' | 'unknown', label: string }}
 */
export function accountOf(info) {
  if (info === null || typeof info !== 'object' || Array.isArray(info)) return { ...UNKNOWN };
  const { apiProvider, apiKeySource, subscriptionType, tokenSource } = info;
  if (isText(apiProvider) && apiProvider !== 'firstParty') return { kind: 'key', label: Object.hasOwn(PROVIDERS, apiProvider) ? PROVIDERS[apiProvider] : 'Another provider' };
  if (KEY_SOURCES.includes(apiKeySource)) return { kind: 'key', label: 'API key' };
  if (isText(subscriptionType)) {
    const text = subscriptionType.toLowerCase();
    const plan = PLAN_WORDS.find((word) => text.includes(word));
    return { kind: 'plan', label: plan !== undefined && Object.hasOwn(PLANS, plan) ? PLANS[plan] : '' };
  }
  if (isText(tokenSource) && tokenSource !== 'none') return { kind: 'plan', label: '' };
  if (apiKeySource === 'none' || tokenSource === 'none') return { kind: 'none', label: '' };
  return { ...UNKNOWN };
}

/**
 * The models the program names, as { id, name }. A current model is offered by its full id: an entry whose `resolvedModel`
 * is a text that differs from its `value` (and is not the `default` entry) counts, each id once. A program that gives no
 * such entry (an older one) is offered by its `value`s as it names them.
 * @param {unknown} list the SDK's list of model information
 * @returns {{ id: string, name: string }[]}
 */
export function modelsOf(list) {
  if (!Array.isArray(list)) return [];
  const named = list.filter((entry) => entry !== null && typeof entry === 'object' && isText(entry.value) && isText(entry.displayName));
  const current = named.filter((entry) => entry.value !== 'default' && isText(entry.resolvedModel) && entry.resolvedModel !== entry.value);
  const seen = new Set();
  const out = [];
  for (const entry of current.length > 0 ? current : named) {
    const id = current.length > 0 ? entry.resolvedModel : entry.value;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: entry.displayName });
  }
  return out;
}

/**
 * Asks the program about the account and the models while no agent runs.
 * @param {{ claudePath?: string, env?: object, cwd?: string, timer?: object, loadSdk?: () => Promise<object>, findClaude?: () => Promise<string> }} [opts]
 * @returns {{ account(): Promise<{ kind: string, label: string }>, models(): Promise<{ id: string, name: string }[]> }}
 */
export function createSdkInfo({ claudePath = '', env = process.env, cwd = os.tmpdir(), timer = realTimer, loadSdk = () => import('./sdk/load.js'), findClaude: find = defaultFindClaude } = {}) {
  let sdk = null;
  let program = claudePath;
  let kept = null; // { at, value }
  let running = null;

  async function probe() {
    const abortController = new AbortController();
    let release;
    const over = new Promise((resolve) => { release = resolve; });
    let q = null;
    let cancel = null;
    const late = new Promise((_, reject) => { cancel = timer.after(PROBE_MS, () => reject(new Error('The program did not answer in time.'))); });
    const work = async () => {
      if (sdk === null) sdk = await loadSdk();
      if (program === '') program = await find();
      if (!isText(program)) throw new Error('Claude Code was not found.');
      async function* prompt() { await over; } // yields nothing, so no message is ever sent
      q = sdk.query({
        prompt: prompt(),
        options: { cwd, pathToClaudeCodeExecutable: program, env: childEnv(env), settingSources: [], persistSession: false, tools: [], permissionMode: 'default', abortController },
      });
      const [info, list] = await Promise.all([q.accountInfo(), q.supportedModels()]);
      return { ok: true, account: accountOf(info), models: modelsOf(list) };
    };
    try {
      return await Promise.race([work(), late]);
    } catch (error) {
      const signedOut = troubleOf({ text: error?.message })?.kind === 'signed_out';
      return { ok: false, account: signedOut ? { kind: 'none', label: '' } : { ...UNKNOWN_ACCOUNT }, models: [] };
    } finally {
      cancel?.();
      release();
      try { q?.close?.(); } catch { /* the program is gone already */ }
      abortController.abort();
    }
  }

  function ask() {
    if (kept !== null && timer.now() < kept.at + CACHE_MS) return Promise.resolve(kept.value);
    if (running === null) {
      running = probe().then((result) => {
        running = null;
        if (result.ok) kept = { at: timer.now(), value: result };
        return result;
      });
    }
    return running;
  }

  return {
    async account() {
      try { return structuredClone((await ask()).account); } catch { return { ...UNKNOWN_ACCOUNT }; }
    },
    async models() {
      try { return structuredClone((await ask()).models); } catch { return []; }
    },
  };
}

/**
 * The same two questions for the try-out world, which never uses the person's plan and loads nothing.
 * @returns {{ account(): Promise<{ kind: string, label: string }>, models(): Promise<{ id: string, name: string }[]> }}
 */
export function createTryoutInfo() {
  return {
    async account() { return { ...UNKNOWN }; },
    async models() { return FIXED_MODELS.map((m) => ({ ...m })); },
  };
}
