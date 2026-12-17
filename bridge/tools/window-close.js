// The `close` tool: an agent closes a window. The guard decides first (a window the person opened needs the grant close_windows).
// The action keeps the whole window as `before`, so "undo that" can bring it back. The tool shape is that of agents/room-tools.js.

/**
 * @param {{ roomId: string, agentId: string, placements: { load: Function, remove: Function }, actions: { record: Function },
 *   guard?: (tool: string, target: string | null, agentId: string) => { ok: boolean, reason?: string } | Promise<{ ok: boolean, reason?: string }> }} parts
 * @returns {object} the tool { name, description, input, askFirst, run }
 */
export function createCloseTool({ roomId, agentId, placements, actions, guard = () => ({ ok: true }) }) {
  return {
    name: 'close',
    description: 'Close a window of the room. windowId comes from room_list. A window the person opened can only be closed with their grant; minimize it instead if you do not have one.',
    input: { windowId: 'text' },
    askFirst: false,
    async run(input = {}) {
      const id = typeof input.windowId === 'string' ? input.windowId.trim() : '';
      const found = (await placements.load(roomId)).find((w) => w.id === id);
      if (!found) return 'There is no such window. Use a window id from room_list.';
      const g = await guard('close', id, agentId);
      if (g?.ok === false) return g.reason || 'The room does not allow that right now.';
      if (!(await placements.remove(roomId, id))) return 'The window was already gone.';
      await actions.record({ roomId, by: { type: 'agent', id: agentId }, tool: 'close', target: id, before: structuredClone(found), after: null });
      return 'The window is closed.';
    },
  };
}
