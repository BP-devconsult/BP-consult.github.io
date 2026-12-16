// Emulator tests for the room list window in the built room. Build first (npm run build), then:
//   node test/emulator/rooms.mjs [mode ...]      (no mode: all of them)
// The modes carry, switch, list and parts hand the list stand-ins; home, actions, reload and restart use the bridge's rooms service.
// Modes:
//   switch   a room of twenty windows is left for another of twenty within five seconds; go home by voice command
//   carry    a new room from here: the agent's summary, Create room, and what a refusal offers
//   list     the room list opens in front of the person, lists the rooms, asks before a delete, renames, and closes with its content
//   parts    the parts meet: the try-out line, the Rooms button, a name typed for the room list, typed text in a chat window, the Settings window's bridge
//   home     after it connects the room opens the home room; the list shows it first, and it cannot be archived or deleted
//   actions  the room list against the bridge: New room, Rename (and Back while it waits), Duplicate, Archive, and Delete with its question
//   reload   a room comes back as it was after a reload of the page (A1-4), and a switch takes five seconds or less (A1-6)
//   restart  the room reconnects by itself after the bridge is stopped and started again, and its windows are as they were
import { GOOD } from '../../../shared/cases.js';
import { openBrowser, loadRoom, pair, enterVR, controllers, runModes, check, sleep, aim, place, PAGE, startBridge, stopBridge } from './harness.mjs';
import { tempFolder } from './temp.mjs';
import { HOME_NAME, REASONS } from '../../../bridge/rooms/rooms.js';
import { rotOf } from '../../src/windows/pose.js';
import { barFromWindow } from '../../src/windows/frame.js';
import { NAMING_LINE } from '../../src/windows/rooms-list.js';

const AWAY = [-0.6, 0.8, -0.2];
const DATA = tempFolder('room-data-');
const RAD = Math.PI / 180;

/** Opens the room in VR with a real tap on the helper frame's button. */
async function enterRoom({ paired = false } = {}) {
  const opened = await openBrowser();
  const { page } = opened;
  check('the room reports ready', await loadRoom(page));
  if (paired) check('the room is paired, so the bridge names the home room', await pair(page));
  await enterVR(page);
  return { ...opened, ...controllers(page) };
}

/** Waits until the room speaks protocol 2 and has opened the home room the bridge named. Resolves whether that happened in time. */
async function linked(page, timeout = 10000) {
  try {
    await page.waitForFunction(() => { const t = window.room._test; return t.link.protocol === 2 && typeof t.link.homeRoomId === 'string' && t.windows.roomId === t.link.homeRoomId; }, { timeout, polling: 100 });
    return true;
  } catch { return false; }
}

/** Opens the room, pairs with the bridge of this run, waits for the home room, and enters VR. */
async function enterBridgeRoom() {
  const opened = await openBrowser();
  const { page } = opened;
  check('the room reports ready', await loadRoom(page));
  check('the room pairs with the bridge', await pair(page));
  check('the room opens the home room after it connects', await linked(page));
  await enterVR(page);
  return { ...opened, ...controllers(page) };
}

/** The window records of these ids, by id. */
const noted = (page, ids) => page.evaluate((ids) => Object.fromEntries(ids.map((id) => [id, JSON.parse(JSON.stringify(window.room._test.windows.get(id)))])), ids);

/** What differs between the noted records and the room now (an empty list when all is right). */
async function sameAsNoted(page, before) {
  const off = [];
  const near = (a, b, eps) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);
  for (const [id, was] of Object.entries(before)) {
    const now = await page.evaluate((id) => { const t = window.room._test; const p = t.windows.get(id); return p ? { rec: JSON.parse(JSON.stringify(p)), pose: t.frames.pose(id), docked: t.frames.dockIds().includes(id) } : null; }, id);
    if (!now) { off.push([id, 'gone']); continue; }
    const r = now.rec;
    if (r.state !== was.state || r.scroll !== was.scroll || r.what.type !== was.what.type || !near(r.pos, was.pos, 1e-6) || !near(r.rot, was.rot, 1e-6) || !near(r.size, was.size, 1e-6)) off.push([id, 'record', r, was]);
    if (was.state === 'open') {
      const want = barFromWindow(was.pos, was.rot, was.size);
      const dist = now.pose ? Math.hypot(...now.pose.position.map((v, i) => v - want.position[i])) : 99;
      if (!now.pose || dist > 0.01 || Math.abs((now.pose.yaw - want.yaw) / RAD) > 1 || Math.abs((now.pose.pitch - want.pitch) / RAD) > 1) off.push([id, 'frame', dist, now.pose]);
    }
    if (was.state === 'minimized' && !now.docked) off.push([id, 'not in the dock']);
  }
  return off;
}

const rw = (page, fn, ...args) => page.evaluate((fn, args) => window.room._test.roomsWindow[fn](...args), fn, args);
const until = async (test, ms = 1000) => { for (let t = 0; t < ms; t += 50) { if (await test()) return true; await sleep(50); } return false; };

