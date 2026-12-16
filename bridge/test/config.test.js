// Tests of bridge/config.js: the defaults, the new keys and the plain sentences for a value that does not fit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULTS, UNREADABLE, loadConfig } from '../config.js';
import { hasRawShape } from '../plain.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const DATA_DIR = 'The setting "dataDir" in config.json must be a folder path. The bridge uses the folder vr-room-data in your user folder instead.';
const TOKEN_DAYS = 'The setting "tokenDays" in config.json must be a whole number of days from 1 to 365. The bridge uses 30 days instead.';
const FOLDERS = 'The setting "folders" in config.json must be a list of folders. No agent can be started until it is one.';
const AGENTS = 'The setting "agents" in config.json must be a group of settings. The bridge uses the usual ones instead.';
const RUNTIME = 'The setting "agents.runtime" in config.json must be one of: sdk, cli. The bridge uses sdk instead.';
const MODEL = 'The setting "agents.model" in config.json must be the name of a model. The bridge uses claude-opus-5-5 instead.';
const EFFORT = 'The setting "agents.effort" in config.json must be one of: low, medium, high, xhigh, max. The bridge uses medium instead.';
const CLAUDE_PATH = 'The setting "agents.claudePath" in config.json must be the path of the claude program, or empty. The bridge looks for the program itself instead.';
const ENTRY = (n) => `Entry ${n} of "folders" in config.json is not a folder path, so the bridge leaves it out.`;

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Writes `text` (or the JSON of `value`) as config.json in a temp folder and loads it. */
function load(t, value) {
  const file = path.join(tmpDir(t), 'config.json');
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  return loadConfig(file);
}

test('no config file gives the defaults, as a copy', (t) => {
  const answer = loadConfig(path.join(tmpDir(t), 'nothing.json'));
  assert.deepEqual(answer, { config: DEFAULTS, problems: [] });
  assert.deepEqual(DEFAULTS.agents, { runtime: 'sdk', model: 'claude-opus-5-5', effort: 'medium', claudePath: '' });
  assert.equal(DEFAULTS.tokenDays, 30);
  assert.equal('tokenHours' in DEFAULTS, false);
  assert.equal(DEFAULTS.dataDir, '');
  assert.ok(Object.isFrozen(DEFAULTS));
  assert.ok(Object.isFrozen(DEFAULTS.agents));
  assert.ok(Object.isFrozen(DEFAULTS.folders));
  answer.config.folders.push('x');
  answer.config.agents.model = 'y';
  assert.deepEqual(DEFAULTS.folders, []);
  assert.equal(DEFAULTS.agents.model, 'claude-opus-5-5');
});

test('the keys of today keep working', (t) => {
  const { config, problems } = load(t, { port: 0, tokenHours: 2, publicHost: '', speech: { engine: 'none' } });
  assert.equal(config.port, 0);
  assert.equal(config.tokenHours, 2);
  assert.deepEqual(config.speech, { engine: 'none' });
  assert.equal(config.lockSeconds, 60);
  assert.deepEqual(problems, []);
});

test('good new values are taken, and agents is filled in key by key', (t) => {
  const { config, problems } = load(t, {
    dataDir: 'C:\\Users\\you\\room-data',
    tokenDays: 7,
    folders: ['C:\\Users\\you\\projects'],
    agents: { model: 'claude-sonnet-5-5', color: 'red' },
  });
  assert.equal(config.dataDir, 'C:\\Users\\you\\room-data');
  assert.equal(config.tokenDays, 7);
  assert.deepEqual(config.folders, ['C:\\Users\\you\\projects']);
  assert.deepEqual(config.agents, { runtime: 'sdk', model: 'claude-sonnet-5-5', effort: 'medium', claudePath: '' });
  assert.deepEqual(problems, []);
});

const AGENT_DEFAULTS = { runtime: 'sdk', model: 'claude-opus-5-5', effort: 'medium', claudePath: '' };
const ROWS = [
  [{ dataDir: 5 }, { dataDir: '' }, [DATA_DIR]],
  [{ tokenDays: 0 }, { tokenDays: 30 }, [TOKEN_DAYS]],
  [{ tokenDays: 2.5 }, { tokenDays: 30 }, [TOKEN_DAYS]],
  [{ tokenDays: '30' }, { tokenDays: 30 }, [TOKEN_DAYS]],
  [{ tokenDays: 366 }, { tokenDays: 30 }, [TOKEN_DAYS]],
  [{ tokenDays: 365 }, { tokenDays: 365 }, []],
  [{ tokenDays: 1 }, { tokenDays: 1 }, []],
  [{ folders: 'C:\\Users\\you\\projects' }, { folders: [] }, [FOLDERS]],
  [
    { folders: ['C:\\Users\\you\\a', 5, '', 'C:\\Users\\you\\b'] },
    { folders: ['C:\\Users\\you\\a', 'C:\\Users\\you\\b'] },
    [ENTRY(2), ENTRY(3)],
  ],
  [{ agents: 'fast' }, { agents: AGENT_DEFAULTS }, [AGENTS]],
  [
    { agents: { runtime: 'fake', model: '', effort: 'huge', claudePath: 5 } },
    { agents: AGENT_DEFAULTS },
    [RUNTIME, MODEL, EFFORT, CLAUDE_PATH],
  ],
  [{ dataDir: 5, tokenDays: 0 }, { dataDir: '', tokenDays: 30 }, [DATA_DIR, TOKEN_DAYS]],
];

test('a wrong value falls back to its default, and the sentence names the setting', (t) => {
  for (const [input, expected, sentences] of ROWS) {
    const { config, problems } = load(t, input);
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(config[key], value, JSON.stringify(input));
    assert.deepEqual(problems, sentences, JSON.stringify(input));
  }
});

test('no sentence holds the value it found, and every sentence reads as plain words', (t) => {
  const { problems } = load(t, { tokenDays: 'my-secret-days', agents: { effort: 'my-secret-effort' } });
  assert.equal(problems.length, 2);
  assert.ok(!JSON.stringify(problems).includes('my-secret'));
  const all = [...new Set(ROWS.flatMap((row) => row[2])), UNREADABLE, ...problems];
  for (const sentence of all) {
    assert.equal(hasRawShape(sentence), false, sentence);
    assert.ok(!sentence.includes('\u2014'), sentence);
    assert.ok(sentence.endsWith('.'), sentence);
  }
});

test('a config file that cannot be read stops the start with a plain reason', (t) => {
  for (const text of ['not json {', '[1, 2]', '"text"', 'null']) {
    assert.deepEqual(load(t, text), { config: null, problems: [UNREADABLE] }, text);
  }
});

test('the sentence for a config file that cannot be read says that a backslash is written twice', (t) => {
  assert.ok(UNREADABLE.endsWith(' In config.json a backslash is written twice, for example C:\\\\Users\\\\you\\\\projects.'), UNREADABLE);
  assert.deepEqual(load(t, '{ "folders": ["C:\\Users\\you\\projects"] }'), { config: null, problems: [UNREADABLE] });
});

test('the example file passes its own checks and names every new key', () => {
  const file = path.join(here, '..', 'config.example.json');
  const { config, problems } = loadConfig(file);
  assert.deepEqual(problems, []);
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const key of ['dataDir', 'tokenDays', 'folders', 'agents']) assert.ok(key in parsed, key);
  assert.equal('tokenHours' in parsed, false);
  assert.ok(Array.isArray(parsed.folders) && parsed.folders.length >= 1);
  assert.ok(parsed.folders.every((f) => typeof f === 'string'));
  assert.deepEqual(config.agents, DEFAULTS.agents);
});
