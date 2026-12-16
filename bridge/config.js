// The bridge's settings: the defaults, and the reading and checking of config.json. Nothing here runs at start yet.
import nodeFs from 'node:fs';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

/** The settings used when config.json does not name a key. Deeply frozen. */
export const DEFAULTS = deepFreeze({
  port: 8787,
  host: '127.0.0.1',
  publicHost: '',
  allowedOrigins: [],
  maxBadCodes: 5,
  lockSeconds: 60,
  lanPort: 0,
  lanCert: '',
  lanKey: '',
  dataDir: '',
  tokenDays: 30,
  folders: [],
  agents: { runtime: 'sdk', model: 'claude-opus-5-5', effort: 'medium', claudePath: '' },
});

/** The effort levels an agent can run at. */
export const EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
/** The agent runtimes the config may name. The stand-in is never named here: only the try-out world uses it. */
export const RUNTIMES = Object.freeze(['sdk', 'cli']);

/** The sentence for a config file that cannot be read. */
export const UNREADABLE =
  "The bridge's config file could not be read: it must hold one group of settings written as JSON. Fix it, or copy config.example.json to config.json again, then start the bridge again. In config.json a backslash is written twice, for example C:\\\\Users\\\\you\\\\projects.";

const BAD_DATA_DIR =
  'The setting "dataDir" in config.json must be a folder path. The bridge uses the folder vr-room-data in your user folder instead.';
const BAD_TOKEN_DAYS =
  'The setting "tokenDays" in config.json must be a whole number of days from 1 to 365. The bridge uses 30 days instead.';
const BAD_FOLDERS =
  'The setting "folders" in config.json must be a list of folders. No agent can be started until it is one.';
const BAD_AGENTS = 'The setting "agents" in config.json must be a group of settings. The bridge uses the usual ones instead.';
const BAD_RUNTIME = 'The setting "agents.runtime" in config.json must be one of: sdk, cli. The bridge uses sdk instead.';
const BAD_MODEL =
  'The setting "agents.model" in config.json must be the name of a model. The bridge uses claude-opus-5-5 instead.';
const BAD_EFFORT =
  'The setting "agents.effort" in config.json must be one of: low, medium, high, xhigh, max. The bridge uses medium instead.';
const BAD_CLAUDE_PATH =
  'The setting "agents.claudePath" in config.json must be the path of the claude program, or empty. The bridge looks for the program itself instead.';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function entryProblem(n) {
  return `Entry ${n} of "folders" in config.json is not a folder path, so the bridge leaves it out.`;
}

/** A fresh, unfrozen copy of the defaults. */
function copyDefaults() {
  return structuredClone(DEFAULTS);
}

/**
 * Reads and checks config.json. A missing file gives the defaults. A value of a new key that does not fit is replaced
 * by its default, and a plain sentence (never the value) is added to `problems`.
 * @param {string} file the full path of config.json
 * @param {{ fs?: { existsSync: Function, readFileSync: Function } }} [opts]
 * @returns {{ config: object | null, problems: string[] }} config is null when the file cannot be read
 */
export function loadConfig(file, opts = {}) {
  const fs = opts.fs ?? nodeFs;
  if (!fs.existsSync(file)) return { config: copyDefaults(), problems: [] };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { config: null, problems: [UNREADABLE] };
  }
  if (!isPlainObject(parsed)) return { config: null, problems: [UNREADABLE] };

  const config = { ...copyDefaults(), ...parsed };
  config.agents = copyDefaults().agents;
  const problems = [];

  if (typeof config.dataDir !== 'string') {
    config.dataDir = DEFAULTS.dataDir;
    problems.push(BAD_DATA_DIR);
  }

  if (!Number.isInteger(config.tokenDays) || config.tokenDays < 1 || config.tokenDays > 365) {
    config.tokenDays = DEFAULTS.tokenDays;
    problems.push(BAD_TOKEN_DAYS);
  }

  if (!Array.isArray(config.folders)) {
    config.folders = [];
    problems.push(BAD_FOLDERS);
  } else {
    const kept = [];
    config.folders.forEach((entry, i) => {
      if (typeof entry === 'string' && entry !== '') kept.push(entry);
      else problems.push(entryProblem(i + 1));
    });
    config.folders = kept;
  }

  const agents = parsed.agents;
  if (agents !== undefined && !isPlainObject(agents)) {
    problems.push(BAD_AGENTS);
  } else if (isPlainObject(agents)) {
    const out = config.agents;
    if ('runtime' in agents) {
      if (RUNTIMES.includes(agents.runtime)) out.runtime = agents.runtime;
      else problems.push(BAD_RUNTIME);
    }
    if ('model' in agents) {
      if (typeof agents.model === 'string' && agents.model !== '') out.model = agents.model;
      else problems.push(BAD_MODEL);
    }
    if ('effort' in agents) {
      if (EFFORTS.includes(agents.effort)) out.effort = agents.effort;
      else problems.push(BAD_EFFORT);
    }
    if ('claudePath' in agents) {
      if (typeof agents.claudePath === 'string') out.claudePath = agents.claudePath;
      else problems.push(BAD_CLAUDE_PATH);
    }
  }

  return { config, problems };
}
