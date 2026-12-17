// The trouble notice of a chat window: the words the bridge gave when an agent's session came to trouble, laid out in a box above
// the message line; and the list that says where each fixed voice command has its button in the room (rule X-7).
// It draws nothing. No SDK import here, so plain Node can test this file.
import { splitText } from '../chat-log.js';
import { plainText } from '../plain-text.js';
import { CARD_LOOK } from './card-view.js';

export const TROUBLE_WORDS = Object.freeze({
  fallback: 'This agent ran into trouble. Send it a message to try again.',
});

/** How the notice looks, in canvas pixels and colors. */
export const TROUBLE_LOOK = Object.freeze({ ground: '#3a1f22', border: '#e5484d', text: '#fafaf7', maxLines: 3 });

/** Where each fixed command of the bridge has its button in the room. */
export const COMMAND_BUTTONS = Object.freeze({
  stop: 'Stop on the chat window',
  allow: 'Allow on the card',
  deny: 'Deny on the card',
  fresh: 'Start fresh on the chat window',
  rooms: 'Rooms on the chat panel, or New room in the room list',
  home: 'Open on the home room in the room list',
  hands_off: 'Hands off on the Room page of Settings',
  hands_on: 'Hands off on the Room page of Settings, pressed again',
  undo: 'Undo last change on the Room page of Settings',
  shelf: 'Open the shelf on the Room page of Settings',
  model: 'Model on the chat window',
});

/**
 * What the notice says: the bridge's own words for a session in trouble, else nothing.
 * @param {{state: string, lastLine?: string} | null} session
 * @returns {string}
 */
export function troubleText(session) {
  if (session?.state !== 'trouble') return '';
  const text = plainText(session.lastLine ?? '').replace(/\r\n|\r|\n/g, ' ').trim();
  return text === '' ? TROUBLE_WORDS.fallback : text;
}

/**
 * Lays the notice out above the message line.
 * @param {{w: number, pad: number, logBottom: number}} layout the window's `chatLayout`
 * @param {string} text
 * @param {(text: string) => number} measure the width of a text in canvas pixels
 * @returns {{top: number, height: number, lines: {text: string, y: number}[]} | null}
 */
export function troubleLayout(layout, text, measure) {
  if (text === '') return null;
  const width = layout.w - 2 * layout.pad - 2 * CARD_LOOK.pad;
  let lines = splitText(text, width, measure);
  if (lines.length > TROUBLE_LOOK.maxLines) {
    lines = lines.slice(0, TROUBLE_LOOK.maxLines);
    lines[lines.length - 1] = lines[lines.length - 1].slice(0, -3) + '...';
  }
  const height = 2 * CARD_LOOK.pad + lines.length * CARD_LOOK.linePx;
  const top = layout.logBottom - height;
  return { top, height, lines: lines.map((line, i) => ({ text: line, y: top + CARD_LOOK.pad + i * CARD_LOOK.linePx })) };
}
