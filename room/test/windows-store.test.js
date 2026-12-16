// Where the person left a window is kept in the headset's browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WINDOWS_KEY, loadPose, savePose } from '../src/windows/store.js';

/** A browser's storage. `broken`: it refuses every read and write, as a browser with storage switched off does. */
function storage({ broken = false } = {}) {
  const kept = new Map();
  return {
    kept,
    getItem(key) { if (broken) throw new Error('storage is off'); return kept.has(key) ? kept.get(key) : null; },
    setItem(key, value) { if (broken) throw new Error('storage is off'); kept.set(key, String(value)); },
  };
}
const deg = (d) => (d * Math.PI) / 180;
const POSE = { position: [0.25, 1.11, -1.5], yaw: deg(30), pitch: deg(30) };
const near = (a, b, by) => Math.abs(a - b) <= by;

test('a pose that was kept comes back the same, to a tenth of a millimetre and far closer than a degree', () => {
  const store = storage();
  assert.equal(savePose(store, 'main', POSE), true);
  const back = loadPose(store, 'main');
  assert.deepEqual(back.position, [0.25, 1.11, -1.5]);
  assert.ok(near(back.yaw, deg(30), 0.0001) && near(back.pitch, deg(30), 0.0001), JSON.stringify(back));
  assert.ok(near(back.pitch, deg(30), deg(0.01)));
});

test('it is kept under one name, as a small text with a version number', () => {
  const store = storage();
  savePose(store, 'main', POSE);
  assert.equal(WINDOWS_KEY, 'claudeRoomWindows');
  assert.deepEqual([...store.kept.keys()], ['claudeRoomWindows']);
  assert.deepEqual(JSON.parse(store.kept.get(WINDOWS_KEY)), { v: 1, windows: { main: { position: [0.25, 1.11, -1.5], yaw: 0.5236, pitch: 0.5236 } } });
});

test('each window has a pose of its own, and keeping one leaves the others', () => {
  const store = storage();
  savePose(store, 'main', POSE);
  savePose(store, 'notes', { position: [1, 1.2, -1], yaw: 0, pitch: 0 });
  savePose(store, 'main', { position: [0, 1, -2], yaw: 0, pitch: 0.2 });
  assert.deepEqual(loadPose(store, 'main'), { position: [0, 1, -2], yaw: 0, pitch: 0.2 });
  assert.deepEqual(loadPose(store, 'notes'), { position: [1, 1.2, -1], yaw: 0, pitch: 0 });
  assert.equal(loadPose(store, 'other'), null);
  assert.equal(loadPose(store, 'toString'), null, 'a name that every object knows is no window');
});

test('nothing kept, or a browser that keeps nothing: no pose, and no failure', () => {
  assert.equal(loadPose(storage(), 'main'), null);
  const broken = storage({ broken: true });
  assert.equal(loadPose(broken, 'main'), null);
  assert.equal(savePose(broken, 'main', POSE), false);
});

test('what is kept but cannot be read as poses counts as nothing', () => {
  for (const text of ['', 'not json', 'null', '5', '[]', '{}', '{"v":2,"windows":{"main":{"position":[0,1,-1],"yaw":0,"pitch":0}}}', '{"v":1}', '{"v":1,"windows":[]}', '{"v":1,"windows":{"main":null}}']) {
    const store = storage();
    store.kept.set(WINDOWS_KEY, text);
    assert.equal(loadPose(store, 'main'), null, text);
    assert.equal(savePose(store, 'main', POSE), true, 'and a new pose is kept over it: ' + text);
    assert.deepEqual(loadPose(store, 'main').position, [0.25, 1.11, -1.5]);
  }
});

test('a kept pose that no window can have is not believed', () => {
  const kept = (pose) => { const store = storage(); store.kept.set(WINDOWS_KEY, JSON.stringify({ v: 1, windows: { main: pose } })); return loadPose(store, 'main'); };
  assert.deepEqual(kept({ position: [0, 1, -1], yaw: 0, pitch: 0 }), { position: [0, 1, -1], yaw: 0, pitch: 0 });
  for (const bad of [
    { position: [11, 1, -1], yaw: 0, pitch: 0 },      // further than 10 m from the middle of the room
    { position: [0, 1, -10.5], yaw: 0, pitch: 0 },
    { position: [0, -0.1, -1], yaw: 0, pitch: 0 },    // under the floor
    { position: [0, 3.1, -1], yaw: 0, pitch: 0 },     // above 3 m
    { position: [0, 1], yaw: 0, pitch: 0 },
    { position: [0, 1, 'far'], yaw: 0, pitch: 0 },
    { position: [0, 1, null], yaw: 0, pitch: 0 },
    { position: [0, 1, -1], yaw: 'left', pitch: 0 },
    { position: [0, 1, -1], yaw: 0 },
    { yaw: 0, pitch: 0 },
    'here',
  ]) assert.equal(kept(bad), null, JSON.stringify(bad));
});

test('a kept tilt beyond 60 degrees comes back as 60, and a turn of more than half a round as the same direction', () => {
  const store = storage();
  store.kept.set(WINDOWS_KEY, JSON.stringify({ v: 1, windows: { main: { position: [0, 1, -1], yaw: deg(370), pitch: 3 } } }));
  const back = loadPose(store, 'main');
  assert.equal(back.pitch, 1.05);
  assert.ok(near(back.yaw, deg(10), 0.0001), String(back.yaw));
});

test('a pose that no window can have is not kept, and what was kept before stays', () => {
  const store = storage();
  savePose(store, 'main', POSE);
  for (const bad of [null, undefined, {}, { position: [0, NaN, 0], yaw: 0, pitch: 0 }, { position: [0, 1, -1], yaw: Infinity, pitch: 0 }, { position: [50, 1, -1], yaw: 0, pitch: 0 }]) {
    assert.equal(savePose(store, 'main', bad), false, JSON.stringify(bad));
  }
  assert.deepEqual(loadPose(store, 'main').position, [0.25, 1.11, -1.5]);
  assert.equal(savePose(store, 'main', { position: [0, 1, -1], yaw: 0, pitch: 2 }), true, 'a tilt beyond the limit is kept as the limit');
  assert.equal(loadPose(store, 'main').pitch, 1.05);
});

test('a place kept low, between the floor and 0.15 m, comes back lifted to 0.15 m, and is kept lifted', () => {
  const store = storage();
  store.kept.set(WINDOWS_KEY, JSON.stringify({ v: 1, windows: { main: { position: [0.3, 0.04, -1.2], yaw: 0.2, pitch: 0.1 } } }));
  assert.deepEqual(loadPose(store, 'main'), { position: [0.3, 0.15, -1.2], yaw: 0.2, pitch: 0.1 });
  assert.equal(savePose(store, 'main', { position: [0.3, 0.04, -1.2], yaw: 0.2, pitch: 0.1 }), true);
  assert.deepEqual(JSON.parse(store.kept.get(WINDOWS_KEY)).windows.main.position, [0.3, 0.15, -1.2]);
});

test('a place under the floor, over 3 m or further than 10 m out is still no window place', () => {
  const store = storage();
  for (const position of [[0, -0.01, -1], [0, 3.01, -1], [10.01, 1, 0], [0, 1, -10.01]]) {
    assert.equal(savePose(store, 'main', { position, yaw: 0, pitch: 0 }), false, JSON.stringify(position));
  }
  assert.equal(loadPose(store, 'main'), null);
});
