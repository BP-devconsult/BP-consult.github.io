// The two room tools an agent may call: room_new and room_open. Both ask the person first. It imports nothing.
// The parts handed in come from the rooms service and the hub (Task 110): see createRoomTools.

const text = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * The room tools of the agent that lives in one room.
 * @param {{ roomId: string,
 *   rooms: { list(): Promise<Array<{ id: string, name: string }>>, create(o: { name: string, context: null | { fromRoomId: string, summary: string, itemIds: string[] } }): Promise<{ id: string, name: string }> },
 *   openRoom(roomId: string): Promise<void> }} parts
 * @returns {Array<object>} a new list of two tools, each { name, description, input, askFirst, card, run }
 */
export function createRoomTools({ roomId, rooms, openRoom }) {
  const find = async (input) => {
    const list = await rooms.list();
    const id = text(input.roomId);
    const name = text(input.name).toLowerCase();
    const room = id ? list.find((r) => r.id === id) : name ? list.find((r) => r.name.trim().toLowerCase() === name) : undefined;
    return { list, room };
  };
  const room_new = {
    name: 'room_new',
    description: 'Start a new room for the person. To carry this room along, set withContext to true and write a short summary of this room in summary. The person is asked first. The new room does not open by itself.',
    input: { name: 'text', withContext: 'flag', summary: 'text?' },
    askFirst: true,
    async card(input) {
      const name = text(input.name);
      const summary = text(input.summary);
      if (!name) return 'A new room needs a name. Ask the person for one.';
      if (!input.withContext) return { summary: `Start a new room named ${name}.`, detail: '' };
      if (!summary) return 'A room with context needs a short summary of this room. Write one in summary, then try again.';
      return { summary: `Start a new room named ${name}, with a summary of this room.`, detail: summary };
    },
    async run(input) {
      const name = text(input.name);
      const context = input.withContext ? { fromRoomId: roomId, summary: text(input.summary), itemIds: [] } : null;
      const created = await rooms.create({ name, context });
      return `The room ${created.name} is ready. Its id is ${created.id}.`;
    },
  };
  const room_open = {
    name: 'room_open',
    description: 'Take the person to another room, named by roomId or by name. The person is asked first.',
    input: { roomId: 'text?', name: 'text?' },
    askFirst: true,
    async card(input) {
      if (!text(input.roomId) && !text(input.name)) return 'Name the room by roomId or by name.';
      const { list, room } = await find(input);
      if (!room) return list.length === 0 ? 'There is no such room, and there are no other rooms.' : `There is no such room. The rooms are: ${list.map((r) => r.name).join(', ')}.`;
      return { summary: `Go to the room ${room.name}.`, detail: '' };
    },
    async run(input) {
      const { room } = await find(input);
      if (!room) throw new Error('That room is gone. Ask the person which room to open.');
      await openRoom(room.id);
      return `The person is going to the room ${room.name}.`;
    },
  };
  return [room_new, room_open];
}
