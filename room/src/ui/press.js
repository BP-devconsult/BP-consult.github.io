// A press on a panel button: a pointer goes down on it and comes up on it, however long it was held.
// No SDK import here, so this file can be unit-tested with plain Node.

const TYPES = ['pointerdown', 'pointerleave', 'pointercancel', 'pointerup'];
const afterEvery = new Set(); // what runs after every press of every target (afterAnyPress)

/**
 * Calls `fn()` after every press that `onPress` delivers, on any target in the room, once that press's own callback has run, also
 * when the callback throws.
 * @param {() => void} fn
 * @returns {() => void} takes `fn` off again
 */
export function afterAnyPress(fn) {
  afterEvery.add(fn);
  return () => { afterEvery.delete(fn); };
}

function delivered(fn, event) {
  try {
    fn(event);
  } finally {
    for (const after of [...afterEvery]) after();
  }
}

/**
 * Calls `fn(event)` once for each press of `target`: a pointer went down on it and comes up on it, with no leave
 * or cancel of that pointer in between. Several pointers (hands) are kept apart by their pointerId.
 * @param {{ addEventListener(type: string, fn: Function): void, removeEventListener(type: string, fn: Function): void }} target
 * @param {(event: any) => void} fn called once per press, with the event of the release
 * @returns {() => void} takes the listeners off again
 */
export function onPress(target, fn) {
  const down = new Set(); // the pointers that went down on the target and have not left, been cancelled or come up
  const listener = (event) => {
    switch (event.type) {
      case 'pointerdown': down.add(event.pointerId); break;
      case 'pointerleave':
      case 'pointercancel': down.delete(event.pointerId); break;
      case 'pointerup': if (down.delete(event.pointerId)) delivered(fn, event); break;
    }
  };
  for (const type of TYPES) target.addEventListener(type, listener);
  return () => {
    for (const type of TYPES) target.removeEventListener(type, listener);
  };
}