/** A controller press on one button of the room list, once the list is not waiting for anything. */
async function pressButton(page, set, id, action, roomId = null) {
  await until(() => page.evaluate(() => !window.room._test.roomsWindow.view().busy && window.room._test.textTarget.asking === null), 2000);
  await pressShown(page, set, id, action, roomId);
}

/** A controller press on one button of the room list as it is drawn now, without waiting. */
async function pressShown(page, set, id, action, roomId = null) {
  const b = (await rw(page, 'buttons', id)).find((x) => x.action === action && (roomId === null || x.roomId === roomId));
  if (!b) throw new Error('no button ' + action + ' for ' + roomId);
  await place(page, 'left', AWAY);
  await aim(page, 'right', b.point);
  await sleep(300);
  await set('right', 'trigger', 1);
  await sleep(250);
  await set('right', 'trigger', 0);
  await sleep(200);
}

/** The list's rows once it is not waiting. */
const rowsOf = (page) => page.evaluate(() => window.room._test.roomsWindow.view().rows);
const rowNamed = async (page, name) => (await rowsOf(page)).find((r) => r.name === name) || null;
/** Waits until a row of this name shows (and the list is not busy), then gives it. */
async function waitRow(page, name, ms = 2000) {
  let found = null;
  await until(async () => { const busy = await page.evaluate(() => window.room._test.roomsWindow.view().busy); found = busy ? null : await rowNamed(page, name); return found !== null; }, ms);
  return found;
}
/** Types a name for the room once the room waits for it. */
async function typeName(page, title, name) {
  const asked = await until(() => page.evaluate((title) => window.room._test.textTarget.asking === title, title), 1000);
  const taken = asked ? await page.evaluate((name) => window.room._test.textTarget.send(name), name) : false;
  return { asked, taken };
}
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Makes a room on the bridge by an ask and gives its id. */
async function makeRoom(page, name) {
  const made = await page.evaluate((name) => window.room._test.link.ask({ type: 'room_create', name, context: null }), name);
  return { ok: made.ok, id: made.ok ? made.message.result.room.id : null };
}

/** The drag of the mode kept of windows.mjs: the right controller 0.5 m in front of the title, four steps 0.2 m to the right. */
async function dragTitle(page, set, id) {
  const from = await page.evaluate((id) => window.room._test.frames.point(id, 'title'), id);
  const start = [from[0], from[1], from[2] + 0.5];
  await place(page, 'left', AWAY);
  await place(page, 'right', start);
  await sleep(500);
  await set('right', 'trigger', 1);
  await sleep(400);
  for (let i = 1; i <= 4; i++) { await place(page, 'right', [start[0] + (0.2 * i) / 4, start[1], start[2]]); await sleep(160); }
  await sleep(300);
  await set('right', 'trigger', 0);
  await sleep(300);
}

/** Waits until the keeper has nothing waiting. */
const keeperQuiet = (page, ms = 3000) => until(() => page.evaluate(() => window.room._test.keeper.stats().waiting === 0), ms);
const openItem = (page, pos, rot, size) => page.evaluate(([pos, rot, size]) => window.room._test.windows.open({ what: { type: 'item', id: null }, pos, rot, size }).placement.id, [pos, rot, size]);

