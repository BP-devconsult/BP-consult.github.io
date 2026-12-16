// Emulator tests for the windows' angling in the built room. Build first (npm run build), then:
//   node test/emulator/windows.mjs [mode ...]      (no mode: all of them)
// Modes:
//   tilt     the grab bar tilts with the controller, the panel copies it; the place is kept in the browser and is the same
//            after a reload, also in VR, where nothing is moved
//   faceme   the chat's Face me button turns and tilts the window to the head over 0.4 s, the bar stays; never edge-on;
//            a hand that holds the bar wins
//   floor    a bar or the orb that is pulled down stops 0.15 m above the floor, the panel stays above its bar, and the place is kept
//   bring    the Settings window's Bring the chat here button brings a far window 1.2 m in front of the person
//   frames   every window of the model has a title bar that moves, turns and tilts it, with Face me and Close
//   rescue   a kept place behind the person or too close is brought in front at the start of a session, once, with a notice;
//            a kept place in reach stays; a kept place that is broken is no place
//   resize   one grip on a window's corner scales it between 0.3 m and 2.4 m wide, its shape and its upper left corner kept
//   dock     Minimize puts a window in the dock in front of the person; its tile brings it back where it was
//   twenty   twenty picture windows with their frames stay within 160 draw calls more; the page for check S13 connects to no bridge
//   kept     a room_state from the bridge puts every window back where it was; a move by hand goes out once, at the release
//   kept20   twenty windows in a room of the bridge: all sent at most ten a second, all back within a centimeter and a degree after a reload
import { openBrowser, loadRoom, pair, enterVR, controllers, runModes, check, sleep, aim, place, chatText } from './harness.mjs';
import { FLOOR_CLEARANCE_M, TILT_LIMIT, anglesOf, faceMeAngles, rotOf } from '../../src/windows/pose.js';
import { barRise, barFromWindow } from '../../src/windows/frame.js';
import { GOOD } from '../../../shared/cases.js';
import { dockPlace } from '../../src/windows/dock.js';

const deg = (rad) => (rad * 180) / Math.PI;
const AWAY = [-0.6, 0.8, -0.2];
const HEAD_START = [0, 1.6, 0.03];
const MOVED = 'Room: Chat moved: The chat was behind you or too close, so it moved in front of you.';

/** Opens the room; with `vr` also enters VR with a real tap on the helper frame's button. */
async function enterRoom({ vr = true } = {}) {
  const opened = await openBrowser();
  const { page } = opened;
  check('the room reports ready', await loadRoom(page));
  if (vr) await enterVR(page);
  return { ...opened, ...controllers(page), ...helpers(page) };
}

/** What a test reads from, and does to, the page. */
function helpers(page) {
  const pose = () => page.evaluate(() => window.room._test.handle.pose());
  const geometry = () => page.evaluate(() => {
    const t = window.room._test;
    const head = t.world.session != null ? t.world.input.xr.xrOrigin.head : t.world.camera;
    head.updateWorldMatrix(true, false);
    const e = head.matrixWorld.elements;
    const q = t.panel.panel.quaternion;
    return {
      head: [e[12], e[13], e[14]], forward: [-e[8], -e[9], -e[10]],
      bar: t.handle.bar.position.toArray(), middle: t.panel.panel.position.toArray(),
      barTurn: t.handle.bar.quaternion.toArray(), panelTurn: q.toArray(),
      // Which way the window's face looks: its +Z, turned.
      face: [2 * (q.x * q.z + q.w * q.y), 2 * (q.y * q.z - q.w * q.x), 1 - 2 * (q.x * q.x + q.y * q.y)],
      state: t.handle.state(), moving: t.handle.moving,
    };
  });
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('claudeRoomWindows')));
  const setHead = (at) => page.evaluate((at) => window.__dev.position.set(at[0], at[1], at[2]), at);
  return { pose, geometry, kept, setHead };
}

const angleBetween = (a, b) => {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return deg(Math.acos(Math.max(-1, Math.min(1, dot / (Math.hypot(...a) * Math.hypot(...b))))));
};
const levelAngle = (a, b) => {
  const x = Math.atan2(a[0], a[2]) - Math.atan2(b[0], b[2]);
  return Math.abs(deg(Math.atan2(Math.sin(x), Math.cos(x))));
};
const round4 = (n) => Math.round(n * 1e4) / 1e4;
const sub = (a, b) => a.map((v, i) => v - b[i]);
const sayings = (text) => text.split(MOVED).length - 1;

