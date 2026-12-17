// The messages only the person sends (A2-14, A2-15, A2-16): grant, grant_end, hands and undo. They come from a paired device of
// the room (the hub only lets paired devices through) and nothing an agent can call reaches them: the agents' tools never get
// the grants, the hands switch or undo. An answer is a `show_text` note, because these messages carry no `rid`; the new
// preferences go to every device by the `prefs` message the preferences store already sends.
import { REASONS as GRANT_REASONS } from '../tools/grants.js';

/** The message types this service takes. */
export const PERSON_TYPES = Object.freeze(['grant', 'grant_end', 'hands', 'undo']);

const RIGHT_WORDS = Object.freeze({ close_windows: 'close windows', page_input: 'type into pages', change_space: 'change the space', open_many: 'open more windows', start_helpers: 'start helpers' });
const lasting = (minutes) => (minutes % 60 === 0 ? `${minutes / 60} ${minutes === 60 ? 'hour' : 'hours'}` : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);

const SAY = Object.freeze({
  noRoom: 'Open a room first, then try again.',
  noGrant: 'That grant is already over.',
  failed: 'The bridge could not do that. Try again, and restart the bridge on the PC if it keeps happening.',
});

/**
 * @param {{ out: object, grants: { addGrant: Function, endGrant: Function }, hands: { set(off: boolean): Promise<unknown> },
 *   undoOf: (roomId: string) => { undo(): Promise<{ ok: boolean, text: string }> } }} parts
 *   out is `hub.outFor(world)`; undoOf gives the undo of one room
 * @returns {{ types: readonly string[], handle: Function }}
 */
export function createPersonService({ out, grants, hands, undoOf }) {
  const note = (conn, title, body, level = 'info') => out.toConn(conn, { type: 'show_text', title, body, level });
  const handlers = {
    async grant(conn, { agentId, right, minutes }) {
      const made = await grants.addGrant(agentId, right, minutes);
      if (!made.ok) note(conn, 'The grant was not made', made.reason ?? GRANT_REASONS.agent, 'trouble');
      else note(conn, 'Grant made', `The agent can ${RIGHT_WORDS[right] ?? right} for ${lasting(minutes)}. Settings shows when it ends.`);
    },
    async grant_end(conn, { grantId }) {
      if (!(await grants.endGrant(grantId))) note(conn, 'The grant was not changed', SAY.noGrant);
    },
    async hands(conn, { off }) {
      await hands.set(off);
    },
    async undo(conn) {
      if (conn.roomId === null || conn.roomId === undefined) return note(conn, 'Nothing was undone', SAY.noRoom, 'trouble');
      const done = await undoOf(conn.roomId).undo();
      return note(conn, done.ok ? 'Undone' : 'Nothing was undone', done.text, done.ok ? 'info' : 'trouble');
    },
  };
  return {
    types: PERSON_TYPES,
    async handle(conn, message) {
      try {
        await handlers[message.type](conn, message);
      } catch {
        note(conn, 'The bridge could not do that', SAY.failed, 'trouble');
      }
    },
  };
}
