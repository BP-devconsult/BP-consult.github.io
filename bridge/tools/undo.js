// Undo (A2-15): "undo that" reverses the newest action of an agent that is not undone yet, going back at most 50 actions,
// newest first. An action is marked undone by a newer line with the same id (through the action log). Actions that changed
// nothing that can be put back (a point, an orb that had no place before, a window that is gone) are no-ops: they are marked
// undone and passed over. Undo changes windows, the orb and the space only; it never touches a file. It is the person's
// tool, so it is not offered to agents (see tools/index.js).

/** How many of the newest actions can be undone. */
export const UNDO_LIMIT = 50;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const WINDOW_FIELDS = ['pos', 'rot', 'size', 'state', 'scroll'];
const WORDS = Object.freeze({
  place: 'The window an agent opened is closed again.', close: 'The window an agent closed is back.',
  move: 'The window is back where it was.', resize: 'The window has its old size again.', minimize: 'The window is open again.',
  restore: 'The window is minimized again.', scroll: 'The window is scrolled back.', orb_move: 'The orb is back where it was.',
  space_set: 'The space is back as it was.',
});

/**
 * @param {{ roomId: string, actions: { list: Function, markUndone: Function },
 *   placements: { load: Function, put: Function, remove: Function },
 *   room: { setSpace: Function, setOrb: Function },
 *   announce?: (change: { placement: object } | { placementId: string }) => void }} parts
 *   announce is told of each window that undo changed or removed, so the bridge can pass it on to the room
 * @returns {{ undo(o?: { agentId?: string }): Promise<{ ok: boolean, action?: object, skipped?: number, text: string, reason?: string }> }}
 */
export function createUndo({ roomId, actions, placements, room, announce = () => {} }) {
  /** Reverses one action. Answers false when there is nothing to put back (a no-op), `{ kept: true }` when part of it was left to the person. */
  async function reverse(a) {
    switch (a.tool) {
      case 'place': {
        const gone = await placements.remove(roomId, a.target);
        if (gone) announce({ placementId: a.target });
        return gone;
      }
      case 'close': {
        if (a.before === null || typeof a.before !== 'object' || typeof a.before.id !== 'string') return false;
        const put = await placements.put(a.before);
        if (put.ok) announce({ placement: put.placement });
        return put.ok;
      }
      case 'move': case 'resize': case 'minimize': case 'restore': case 'scroll': {
        if (a.before === null || typeof a.before !== 'object') return false;
        const found = (await placements.load(roomId)).find((w) => w.id === a.target);
        if (!found) return false;
        // Put back only what this action changed, and only while it still is what the action set: a field the person has moved since stays theirs.
        let restored = 0;
        let kept = 0;
        for (const field of WINDOW_FIELDS) {
          if (a.before[field] === undefined) continue;
          if (a.after && same(a.before[field], a.after[field])) continue; // the action did not change this field
          if (a.after && !same(found[field], a.after[field])) { kept += 1; continue; }
          found[field] = structuredClone(a.before[field]);
          restored += 1;
        }
        if (restored === 0 && kept === 0) return false;
        if (restored > 0) {
          const put = await placements.put(found);
          if (!put.ok) return false;
          announce({ placement: put.placement });
        }
        return kept > 0 ? { kept: true, restored } : true;
      }
      case 'orb_move':
        if (!Array.isArray(a.before?.pos)) return false;
        await room.setOrb(a.by.id, a.before.pos);
        return true;
      case 'space_set':
        if (typeof a.before?.space !== 'string') return false;
        await room.setSpace(roomId, a.before.space);
        return true;
      default:
        return false; // point, and any tool this does not know
    }
  }

  let chain = Promise.resolve();
  const inTurn = (task) => {
    const run = chain.then(task);
    chain = run.catch(() => {});
    return run;
  };

  return {
    undo: ({ agentId } = {}) => inTurn(async () => {
      const mine = (await actions.list(roomId)).filter((a) => a.by.type === 'agent' && (agentId === undefined || a.by.id === agentId));
      let skipped = 0;
      for (const a of mine.slice(-UNDO_LIMIT).reverse()) {
        if (a.undone) continue;
        const done = await reverse(a);
        await actions.markUndone(roomId, a);
        if (done) {
          const words = WORDS[a.tool] ?? 'The last action is undone.';
          const kept = typeof done === 'object' ? (done.restored > 0 ? ' Where you had moved it yourself since, your own move was kept.' : 'That window was changed by you since, so your own move was kept.') : '';
          return { ok: true, action: a, skipped, text: typeof done === 'object' && done.restored === 0 ? kept : words + kept };
        }
        skipped += 1;
      }
      return { ok: false, skipped, text: 'There is nothing to undo.', reason: 'There is nothing to undo.' };
    }),
  };
}
