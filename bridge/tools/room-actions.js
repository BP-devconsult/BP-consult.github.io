// The tools with which an agent acts in the room (A2-12): place, move, resize, minimize, restore, scroll, point, orb_move and
// space_set. Each one checks its input, asks `guard` (the hook of the ownership and hands-off rules, which allows by default),
// makes the change through the parts handed in, and records one Room action with who, what, before and after.
// Positions follow rule X-2: never within 0.6 m of the head and never behind the person (see comfortable()).
// Answers are plain text, never errors. The tool shape is that of agents/room-tools.js.
import { isPos, isRot, isSize, newId } from '../../shared/ids.js';
import { sizeFor, stepOfFactor } from '../render/text-size.js';

/** The nearest a thing placed by an agent may come to the head, in meters. */
export const MIN_DISTANCE = 0.6;
const DEFAULT_SIZE = [0.8, 0.6];
const DEFAULT_ROT = [0, 0, 0, 1];
const AHEAD = 1.2;
/** The names of the room's spaces (room/src/spaces.js; a room test keeps the two lists the same). */
export const SPACE_NAMES = Object.freeze(['dusk', 'dawn', 'ocean', 'white', 'night']);
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** What `at` of the point tool is: a 'line' number, a 'spot' { x, y }, a 'cell' { row, col } (not drawn yet), or null for anything else. */
function pointTarget(at) {
  const ok = (n, max) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max;
  if (typeof at === 'number') return ok(at, 1e7) ? 'line' : null;
  if (at === null || typeof at !== 'object' || Array.isArray(at)) return null;
  const keys = Object.keys(at).sort().join(',');
  if (keys === 'x,y') return ok(at.x, 1e5) && ok(at.y, 1e7) ? 'spot' : null;
  if (keys === 'col,row') return Number.isInteger(at.row) && Number.isInteger(at.col) && ok(at.row, 1e7) && ok(at.col, 1e5) ? 'cell' : null;
  return null;
}

/**
 * Pushes a place out to where rule X-2 allows it: at least 0.6 m from the head and in front of the person.
 * @param {number[]} pos the wanted place [x, y, z]
 * @param {{ pos: number[], forward: number[] } | null | undefined} head where the head is and the way it faces (x and z count; y is ignored)
 * @returns {{ pos: number[], moved: boolean }} the height is kept; a place already fine is returned as it was
 */
export function comfortable(pos, head) {
  if (!head || !isPos(head.pos) || !Array.isArray(head.forward)) return { pos: [...pos], moved: false };
  const fl = Math.hypot(head.forward[0], head.forward[2]);
  if (!(fl > 1e-9)) return { pos: [...pos], moved: false };
  const f = [head.forward[0] / fl, head.forward[2] / fl];
  const dx = pos[0] - head.pos[0];
  const dz = pos[2] - head.pos[2];
  const dy = pos[1] - head.pos[1];
  const flat = Math.hypot(dx, dz);
  const ahead = dx * f[0] + dz * f[1];
  if (Math.hypot(dx, dy, dz) >= MIN_DISTANCE && ahead >= 0) return { pos: [...pos], moved: false };
  // behind the person (or right on the head): straight ahead of the head at the same height; too close: out along the same line
  const dir = ahead < 0 || flat < 1e-9 ? f : [dx / flat, dz / flat];
  const need = Math.sqrt(Math.max(0, MIN_DISTANCE * MIN_DISTANCE - dy * dy)); // flat distance that makes the full distance 0.6
  const away = Math.max(need + 1e-6, ahead < 0 ? Math.max(flat, MIN_DISTANCE) : flat);
  return { pos: [head.pos[0] + dir[0] * away, pos[1], head.pos[2] + dir[1] * away], moved: true };
}

/**
 * @param {{ roomId: string, agentId: string,
 *   placements: { load(roomId: string): Promise<object[]>, put(p: object): Promise<{ ok: boolean }> },
 *   room: { getSpace(roomId: string): Promise<string> | string, setSpace(roomId: string, space: string): Promise<unknown> | unknown,
 *     getOrb(agentId: string): Promise<number[] | null> | number[] | null, setOrb(agentId: string, pos: number[]): Promise<unknown> | unknown,
 *     point(o: { roomId: string, agentId: string, windowId: string, at: unknown, seconds: number }): Promise<unknown> | unknown },
 *   actions: { record: Function }, layoutOf?: ((item: object, version: number, textSize: number) => Promise<object | null>) | null, items?: { get(id: string): Promise<object | null> } | null, headPose?: () => ({ pos: number[], forward: number[] } | null),
 *   guard?: (tool: string, target: string | null, agentId: string) => { ok: boolean, reason?: string } | Promise<{ ok: boolean, reason?: string }>,
 *   now?: () => number, newPlacementId?: () => string }} parts
 * @returns {object[]} the tools, each { name, description, input, askFirst, run }
 */
