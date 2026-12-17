// The `show` tool (A2-1): an agent puts a file or some text on the room's shelf and, unless hands off is on, opens it as a window.
// The tool shape is that of agents/room-tools.js: { name, description, input, askFirst, run }. Every answer is plain text the agent
// can read, never an error. An agent is never given a full path of the person's PC: the answers name only the last part.
import fsp from 'node:fs/promises';
import { kindOf } from '../items/kinds.js';
import { checkLimits } from '../items/limits.js';
import { preparePicture } from '../items/pictures.js';

const HEAD_BYTES = 4096;
const TEXT_KINDS = new Set(['text', 'markdown', 'code', 'table', 'diff']);
const WHERE = new Set(['default', 'ask']);
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const lastName = (p) => String(p ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '';

/** The reader the bridge uses for real files: stat and read, with an optional cap on the bytes read. */
export function createFsReader(fs = fsp) {
  return {
    async stat(file) {
      const s = await fs.stat(file);
      return { size: s.size, isFile: s.isFile() };
    },
    async read(file, max) {
      if (max === undefined) return new Uint8Array(await fs.readFile(file));
      const handle = await fs.open(file, 'r');
      try {
        const buf = Buffer.alloc(max);
        const { bytesRead } = await handle.read(buf, 0, max, 0);
        return new Uint8Array(buf.subarray(0, bytesRead));
      } finally {
        await handle.close();
      }
    },
  };
}

/**
 * @param {{ agentId: string, sessionId?: string | null,
 *   items: { add: Function },
 *   folders: { check(p: unknown): { ok: boolean, path?: string, reason?: string } } the path rule of this agent (agents/folders.js),
 *   reader: { stat(p: string): Promise<{ size: number, isFile: boolean }>, read(p: string, max?: number): Promise<Uint8Array> },
 *   openWindow?: (o: { item: object, where: string }) => Promise<{ id: string }>,
 *   handsOff?: () => boolean,
 *   beforeOpen?: (o: { agentId: string, itemId: string }) => Promise<{ ok: boolean, reason?: string }> | { ok: boolean, reason?: string } }} parts
 *   beforeOpen is the hook of task 8 (more than five windows in one turn asks first); it defaults to allow
 * @returns {object} the tool { name, description, input, askFirst, run }
 */
export function createShowTool({ agentId, sessionId = null, items, folders, reader, openWindow, handsOff = () => false, beforeOpen = () => ({ ok: true }) }) {
  return {
    name: 'show',
    description: 'Put a file or some text on the shelf of the room and open it in a window for the person. Give path (a file in a folder you may use) or content with a title. kind is optional. where is default or ask. The answer holds the item id.',
    input: { path: 'text?', content: 'text?', title: 'text?', kind: 'text?', where: 'text?', private: 'flag?' },
    askFirst: false,
    async run(input = {}) {
      const path = text(input.path);
      const hasContent = typeof input.content === 'string';
      if (path === '' && !hasContent) return 'Nothing to show. Give a path to a file, or content with a title.';
      if (path !== '' && hasContent) return 'Give either a path or content, not both.';
      const where = WHERE.has(text(input.where)) ? text(input.where) : 'default';

      let bytes;
      let source;
      let kind;
      let title;
      let size;
      let notice = '';
      let language = null;
      if (path !== '') {
        const allowed = folders.check(path);
        if (!allowed.ok) return allowed.reason;
        let st;
        try {
          st = await reader.stat(allowed.path);
        } catch {
          return `The file ${lastName(path)} could not be found. Check the name and try again.`;
        }
        if (!st.isFile) return `${lastName(path)} is a folder. Show a file in it instead.`;
        size = st.size;
        title = text(input.title) || lastName(allowed.path);
        let head;
        try {
          head = await reader.read(allowed.path, HEAD_BYTES);
        } catch {
          return `The file ${lastName(path)} could not be read. Check that it is not open in another program, then try again.`;
        }
        kind = kindOf(allowed.path, head);
        const limit = checkLimits({ kind, bytes: size });
        if (!limit.ok) return limit.notice;
        notice = limit.notice;
        if (limit.action === 'link') {
          bytes = null;
          source = { type: 'link', path: allowed.path };
        } else {
          try {
            bytes = await reader.read(allowed.path);
          } catch {
            return `The file ${lastName(path)} could not be read. Check that it is not open in another program, then try again.`;
          }
          size = bytes.byteLength;
          if (kind === 'image') {
            // A PNG over 4,096 pixels is scaled down here; a picture over 20 MB that cannot be scaled is refused.
            const picture = preparePicture(bytes);
            if (!picture.ok) return picture.notice;
            bytes = picture.bytes;
            size = bytes.byteLength;
            if (picture.notice) notice = picture.notice;
          }
          source = { type: 'copy', path: allowed.path };
        }
        if (kind === 'code') language = lastName(allowed.path).split('.').pop().toLowerCase();
      } else {
        title = text(input.title);
        if (title === '') return 'Content needs a title. Give one in title.';
        bytes = new TextEncoder().encode(input.content);
        size = bytes.byteLength;
        const asked = text(input.kind);
        kind = TEXT_KINDS.has(asked) ? asked : kindOf(title, bytes);
        if (!TEXT_KINDS.has(kind)) kind = 'text'; // content is always text
        const limit = checkLimits({ kind, bytes: size });
        if (!limit.ok) return limit.notice;
        source = { type: 'inline' };
      }

      let item;
      try {
        item = await items.add(kind, title, { type: 'agent', id: agentId }, source, bytes,
          { sessionId, language, private: input.private === true, bytesCount: size });
      } catch {
        return 'The room could not put that on the shelf. Try again, and tell the person if it keeps happening.';
      }
      const said = `${title} is on the shelf. Item id: ${item.id}.${notice ? ` ${notice}` : ''}`;

      if (handsOff()) return `${said} Hands off is on, so no window was opened. The person can open it from the shelf.`;
      const may = await beforeOpen({ agentId, itemId: item.id });
      if (!may.ok) return `${said} No window was opened: ${may.reason ?? 'the person has to say yes first.'}`;
      if (typeof openWindow !== 'function') return said;
      try {
        const placement = await openWindow({ item, where });
        return `${said} It is open in a window. Window id: ${placement.id}.`;
      } catch {
        return `${said} The window could not be opened. The person can open it from the shelf.`;
      }
    },
  };
}
