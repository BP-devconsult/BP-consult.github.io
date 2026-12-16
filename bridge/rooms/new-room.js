// A new room that starts from another room (A1-7): it records where it came from and a short summary. The room list's
// "new room with context" and an agent's room tool both come through here.
import { cleanName } from './rooms.js';

/** The longest summary, in characters. */
export const SUMMARY_MAX = 2000;

/** Every refusal of this module, as the person reads it. */
export const CONTEXT_REASONS = Object.freeze({
  fromGone: 'The room this one would start from is not there anymore. Make the room without context, or pick another room.',
  noSummary: 'A room with context needs a short summary. Write one, or make the room without context.',
  longSummary: 'The summary can be at most 2000 characters long. Make it shorter, then try again.',
  noItems: 'Items cannot go along to a new room yet. Make the room without items for now.',
});

/**
 * Makes a room that starts from `fromRoomId`.
 * @param {object} rooms what `openRooms` answered
 * @param {{ name: unknown, fromRoomId: unknown, summary: unknown, itemIds: unknown }} start
 * @returns {Promise<{ ok: true, room: object } | { ok: false, reason: string }>}
 */
export async function newRoomWithContext(rooms, { name, fromRoomId, summary, itemIds }) {
  const clean = cleanName(name);
  if (clean.reason) return { ok: false, reason: clean.reason };
  if (rooms.get(fromRoomId) === null) return { ok: false, reason: CONTEXT_REASONS.fromGone };
  const text = typeof summary === 'string' ? summary.trim() : '';
  if (text === '') return { ok: false, reason: CONTEXT_REASONS.noSummary };
  if ([...text].length > SUMMARY_MAX) return { ok: false, reason: CONTEXT_REASONS.longSummary };
  // 3A.1 has no items yet, so nothing can be copied; the stage that brings items copies them here.
  if (!Array.isArray(itemIds) || itemIds.length > 0) return { ok: false, reason: CONTEXT_REASONS.noItems };
  return rooms.create({ name: clean.name, startedFrom: { roomId: fromRoomId, summary: text, itemIds: [] } });
}