export function createRoomActionTools({ roomId, agentId, placements, room, actions, items = null, layoutOf = null, headPose = () => null, guard = () => ({ ok: true }),
  now = Date.now, newPlacementId = () => newId('placement') }) {
  const by = { type: 'agent', id: agentId };
  const record = (tool, target, before, after) => actions.record({ roomId, by, tool, target, before, after });
  const gone = 'There is no such window. Use a window id from room_list.';
  const brief = (w) => ({ pos: [...w.pos], rot: [...w.rot], size: [...w.size], state: w.state, scroll: w.scroll });

  async function allowed(tool, target) {
    const g = await guard(tool, target, agentId);
    return g?.ok === false ? (g.reason || 'The room does not allow that right now.') : null;
  }

  /** Finds the window, asks the guard, and changes it with `change`; records the action. */
  async function changeWindow(tool, windowId, change, say) {
    const id = text(windowId);
    if (!(await placements.load(roomId)).some((w) => w.id === id)) return gone;
    const no = await allowed(tool, id);
    if (no) return no;
    // The guard may have waited for a card: the window is read again after it, so that a move by the person in the meantime is not overwritten.
    const found = (await placements.load(roomId)).find((w) => w.id === id);
    if (!found) return gone;
    const before = brief(found);
    const next = change(structuredClone(found));
    if (typeof next === 'string') return next; // a refusal in words
    const put = await placements.put(next.placement);
    if (!put.ok) return 'The room could not change that window. Try again.';
    await record(tool, id, before, brief(next.placement));
    return say(next);
  }

  const nudge = (pos) => {
    const out = comfortable(pos, headPose());
    return { pos: out.pos, moved: out.moved };
  };
  const nearNote = (moved) => (moved ? ' It was kept in front of the person and at least 0.6 m away.' : '');

  /**
   * The scroll of a window for a source line. The room counts scroll in lines of one and a half text heights, which are not the lines of
   * the page (a wrapped paragraph or a heading is taller), while `point` uses the measured line tops. So a line goes through the measured
   * tops of the drawn page when there are some; else the number is kept as it was given.
   */
  async function scrollOfLine(window, line) {
    try {
      if (!layoutOf || !items || window.what?.type !== 'item') return line;
      const item = await items.get(window.what.id);
      if (!item) return line;
      const fontPx = sizeFor(stepOfFactor(window.textSize));
      const layout = await layoutOf(item, item.current, fontPx);
      const tops = layout?.kind === 'lines' && Array.isArray(layout.lineTops) ? layout.lineTops : [];
      if (tops.length === 0 || !tops.every(Number.isFinite)) return line;
      return tops[Math.min(tops.length, Math.max(1, Math.floor(line))) - 1] / (fontPx * 1.5);
    } catch { return line; }
  }

  const place = {
    name: 'place',
    description: 'Open an item of the shelf in a new window. itemId is required; pos [x, y, z], rot and size [width, height] in meters are optional. Without pos the window opens in front of the person.',
    input: { itemId: 'text', pos: 'list?', rot: 'list?', size: 'list?' },
    askFirst: false,
    async run(input = {}) {
      const itemId = text(input.itemId);
      if (!/^it_[a-z0-9]{10}$/.test(itemId)) return 'Name the item to open by its item id from the shelf.';
      if (input.size !== undefined && !isSize(input.size)) return 'The size needs two numbers above zero: width and height in meters.';
      if (input.rot !== undefined && !isRot(input.rot)) return 'The turn needs four numbers that make a turn.';
      if (input.pos !== undefined && !isPos(input.pos)) return 'The place needs three numbers: x, y and z in meters.';
      // The window takes the privacy of its item; an item that is not on the shelf gets no window (no ghost window).
      const no = await allowed('place', itemId);
      if (no) return no;
      const item = items ? await items.get(itemId) : null;
      if (items && !item) return 'That item is not on the shelf. Use an item id from room_list.';
      const head = headPose();
      const wanted = input.pos ?? (head ? [head.pos[0] + (head.forward[0] / (Math.hypot(head.forward[0], head.forward[2]) || 1)) * AHEAD, head.pos[1],
        head.pos[2] + (head.forward[2] / (Math.hypot(head.forward[0], head.forward[2]) || 1)) * AHEAD] : [0, 1.5, -AHEAD]);
      const at = nudge(wanted);
      const placement = { id: newPlacementId(), roomId, what: { type: 'item', id: itemId }, pos: at.pos, rot: input.rot ? [...input.rot] : [...DEFAULT_ROT],
        size: input.size ? [...input.size] : [...DEFAULT_SIZE], scroll: 0, textSize: 1, state: 'open', pinned: false, private: item?.private === true,
        owner: { ...by }, openedAt: new Date(now()).toISOString() };
      const put = await placements.put(placement);
      if (!put.ok) return 'The room could not open another window. Close one you do not need, then try again.';
      await record('place', placement.id, null, brief(placement));
      return `The window is open. Window id: ${placement.id}.${nearNote(at.moved)}`;
    },
  };

  const move = {
    name: 'move',
    description: 'Move a window to pos [x, y, z] in meters, and turn it with rot if you give one. windowId comes from room_list.',
    input: { windowId: 'text', pos: 'list', rot: 'list?' },
    askFirst: false,
    async run(input = {}) {
      if (!isPos(input.pos)) return 'The place needs three numbers: x, y and z in meters.';
      if (input.rot !== undefined && !isRot(input.rot)) return 'The turn needs four numbers that make a turn.';
      return changeWindow('move', input.windowId, (w) => {
        const at = nudge(input.pos);
        w.pos = at.pos;
        if (input.rot) w.rot = [...input.rot];
        return { placement: w, moved: at.moved };
      }, (n) => `The window moved.${nearNote(n.moved)}`);
    },
  };

  const resize = {
    name: 'resize',
    description: 'Change the size of a window to size [width, height] in meters.',
    input: { windowId: 'text', size: 'list' },
    askFirst: false,
    async run(input = {}) {
      if (!isSize(input.size)) return 'The size needs two numbers above zero: width and height in meters.';
      return changeWindow('resize', input.windowId, (w) => { w.size = [...input.size]; return { placement: w }; }, () => 'The window has its new size.');
    },
  };

  const minimize = {
    name: 'minimize',
    description: 'Minimize a window to the dock. The person can bring it back.',
    input: { windowId: 'text' },
    askFirst: false,
    run: (input = {}) => changeWindow('minimize', input.windowId, (w) => { w.state = 'minimized'; return { placement: w }; }, () => 'The window is minimized.'),
  };

  const restore = {
    name: 'restore',
    description: 'Bring a minimized window back.',
    input: { windowId: 'text' },
    askFirst: false,
    run: (input = {}) => changeWindow('restore', input.windowId, (w) => { w.state = 'open'; return { placement: w }; }, () => 'The window is back.'),
  };

  const scroll = {
    name: 'scroll',
    description: 'Scroll a window to a line number (1 is the first line, 0 is the top, the same lines that point uses), or to "top" or "end".',
    input: { windowId: 'text', to: 'number or text' },
    askFirst: false,
    async run(input = {}) {
      const to = input.to;
      const line = to === 'top' ? 0 : to === 'end' ? -1 : to;
      if (typeof line !== 'number' || !Number.isFinite(line) || line < -1) return 'Say where to scroll: a line number, "top" or "end".';
      const found = line >= 1 ? (await placements.load(roomId)).find((w) => w.id === text(input.windowId)) : null;
      const value = found ? await scrollOfLine(found, line) : line;
      return changeWindow('scroll', input.windowId, (w) => { w.scroll = value; return { placement: w }; }, () => 'The window is scrolled.');
    },
  };

  const point = {
    name: 'point',
    description: 'Point at a spot in a window for a few seconds: at is a line number, or a spot { x, y } in picture pixels (the page is 1,024 wide). seconds is 1 to 30. Pointing at a table cell is not possible yet.',
    input: { windowId: 'text', at: 'any', seconds: 'number?' },
    askFirst: false,
    async run(input = {}) {
      const id = text(input.windowId);
      const found = (await placements.load(roomId)).find((w) => w.id === id);
      if (!found) return gone;
      if (input.at === undefined || input.at === null) return 'Say what to point at: a line number or a spot { x, y }.';
      const what = pointTarget(input.at);
      if (what === 'cell') return 'Pointing at a table cell is not possible yet. Point at a line number, or at a spot { x, y }.';
      if (what === null) return 'Say what to point at: a line number (1 or more), or a spot { x, y } with two numbers.';
      const seconds = Math.min(30, Math.max(1, Number.isFinite(input.seconds) ? input.seconds : 3));
      const no = await allowed('point', id);
      if (no) return no;
      await room.point({ roomId, agentId, windowId: id, at: input.at, seconds });
      await record('point', id, null, { at: input.at, seconds });
      return 'You are pointing at it.';
    },
  };

  const orb_move = {
    name: 'orb_move',
    description: 'Move your own orb to pos [x, y, z] in meters.',
    input: { pos: 'list' },
    askFirst: false,
    async run(input = {}) {
      if (!isPos(input.pos)) return 'The place needs three numbers: x, y and z in meters.';
      const no = await allowed('orb_move', agentId);
      if (no) return no;
      const before = (await room.getOrb(agentId)) ?? null;
      const at = nudge(input.pos);
      await room.setOrb(agentId, at.pos);
      await record('orb_move', agentId, { pos: before }, { pos: at.pos });
      return `Your orb moved.${nearNote(at.moved)}`;
    },
  };

  const space_set = {
    name: 'space_set',
    description: 'Change the space around the person: dusk, dawn, ocean, white or night.',
    input: { space: 'text' },
    askFirst: false,
    async run(input = {}) {
      const space = text(input.space);
      if (space === '') return 'Name the space to change to.';
      const name = SPACE_NAMES.find((n) => n === space.toLowerCase());
      if (!name) return `There is no space called ${space.slice(0, 40)}. Choose one of ${SPACE_NAMES.slice(0, -1).join(', ')} or ${SPACE_NAMES.at(-1)}.`;
      const no = await allowed('space_set', 'space');
      if (no) return no;
      const before = await room.getSpace(roomId);
      await room.setSpace(roomId, name);
      await record('space_set', 'space', { space: before }, { space: name });
      return `The space is now ${name}.`;
    },
  };

  return [place, move, resize, minimize, restore, scroll, point, orb_move, space_set];
}
