// Emulator tests for the windows' angling in the built room. Build first (npm run build), then:
//   node test/emulator/windows.mjs [mode ...]      (no mode: all of them)
// Modes:
//   tilt     the grab bar tilts with the controller, the panel copies it; the place is kept in the browser and is the same
//            after a reload, also in VR, where nothing is moved
//   faceme   the chat's Face me button turns and tilts the window to the head over 0.4 s, the bar stays; never edge-on;
//            a hand that holds the bar wins
//   floor    a bar or the orb that is pulled down stops 0.15 m above the floor, the panel stays above its bar, and the place is kept
//   bring    the Settings window's Bring the chat here button brings a far window 1.2 m in front of the person
//   rescue   a kept place behind the person or too close is brought in front at the start of a session, once, with a notice;
//            a kept place in reach stays; a kept place that is broken is no place
import { openBrowser, loadRoom, enterVR, controllers, runModes, check, sleep, aim, place, chatText } from './harness.mjs';
import { FLOOR_CLEARANCE_M, TILT_LIMIT, faceMeAngles } from '../../src/windows/pose.js';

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
};

await runModes('windows', modes, { config: { speech: { engine: 'none' } } });
