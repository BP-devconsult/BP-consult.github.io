// room_list (A2-11): every window of the room as it is right now. The answer is built from the live placements on every
// call and kept nowhere, so it is never older than the call itself (well inside the half second the requirement allows).

const TITLES = { chat: 'Chat', shelf: 'Shelf', board: 'Board', rooms: 'Rooms', files: 'Files', settings: 'Settings', item: 'Item' };

/**
 * @param {{ roomId?: string, placements: { load(roomId: string): Promise<object[]> }, items?: { get(id: string): Promise<object | null> },
 *   now?: () => number }} parts roomId is the room of the agent; list(roomId) may name another
 * @returns {{ list(roomId?: string): Promise<Array<{ id: string, title: string, type: string, kind?: string, place: number[], rot: number[],
 *   size: number[], state: string, owner: object, pinned: boolean, private: boolean }>> }}
 */
export function createRoomList({ roomId, placements, items = { get: async () => null }, now = Date.now }) {
  return {
    async list(forRoom = roomId) {
      void now; // no cache is kept, so the clock is not needed; it stays a part so a later change can add one without a new signature
      const windows = await placements.load(forRoom);
      const rows = [];
      for (const w of windows) {
        const row = { id: w.id, title: TITLES[w.what.type] ?? 'Window', type: w.what.type };
        if (w.what.type === 'item' && typeof w.what.id === 'string') {
          const item = await items.get(w.what.id);
          if (item) {
            row.title = item.title;
            row.kind = item.kind;
            if (item.private === true) { row.itemPrivate = true; row.itemMadeBy = item.madeBy ? { ...item.madeBy } : null; }
          }
        }
        rows.push({ ...row, place: [...w.pos], rot: [...w.rot], size: [...w.size], state: w.state, owner: { ...w.owner }, pinned: w.pinned, private: w.private });
      }
      return rows;
    },
  };
}
