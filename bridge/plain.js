// A problem the bridge tells the room is a plain sentence. The system's own error texts (codes, stack lines,
// "undefined") stay in the bridge window and are swapped for one of our sentences before they reach the room.

export const LONGEST_PROBLEM = 300;

// The shapes only the system writes. The order does not matter; each one is tested on its own.
const RAW = [
  /\bundefined\b/, /\bnull\b/, /\bNaN\b/, /\[object /,
  /\bE(?:ACCES|ADDRINUSE|AGAIN|BUSY|CONNREFUSED|CONNRESET|EXIST|INVAL|ISDIR|MFILE|NOENT|NOSPC|NOTDIR|NOTFOUND|PERM|PIPE|TIMEDOUT)\b/,
  /\bERR_[A-Z0-9_]+/, /\b0x[0-9a-fA-F]{2,}\b/, /\bat .+:\d+:\d+/, /\b(?:[A-Z][A-Za-z]*)?Error\b/, /exception/i, /stack trace/i, /\bfatal\b/i,
];

/** True when `String(text)` holds one of the shapes that only the system writes. */
export function hasRawShape(text) {
  const shown = String(text);
  return RAW.some((shape) => shape.test(shown));
}

/** True for a value that is no sentence for the headset: no text, too long, several lines, or a raw shape. */
export function looksRaw(text) {
  if (typeof text !== 'string') return true;
  if (text.length > LONGEST_PROBLEM) return true;
  if (/[\r\n]/.test(text)) return true;
  return hasRawShape(text);
}

/** The text when it is a plain, non-empty sentence; otherwise `fallback`, our own sentence. */
export function plainProblem(text, fallback) {
  if (typeof text === 'string' && text.trim() !== '' && !looksRaw(text)) return text;
  return fallback;
}

/**
 * What went wrong, as words for the bridge's own use (the log, and the test whether it may reach the room). An error
 * of our own (new Error with a plain sentence) is just its sentence. The system's own errors keep their kind and
 * their code in front ("TypeError: ...", "ERR_MODULE_NOT_FOUND: ..."), so that plainProblem can tell them from our
 * sentences and keep them out of the room.
 */
export function whyOf(e) {
  if (!e || typeof e.message !== 'string' || e.message === '') return String(e);
  const kind = typeof e.name === 'string' && e.name !== 'Error' ? e.name : '';
  const code = typeof e.code === 'string' && !e.message.includes(e.code) ? e.code : '';
  return [kind, code, e.message].filter(Boolean).join(': ');
}

/** The longest line the bridge writes about an engine's failure. */
export const LONGEST_LOG = 200;

/**
 * An engine's failure words, made fit for the bridge window's log (rule X-12): nothing of the text the engine was
 * given stays in them, and only their first line is kept.
 * @param {unknown} words what the engine said
 * @param {...string} texts what the engine was given (the text to speak, say): each occurrence becomes "…"
 * @returns {string} at most LONGEST_LOG characters, one line
 */
export function forLog(words, ...texts) {
  let line = String(words);
  for (const text of texts) {
    const given = typeof text === 'string' ? text.trim() : '';
    if (given) line = line.split(given).join('…');
  }
  return line.split(/\r\n|\r|\n/)[0].slice(0, LONGEST_LOG);
}
