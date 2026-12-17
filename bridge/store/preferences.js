// The person's preferences, kept in preferences.json of one world's data folder: settings, default window spots, the
// "always allow in this folder" rules and the grants. A room may only take rules and grants back; they are added only
// by an answered card (see Task 206). No log line holds a value of the preferences (rule X-12).
import path from 'node:path';
import { readJson, writeJson, isPlainObject } from './json-file.js';
import { setAsideLine } from './data-folder.js';
import { check } from '../../shared/shape.js';
import { RECORDS } from '../../shared/protocol.js';
import { isId, newId } from '../../shared/ids.js';

/** The name of the file of preferences inside a data folder. */
export const PREFERENCES_FILE = 'preferences.json';

const deepFreeze = (value) => {
  if (value !== null && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
};

/** The preferences of a person who has changed nothing. Deeply frozen. */
export const FRESH_PREFERENCES = deepFreeze({ settings: {}, defaultSpots: {}, rules: [], grants: [], handsOff: false });

const KEYS = Object.freeze(['settings', 'defaultSpots', 'rules', 'grants', 'handsOff']);
const RULE_SHAPE = RECORDS.Preferences.map.rules.shape;
const GRANT_SHAPE = RECORDS.Preferences.map.grants.shape;

const fresh = () => structuredClone(FRESH_PREFERENCES);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isText = (value) => typeof value === 'string' && value !== '';

/** Lays the keys of `over` onto `base`, one level deep; a key that is undefined, a function or cannot be written is left out. */
function layOver(base, over) {
  const next = { ...base };
  for (const [key, value] of Object.entries(over)) {
    if (value === undefined || typeof value === 'function') continue;
    try {
      next[key] = JSON.parse(JSON.stringify(value));
    } catch {
      // a value that cannot be written as JSON is left out
    }
  }
  return next;
}

/** The entries of `list` whose `id` is named by an entry of `asked`. A room cannot add to the list or change an entry. */
function keepNamed(list, asked) {
  const ids = new Set(asked.filter((entry) => isPlainObject(entry) && typeof entry.id === 'string').map((entry) => entry.id));
  return list.filter((entry) => ids.has(entry.id));
}

/**
 * Opens the preferences of one world.
 * @param {{ dir: string, log?: (line: string) => void, io?: object, newRuleId?: () => string, now?: () => number }} options
 *   dir is the data folder of the world
 * @returns {Promise<object>} the store: get, rules, addRule, removeRule, change, onChange
 */
export async function openPreferences({ dir, log = () => {}, io, newRuleId, newGrantId, now = Date.now }) {
  const file = path.join(dir, PREFERENCES_FILE);
  const makeRuleId = newRuleId ?? (() => 'ru_' + newId('grant').slice(3));
  const makeGrantId = newGrantId ?? (() => newId('grant'));
  let current = fresh();
  let dirty = false;

  const read = await readJson(file, { io });
  if (read.setAside !== null) {
    log(setAsideLine(dir, read.setAside));
  } else if (read.value !== null) {
    const found = read.value;
    for (const key of KEYS) {
      const value = found[key];
      if (key === 'rules' || key === 'grants') {
        const shape = key === 'rules' ? RULE_SHAPE : GRANT_SHAPE;
        if (!Array.isArray(value)) { dirty = true; continue; }
        current[key] = value.filter((entry) => check(entry, shape) === null && (key === 'rules' || Date.parse(entry.until) > now()));
        if (current[key].length !== value.length) dirty = true;
      } else if (key === 'handsOff' ? typeof value === 'boolean' : isPlainObject(value)) {
        current[key] = value;
      } else {
        dirty = true;
      }
    }
    if (Object.keys(found).some((key) => key !== 'schema' && !KEYS.includes(key))) dirty = true;
  }

  const listeners = [];
  let chain = Promise.resolve();
  const inTurn = (task) => {
    const run = chain.then(task);
    chain = run.catch(() => {});
    return run;
  };
  const copy = () => structuredClone(current);

  /** Writes `next` and tells the listeners, when it differs from what is held. */
  async function commit(next) {
    if (same(next, current)) return false;
    await writeJson(file, { ...next }, { io });
    current = next;
    for (const fn of [...listeners]) {
      try { fn(copy()); } catch { /* a listener that throws does not stop the others */ }
    }
    return true;
  }

  if (dirty) await writeJson(file, { ...current }, { io });

  return {
    get: copy,
    rules: () => structuredClone(current.rules),

    addRule(rule) {
      return inTurn(async () => {
        if (!isPlainObject(rule) || !isId(rule.agentId, 'agent') || !isText(rule.tool) || !isText(rule.folder)) {
          throw new TypeError('addRule needs an agent id, a tool and a folder.');
        }
        const { agentId, tool, folder } = rule;
        const there = current.rules.find((entry) => entry.agentId === agentId && entry.tool === tool && entry.folder === folder);
        if (there) return structuredClone(there);
        const added = { id: makeRuleId(), agentId, tool, folder };
        await commit({ ...copy(), rules: [...current.rules, added] });
        return { ...added };
      });
    },

    removeRule(id) {
      return inTurn(async () => {
        if (!current.rules.some((rule) => rule.id === id)) return false;
        await commit({ ...copy(), rules: current.rules.filter((rule) => rule.id !== id) });
        return true;
      });
    },

    /** Gives an agent a right until `until` (a time). One grant stays for each agent and right: a new one replaces the old. */
    addGrant({ agentId, right, until }) {
      return inTurn(async () => {
        const next = { id: makeGrantId(), agentId, right, until };
        if (check(next, GRANT_SHAPE) !== null) throw new TypeError('addGrant needs an agent id, a right and an end time.');
        const kept = current.grants.filter((g) => !(g.agentId === agentId && g.right === right));
        await commit({ ...copy(), grants: [...kept, next] });
        return { ...next };
      });
    },

    /** @returns {Promise<boolean>} whether a grant of that id was there */
    removeGrant(id) {
      return inTurn(async () => {
        if (!current.grants.some((grant) => grant.id === id)) return false;
        await commit({ ...copy(), grants: current.grants.filter((grant) => grant.id !== id) });
        return true;
      });
    },

    /** Turns "hands off" on or off. Only the person does this, so no agent tool reaches it. */
    setHandsOff(on) {
      return inTurn(async () => {
        await commit({ ...copy(), handsOff: on === true });
        return current.handsOff;
      });
    },

    change(patch) {
      return inTurn(async () => {
        const next = copy();
        if (isPlainObject(patch)) {
          if (isPlainObject(patch.settings)) next.settings = layOver(next.settings, patch.settings);
          if (isPlainObject(patch.defaultSpots)) next.defaultSpots = layOver(next.defaultSpots, patch.defaultSpots);
          if (Array.isArray(patch.rules)) next.rules = keepNamed(next.rules, patch.rules);
          if (Array.isArray(patch.grants)) next.grants = keepNamed(next.grants, patch.grants);
        }
        const changed = await commit(next);
        return { preferences: copy(), changed };
      });
    },

    onChange(fn) {
      listeners.push(fn);
      return () => {
        const at = listeners.indexOf(fn);
        if (at >= 0) listeners.splice(at, 1);
      };
    },
  };
}
