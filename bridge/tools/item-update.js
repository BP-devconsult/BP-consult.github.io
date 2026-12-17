// The `item_update` tool (A2-17, agent side): an agent changes an item it made. The item gets a new version (the last 10 are kept),
// the room is told, and the window that shows it stays where it is, with its scroll. The guard is asked first, so hands off stops it.
// An item the person made, an item of another agent and a linked file are refused. Answers are plain text, never an error.
import { checkLimits } from '../items/limits.js';
import { preparePicture } from '../items/pictures.js';

const text = (v) => (typeof v === 'string' ? v.trim() : '');
const lastName = (p) => String(p ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '';

/**
 * @param {{ roomId: string, agentId: string, items: { get(id: string): Promise<object | null> },
 *   folders: { check(p: unknown): { ok: boolean, path?: string, reason?: string } },
 *   reader: { stat(p: string): Promise<{ size: number, isFile: boolean }>, read(p: string, max?: number): Promise<Uint8Array> },
 *   updateItem: (itemId: string, bytes: Uint8Array, by: object, roomId: string, title?: string) => Promise<object | null>,
 *   actions?: { record: Function }, guard?: (tool: string, target: string | null, agentId: string) => { ok: boolean, reason?: string } | Promise<{ ok: boolean, reason?: string }> }} parts
 * @returns {object} the tool { name, description, input, askFirst, run }
 */
export function createItemUpdateTool({ roomId, agentId, items, folders, reader, updateItem, actions, guard = () => ({ ok: true }) }) {
  return {
    name: 'item_update',
    description: 'Change an item you made: give itemId and either content (new text) or path (a file in a folder you may use), and a new title if you want one. It becomes a new version of the same item, the last 10 are kept, and its window stays where it is. Use it instead of show when you change something you showed before.',
    input: { itemId: 'text', content: 'text?', path: 'text?', title: 'text?' },
    askFirst: false,
    async run(input = {}) {
      const itemId = text(input.itemId);
      const path = text(input.path);
      const hasContent = typeof input.content === 'string';
      if (!/^it_[a-z0-9]{10}$/.test(itemId)) return 'Name the item to update by its item id from room_list.';
      if (path === '' && !hasContent) return 'Nothing to update with. Give content or a path.';
      if (path !== '' && hasContent) return 'Give either content or a path, not both.';
      const no = await guard('item_update', itemId, agentId);
      if (no?.ok === false) return no.reason || 'The room does not allow that right now.';
      const item = await items.get(itemId);
      if (!item) return 'There is no such item. Use an item id from room_list.';
      if (!(item.madeBy?.type === 'agent' && item.madeBy.id === agentId)) return 'You can only update items you made yourself. Use show to put a new item on the shelf.';
      if (item.source?.type === 'link') return 'That item is a linked file that stays where it is on the PC, so it cannot be updated here.';
      let bytes;
      if (path !== '') {
        const allowed = folders.check(path);
        if (!allowed.ok) return allowed.reason;
        try {
          const st = await reader.stat(allowed.path);
          if (!st.isFile) return `${lastName(path)} is a folder. Use a file in it instead.`;
          const limit = checkLimits({ kind: item.kind, bytes: st.size });
          if (!limit.ok) return limit.notice;
          if (limit.action === 'link') return 'That file is over 200 MB, which is too big to put in an item.';
          bytes = await reader.read(allowed.path);
        } catch {
          return `The file ${lastName(path)} could not be read. Check the name and that it is not open in another program, then try again.`;
        }
      } else {
        bytes = new TextEncoder().encode(input.content);
        const limit = checkLimits({ kind: item.kind, bytes: bytes.byteLength });
        if (!limit.ok) return limit.notice;
      }
      let notice = '';
      if (item.kind === 'image') {
        const picture = preparePicture(bytes);
        if (!picture.ok) return picture.notice;
        bytes = picture.bytes;
        notice = picture.notice;
      }
      const title = text(input.title);
      let changed;
      try {
        changed = await updateItem(itemId, bytes, { type: 'agent', id: agentId }, roomId, title === '' ? undefined : title);
      } catch {
        return 'The room could not update that item. Try again, and tell the person if it keeps happening.';
      }
      if (!changed) return 'There is no such item. Use an item id from room_list.';
      await actions?.record({ roomId, by: { type: 'agent', id: agentId }, tool: 'item_update', target: itemId, before: null, after: { version: changed.current } });
      return `${changed.title} is updated. It is version ${changed.current} of item ${changed.id}, and its window stays where it is.${notice ? ` ${notice}` : ''}`;
    },
  };
}
