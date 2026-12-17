// The control row of an item window (A2-9) and the five text sizes (A2-7). Plain data in, plain data out: no window, no scene.
// The row is a strip under the window with eight buttons: scroll up and down, then close, minimize, pin, text size, face me and
// "ask about this". The frame's title bar has close, minimize and face me as well; the row repeats them so that every control of a
// window is in one place. A point is { u, v } with v from the TOP edge down, as in selection.js.

/** Every control, left to right. */
export const CONTROLS = Object.freeze(['up', 'down', 'close', 'minimize', 'pin', 'text', 'face', 'ask']);

/** The page is drawn this many pixels wide; the window's canvas is as wide. */
export const PAGE_PX = 1024;
export const STEPS = 5;
export const DEFAULT_STEP = 3;
// The text size rule of the bridge (bridge/render/text-size.js): a capital letter keeps the angle that today's chat text has at 1.2 m.
// The room holds the answers for the five steps at the default distance, so the room never has to import the bridge.
const FONT_PX = Object.freeze([39, 44, 48, 58, 70]);
// A window keeps its text size as a factor of the middle step, so that the shared `textSize` of a placement (1 = the usual letters) fits.
const FACTORS = Object.freeze([0.8, 0.9, 1, 1.2, 1.45]);

const clampStep = (step) => (Number.isFinite(step) ? Math.min(STEPS, Math.max(1, Math.round(step))) : DEFAULT_STEP);

/** The font size in page pixels of a step (1 to 5; anything else is held to the range, and a non-number gives the middle step). */
export const fontPxOf = (step) => FONT_PX[clampStep(step) - 1];
/** The factor a placement keeps for a step. */
export const factorOfStep = (step) => FACTORS[clampStep(step) - 1];
/** The step whose factor is nearest to `factor`; the middle step for anything that is no positive number. */
export function stepOfFactor(factor) {
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 0) return DEFAULT_STEP;
  let best = 0;
  for (let i = 1; i < FACTORS.length; i += 1) if (Math.abs(FACTORS[i] - factor) < Math.abs(FACTORS[best] - factor)) best = i;
  return best + 1;
}
/** The step after `step`; after the largest comes the smallest. */
export const nextStep = (step) => (clampStep(step) % STEPS) + 1;

const NAMES = { up: 'Up', down: 'Down', close: 'Close', minimize: 'Minimize', face: 'Face me' };

/** The words on a button now. `state` is { pinned?, step?, armed? }. */
export function labelOf(name, state = {}) {
  if (name === 'pin') return state.pinned ? 'Unpin' : 'Pin';
  if (name === 'text') return `Text ${clampStep(state.step)}/${STEPS}`;
  if (name === 'ask') return state.armed ? 'Point now' : 'Ask about this';
  return NAMES[name] ?? '';
}

/**
 * Where the buttons are on a strip of `w` by `h` canvas pixels: equal squeezes with a small gap, the two scroll buttons narrower.
 * @returns {{ w: number, h: number, regions: { name: string, x: number, y: number, w: number, h: number }[] }}
 */
export function rowLayout(w, h) {
  const gap = Math.max(2, Math.round(w * 0.006));
  const weights = CONTROLS.map((name) => (name === 'up' || name === 'down' ? 0.6 : name === 'ask' ? 1.5 : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  const room = w - gap * (CONTROLS.length - 1);
  let x = 0;
  const regions = CONTROLS.map((name, i) => {
    const width = (room * weights[i]) / total;
    const region = { name, x, y: 0, w: width, h };
    x += width + gap;
    return region;
  });
  return { w, h, regions };
}

/** The control a point is on, or null on none (also for a point that is not a point). */
export function controlAt(layout, u, v) {
  if (!layout || !Number.isFinite(u) || !Number.isFinite(v) || u < 0 || u > 1 || v < 0 || v > 1) return null;
  const x = u * layout.w;
  const y = v * layout.h;
  return layout.regions.find((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h)?.name ?? null;
}

/**
 * What a press of a button asks for. The frame's names go to the frame system, pin and text size to the window model.
 * @param {string} name
 * @param {{ pinned?: boolean, textSize?: number }} placement
 * @returns {object | null} null for a name that is no control
 */
export function actionFor(name, placement = {}) {
  switch (name) {
    case 'close': case 'minimize': case 'face': return { kind: 'frame', name };
    case 'pin': return { kind: 'pin', pinned: placement.pinned !== true };
    case 'text': { const step = nextStep(stepOfFactor(placement.textSize)); return { kind: 'text', step, factor: factorOfStep(step) }; }
    case 'ask': return { kind: 'ask' };
    case 'up': return { kind: 'scroll', way: -1 };
    case 'down': return { kind: 'scroll', way: 1 };
    default: return null;
  }
}
