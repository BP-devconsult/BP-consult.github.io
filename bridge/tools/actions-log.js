// The room's action log (contract record 13): rooms/<id>/actions.jsonl, one line for each change an agent makes to the room.
// Lines are only added. Undo (a later task) writes a newer line with the same id and `undone: true`; newestById picks it up.
import path from 'node:path';
import { appendJsonl, readJsonl, newestById } from '../store/jsonl-file.js';
import { newId, nowTime } from '../../shared/ids.js';

/** The name of a room's action file. */
export const ACTIONS_FILE = 'actions.jsonl';

/**
 * @param {{ roomDir: (roomId: string) => string, now?: () => number, newActionId?: () => string, io?: object }} options roomDir is `rooms.roomDir`
 * @returns {{ record(a: { roomId: string, by: { type: string, id: string | null }, tool: string, target: string | null, before: unknown, after: unknown }): Promise<object>,
 *   list(roomId: string): Promise<object[]> }}
 */
export function createActionsLog({ roomDir, now = Date.now, newActionId = () => newId('action'), io }) {
  const fileOf = (roomId) => path.join(roomDir(roomId), ACTIONS_FILE);
  return {
    /** Adds one line and answers with it. */
    async record({ roomId, by, tool, target, before, after }) {
      const entry = { id: newActionId(), t: nowTime(new Date(now())), roomId, by: { type: by.type, id: by.id ?? null }, tool,
        target: target ?? null, before: before ?? null, after: after ?? null, undone: false };
      await appendJsonl(fileOf(roomId), entry, io ? { io } : {});
      return entry;
    },
    /** Marks an action undone by adding a newer line with the same id. Nothing already written is changed. */
    async markUndone(roomId, entry) {
      const line = { ...entry, undone: true };
      await appendJsonl(fileOf(roomId), line, io ? { io } : {});
      return line;
    },
    /** Every action of the room, oldest first, one entry for each id. */
    async list(roomId) {
      return newestById((await readJsonl(fileOf(roomId), io ? { io } : {})).entries);
    },
  };
}
