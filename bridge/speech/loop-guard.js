// Whisper's greedy decoder in sherpa-onnx 2.0.3 has no temperature fallback and no repetition check. On some short
// clips that end in about a second of silence it falls into a loop and says one word over and over until it hits
// its token cap. These are the numbers and checks the engine (engines/sherpa.js) uses to avoid that and to notice
// when it happened anyway. Measured on the real engine on the PC. Pure: no import.

/** Tokens a second the decoder may say. The old 6 cut fast short speech; 12 does not. */
export const TOKENS_PER_SECOND = 12;
/** The most tokens one decode says, whatever the length of the wave (sherpa's own limit). */
export const MAX_TOKENS = 224;
/** Silence added after every piece: a clip that ends in 1 s of silence looped, the same clip with 2.5 s did not. */
export const SILENCE_SECONDS = 2.5;
/** Silence for the one second try of a piece whose first answer looped. */
export const RETRY_SILENCE_SECONDS = 5;
/** Sound plus silence never lasts longer than this: sherpa hears only the first 29.5 s of a wave. */
export const MAX_WAVE_SECONDS = 29;

/** How many tokens a decode of a wave this long may say: sherpa's own cap, floor(seconds * perSecond) up to 224. */
export function tokenCap(seconds, perSecond = TOKENS_PER_SECOND) {
  return Math.min(Math.floor(seconds * perSecond), MAX_TOKENS);
}

/** True when a decode said as many tokens as it was allowed, which means it ran out without an end token. */
export function ranIntoCap(tokens, seconds, perSecond = TOKENS_PER_SECOND) {
  if (!Number.isInteger(tokens) || tokens < 0) return false;
  const cap = tokenCap(seconds, perSecond);
  return cap > 0 && tokens >= cap - 1 && tokens >= Math.floor((seconds - 0.05) * perSecond);
}

/** The words of a text, lower case, with no punctuation: the guard below does not care about either. */
export function words(text) {
  return String(text ?? '').toLowerCase().match(/[a-z0-9']+/g) ?? [];
}

function longestRun(list) {
  let most = 0, run = 0;
  for (let i = 0; i < list.length; i++) { run = i > 0 && list[i] === list[i - 1] ? run + 1 : 1; if (run > most) most = run; }
  return most;
}

/** True when the answer is a loop: it ran into the cap, or one word comes 4 times in a row, or a group of 2 to 6 words does. */
export function looped(text, capped = false) {
  if (capped) return true;
  const got = words(text);
  if (longestRun(got) >= 4) return true;
  for (let size = 2; size <= 6; size++) {
    for (let from = 0; from + size * 4 <= got.length; from++) {
      let times = 1;
      while (from + size * (times + 1) <= got.length && got.slice(from, from + size).join(' ') === got.slice(from + size * times, from + size * (times + 1)).join(' ')) times++;
      if (times >= 4) return true;
    }
  }
  return false;
}

/** How much silence may follow a piece this long: the wanted amount, less what would push the wave past 29 s. */
export function silenceFor(pieceSeconds, wanted) {
  return Math.max(0, Math.min(wanted, MAX_WAVE_SECONDS - pieceSeconds));
}
