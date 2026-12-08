import { SessionMode } from '@iwsdk/core';
import { createSessionControl } from './xr-session.js';

/**
 * Connects the Enter button's guard (xr-session.js) to the SDK.
 * hooks.onStart(mode, session) runs when a session has begun, hooks.onEnd() when it is over,
 * hooks.onRefused(kind) when the browser did not start the session that was asked for.
 */
export function wireSession(world, { onStart, onEnd, onRefused }) {
  let immersive = false;
  let watcher = null;

  const control = createSessionControl({
    launch(kind) {
      world.launchXR({ sessionMode: kind === 'ar' ? SessionMode.ImmersiveAR : SessionMode.ImmersiveVR });
      // launchXR reports a refusal only on the console, so look for the request ending without a session.
      clearInterval(watcher);
      watcher = setInterval(() => {
        if (world.sessionRequestPending) return;
        clearInterval(watcher);
        if (!immersive && world.session == null) onRefused(kind);
      }, 100);
    },
    exit: () => world.exitXR(),
    isPresenting: () => world.session != null,
    isPending: () => world.sessionRequestPending === true,
    now: () => performance.now(),
  });

  world.visibilityState.subscribe((state) => {
    const on = state !== 'non-immersive';
    if (on === immersive) return;
    immersive = on;
    if (on) { control.started(); onStart(control.mode, world.session); } else { control.ended(); onEnd(); }
  });
  return control;
}

/** Which kinds of session this browser can start: { vr, ar }. */
export async function sessionSupport() {
  if (!navigator.xr) return { vr: false, ar: false };
  const can = (mode) => navigator.xr.isSessionSupported(mode).catch(() => false);
  const [vr, ar] = await Promise.all([can('immersive-vr'), can('immersive-ar')]);
  return { vr, ar };
}

/**
 * Makes every later session request leave out one optional feature.
 * The SDK always asks for "layers"; the address ending ?layers=0 switches that off with this, in case the
 * Quest keyboard and a layers session do not get along.
 */
export function withoutSessionFeature(feature) {
  if (!navigator.xr) return;
  const request = navigator.xr.requestSession.bind(navigator.xr);
  navigator.xr.requestSession = (mode, init = {}) => request(mode, {
    ...init,
    optionalFeatures: (init.optionalFeatures || []).filter((f) => f !== feature),
  });
}
