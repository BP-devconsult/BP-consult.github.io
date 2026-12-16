// The fixed voice commands of stage 3A.1: matched from the words that were heard, without a model, forgiving
// small mishearings. The whole sentence must be the command. No import here, so plain Node can test it.

export const MODEL_IDS = Object.freeze({ sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5', opus: 'claude-opus-5-5' });

const command = (name, args, phrases) => Object.freeze({ name, args: Object.freeze(args), phrases: Object.freeze(phrases) });

/** The commands, in the order they are tried: `{ name, args, phrases }`. */
export const COMMANDS = Object.freeze([
  command('stop', {}, ['stop', 'stop it', 'stop that', 'stop stop']),
  command('allow', {}, ['allow', 'allow it', 'allow that', 'allowed', 'a low', 'aloud']),
  command('deny', {}, ['deny', 'deny it', 'deny that', 'denied', 'denny']),
  command('fresh', {}, ['start fresh', 'start afresh', 'start a fresh chat']),
  command('rooms', {}, ['new room', 'a new room']),
  command('home', {}, ['go home', 'go to the home room']),
  ...['sonnet', 'haiku', 'opus'].map((k) => command('model', { model: MODEL_IDS[k] }, [`use ${k}`, `use the ${k} model`, `switch to ${k}`])),
]);

/** The commands that answer a card: they match only their own phrases, letter for letter. */
export const EXACT = Object.freeze(['stop', 'allow', 'deny']);

const FIRST_FILLER = new Set(['please', 'ok', 'okay', 'hey', 'now', 'and', 'so', 'um', 'uh']);
const LAST_FILLER = new Set(['please', 'now', 'thanks', 'then']);

/**
 * Heard words made plain: lower case, no marks, filler words at the start and end dropped.
 * @param {unknown} text
 * @returns {string}
 */
export function normalizeHeard(text) {
  if (typeof text !== 'string') return '';
  let words = text.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  for (let changed = true; changed;) {
    changed = false;
    if (words.length > 1 && FIRST_FILLER.has(words[0])) { words = words.slice(1); changed = true; }
    if (words.length > 2 && words[words.length - 2] === 'thank' && words[words.length - 1] === 'you') { words = words.slice(0, -2); changed = true; }
    if (words.length > 1 && LAST_FILLER.has(words[words.length - 1])) { words = words.slice(0, -1); changed = true; }
  }
  return words.join(' ');
}

/** The Levenshtein distance: one letter added, removed or changed is one step. */
export function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** How many slips of hearing a phrase forgives: a short phrase none, so "hello" is never "allow". */
export function allowedSlips(phrase) {
  if (phrase.length >= 12) return 2;
  return phrase.length >= 8 ? 1 : 0;
}

/**
 * Which fixed command the heard words are, or null when they are not one.
 * @param {unknown} heard
 * @returns {{name: string, args: object} | null}
 */
export function matchCommand(heard) {
  const h = normalizeHeard(heard);
  if (!h) return null;
  for (const { name, args, phrases } of COMMANDS) {
    const slips = (p) => (EXACT.includes(name) ? 0 : allowedSlips(p));
    if (phrases.some((p) => distance(h, p) <= slips(p))) return { name, args: { ...args } };
  }
  const open = /^open (?:the |my )?(.+) rooms?$/.exec(h);
  if (!open) return null;
  if (open[1] === 'home') return { name: 'home', args: {} };
  if (['the', 'my'].includes(open[1])) return null;
  const words = open[1].split(' ');
  if (['a', 'an', 'new'].includes(words[0])) return { name: 'rooms', args: {} };
  if (words.length > 4) return null;
  return { name: 'room_open', args: { name: open[1] } };
}

const plainName = (text) => normalizeHeard(text).replace(/^the /, '').replace(/ rooms?$/, '');

/**
 * The index of the room the person named, or -1 when none fits or two fit as well.
 * @param {string} heard
 * @param {string[]} names
 * @returns {number}
 */
export function closestName(heard, names) {
  const want = plainName(heard);
  if (!want || !Array.isArray(names) || !names.length) return -1;
  const plain = names.map(plainName);
  const equal = plain.indexOf(want);
  if (equal >= 0) return equal;
  let best = -1;
  let bestDistance = Infinity;
  let tie = false;
  plain.forEach((name, i) => {
    const d = distance(want, name);
    if (d > Math.floor(name.length / 4)) return;
    if (d < bestDistance) { best = i; bestDistance = d; tie = false; } else if (d === bestDistance) tie = true;
  });
  return tie ? -1 : best;
}
