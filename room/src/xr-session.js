// Entering and leaving a VR or passthrough session with one button, guarded against stray second presses.
// No SDK import here, so this file can be unit-tested with plain Node.

/** How long after a session starts a press is still taken for a stray repeat of the press that started it. */
export const STRAY_PRESS_MS = 2500;

/**
 * @param {{
 *   launch(kind: 'vr'|'ar'): void,   asks the browser for a session
 *   exit(): void,                    ends the running session
 *   isPresenting(): boolean,         a session is running
 *   isPending(): boolean,            a request is on its way
 *   now(): number,                   milliseconds
 * }} env
 * Call started() when a session has begun and ended() when it is over.
 */
export function createSessionControl({ launch, exit, isPresenting, isPending, now }) {
  let startedAt = -Infinity;
  let asked = null; // the kind of the request that is on its way
  let mode = null; // the kind of the running session

  return {
    /** 'vr', 'ar' or null while no session runs. */
    get mode() { return mode; },

    /**
     * The Enter button: starts a session, or leaves the running one.
     * A press while a request is pending, or within 2.5 s of a start, is ignored. On the Quest the tapped
     * button sometimes gets a stray Enter key a moment later, which counts as one more press.
     */
    enter(kind) {
      if (isPending() || now() - startedAt < STRAY_PRESS_MS) return 'ignored';
      if (isPresenting()) { exit(); return 'exiting'; }
      asked = kind === 'ar' ? 'ar' : 'vr';
      launch(asked);
      return 'launched';
    },

    started() {
      startedAt = now();
      mode = asked || 'vr';
      asked = null;
    },

    ended() {
      startedAt = -Infinity;
      mode = null;
      asked = null;
    },
  };
}
