// Waits that keep their pace in VR. A browser may slow timers down for a page it counts as in the background, and it
// may slow the render loop down while the keyboard covers the room. So the room checks these waits from both:
// a 100 ms timer and every frame call run().

/**
 * @param {() => number} now       the time in milliseconds
 * @param {(error: unknown) => void} [onError]  told when a wait's function throws; the other waits still run
 */
export function createWaits(now, onError = (error) => console.error(error)) {
  const due = [];

  /** Runs `fn` once, `ms` milliseconds from now. Returns a handle for cancel(). */
  function after(ms, fn) { const item = { at: now() + ms, fn }; due.push(item); return item; }

  function cancel(item) { const i = due.indexOf(item); if (i >= 0) due.splice(i, 1); }

  /** Runs every wait whose time has come. A wait made during this pass waits for the next one. */
  function run() {
    const t = now();
    let any = false;
    for (let i = 0; i < due.length; i++) { if (due[i].at <= t) { any = true; break; } }
    if (!any) return; // the usual case, frame after frame: nothing to do and nothing allocated
    for (const item of due.filter((d) => d.at <= t)) {
      if (!due.includes(item)) continue; // an earlier one in this pass cancelled it
      cancel(item);
      try { item.fn(); } catch (error) { onError(error); }
    }
  }

  return { after, cancel, run };
}