const modes = {
  async carry() {
    const { browser, page, errors, set } = await enterRoom();
    await page.evaluate(() => {
      const t = window.room._test;
      t.windows.load('rm_home000000', []);
      window.__asked = [];
      let summaries = 0;
      const rooms = [{ id: 'rm_home000000', name: 'Home', home: true, state: 'open', lastUsedAt: new Date().toISOString(), agents: 1, waiting: 0 }];
      t.roomsWindow.standIns({
        ask: (message) => {
          window.__asked.push(JSON.parse(JSON.stringify(message)));
          if (message.type === 'rooms_list') return Promise.resolve({ ok: true, message: { type: 'rooms', rid: 'r9', rooms } });
          if (message.type === 'room_summary') {
            const first = summaries++ === 0;
            const reason = 'The agent of this room is busy. Try again when it is done.';
            return new Promise((resolve) => setTimeout(() => resolve(first
              ? { ok: true, message: { type: 'ok', rid: 'r1', result: { summary: 'We plan the launch.' } } }
              : { ok: false, reason, message: { type: 'refused', rid: 'r1', reason } }), 500));
          }
          return Promise.resolve({ ok: true, message: { type: 'ok', rid: 'r9' } });
        },
        askText: () => Promise.resolve('Launch'),
      });
    });
    const rw = (fn, ...args) => page.evaluate((fn, args) => window.room._test.roomsWindow[fn](...args), fn, args);
    const asked = () => page.evaluate(() => window.__asked);
    const until = async (test, ms = 1000) => { for (let t = 0; t < ms; t += 50) { if (await test()) return true; await sleep(50); } return false; };
    const pressButton = async (id, action) => {
      const b = (await rw('buttons', id)).find((x) => x.action === action);
      if (!b) throw new Error('no button ' + action);
      await aim(page, 'right', b.point);
      await sleep(300);
      await set('right', 'trigger', 1);
      await sleep(250);
      await set('right', 'trigger', 0);
      await sleep(200);
    };
    const id = await rw('open');
    await until(async () => (await rw('buttons', id)).some((b) => b.action === 'carry'));
    await place(page, 'left', AWAY);
    await pressButton(id, 'carry');
    check('while the agent writes the room says so', await until(async () => {
      const texts = await rw('texts', id);
      return texts.includes('New room: Launch') && texts.some((x) => x.startsWith('An agent of this room is writing'));
    }, 400), JSON.stringify(await rw('texts', id)));
    check('the summary is shown with its tick', await until(async () => (await rw('texts', id)).includes('We plan the launch.') && (await rw('buttons', id)).some((b) => b.label === 'Yes'), 2000), JSON.stringify([await rw('texts', id), await rw('buttons', id)]));
    await pressButton(id, 'make');
    check('Create room sends the summary along', await until(async () => (await asked()).some((m) => m.type === 'room_create' && m.context && m.context.summary === 'We plan the launch.'
      && JSON.stringify(m.context.itemIds) === '[]' && m.context.fromRoomId === 'rm_home000000')), JSON.stringify(await asked()));
    await until(async () => (await rw('buttons', id)).some((b) => b.action === 'carry'));
    await pressButton(id, 'carry');
    const refused = await until(async () => {
      const actions = (await rw('buttons', id)).map((b) => b.action);
      return (await rw('texts', id)).some((x) => x.startsWith('The agent of this room is busy')) && ['again', 'plain', 'back'].every((a) => actions.includes(a));
    }, 2000);
    check('a refusal offers the room without context', refused, JSON.stringify([await rw('texts', id), await rw('buttons', id)]));
    await pressButton(id, 'plain');
    check('Without context sends the room with no context', await until(async () => (await asked()).filter((m) => m.type === 'room_create').some((m) => m.context === null)), JSON.stringify(await asked()));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async switch() {
    const { browser, page, errors } = await enterRoom({ paired: true });
    await sleep(1000); // the bridge's own answer to the room's ask for the home room is over (the stand-in below takes its place)
    const homeId = await page.evaluate(() => window.room._test.link.homeRoomId);
    check('the bridge named the home room', typeof homeId === 'string' && homeId.startsWith('rm_'), String(homeId));
    const stateOf = (roomId, name, prefix) => {
      const state = structuredClone(GOOD.find((c) => c.message.type === 'room_state').message);
      state.room.id = roomId;
      state.room.name = name;
      state.placements = Array.from({ length: 20 }, (_, i) => ({
        id: 'pl_' + prefix + String(i + 1).padStart(9, '0'), roomId, what: { type: 'item', id: null },
        pos: [-0.8 + (i % 5) * 0.4, 1.0 + Math.floor(i / 5) * 0.35, -1.8], rot: [0, 0, 0, 1], size: [0.4, 0.3], scroll: 0, textSize: 1,
        state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: '2026-12-16T02:00:00.000Z',
      }));
      return state;
    };
    const home = stateOf(homeId, 'Home', 'h');
    const other = stateOf('rm_aaaaaaaaaa', 'Launch', 'a');
    await page.evaluate((home, other) => {
      const t = window.room._test;
      t.switcher.useAsk((message) => {
        const state = message.roomId === 'rm_aaaaaaaaaa' ? other : message.roomId === home.room.id ? home : null;
        if (!state) return Promise.resolve({ ok: false, reason: 'That room is not here.' });
        const answer = { ...state, rid: 'r9' };
        t.keeper.take(answer);
        return Promise.resolve({ ok: true, message: answer });
      });
      window.__home = home;
      t.keeper.take(home);
    }, home, other);
    const frameIds = () => page.evaluate(() => window.room._test.frames.ids());
    const until = async (test, ms) => { const from = Date.now(); while (Date.now() - from < ms) { if (await test()) return true; await sleep(50); } return false; };
    const ids = (state) => state.placements.map((p) => p.id);
    const sameIds = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
    check('the home room with twenty windows is shown', await until(async () => (await frameIds()).length === 20, 5000), String((await frameIds()).length));

    const started = Date.now();
    const opened = await page.evaluate(() => window.room._test.switcher.open('rm_aaaaaaaaaa'));
    const shown = await until(async () => sameIds(await frameIds(), ids(other)), 5000);
    const took = Date.now() - started;
    const last = await page.evaluate(() => { const e = window.room.chat.entries; return e.length ? e[e.length - 1].text : ''; });
    check('a switch to a room of twenty windows takes five seconds or less', opened === true && shown && took < 5000 && /You are in the room "Launch" now\./.test(last), JSON.stringify([opened, shown, took, last]));

    await page.evaluate(() => window.room._test.switcher.command({ type: 'command', name: 'home', args: {} }));
    check('go home by voice', await until(async () => sameIds(await frameIds(), ids(home)), 5000), JSON.stringify(await frameIds()));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async list() {
    const { browser, page, errors, set } = await enterRoom();
    await page.evaluate(() => {
      const t = window.room._test;
      t.windows.load('rm_home000000', []);
      window.__asked = [];
      const ago = (ms) => new Date(Date.now() - ms).toISOString();
      const rooms = [
        { id: 'rm_home000000', name: 'Home', home: true, state: 'open', lastUsedAt: ago(3600000), agents: 0, waiting: 0 },
        { id: 'rm_aaaaaaaaaa', name: 'Launch', home: false, state: 'open', lastUsedAt: ago(1800000), agents: 3, waiting: 1 },
        { id: 'rm_bbbbbbbbbb', name: 'Notes', home: false, state: 'open', lastUsedAt: ago(7200000), agents: 0, waiting: 0 },
      ];
      t.roomsWindow.standIns({
        ask: (message) => {
          window.__asked.push(JSON.parse(JSON.stringify(message)));
          if (message.type === 'rooms_list') return Promise.resolve({ ok: true, message: { type: 'rooms', rid: 'r9', rooms } });
          return Promise.resolve({ ok: true, message: { type: 'ok', rid: 'r9' } });
        },
        askText: () => Promise.resolve('Launch two'),
      });
    });
    const rw = (fn, ...args) => page.evaluate((fn, args) => window.room._test.roomsWindow[fn](...args), fn, args);
    const asked = () => page.evaluate(() => window.__asked);
    const until = async (test, ms = 1000) => { for (let t = 0; t < ms; t += 50) { if (await test()) return true; await sleep(50); } return false; };
    const pressAt = async (point) => {
      await aim(page, 'right', point);
      await sleep(300);
      await set('right', 'trigger', 1);
      await sleep(250);
      await set('right', 'trigger', 0);
      await sleep(200);
    };
    const pressButton = async (id, action, roomId = null) => {
      const b = (await rw('buttons', id)).find((x) => x.action === action && (roomId === null || x.roomId === roomId));
      if (!b) throw new Error('no button ' + action);
      await pressAt(b.point);
    };

    /** What of a room list is in the scene: its buttons and its two planes, wherever they hang. */
    const listInScene = () => page.evaluate(() => {
      const found = { 'rooms-button': 0, 'rooms-ground': 0, 'rooms-text': 0, total: 0 };
      window.room._test.world.scene.traverse((o) => { if (o.isMesh && o.name in found) { found[o.name]++; found.total++; } });
      return found;
    });

    const id = await rw('open');
    const info = await page.evaluate((id) => {
      const t = window.room._test;
      const p = t.windows.get(id);
      const head = t.world.session != null ? t.world.input.xr.xrOrigin.head : t.world.camera;
      head.updateWorldMatrix(true, false);
      const e = head.matrixWorld.elements;
      return { type: p?.what.type, away: p ? Math.hypot(p.pos[0] - e[12], p.pos[1] - e[13], p.pos[2] - e[14]) : -1 };
    }, id);
    check('the room list opens in front of the person', typeof id === 'string' && info.type === 'rooms' && info.away >= 1.0 && info.away <= 1.4, JSON.stringify([id, info]));
    check('it lists the rooms with when they were used and their agents', await until(async () => {
      const texts = await rw('texts', id);
      return texts.includes('Launch') && texts.includes('Used 30 minutes ago. 3 agents. 1 card waits for you.') && texts.includes('Home (home) (you are here)');
    }), JSON.stringify(await rw('texts', id)));
    const again = await rw('open');
    const count = await page.evaluate(() => window.room._test.windows.list().filter((p) => p.what.type === 'rooms').length);
    check('a second open brings no second window', again === id && count === 1, JSON.stringify([again, count]));

    await place(page, 'left', AWAY);
    await pressButton(id, 'delete', 'rm_aaaaaaaaaa');
    check('Delete asks first', await until(async () => (await rw('texts', id)).includes('Delete this room?')) && !(await asked()).some((m) => m.type === 'room_delete'), JSON.stringify(await rw('texts', id)));
    await pressButton(id, 'keep');
    check('Keep brings the rows back', await until(async () => (await rw('texts', id)).includes('Launch')), JSON.stringify(await rw('texts', id)));
    await pressButton(id, 'delete', 'rm_aaaaaaaaaa');
    await until(async () => (await rw('texts', id)).includes('Delete this room?'));
    await pressButton(id, 'confirm');
    check('Confirm sends the delete and reads the list again', await until(async () => {
      const log = await asked();
      const i = log.findIndex((m) => m.type === 'room_delete');
      return i >= 0 && JSON.stringify(log[i]) === JSON.stringify({ type: 'room_delete', roomId: 'rm_aaaaaaaaaa' }) && log.slice(i + 1).some((m) => m.type === 'rooms_list');
    }), JSON.stringify(await asked()));

    await pressButton(id, 'rename', 'rm_aaaaaaaaaa');
    check('Rename sends the typed name', await until(async () => (await asked()).some((m) => m.type === 'room_rename' && m.roomId === 'rm_aaaaaaaaaa' && m.name === 'Launch two')), JSON.stringify(await asked()));

    const refitsBefore = await rw('refitCount');
    const layoutsAfter = await page.evaluate(async (id) => {
      const w = window.room._test.windows;
      const p = w.get(id);
      for (let i = 1; i <= 5; i++) w.move(id, [p.pos[0] + i * 0.01, p.pos[1], p.pos[2]], p.rot);
      w.minimize(id);
      w.restore(id);
      const moved = window.room._test.roomsWindow.refitCount();
      w.scroll(id, 1);
      return { moved, scrolled: window.room._test.roomsWindow.refitCount() };
    }, id);
    check('moving, minimizing and restoring lay the list out no more, a scroll lays it out once', layoutsAfter.moved === refitsBefore && layoutsAfter.scrolled === refitsBefore + 1, JSON.stringify([refitsBefore, layoutsAfter]));
    await place(page, 'right', AWAY);
    const close = await page.evaluate((id) => window.room._test.frames.point(id, 'close'), id);
    await pressAt(close);
    await sleep(300);
    const left = await page.evaluate(() => window.room._test.windows.list().filter((p) => p.what.type === 'rooms').length);
    await sleep(300);
    const inScene = await listInScene();
    check('Close takes the room list away, and its content with it', left === 0 && (await rw('texts', id)).length === 0 && inScene.total === 0, JSON.stringify([left, await rw('texts', id), inScene]));

    const id2 = await rw('open');
    const opened = await until(async () => (await rw('texts', id2)).includes('Notes'));
    await page.evaluate(() => {
      const t = window.room._test;
      t.switcher.useAsk((message) => {
        window.__asked.push(JSON.parse(JSON.stringify(message)));
        if (message.type !== 'room_open') return Promise.resolve({ ok: false, reason: 'Not here.' });
        const state = { type: 'room_state', rid: 'r9', room: { id: message.roomId, name: 'Notes' }, placements: [] };
        t.keeper.take(state);
        return Promise.resolve({ ok: true, message: state });
      });
    });
    await pressButton(id2, 'open', 'rm_bbbbbbbbbb');
    const switched = await until(() => page.evaluate(() => window.room._test.windows.roomId === 'rm_bbbbbbbbbb'), 2000);
    await sleep(300);
    const afterSwitch = await listInScene();
    check('a room switch from the list leaves nothing of the list in the scene', opened && switched && (await rw('texts', id2)).length === 0 && afterSwitch.total === 0, JSON.stringify([opened, switched, afterSwitch]));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },
  async parts() {
    const { browser, page, errors, set } = await enterRoom();
    const until = async (test, ms = 1000) => { for (let t = 0; t < ms; t += 50) { if (await test()) return true; await sleep(50); } return false; };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    // The panel wraps a long text into several entries; a continuation (`cont`) is joined to the entry before it.
    const entries = () => page.evaluate(() => window.room.chat.entries.reduce((all, e) => { if (e.cont && all.length) all[all.length - 1].text += ' ' + e.text; else all.push({ author: e.author, text: e.text }); return all; }, []));
    const pull = async () => { await sleep(300); await set('right', 'trigger', 1); await sleep(250); await set('right', 'trigger', 0); await sleep(200); };
    const AGENT = 'ag_aaaaaaaaaa';
    const SESSION = 'ss_aaaaaaaaa2';
    const TRYOUT = 'This is the try-out room. Its agents are a scripted stand-in and use none of your plan.';
    const BODY = 'Point at the message box under the chat and pull the trigger, then type and press Enter.';

    const fake = await page.evaluate(() => window.room._test.link.agent);
    check('the room says it is the try-out room', fake === 'fake' && (await entries()).some((e) => e.author === 'Room' && e.text === TRYOUT), JSON.stringify([fake, await entries()]));

    await page.evaluate(() => window.room._test.windows.load('rm_home000000', []));
    await aim(page, 'right', await page.evaluate(() => window.room._test.panel.where('open-rooms')));
    await pull();
    check('the Rooms button on the panel opens the room list', await until(async () => {
      const found = await page.evaluate(() => { const t = window.room._test; const w = t.windows.list().find((p) => p.what.type === 'rooms'); return w ? { id: w.id, framed: t.frames.ids().includes(w.id) } : null; });
      return found !== null && found.framed;
    }), JSON.stringify(await page.evaluate(() => window.room._test.windows.list().map((p) => p.what))));

    // A name the room list asks for is typed on the panel.
    await page.evaluate(() => {
      const t = window.room._test;
      window.__asked = [];
      const ago = (ms) => new Date(Date.now() - ms).toISOString();
      const rooms = [{ id: 'rm_home000000', name: 'Home', home: true, state: 'open', lastUsedAt: ago(3600000), agents: 0, waiting: 0 }];
      t.roomsWindow.standIns({
        ask: (message) => {
          window.__asked.push(JSON.parse(JSON.stringify(message)));
          if (message.type === 'rooms_list') return Promise.resolve({ ok: true, message: { type: 'rooms', rid: 'r9', rooms } });
          return Promise.resolve({ ok: true, message: { type: 'ok', rid: 'r9' } });
        },
        askText: (question) => window.room._test.textTarget.askText(question),
      });
    });
    const rid = await page.evaluate(() => window.room._test.windows.list().find((p) => p.what.type === 'rooms').id);
    await page.evaluate(() => window.room._test.roomsWindow.open());
    await sleep(500);
    const create = (await page.evaluate((id) => window.room._test.roomsWindow.buttons(id), rid)).find((x) => x.action === 'create');
    if (!create) throw new Error('no button create');
    await place(page, 'left', AWAY);
    await aim(page, 'right', create.point);
    await pull();
    const asking = await until(() => page.evaluate(() => window.room._test.textTarget.asking === 'Name the new room'));
    const noticeEntry = (await entries()).at(-1);
    check('a name the room list asks for is waited for on the panel', asking && same(noticeEntry, { author: 'Room', text: 'Name the new room: ' + BODY }), JSON.stringify([asking, noticeEntry]));
    const taken = await page.evaluate(() => window.room._test.textTarget.send('Launch'));
    const sentAsk = await until(() => page.evaluate(() => window.__asked.some((m) => m.type === 'room_create' && m.name === 'Launch' && m.context === null)));
    check('the typed name goes to the room list, not into the chat', taken === true && sentAsk && !(await entries()).some((e) => e.author === 'You' && e.text === 'Launch'), JSON.stringify([taken, await page.evaluate(() => window.__asked), await entries()]));

    // Typed text goes to the chat window that holds the typing.
    const C = await page.evaluate(([room, agent, session]) => {
      const t = window.room._test;
      t.agents.receive({
        type: 'room_state', room: { id: room },
        agents: [{ id: agent, name: 'Ada', permission: 'ask' }],
        sessions: [{ id: session, agentId: agent, roomId: room, state: 'idle', createdAt: '2026-12-16T01:00:00.000Z' }],
      });
      return t.windows.open({ what: { type: 'chat', id: agent }, pos: [0, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id;
    }, ['rm_home000000', AGENT, SESSION]);
    await sleep(500);
    await page.evaluate((id) => window.room._test.agents.chats.select(id), C);
    await page.evaluate(() => window.room._test.textTarget.typing('Fix', true));
    check('what is typed shows in the chat window', await until(async () => (await page.evaluate((id) => window.room._test.agents.system.shown(id), C))?.input === 'Fix|', 300), JSON.stringify(await page.evaluate((id) => window.room._test.agents.system.shown(id), C)));
    await page.evaluate(() => window.room._test.textTarget.send('Fix the test.'));
    const lastSent = await page.evaluate(() => window.room._test.agents.sent.at(-1));
    check('and is sent to its session', same(lastSent, { type: 'chat', sessionId: SESSION, text: 'Fix the test.' }) && !(await entries()).some((e) => e.author === 'You' && e.text === 'Fix the test.'), JSON.stringify([lastSent, await entries()]));

    // Without a chat window the panel sends as today.
    await page.evaluate(() => window.room._test.agents.chats.select(null));
    await page.evaluate(() => window.room._test.textTarget.send('Hello'));
    const last = (await entries()).at(-1);
    check('without a chat window the panel sends as today', last.author === 'Room' && last.text.startsWith('Not connected: You typed: Hello'), JSON.stringify(last));

    // The Settings window is wired to the bridge.
    await page.evaluate(() => {
      const t = window.room._test;
      t.settingsBridge.prefs({ settings: {}, defaultSpots: {}, rules: [{ id: 'ru_aaaaaaaaaa', agentId: 'ag_aaaaaaaaaa', tool: 'Edit', folder: 'C:\\Users\\you\\notes' }], grants: [], handsOff: false });
      t.settings.open();
    });
    await sleep(500);
    await aim(page, 'right', await page.evaluate(() => window.room._test.settings.where('st-agents')));
    await pull();
    const agentsPage = await until(async () => (await page.evaluate(() => window.room._test.settings.look())).agents.signIn === 'The bridge is not connected, so this cannot be shown. Pair on the page outside VR, then press Refresh.', 1000);
    const look = await page.evaluate(() => window.room._test.settings.look());
    check('the Settings window is wired to the bridge', agentsPage && same(look.agents.rules, ['Ada may use Edit in notes without asking.']), JSON.stringify(look.agents));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async home() {
    const { browser, page, errors } = await enterBridgeRoom();
    const info = await page.evaluate(() => { const t = window.room._test; return { home: t.link.homeRoomId, open: t.windows.roomId, rooms: t.windows.list().map((p) => p.roomId) }; });
    check('the home room is the open room and holds only its own windows', typeof info.home === 'string' && info.home.startsWith('rm_') && info.open === info.home && info.rooms.every((r) => r === info.home), JSON.stringify(info));
    const id = await rw(page, 'open');
    let first = null;
    await until(async () => { first = (await rowsOf(page))[0] || null; return first !== null; }, 2000);
    const texts = id ? await rw(page, 'texts', id) : [];
    check('the room list shows the home room first, with Rename and Duplicate only',
      first !== null && first.id === info.home && first.name === HOME_NAME && first.home === true && first.current === true && sameList(first.actions, ['rename', 'duplicate']) && texts.includes(HOME_NAME + ' (home) (you are here)'),
      JSON.stringify([first, texts]));
    const archive = await page.evaluate((roomId) => window.room._test.link.ask({ type: 'room_archive', roomId }), info.home);
    const remove = await page.evaluate((roomId) => window.room._test.link.ask({ type: 'room_delete', roomId }), info.home);
    check('the bridge refuses to archive or delete the home room, in plain words', archive.ok === false && archive.reason === REASONS.homeArchive && remove.ok === false && remove.reason === REASONS.homeDelete, JSON.stringify([archive, remove]));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async actions() {
    const { browser, page, errors, set } = await enterBridgeRoom();
    const id = await rw(page, 'open');
    await until(async () => (await rowsOf(page)).length >= 1, 2000);
    const listed = (roomId) => page.evaluate((roomId) => window.room._test.link.ask({ type: 'rooms_list' }).then((a) => (a.ok ? a.message.rooms.filter((r) => r.id === roomId) : null)), roomId);

    await pressButton(page, set, id, 'create');
    const first = await typeName(page, 'Name the new room', 'Launch actions');
    const made = await waitRow(page, 'Launch actions');
    check('New room asks for a name and the bridge makes the room',
      first.asked && first.taken === true && made !== null && made.home === false && made.current === false && made.archived === false && sameList(made.actions, ['open', 'rename', 'duplicate', 'archive', 'delete']),
      JSON.stringify([first, made]));
    const L = made ? made.id : null;

    await pressButton(page, set, id, 'rename', L);
    let drawn = null;
    const waits = await until(async () => {
      drawn = { texts: await rw(page, 'texts', id), buttons: (await rw(page, 'buttons', id)).map((b) => b.action + ':' + b.label) };
      return sameList(drawn.texts, [NAMING_LINE]) && sameList(drawn.buttons, ['cancelName:Back']);
    }, 2000);
    const asking = await page.evaluate(() => window.room._test.textTarget.asking);
    check('while Rename waits for a name the list says where to type and offers only Back', waits && asking === 'Rename the room', JSON.stringify([drawn, asking]));
    await pressShown(page, set, id, 'cancelName');
    const back = await until(async () => (await rw(page, 'texts', id)).includes('Launch actions'), 2000);
    const ended = await page.evaluate(() => window.room._test.textTarget.asking);
    const kept = await listed(L);
    check('Back ends the wait, the rows come back and the room keeps its name', back && ended === null && Array.isArray(kept) && kept.length === 1 && kept[0].name === 'Launch actions', JSON.stringify([back, ended, kept, await rw(page, 'texts', id)]));

    await pressButton(page, set, id, 'rename', L);
    const second = await typeName(page, 'Rename the room', 'Launch two');
    const renamed = await waitRow(page, 'Launch two');
    check('Rename gives the room the typed name', second.asked && second.taken === true && renamed !== null && renamed.id === L, JSON.stringify([second, renamed]));

    await pressButton(page, set, id, 'duplicate', L);
    const copy = await waitRow(page, 'Launch two (copy)');
    if (copy) await pressButton(page, set, id, 'archive', copy.id);
    let rows = [];
    await until(async () => { rows = await rowsOf(page); const c = rows.find((r) => r.name === 'Launch two (copy)'); return !!c && c.archived; }, 2000);
    const last = rows[rows.length - 1];
    check('Duplicate makes a copy and Archive puts it last', copy !== null && !!last && last.name === 'Launch two (copy)' && last.archived === true && sameList(last.actions, ['open', 'delete']), JSON.stringify(rows));

    await pressButton(page, set, id, 'delete', L);
    let confirm = null;
    await until(async () => { confirm = await page.evaluate(() => window.room._test.roomsWindow.view().confirm); return confirm !== null; }, 1000);
    const before = await listed(L);
    check('Delete asks first and the bridge keeps the room until Confirm', confirm !== null && confirm.roomId === L && confirm.title === 'Delete this room?' && Array.isArray(before) && before.length === 1 && before[0].state === 'open', JSON.stringify([confirm, before]));

    await pressButton(page, set, id, 'confirm', L);
    await until(async () => !(await rowsOf(page)).some((r) => r.id === L), 2000);
    const after = await listed(L);
    check('Confirm puts the room in the trash', !(await rowsOf(page)).some((r) => r.id === L) && Array.isArray(after) && after.every((r) => r.state === 'trashed'), JSON.stringify([await rowsOf(page), after]));
    const problem = await page.evaluate(() => window.room._test.roomsWindow.view().problem);
    check('the list shows no problem', problem === '', JSON.stringify(problem));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async reload() {
    const { browser, page, errors, set } = await enterBridgeRoom();
    const made = await makeRoom(page, 'Launch reload');
    check('the bridge makes the room Launch reload', made.ok === true && typeof made.id === 'string', JSON.stringify(made));
    const R = made.id;
    const timing = await page.evaluate(async (R) => {
      const t = window.room._test;
      const from = performance.now();
      const opened = await t.switcher.open(R);
      return { opened, ms: performance.now() - from, roomId: t.windows.roomId, frames: t.frames.ids() };
    }, R);
    check('a switch to the new room ends in it within five seconds', timing.opened === true && timing.ms < 5000 && timing.roomId === R && timing.frames.length === 0, JSON.stringify(timing));

    const A = await openItem(page, [-0.5, 1.4, -1.2], rotOf(20 * RAD, -10 * RAD), [0.6, 0.4]);
    const B = await openItem(page, [0.5, 1.5, -1.3], [0, 0, 0, 1], [0.8, 0.5]);
    await page.evaluate((B) => window.room._test.windows.resize(B, 1.2), B);
    const C = await openItem(page, [0, 1.2, -1.4], [0, 0, 0, 1], [0.4, 0.3]);
    await page.evaluate((C) => { const w = window.room._test.windows; w.scroll(C, 3); w.minimize(C); }, C);
    await sleep(500);
    const x0 = (await noted(page, [B]))[B].pos[0];
    await dragTitle(page, set, B);
    const x1 = (await noted(page, [B]))[B].pos[0];
    check('a move by hand reaches the record', x1 - x0 > 0.15 && x1 - x0 < 0.25, String(x1 - x0));
    await keeperQuiet(page);
    await sleep(1000);
    const before = await noted(page, [A, B, C]);
    check('the three windows are noted as they were made', before[C].state === 'minimized' && before[C].scroll === 3 && Math.abs(before[B].size[0] - 1.2) < 0.001, JSON.stringify(before));

    check('the room reloads', await loadRoom(page));
    const back = await linked(page);
    const state = await page.evaluate((ids) => ({ hidden: document.getElementById('pair').hidden, frames: ids.filter((id) => window.room._test.frames.ids().includes(id)) }), [A, B, C]);
    check('after a reload the home room opens first', back && state.hidden === true && state.frames.length === 0, JSON.stringify([back, state]));
    const out = await page.evaluate(() => window.room._test.keeper.stats());
    const reopened = await page.evaluate((R) => window.room._test.switcher.open(R), R);
    await sleep(600);
    const off = await sameAsNoted(page, before);
    check('the room comes back as it was', reopened === true && off.length === 0, JSON.stringify(off));
    await sleep(2000);
    const now = await page.evaluate(() => window.room._test.keeper.stats());
    check('nothing that came from the bridge was sent back', now.sent + now.unsent === out.sent + out.unsent, JSON.stringify([out, now]));
    const home = await page.evaluate(async (ids) => { const t = window.room._test; const ok = await t.switcher.home(); return { ok, roomId: t.windows.roomId, home: t.link.homeRoomId, frames: ids.filter((id) => t.frames.ids().includes(id)) }; }, [A, B, C]);
    check('going home leaves the room', home.ok === true && home.roomId === home.home && home.frames.length === 0, JSON.stringify(home));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async restart() {
    const { browser, page, errors } = await enterBridgeRoom();
    const home = await page.evaluate(() => window.room._test.link.homeRoomId);
    const made = await makeRoom(page, 'Launch restart');
    check('the bridge makes the room Launch restart', made.ok === true && typeof made.id === 'string', JSON.stringify(made));
    const S = made.id;
    await page.evaluate((S) => window.room._test.switcher.open(S), S);
    const D = await openItem(page, [-0.4, 1.4, -1.3], rotOf(-15 * RAD, 10 * RAD), [0.6, 0.4]);
    const E = await openItem(page, [0.4, 1.5, -1.3], [0, 0, 0, 1], [0.5, 0.35]);
    await page.evaluate((E) => window.room._test.windows.scroll(E, 2), E);
    await keeperQuiet(page);
    await sleep(1000);
    await page.evaluate((E) => { const w = window.room._test.windows; w.move(E, [0.4, 1.6, -1.3], w.get(E).rot); }, E);
    await keeperQuiet(page);
    await sleep(150);
    const before = await noted(page, [D, E]);
    stopBridge();
    const stoppedAt = Date.now();
    await until(async () => { try { await fetch(PAGE + '/health'); return false; } catch { return true; } }, 3000);
    await sleep(Math.max(0, 3200 - (Date.now() - stoppedAt)));
    await startBridge();
    check('the room connects again by itself with the stored pairing', (await linked(page, 20000))
      && (await page.evaluate((home) => window.room._test.link.homeRoomId === home && document.getElementById('pair').hidden === true, home)), 'home ' + home);
    const reopened = await page.evaluate((S) => window.room._test.switcher.open(S), S);
    await sleep(600);
    const off = await sameAsNoted(page, before);
    check('after the restart the room comes back as it was, with the last move', reopened === true && off.length === 0 && before[E].pos[1] === 1.6, JSON.stringify(off));

    await page.evaluate(async ([D, x, y, z, rot]) => {
      const t = window.room._test;
      t.windows.move(D, [x + 0.05, y, z], rot);
      t.windows.move(D, [x + 0.1, y, z], rot);
      await t.switcher.home();
    }, [D, ...before[D].pos, before[D].rot]);
    const again = await page.evaluate((S) => window.room._test.switcher.open(S), S);
    await sleep(600);
    const want = { [D]: { ...before[D], pos: [before[D].pos[0] + 0.1, before[D].pos[1], before[D].pos[2]] } };
    const offMove = await sameAsNoted(page, want);
    check('a move just before a switch is not lost', again === true && offMove.length === 0, JSON.stringify(offMove));
    const others = errors.filter((e) => !/WebSocket connection to|ERR_CONNECTION_REFUSED|\/ws/.test(e));
    check('no other page errors', others.length === 0, others.slice(0, 5).join(' | '));
    return browser;
  },
};

await runModes('rooms', modes, { config: { speech: { engine: 'none' }, dataDir: DATA } });
