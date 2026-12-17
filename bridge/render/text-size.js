// Text size for documents (A2-7): five steps, and a rule that keeps the text as readable as today's chat text at any distance.
//
// The rule is an angle. A capital letter of the chat window subtends CHAT_CAPITAL_ANGLE at the eye. Where it comes from
// (room/src/agents/chat-windows.js and room/src/agents/register.js, which passed the 2B.1 reading check):
//   - the chat canvas is 1,024 px wide (chatLayout WIDTH) and its text is 48 px (chatLayout fontPx);
//   - the chat window is opened 0.6 m wide at 1.2 m in front of the head (register.js: size [0.6, 0.4], pos z -1.2);
//   - so the chat text is 48 * 0.6 / 1024 = 0.028125 m tall (the em), and a capital is 0.727 of the em (cap height of Inter,
//     the font the room draws with), which is 0.02045 m;
//   - its angle is 2 * atan(0.02045 / 2 / 1.2) = about 0.0170 rad, about 0.98 degrees.
// A document is drawn on a page PAGE_PX (1,024) px wide that is shown on a window WINDOW_M (0.6 m) wide, so a page pixel is
// 0.6 / 1024 m. sizeFor gives the font size in page pixels at which a capital letter subtends at least that angle at the
// window's distance. It grows in proportion to the distance, so the text looks the same size to the eye whatever the distance.
// Step 3 (the default) is the rule; steps 1 and 2 are smaller (for people who want more words on a page) and 4 and 5 larger.

export const STEPS = 5;
export const DEFAULT_STEP = 3;
/** Where windows open, in meters from the head (chat-windows' default). */
export const DEFAULT_DISTANCE_M = 1.2;
/** The width of a window in meters and of its page in pixels (the chat window's). */
export const WINDOW_M = 0.6;
export const PAGE_PX = 1024;
/** The height of a capital letter as a share of the font size (Inter). */
export const CAP_HEIGHT = 0.727;
const CHAT_FONT_PX = 48;

/** The angle in radians that a capital letter of today's chat text subtends at the default distance. */
export const CHAT_CAPITAL_ANGLE = 2 * Math.atan((CAP_HEIGHT * CHAT_FONT_PX * WINDOW_M / PAGE_PX) / 2 / DEFAULT_DISTANCE_M);

const FACTORS = [0.8, 0.9, 1, 1.2, 1.45];

const clampStep = (step) => (Number.isFinite(step) ? Math.min(STEPS, Math.max(1, Math.round(step))) : DEFAULT_STEP);

/** The step whose factor is nearest to a placement's `textSize` (1 is the middle step); the middle step for anything that is no positive number. */
export function stepOfFactor(factor) {
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 0) return DEFAULT_STEP;
  let best = 0;
  for (let i = 1; i < FACTORS.length; i += 1) if (Math.abs(FACTORS[i] - factor) < Math.abs(FACTORS[best] - factor)) best = i;
  return best + 1;
}

/** How much bigger than the rule a step is. */
export const stepFactor = (step) => FACTORS[clampStep(step) - 1];

/** The angle in radians of a capital letter of `fontPx` page pixels at `distanceMeters`. */
export function capitalAngle(fontPx, distanceMeters, { windowM = WINDOW_M, pagePx = PAGE_PX } = {}) {
  return 2 * Math.atan((CAP_HEIGHT * fontPx * windowM / pagePx) / 2 / distanceMeters);
}

/**
 * The font size in page pixels for a step at a distance, rounded up so the angle rule holds.
 * @param {number} step 1 to 5 (3 is the default)
 * @param {number} [distanceMeters] how far the window is from the eyes (default 1.2)
 */
export function sizeFor(step, distanceMeters = DEFAULT_DISTANCE_M) {
  const d = Number.isFinite(distanceMeters) ? Math.max(0.3, distanceMeters) : DEFAULT_DISTANCE_M;
  const ruleM = (2 * d * Math.tan(CHAT_CAPITAL_ANGLE / 2)) / CAP_HEIGHT; // font height in meters that meets the rule
  return Math.ceil((ruleM * PAGE_PX) / WINDOW_M * stepFactor(step) - 1e-9);
}
