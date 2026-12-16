// Ids, times and the small number lists (a place, a turn, a size) that the room and the bridge both write and read.
// Plain JavaScript with no import and nothing of Node or the browser, so both sides can use it.

/** The start of each kind of id. */
export const PREFIX = Object.freeze({
  room: 'rm_', agent: 'ag_', session: 'ss_', item: 'it_', placement: 'pl_', map: 'mp_', node: 'nd_', link: 'lk_',
  group: 'gp_', layout: 'ly_', request: 'rq_', action: 'ac_', handoff: 'ho_', view: 'vw_', device: 'dv_', grant: 'gr_',
});

const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const LENGTH = 10;
const LIMIT = 252; // 7 times 36: a byte from here up would make the first letters likelier, so it is thrown away

const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

/**
 * A new id: the kind's prefix and ten characters of a to z and 0 to 9, each drawn without bias.
 * @param {string} kind a key of PREFIX
 * @param {(n: number) => Uint8Array} [bytes] hands back n random bytes (the default uses the platform's random source)
 * @returns {string}
 * @throws {TypeError} for a kind that is not in PREFIX
 */
export function newId(kind, bytes = randomBytes) {
  if (typeof kind !== 'string' || !Object.hasOwn(PREFIX, kind)) throw new TypeError('The kind of id is not known.');
  let out = '';
  while (out.length < LENGTH) {
    for (const byte of bytes(LENGTH)) {
      if (byte >= LIMIT) continue;
      out += LETTERS[byte % 36];
      if (out.length === LENGTH) break;
    }
  }
  return PREFIX[kind] + out;
}

/**
 * Whether a value is an id of the given kind, or of any known kind when no kind is given.
 * @param {unknown} value
 * @param {string} [kind] a key of PREFIX
 * @returns {boolean}
 */
export function isId(value, kind) {
  if (typeof value !== 'string') return false;
  const prefixes = kind === undefined ? Object.values(PREFIX) : (typeof kind === 'string' && Object.hasOwn(PREFIX, kind) ? [PREFIX[kind]] : []);
  return prefixes.some((prefix) => value.startsWith(prefix) && /^[a-z0-9]{10}$/.test(value.slice(prefix.length)));
}

/**
 * A time as the room and the bridge write it, in UTC with milliseconds.
 * @param {Date} [date]
 * @returns {string}
 */
export function nowTime(date = new Date()) {
  return date.toISOString();
}

const TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/;

/**
 * Whether a value is a time in UTC (`2026-12-15T02:03:00Z`, milliseconds allowed) that is a real date.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isTime(value) {
  if (typeof value !== 'string') return false;
  const m = TIME.exec(value);
  if (!m) return false;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    && date.getUTCHours() === hour && date.getUTCMinutes() === minute && date.getUTCSeconds() === second;
}

const numbers = (v, n) => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** Whether a value is a place: a list of three finite numbers. @param {unknown} v @returns {boolean} */
export function isPos(v) {
  return numbers(v, 3);
}

/** Whether a value is a turn: four finite numbers whose length is within 0.01 of 1. @param {unknown} v @returns {boolean} */
export function isRot(v) {
  return numbers(v, 4) && Math.abs(Math.hypot(...v) - 1) <= 0.01;
}

/** Whether a value is a size: two finite numbers above zero. @param {unknown} v @returns {boolean} */
export function isSize(v) {
  return numbers(v, 2) && v[0] > 0 && v[1] > 0;
}
