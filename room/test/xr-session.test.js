import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionControl } from '../src/xr-session.js';

// A stand-in for the headset: launching makes a request pending; the test decides when it starts or fails.
function rig() {
  const world = { t: 1000, pending: false, presenting: false, launched: [], exits: 0 };
  const control = createSessionControl({
    launch: (kind) => { world.launched.push(kind); world.pending = true; },
    exit: () => { world.exits++; },
    isPresenting: () => world.presenting,
    isPending: () => world.pending,
    now: () => world.t,
  });
  world.start = () => { world.pending = false; world.presenting = true; control.started(); };
  world.fail = () => { world.pending = false; };
  world.end = () => { world.presenting = false; control.ended(); };
  return { world, control };
}

test('enter("vr") launches a VR session once', () => {
  const { world, control } = rig();
  assert.equal(control.enter('vr'), 'launched');
  assert.deepEqual(world.launched, ['vr']);
});

test('enter("ar") launches passthrough', () => {
  const { world, control } = rig();
  assert.equal(control.enter('ar'), 'launched');
  assert.deepEqual(world.launched, ['ar']);
});

test('anything but "ar" is a VR session', () => {
  const { world, control } = rig();
  control.enter('nonsense');
  assert.deepEqual(world.launched, ['vr']);
});

test('a second enter while the request is pending is ignored', () => {
  const { world, control } = rig();
  control.enter('vr');
  assert.equal(control.enter('vr'), 'ignored');
  assert.equal(control.enter('ar'), 'ignored');
  assert.deepEqual(world.launched, ['vr']);
});

test('an enter within 2500 ms of the start is ignored, so a stray second press does not leave again', () => {
  const { world, control } = rig();
  control.enter('vr');
  world.t += 600; world.start();
  world.t += 2499;
  assert.equal(control.enter('vr'), 'ignored');
  assert.equal(world.exits, 0);
});

test('an enter later than 2500 ms after the start leaves the session', () => {
  const { world, control } = rig();
  control.enter('vr');
  world.start();
  world.t += 2500;
  assert.equal(control.enter('vr'), 'exiting');
  assert.equal(world.exits, 1);
  assert.deepEqual(world.launched, ['vr']);
});

test('after the session ended the next enter launches at once', () => {
  const { world, control } = rig();
  control.enter('vr');
  world.start();
  world.t += 100; world.end();
  world.t += 1;
  assert.equal(control.enter('ar'), 'launched');
  assert.deepEqual(world.launched, ['vr', 'ar']);
});

test('a launch that never starts allows a new enter at once', () => {
  const { world, control } = rig();
  control.enter('vr');
  world.t += 50; world.fail();
  assert.equal(control.enter('vr'), 'launched');
  assert.deepEqual(world.launched, ['vr', 'vr']);
});

test('mode tells which kind of session runs', () => {
  const { world, control } = rig();
  assert.equal(control.mode, null);
  control.enter('ar');
  assert.equal(control.mode, null); // not started yet
  world.start();
  assert.equal(control.mode, 'ar');
  world.end();
  assert.equal(control.mode, null);
});

test('a session that starts without enter (offered by the browser) counts as VR', () => {
  const { world, control } = rig();
  world.start();
  assert.equal(control.mode, 'vr');
});