const modes = {
  async twenty() {
    const { browser, page, errors } = await enterRoom({ vr: false });
    await page.evaluate(() => {
      const t = window.room._test;
      t.windows.load('rm_aaaaaaaaaa', []);
      t.frames.sync();
    });
    await sleep(500);
    const calls = () => page.evaluate(() => window.room._test.world.renderer.info.render.calls);
    const base = await calls();
    await page.evaluate(() => window.room._test.startS13());
    await sleep(1000);
    const twenty = await calls();
    const info = await page.evaluate(() => ({ ids: window.room._test.frames.ids().length, room: window.room._test.windows.roomId }));
    check('twenty windows have their frames', info.ids === 20 && info.room === 'rm_s130000000', JSON.stringify(info));
    check('twenty windows add at most 160 draw calls', twenty - base <= 160, `before ${base}, with twenty windows ${twenty}, so ${twenty - base} more`);
    // Every `ready` a socket of the page gets is counted, from the page's first line on.
    await page.evaluateOnNewDocument(() => {
      const Socket = window.WebSocket;
      window.__readies = 0;
      window.WebSocket = class extends Socket {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', (event) => { try { if (JSON.parse(event.data).type === 'ready') window.__readies++; } catch { /* sound or no JSON */ } });
        }
      };
    });
    check('the S13 page opens the test room and stays off the bridge', await loadRoom(page, '?s13=1'));
    await sleep(2000);
    const s13 = await page.evaluate(() => {
      const t = window.room._test;
      const ids = t.frames.ids();
      const pictures = ids.filter((id) => { const body = t.frames.body(id); let found = false; body?.object3D.traverse((o) => { if (o.isMesh && o.name === 's13-picture') found = true; }); return found; }).length;
      return { room: t.windows.roomId, ids: ids.length, pictures, protocol: t.link.protocol, home: t.link.homeRoomId, readies: window.__readies, meter: t.meter != null };
    });
    check('the S13 page has twenty windows, no bridge and the meter', s13.room === 'rm_s130000000' && s13.ids === 20 && s13.protocol === 0 && s13.home === null && s13.readies === 0 && s13.meter, JSON.stringify(s13));
    check('each of the twenty windows of the S13 page shows its picture', s13.pictures === 20, JSON.stringify(s13));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async tilt() {
    const { browser, page, errors, set, pose, geometry, kept } = await enterRoom();
    const [x, y, z] = [0, 1.11, -0.5];
    await place(page, 'left', AWAY);
    await place(page, 'right', [x, y, z]);
    await sleep(500);
    await set('right', 'trigger', 1);
    await sleep(400);
    for (const up of [10, 20, 30]) { await place(page, 'right', [x, y, z], { up }); await sleep(160); }
    await sleep(500);
    const held = await pose();
    const g = await geometry();
    check('tilted up 30 degrees, the pose says a tilt of 30 degrees', Math.abs(deg(held.pitch) - 30) <= 1, deg(held.pitch).toFixed(2));
    check('the bar rose above 1.5 m', held.position[1] > 1.5, held.position[1].toFixed(3));
    check('the panel has the bar\'s turn', g.barTurn.every((v, i) => Math.abs(v - g.panelTurn[i]) < 1e-4), JSON.stringify([g.barTurn, g.panelTurn]));
    await sleep(300);
    await set('right', 'trigger', 0);
    await sleep(500);
    await place(page, 'right', AWAY);
    await sleep(400);
    const left = await pose();
    const stored = await kept();
    const round = (p) => ({ position: p.position.map(round4), yaw: round4(p.yaw), pitch: round4(p.pitch) });
    check('the browser keeps the pose, in its shape', JSON.stringify(stored) === JSON.stringify({ v: 1, windows: { main: round(left) } }), JSON.stringify(stored) + ' for ' + JSON.stringify(round(left)));

    // After a reload on the flat page the window is where it was left.
    check('the room reloads', await loadRoom(page));
    await sleep(500);
    const flat = await pose();
    const gf = await geometry();
    check('on the flat page the tilt and the turn are the kept ones', Math.abs(deg(flat.pitch - left.pitch)) <= 1 && Math.abs(deg(flat.yaw - left.yaw)) <= 1, JSON.stringify([flat, left]));
    check('and the place within 1 cm', Math.hypot(...sub(flat.position, left.position)) <= 0.01, JSON.stringify([flat.position, left.position]));
    const hang = Math.hypot(...sub(gf.middle, gf.bar));
    check('the panel hangs 0.34 m from its bar', Math.abs(hang - 0.34) <= 0.005, hang.toFixed(4));
    await enterVR(page);
    await sleep(1000);
    const inVr = await pose();
    check('in VR one second later the pose is still the same', Math.abs(deg(inVr.pitch - flat.pitch)) <= 0.5 && Math.abs(deg(inVr.yaw - flat.yaw)) <= 0.5 && Math.hypot(...sub(inVr.position, flat.position)) <= 0.005, JSON.stringify([inVr, flat]));
    check('and the chat says nothing about moving', !/Chat moved/.test(await chatText(page)), await chatText(page));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async floor() {
    const { browser, page, errors, set, pose, geometry, kept, setHead } = await enterRoom();
    const RIGHT = [0, 1.11, -0.5];
    const DOWN = [0, -0.89, -0.5];
    const lower = async (from, to) => {
      for (let i = 1; i <= 5; i++) { await place(page, 'right', from.map((v, k) => v + ((to[k] - v) * i) / 5)); await sleep(160); }
    };
    await place(page, 'left', AWAY);
    await place(page, 'right', RIGHT);
    await sleep(500);
    await set('right', 'trigger', 1);
    await sleep(400);
    await lower(RIGHT, DOWN);
    await sleep(500);
    const low = await pose();
    const g = await geometry();
    check('the bar is held', g.state === 'held', g.state);
    check('pulled 2 m down, the bar stops 0.15 m above the floor', Math.abs(low.position[1] - FLOOR_CLEARANCE_M) <= 0.005, low.position[1].toFixed(4));
    // Held at the limit with the controller still: the bar must not shake or turn.
    const held = [];
    for (let i = 0; i < 30; i++) { held.push(await pose()); await sleep(33); }
    const spread = (values) => Math.max(...values) - Math.min(...values);
    const heights = held.map((p) => p.position[1]);
    const spreadMm = spread(heights) * 1000;
    check('held at the limit, the bar stays within 1 mm for 30 reads', spread(heights) <= 0.001, spreadMm.toFixed(2) + ' mm');
    const yawDeg = deg(spread(held.map((p) => p.yaw)));
    const pitchDeg = deg(spread(held.map((p) => p.pitch)));
    console.log(`  note  spread over 30 reads: height ${spreadMm.toFixed(2)} mm, yaw ${yawDeg.toFixed(2)} deg, pitch ${pitchDeg.toFixed(2)} deg`);
    check('and it does not turn', yawDeg <= 0.5 && pitchDeg <= 0.5, 'yaw ' + yawDeg.toFixed(2) + ' deg, pitch ' + pitchDeg.toFixed(2) + ' deg');
    const hang = Math.hypot(...sub(g.middle, g.bar));
    check('the panel still hangs 0.34 m from its bar', Math.abs(hang - 0.34) <= 0.005, hang.toFixed(4));
    check('the panel\'s middle is above its bar', g.middle[1] > g.bar[1] + 0.25, JSON.stringify([g.middle, g.bar]));
    await lower(DOWN, RIGHT);
    await sleep(500);
    check('raised again, the bar follows the hand up', (await pose()).position[1] > 0.8, (await pose()).position[1].toFixed(3));
    await lower(RIGHT, DOWN);
    await sleep(500);
    await set('right', 'trigger', 0);
    await sleep(500);
    await place(page, 'right', AWAY);
    await sleep(400);
    check('let go on the floor limit, the browser keeps 0.15 m', (await kept()).windows.main.position[1] === FLOOR_CLEARANCE_M, JSON.stringify(await kept()));

    // A person who lies low: "Bring the chat here" ends above the floor and still faces the head.
    await sleep(300);
    await setHead([0, 0.4, 0.03]);
    await sleep(300);
    await page.evaluate(() => window.room._test.handle.bringHere());
    await sleep(900);
    const b = await geometry();
    check('Bring the chat here for a low head ends 0.15 m above the floor', Math.abs(b.bar[1] - FLOOR_CLEARANCE_M) <= 0.005, b.bar[1].toFixed(4));
    const toHead = sub(b.head, b.middle);
    check('it still looks at the head', angleBetween(b.face, toHead) <= 3, angleBetween(b.face, toHead).toFixed(2));
    await setHead(HEAD_START);
    await sleep(300);

    // The orb.
    const orbAt = () => page.evaluate(() => window.room._test.world.getSceneObject('orb').position.toArray());
    const ORB = [0.55, 1.45, -0.3];
    const ORB_DOWN = [0.55, -0.55, -0.3];
    await place(page, 'right', ORB);
    await sleep(500);
    await set('right', 'trigger', 1);
    await sleep(400);
    await lower(ORB, ORB_DOWN);
    await sleep(500);
    const orb = await orbAt();
    check('pulled 2 m down, the orb stops 0.15 m above the floor', Math.abs(orb[1] - FLOOR_CLEARANCE_M) <= 0.005, JSON.stringify(orb));
    await set('right', 'trigger', 0);
    await sleep(300);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async faceme() {
    const { browser, page, errors, set, pose, geometry, kept, setHead } = await enterRoom();
    const where = (id) => page.evaluate((id) => window.room._test.panel.where(id), id);
    // The pose in every frame, from the page itself: a frame is about 60 ms.
    await page.evaluate(() => {
      window.__samples = null;
      window.room._test.world.onXRFrame(() => { if (window.__samples) window.__samples.push({ at: performance.now(), ...window.room._test.handle.pose() }); });
    });
    const start = await pose();
    const goal = faceMeAngles(start.position, [0, 0.34, 0], HEAD_START);
    await aim(page, 'right', await where('face-me'));
    await sleep(400);
    await page.evaluate(() => { window.__samples = []; });
    await set('right', 'trigger', 1);
    await sleep(150);
    await set('right', 'trigger', 0);
    await sleep(1000);
    const samples = await page.evaluate(() => { const s = window.__samples; window.__samples = null; return s; });
    const end = await pose();
    check('a press on Face me ends at the angles that look at the head', Math.abs(deg(end.yaw - goal.yaw)) <= 1 && Math.abs(deg(end.pitch - goal.pitch)) <= 1, JSON.stringify([end, goal]));
    const first = samples.findIndex((s) => Math.abs(s.pitch - start.pitch) > 1e-6 || Math.abs(s.yaw - start.yaw) > 1e-6);
    const arrived = samples.findIndex((s, i) => i >= first && Math.abs(s.pitch - goal.pitch) < 1e-6 && Math.abs(s.yaw - goal.yaw) < 1e-6);
    check('a frame showed a tilt between the start and the end', first >= 0 && samples.some((s) => s.pitch !== start.pitch && Math.abs(s.pitch - start.pitch) < Math.abs(goal.pitch - start.pitch) - 1e-4 && Math.abs(s.pitch - goal.pitch) > 1e-4), JSON.stringify(samples.map((s) => round4(s.pitch))));
    const took = first >= 0 && arrived >= 0 ? (samples[arrived].at - samples[first].at) / 1000 : -1;
    check('it took 0.25 to 0.7 s from the first frame that moved to the goal', took >= 0.25 && took <= 0.7, took.toFixed(3));
    check('the bar did not move', Math.hypot(...sub(end.position, start.position)) < 1e-6, JSON.stringify([start.position, end.position]));
    check('afterwards it is not moving', (await geometry()).moving === false);
    const stored = (await kept()).windows.main;
    check('and the browser keeps the new pose', Math.abs(stored.pitch - round4(end.pitch)) < 1e-4 && Math.abs(stored.yaw - round4(end.yaw)) < 1e-4, JSON.stringify(stored));
    await place(page, 'right', AWAY);

    // The head somewhere else: the face of the window points at it.
    await setHead([0.5, 1.5, 0.2]);
    await sleep(300);
    check('faceMe answers true', (await page.evaluate(() => window.room._test.handle.faceMe())) === true);
    await sleep(800);
    let g = await geometry();
    const look = angleBetween(g.face, sub(g.head, g.middle));
    check('the face of the window points at the head within 1 degree', look <= 1, look.toFixed(2));

    // Almost above the window: the window is never edge-on or upside down.
    await setHead([0, 2.9, -1.3]);
    await sleep(300);
    await page.evaluate(() => window.room._test.handle.faceMe());
    await sleep(800);
    check('with the head above, the tilt stops at the limit', Math.abs((await pose()).pitch + TILT_LIMIT) <= 0.01, String((await pose()).pitch));

    // A hand that holds the bar: faceMe does nothing.
    await setHead(HEAD_START);
    await sleep(300);
    await page.evaluate(() => window.room._test.handle.faceMe());
    await sleep(800);
    const at = (await pose()).position;
    await place(page, 'right', [at[0], at[1], at[2] + 1]);
    await place(page, 'right', [0, 1.11, -0.5]);
    await sleep(500);
    await set('right', 'trigger', 1);
    await sleep(500);
    check('the bar is held', (await geometry()).state === 'held', (await geometry()).state);
    const before = await pose();
    const answer = await page.evaluate(() => window.room._test.handle.faceMe());
    await sleep(500);
    const after = await pose();
    check('faceMe answers false while the bar is held', answer === false, String(answer));
    check('it does not move', (await geometry()).moving === false);
    check('and the pose does not change', Math.abs(after.yaw - before.yaw) < 1e-3 && Math.abs(after.pitch - before.pitch) < 1e-3 && Math.hypot(...sub(after.position, before.position)) < 1e-3, JSON.stringify([before, after]));
    await set('right', 'trigger', 0);
    await sleep(500);
    await place(page, 'right', AWAY);
    await sleep(300);

    // Pointing at the bar, faceMe and the trigger in the same moment: the hand has it.
    await page.evaluate(() => { window.room._test.handle.bar.rotation.y = 0.6; });
    await sleep(300);
    await aim(page, 'right', (await geometry()).bar);
    await sleep(500);
    await page.evaluate(() => { window.room._test.handle.faceMe(); window.__dev.controllers.right.updateButtonValue('trigger', 1); });
    await sleep(1000);
    g = await geometry();
    const hand = await pose();
    check('the bar is held, nothing moves by itself, and the turn is not the one that faces the head', g.state === 'held' && g.moving === false && Math.abs(hand.yaw) > 0.05, JSON.stringify([g.state, g.moving, hand.yaw]));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async bring() {
    const { browser, page, errors, set, pose, geometry, kept } = await enterRoom();
    await page.evaluate(() => { const b = window.room._test.handle.bar; b.position.set(3, 1.0, 4); b.rotation.set(0, 2, 0); });
    await sleep(300);
    await set('right', 'b-button', 1); await sleep(250); await set('right', 'b-button', 0); await sleep(300);
    check('B opens Settings', await page.evaluate(() => window.room.settings.shown));
    check('Settings has the button', (await page.evaluate(() => window.room._test.settings.look())).bring === true);
    const button = await page.evaluate(() => window.room._test.settings.where('st-bring'));
    await aim(page, 'right', button);
    await sleep(300);
    await set('right', 'trigger', 1);
    await sleep(150);
    await set('right', 'trigger', 0);
    await sleep(800);
    check('Settings is closed', (await page.evaluate(() => window.room.settings.shown)) === false);
    const g = await geometry();
    const d = sub(g.bar, g.head);
    const level = Math.hypot(d[0], d[2]);
    check('the bar is 1.2 m from the head, level', Math.abs(level - 1.2) <= 0.03, level.toFixed(3));
    check('and 0.49 m under it', Math.abs(-d[1] - 0.49) <= 0.03, d[1].toFixed(3));
    check('straight ahead', levelAngle([d[0], 0, d[2]], [g.forward[0], 0, g.forward[2]]) < 3, levelAngle(d, g.forward).toFixed(2));
    const look = angleBetween(g.face, sub(g.head, g.middle));
    check('the face of the window points at the head within 2 degrees', look <= 2, look.toFixed(2));
    const p = await pose();
    const stored = (await kept()).windows.main;
    check('the browser keeps this pose', Math.abs(stored.yaw - round4(p.yaw)) < 1e-3 && Math.abs(stored.pitch - round4(p.pitch)) < 1e-3 && Math.hypot(...sub(stored.position, p.position)) < 1e-3, JSON.stringify([stored, p]));
    check('the chat has no Chat moved line', !/Chat moved/.test(await chatText(page)), await chatText(page));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async frames() {
    const { browser, page, errors, set, geometry } = await enterRoom();
    const A_AT = [-0.9, 1.3, -1.2];
    const room = 'rm_aaaaaaaaaa';
    const ids = await page.evaluate((room, at) => {
      const t = window.room._test;
      t.windows.load(room, []);
      const a = t.windows.open({ what: { type: 'rooms' }, pos: at, rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id;
      const c = t.windows.open({ what: { type: 'chat', id: 'ag_aaaaaaaaaa' }, pos: [0.9, 1.3, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id;
      window.__changes = [];
      t.windows.onChange((kind, what) => window.__changes.push(kind + ':' + what.id));
      return [a, c];
    }, room, A_AT);
    const [A, C] = ids;
    await sleep(500);
    const frames = (fn, ...args) => page.evaluate((fn, args) => window.room._test.frames[fn](...args), fn, args);
    const win = (id) => page.evaluate((id) => window.room._test.windows.get(id), id);
    const changes = () => page.evaluate(() => window.__changes.slice());
    const headAt = () => page.evaluate(() => {
      const t = window.room._test;
      const head = t.world.session != null ? t.world.input.xr.xrOrigin.head : t.world.camera;
      head.updateWorldMatrix(true, false);
      const e = head.matrixWorld.elements;
      return [e[12], e[13], e[14]];
    });
    const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
    /** The controller level, 0.5 m in front of the window's title; trigger down, the steps ({ d: [x, y, z], up }), trigger up. */
    const drag = async (id, steps, during = null) => {
      const from = await frames('point', id, 'title');
      const start = [from[0], from[1], from[2] + 0.5];
      await place(page, 'left', AWAY);
      await place(page, 'right', start);
      await sleep(500);
      await set('right', 'trigger', 1);
      await sleep(400);
      for (let i = 0; i < steps.length; i++) {
        await place(page, 'right', start.map((v, k) => v + steps[i].d[k]), { up: steps[i].up || 0 });
        await sleep(160);
      }
      await sleep(300);
      if (during) await during();
      await set('right', 'trigger', 0);
      await sleep(500);
      await place(page, 'right', AWAY);
      await sleep(300);
    };
    const line = (d, n, up = 0) => Array.from({ length: n }, (_, i) => ({ d: d.map((v) => (v * (i + 1)) / n), up }));
    /** The controller aimed at a button, pressed for 250 ms. */
    const pressButton = async (id, part) => {
      await aim(page, 'right', await frames('point', id, part));
      await sleep(300);
      await set('right', 'trigger', 1);
      await sleep(250);
      await set('right', 'trigger', 0);
    };

    check('every window of the model has a frame', JSON.stringify(await frames('ids')) === JSON.stringify([A, C]), JSON.stringify(await frames('ids')));
    const pose = await frames('pose', A);
    check('the bar sits 0.24 m above the middle of its window', near(pose.position, [-0.9, 1.54, -1.2], 0.001) && Math.abs(pose.yaw) <= 0.001 && Math.abs(pose.pitch) <= 0.001, JSON.stringify(pose));
    const parts = [await frames('point', A, 'face'), await frames('point', A, 'close'), await frames('point', C, 'face')];
    check('the rooms window has Face me and Close, the chat window only Face me', parts.every((p) => Array.isArray(p)) && (await frames('point', C, 'close')) === null, JSON.stringify(parts));

    const cBefore = await win(C);
    await drag(A, line([0.2, 0, 0], 5), async () => {
      const state = await frames('state', A);
      check('the bar is held', state === 'held', state);
    });
    const moved = await win(A);
    check('a controller moves the window by its bar', near(moved.pos, [-0.7, 1.3, -1.2], 0.02) && near(moved.rot, [0, 0, 0, 1], 0.003), JSON.stringify(moved));
    check('and the other window stays', JSON.stringify(await win(C)) === JSON.stringify(cBefore));
    check('the model hears of the move once, when the hand lets go', JSON.stringify(await changes()) === JSON.stringify(['place:' + A]), JSON.stringify(await changes()));

    await drag(A, [{ d: [0, 0, 0], up: 10 }, { d: [0, 0, 0], up: 20 }]);
    let angles = anglesOf((await win(A)).rot);
    check('tilting the controller tilts the window', Math.abs(deg(angles.pitch) - 20) <= 1, deg(angles.pitch).toFixed(2));
    // The brief's sequence: the window already tilted 20 degrees, tipped 80 more. It passes upright; the window must keep its way.
    const side = async () => {
      const w = await win(A);
      const bar = (await frames('pose', A)).position;
      return [w.pos[0] - bar[0], w.pos[2] - bar[2]];
    };
    const yawBefore = anglesOf((await win(A)).rot).yaw;
    const sideBefore = await side();
    await drag(A, [{ d: [0, 0, 0], up: 80 }]);
    angles = anglesOf((await win(A)).rot);
    const sideAfter = await side();
    check('at most 60 degrees', deg(angles.pitch) >= 59 && deg(angles.pitch) <= 60.2, deg(angles.pitch).toFixed(2));
    check('and the yaw stays', Math.abs(angles.yaw - yawBefore) <= 0.01, angles.yaw + ' from ' + yawBefore);
    check('and the middle stays on the same side of the bar, so the window does not face backward', sideBefore[0] * sideAfter[0] + sideBefore[1] * sideAfter[1] > 0, JSON.stringify([sideBefore, sideAfter]));
    // And from a level window.
    await page.evaluate((id) => window.room._test.windows.move(id, [-0.7, 1.3, -1.2], [0, 0, 0, 1]), A);
    await sleep(800);
    await drag(A, [{ d: [0, 0, 0], up: 80 }]);
    angles = anglesOf((await win(A)).rot);
    check('from a level window: at most 60 degrees, and the yaw stays', deg(angles.pitch) >= 59 && deg(angles.pitch) <= 60.2 && Math.abs(deg(angles.yaw)) <= 1, deg(angles.pitch).toFixed(2) + ', ' + deg(angles.yaw).toFixed(2));
    await page.evaluate((id) => window.room._test.windows.move(id, [-0.7, 1.3, -1.2], [0, 0, 0, 1]), A);
    await sleep(800);

    // A hand.
    await page.evaluate(() => { window.__dev.primaryInputMode = 'hand'; });
    await sleep(600);
    const before = (await win(A)).pos[0];
    await aim(page, 'right', await frames('point', A, 'title'), { hands: true });
    await sleep(500);
    await page.evaluate(() => window.__dev.hands.right.updatePinchValue(1));
    await sleep(400);
    for (let i = 0; i < 5; i++) { await page.evaluate(() => { window.__dev.hands.right.position.x -= 0.04; }); await sleep(160); }
    await sleep(300);
    await page.evaluate(() => window.__dev.hands.right.updatePinchValue(0));
    await sleep(600);
    const handed = (await win(A)).pos[0];
    check('a hand moves the window too', Math.abs(before - 0.2 - handed) <= 0.02, `${before} -> ${handed}`);
    await page.evaluate(() => { window.__dev.primaryInputMode = 'controller'; });
    await sleep(600);

    // The floor.
    await drag(A, line([0, -2, 0], 5));
    await sleep(800);
    const low = await win(A);
    const lowest = low.pos[1] - 0.2 * Math.abs(Math.cos(anglesOf(low.rot).pitch));
    check('a window pulled under the floor rises until its lowest edge is 0.15 m up', lowest >= FLOOR_CLEARANCE_M - 0.005 && lowest <= FLOOR_CLEARANCE_M + 0.05, lowest.toFixed(4));

    // Face me.
    await page.evaluate((id) => window.room._test.windows.move(id, [-0.9, 1.3, -1.2], [0, 0, 0, 1]), A);
    await sleep(800);
    await page.evaluate((id, rot) => window.room._test.windows.move(id, [-0.9, 1.3, -1.2], rot), A, rotOf(0.8, 0));
    await sleep(800);
    const turned = await frames('pose', A);
    check('the room\'s own move eased to the turn', Math.abs(turned.yaw - 0.8) <= 0.01, String(turned.yaw));
    const head = await headAt();
    const goal = faceMeAngles(turned.position, barRise([0.6, 0.4]), head);
    await pressButton(A, 'face');
    await sleep(200);
    const mid = await frames('pose', A);
    check('200 ms after the press the window is turning', (await frames('moving', A)) === true && Math.abs(deg(mid.yaw - 0.8)) > 2 && Math.abs(deg(mid.yaw - goal.yaw)) > 2, JSON.stringify([mid.yaw, goal.yaw]));
    await sleep(800);
    const done = await frames('pose', A);
    check('Face me turns the window to the head', Math.abs(deg(done.yaw - goal.yaw)) <= 1 && Math.abs(deg(done.pitch - goal.pitch)) <= 1, JSON.stringify([done, goal]));
    check('and the model says the same turn', Math.abs(deg(anglesOf((await win(A)).rot).yaw - goal.yaw)) <= 1, JSON.stringify((await win(A)).rot));
    await place(page, 'right', AWAY);

    // Close.
    await pressButton(A, 'close');
    await sleep(500);
    const log = await changes();
    check('Close takes the rooms window away', (await win(A)) === null && JSON.stringify(await frames('ids')) === JSON.stringify([C]) && log[log.length - 1] === 'remove:' + A, JSON.stringify([await frames('ids'), log]));
    await place(page, 'right', AWAY);

    // The bridge's own windows.
    const told = (await changes()).length;
    const bridge = await page.evaluate((room) => {
      const t = window.room._test;
      const pl = { id: 'pl_bbbbbbbbbb', roomId: room, what: { type: 'item', id: null }, pos: [0, 2, -2], rot: [0, 0, 0, 1], size: [0.6, 0.4], scroll: 0, textSize: 1, state: 'open', pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: new Date().toISOString() };
      const applied = t.windows.apply(pl);
      t.frames.sync();
      const has = t.frames.ids().includes('pl_bbbbbbbbbb');
      t.windows.remove('pl_bbbbbbbbbb');
      t.frames.sync();
      return { applied, has, gone: !t.frames.ids().includes('pl_bbbbbbbbbb') };
    }, room);
    check('a window the bridge sends gets its frame, and loses it when it is removed', bridge.applied === 'added' && bridge.has && bridge.gone && (await changes()).length === told, JSON.stringify(bridge));

    const handle = await page.evaluate(() => window.room._test.handle.pose());
    check('the chat panel keeps its own grab bar', near(handle.position, [0, 1.11, -1.5], 0.001), JSON.stringify(handle));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async rescue() {
    const { browser, page, errors, pose, geometry, kept } = await enterRoom({ vr: false });
    const keep = async (value) => {
      await page.evaluate((value) => localStorage.setItem('claudeRoomWindows', value), typeof value === 'string' ? value : JSON.stringify({ v: 1, windows: { main: value } }));
      check('the room reloads', await loadRoom(page));
      await sleep(500);
    };
    const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
    const inFrontNow = async (label) => {
      const g = await geometry();
      const d = sub(g.bar, g.head);
      const level = Math.hypot(d[0], d[2]);
      check(label + ': the bar is 1.2 m in front', Math.abs(level - 1.2) <= 0.05, level.toFixed(3));
      check(label + ': straight ahead', levelAngle([d[0], 0, d[2]], [g.forward[0], 0, g.forward[2]]) < 5, levelAngle(d, g.forward).toFixed(2));
      const said = sayings(await chatText(page));
      check(label + ': the chat says it moved exactly once', said === 1, String(said) + ' ' + (await chatText(page)));
      const p = await pose();
      const stored = (await kept()).windows.main;
      check(label + ': the browser keeps the new place', Math.hypot(...sub(stored.position, p.position)) < 1e-3, JSON.stringify([stored, p]));
    };

    await keep({ position: [0, 1.1, 2.5], yaw: 3.1, pitch: 0 });
    check('behind: on the flat page the bar is there', near((await pose()).position, [0, 1.1, 2.5], 0.001), JSON.stringify(await pose()));
    await enterVR(page);
    await sleep(1500);
    await inFrontNow('behind');

    await keep({ position: [0, 1.2, -0.3], yaw: 0, pitch: 0 });
    await enterVR(page);
    await sleep(1500);
    await inFrontNow('too close');

    await keep({ position: [0.4, 1.2, -1.3], yaw: 0.3, pitch: 0.2 });
    await enterVR(page);
    await sleep(1500);
    const stays = await pose();
    check('in reach: it stays', near(stays.position, [0.4, 1.2, -1.3], 0.001) && Math.abs(stays.yaw - 0.3) <= 0.01 && Math.abs(stays.pitch - 0.2) <= 0.01, JSON.stringify(stays));
    check('in reach: nothing is said', !/Chat moved/.test(await chatText(page)), await chatText(page));

    for (const [name, value] of [['text that is no JSON', 'not json'], ['a place with a letter in it', { position: [0, 'x', 0], yaw: 0, pitch: 0 }]]) {
      await keep(value);
      check(name + ': the bar is at its start', near((await pose()).position, [0, 1.11, -1.5], 0.001), JSON.stringify(await pose()));
      await enterVR(page);
      await sleep(1500);
      check(name + ': and stays there in VR', near((await pose()).position, [0, 1.11, -1.5], 0.001), JSON.stringify(await pose()));
      check(name + ': nothing is said', !/Chat moved/.test(await chatText(page)), await chatText(page));
    }
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async resize() {
    const { browser, page, errors, set } = await enterRoom();
    const A_AT = [-0.9, 1.3, -1.2];
    const A = await page.evaluate((room, at) => {
      const t = window.room._test;
      t.windows.load(room, []);
      const a = t.windows.open({ what: { type: 'rooms' }, pos: at, rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id;
      window.__changes = [];
      t.windows.onChange((kind, what) => window.__changes.push(kind + ':' + what.id));
      return a;
    }, 'rm_aaaaaaaaaa', A_AT);
    await sleep(500);
    const frames = (fn, ...args) => page.evaluate((fn, args) => window.room._test.frames[fn](...args), fn, args);
    const win = (id) => page.evaluate((id) => window.room._test.windows.get(id), id);
    const changes = () => page.evaluate(() => window.__changes.slice());
    const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
    /** The controller level, 0.5 m in front of the grip; trigger down, five steps of 160 ms, trigger up. */
    const dragGrip = async (d, during = null) => {
      const from = await frames('point', A, 'grip');
      const start = [from[0], from[1], from[2] + 0.5];
      await place(page, 'left', AWAY);
      await place(page, 'right', start);
      await sleep(500);
      await set('right', 'trigger', 1);
      await sleep(400);
      for (let i = 1; i <= 5; i++) { await place(page, 'right', start.map((v, k) => v + (d[k] * i) / 5)); await sleep(160); }
      await sleep(300);
      if (during) await during();
      await set('right', 'trigger', 0);
      await sleep(500);
      await place(page, 'right', AWAY);
      await sleep(300);
    };
    const reset = async () => {
      await page.evaluate((id, at) => {
        const t = window.room._test;
        t.windows.resize(id, 0.6);
        t.windows.move(id, at, [0, 0, 0, 1]);
      }, A, A_AT);
      await sleep(900);
    };

    check('the grip sits on the lower right corner', near(await frames('point', A, 'grip'), [-0.6, 1.1, -1.195], 0.002), JSON.stringify(await frames('point', A, 'grip')));
    await dragGrip([0.3, -0.2, 0], async () => {
      const width = await frames('outline', A);
      const size = (await win(A)).size;
      check('while the grip is held, the outline shows the new width and the window waits', width !== null && Math.abs(width - 0.9) <= 0.02 && JSON.stringify(size) === JSON.stringify([0.6, 0.4]), JSON.stringify([width, size]));
    });
    const made = await win(A);
    check('let go, the window is 0.9 m wide, has its shape and keeps its upper left corner',
      near(made.size, [0.9, 0.6], 0.02) && Math.abs(made.size[1] / made.size[0] - 2 / 3) <= 0.001 && near(made.pos, [-0.75, 1.2, -1.2], 0.02),
      JSON.stringify(made));
    const close = await frames('point', A, 'close');
    check('the frame is built at the new size and its buttons moved', JSON.stringify(await frames('size', A)) === JSON.stringify(made.size) && Math.abs(close[0] + 0.335) <= 0.01 && (await frames('outline', A)) === null, JSON.stringify([await frames('size', A), close]));
    check('the model was told of the resize and the move', JSON.stringify(await changes()) === JSON.stringify(['place:' + A, 'place:' + A]), JSON.stringify(await changes()));

    await reset();
    await dragGrip([-1, 0.67, 0]);
    const least = (await win(A)).size;
    check('it never gets narrower than 0.3 m', Math.abs(least[0] - 0.3) <= 0.001 && Math.abs(least[1] - 0.2) <= 0.001, JSON.stringify(least));
    await reset();
    await dragGrip([3, -1, 0]);
    const most = (await win(A)).size;
    check('and never wider than 2.4 m', Math.abs(most[0] - 2.4) <= 0.001 && Math.abs(most[1] - 1.6) <= 0.001, JSON.stringify(most));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async dock() {
    const { browser, page, errors, set } = await enterRoom();
    const [A, C] = await page.evaluate((room) => {
      const t = window.room._test;
      t.windows.load(room, []);
      const a = t.windows.open({ what: { type: 'rooms' }, pos: [-0.9, 1.3, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id;
      const c = t.windows.open({ what: { type: 'chat', id: 'ag_aaaaaaaaaa' }, pos: [0.9, 1.3, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id;
      return [a, c];
    }, 'rm_aaaaaaaaaa');
    await sleep(500);
    const frames = (fn, ...args) => page.evaluate((fn, args) => window.room._test.frames[fn](...args), fn, args);
    const win = (id) => page.evaluate((id) => window.room._test.windows.get(id), id);
    const headNow = () => page.evaluate(() => {
      const t = window.room._test;
      const head = t.world.session != null ? t.world.input.xr.xrOrigin.head : t.world.camera;
      head.updateWorldMatrix(true, false);
      const e = head.matrixWorld.elements;
      return { head: [e[12], e[13], e[14]], forward: [-e[8], -e[9], -e[10]] };
    });
    const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
    const pressAt = async (point) => {
      await aim(page, 'right', point);
      await sleep(300);
      await set('right', 'trigger', 1);
      await sleep(250);
      await set('right', 'trigger', 0);
    };
    const pressButton = async (id, part) => pressAt(await frames('point', id, part));

    check('a chat has Minimize and no Close', Array.isArray(await frames('point', C, 'minimize')) && (await frames('point', C, 'close')) === null, JSON.stringify([await frames('point', C, 'minimize'), await frames('point', C, 'close')]));
    await pressButton(C, 'minimize');
    await sleep(500);
    check('Minimize puts the window in the dock',
      (await win(C)).state === 'minimized' && (await frames('point', C, 'bar')) === null && (await frames('dockShown')) === true && JSON.stringify(await frames('dockIds')) === JSON.stringify([C]),
      JSON.stringify([(await win(C)).state, await frames('dockShown'), await frames('dockIds')]));
    const { head, forward } = await headNow();
    const goal = dockPlace(head, forward).position;
    const tile = await frames('dockPoint', C);
    check('the dock hangs 0.8 m ahead, under the eyes', tile !== null && near(tile, goal, 0.05) && Math.hypot(tile[0] - head[0], tile[1] - head[1], tile[2] - head[2]) > 0.6, JSON.stringify([tile, goal]));
    await place(page, 'right', AWAY);
    await pressButton(A, 'minimize');
    await sleep(500);
    const [tc, ta] = [await frames('dockPoint', C), await frames('dockPoint', A)];
    check('tiles keep the order of minimizing', JSON.stringify(await frames('dockIds')) === JSON.stringify([C, A]) && tc[0] < ta[0] && Math.abs(Math.hypot(ta[0] - tc[0], ta[1] - tc[1], ta[2] - tc[2]) - 0.21) <= 0.005, JSON.stringify([tc, ta]));
    await place(page, 'right', AWAY);
    await pressAt(await frames('dockPoint', C));
    await sleep(500);
    const back = await win(C);
    check('a tile brings its window back where it was', back.state === 'open' && near(back.pos, [0.9, 1.3, -1.2], 0.001) && Array.isArray(await frames('point', C, 'bar')) && JSON.stringify(await frames('dockIds')) === JSON.stringify([A]), JSON.stringify([back, await frames('dockIds')]));
    await place(page, 'right', AWAY);
    await page.evaluate((id) => window.room._test.windows.move(id, [0, 1.3, 1.5], [0, 0, 0, 1]), A);
    await sleep(300);
    await pressAt(await frames('dockPoint', A));
    await sleep(800);
    const now = await headNow();
    const middle = (await win(A)).pos;
    const way = [middle[0] - now.head[0], middle[2] - now.head[2]];
    const level = Math.abs((Math.atan2(way[0], way[1]) - Math.atan2(now.forward[0], now.forward[2])) * 180 / Math.PI);
    const turned = Math.min(level, 360 - level);
    check('a window whose place is behind the person comes back in front of them',
      Math.hypot(middle[0] - now.head[0], middle[1] - now.head[1], middle[2] - now.head[2]) > 0.6 && turned < 100 && (await frames('dockShown')) === false,
      JSON.stringify([middle, turned, await frames('dockShown')]));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },
  async kept() {
    const { browser, page, errors, set } = await enterRoom();
    const ids = ['pl_aaaaaaaaaa', 'pl_bbbbbbbbbb', 'pl_cccccccccc', 'pl_dddddddddd', 'pl_eeeeeeeeee'];
    const base = { roomId: 'rm_aaaaaaaaaa', what: { type: 'rooms', id: null }, rot: [0, 0, 0, 1], size: [0.6, 0.4], scroll: 0, textSize: 1, state: 'open',
      pinned: false, private: false, owner: { type: 'you', id: null }, openedAt: '2026-12-16T02:00:00.000Z' };
    const placements = [
      { ...base, id: ids[0], pos: [-0.9, 1.3, -1.2] },
      { ...base, id: ids[1], pos: [0, 1.6, -1.5], rot: rotOf((20 * Math.PI) / 180, (-10 * Math.PI) / 180) },
      { ...base, id: ids[2], pos: [0.9, 1.3, -1.2], rot: rotOf((-30 * Math.PI) / 180, 0) },
      { ...base, id: ids[3], pos: [0, 1.0, -1.2], state: 'minimized' },
      { ...base, id: ids[4], pos: [0.5, 1.9, -1.2], scroll: 4 },
    ];
    const state = structuredClone(GOOD.find((c) => c.message.type === 'room_state').message);
    state.room.id = 'rm_aaaaaaaaaa';
    state.placements = placements;
    await page.evaluate((state) => window.room._test.keeper.take(state), state);
    await sleep(800);
    const frames = (fn, ...args) => page.evaluate((fn, args) => window.room._test.frames[fn](...args), fn, args);
    const total = () => page.evaluate(() => { const s = window.room._test.keeper.stats(); return s.sent + s.unsent; });
    const open = placements.filter((p) => p.state === 'open');
    check('every window of the room has its frame', JSON.stringify(await frames('ids')) === JSON.stringify(ids), JSON.stringify(await frames('ids')));
    const off = [];
    for (const p of open) {
      const pose = await frames('pose', p.id);
      const want = barFromWindow(p.pos, p.rot, p.size);
      const dist = pose ? Math.hypot(...pose.position.map((v, i) => v - want.position[i])) : 99;
      if (!pose || dist > 0.01 || Math.abs(deg(pose.yaw - want.yaw)) > 1 || Math.abs(deg(pose.pitch - want.pitch)) > 1) off.push([p.id, dist, pose]);
    }
    check('each open window is where the bridge said, within a centimeter and a degree', off.length === 0, JSON.stringify(off));
    const win = (id) => page.evaluate((id) => window.room._test.windows.get(id), id);
    check('the minimized one stays minimized and the scrolled one keeps its row', (await win(ids[3])).state === 'minimized' && (await win(ids[4])).scroll === 4);
    check('nothing was sent back for what the bridge sent', (await total()) === 0, String(await total()));
    // A move by hand, as the mode frames does it.
    const from = await frames('point', ids[0], 'title');
    const start = [from[0], from[1], from[2] + 0.5];
    await place(page, 'left', AWAY);
    await place(page, 'right', start);
    await sleep(500);
    await set('right', 'trigger', 1);
    await sleep(400);
    for (let i = 1; i <= 4; i++) {
      await place(page, 'right', [start[0] + (0.2 * i) / 4, start[1], start[2]]);
      await sleep(160);
    }
    await sleep(300);
    const during = await total();
    await set('right', 'trigger', 0);
    await sleep(300);
    const after = await total();
    check('a move by hand goes out once, when the hand lets go', during === 0 && after === 1, JSON.stringify([during, after]));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async kept20() {
    const { browser, page, errors } = await enterRoom({ vr: false });
    check('the room pairs with the bridge', await pair(page));
    const linked = (timeout) => page.waitForFunction(() => { const t = window.room._test; return t.link.protocol === 2 && typeof t.link.homeRoomId === 'string' && t.windows.roomId === t.link.homeRoomId; }, { timeout, polling: 100 }).then(() => true, () => false);
    check('the room opens the home room after it connects', await linked(10000));
    const made = await page.evaluate(() => window.room._test.link.ask({ type: 'room_create', name: 'Twenty', context: null }));
    const W = made.ok ? made.message.result.room.id : null;
    const opened = await page.evaluate((W) => window.room._test.switcher.open(W).then((ok) => ({ ok, roomId: window.room._test.windows.roomId })), W);
    check('the room Twenty opens', made.ok === true && opened.ok === true && opened.roomId === W, JSON.stringify([made.ok, opened]));

    const rots = Array.from({ length: 20 }, (_, i) => rotOf(((-20 + 2 * i) * Math.PI) / 180, 0));
    const ids = await page.evaluate((rots) => {
      const t = window.room._test;
      window.__places = [];
      const send = t.link.send;
      t.link.send = (message) => { if (message && message.type === 'place') window.__places.push(performance.now()); return send(message); };
      return rots.map((rot, i) => t.windows.open({ what: { type: 'item', id: null }, pos: [-0.8 + (i % 5) * 0.4, 1.0 + Math.floor(i / 5) * 0.35, -1.8], rot, size: [0.4, 0.3] }).placement.id);
    }, rots);
    let shown = false;
    for (let t = 0; t < 1000 && !shown; t += 50) { shown = await page.evaluate((ids) => { const have = window.room._test.frames.ids(); return ids.every((id) => have.includes(id)); }, ids); if (!shown) await sleep(50); }
    check('twenty windows open in the room', ids.length === 20 && new Set(ids).size === 20 && shown, JSON.stringify(ids));

    let stats = null;
    for (let t = 0; t < 4000; t += 100) { stats = await page.evaluate(() => window.room._test.keeper.stats()); if (stats.waiting === 0) break; await sleep(100); }
    const places = await page.evaluate(() => window.__places.slice());
    const gaps = places.slice(1).map((v, i) => v - places[i]);
    check('twenty places go out at most ten a second and all reach the bridge', stats.waiting === 0 && stats.unsent === 0 && places.length === 20 && gaps.every((g) => g >= 99.9), JSON.stringify([stats, places.length, Math.min(...gaps)]));
    await sleep(1000);
    const before = await page.evaluate((ids) => Object.fromEntries(ids.map((id) => [id, JSON.parse(JSON.stringify(window.room._test.windows.get(id)))])), ids);

    check('the room reloads', await loadRoom(page));
    const back = await linked(10000);
    const left = await page.evaluate((ids) => ids.filter((id) => window.room._test.frames.ids().includes(id)), ids);
    check('after a reload the home room opens first', back && left.length === 0, JSON.stringify([back, left]));

    const reopened = await page.evaluate((W) => Promise.race([window.room._test.switcher.open(W), new Promise((r) => setTimeout(() => r(false), 5000))]), W);
    await sleep(600);
    const after = await page.evaluate((ids) => ({ frames: window.room._test.frames.ids(), recs: Object.fromEntries(ids.map((id) => [id, JSON.parse(JSON.stringify(window.room._test.windows.get(id) || null))])), poses: Object.fromEntries(ids.map((id) => [id, window.room._test.frames.pose(id)])) }), ids);
    const near = (a, b) => Array.isArray(a) && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 1e-6);
    const off = [];
    for (const id of ids) {
      const rec = after.recs[id];
      const was = before[id];
      if (!rec || rec.state !== 'open' || !near(rec.pos, was.pos) || !near(rec.rot, was.rot) || !near(rec.size, was.size)) { off.push([id, 'record', rec]); continue; }
      const want = barFromWindow(was.pos, was.rot, was.size);
      const pose = after.poses[id];
      const dist = pose ? Math.hypot(...pose.position.map((v, i) => v - want.position[i])) : 99;
      if (!pose || dist > 0.01 || Math.abs(deg(pose.yaw - want.yaw)) > 1 || Math.abs(deg(pose.pitch - want.pitch)) > 1) off.push([id, 'frame', dist, pose]);
    }
    check('after a reload the twenty come back where they were', reopened === true && JSON.stringify([...after.frames].sort()) === JSON.stringify([...ids].sort()) && off.length === 0, JSON.stringify([reopened, after.frames.length, off]));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },
};

await runModes('windows', modes, { config: { speech: { engine: 'none' } } });
