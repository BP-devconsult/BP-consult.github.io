// What is spoken of an agent's answer: only plain sentences, as they are written, at most about 150 words,
// then one line that sends the person to the window for the rest. No import here, so plain Node can test it.

export const SPOKEN_LIMIT = 150;
export const REST_LINE = 'The rest is in the window.';

const LINE_MARK = /^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/;
const END_MARK = /[.!?]["')\]”’]*/g; // a sentence end with its closing quotes or brackets
const GLUE = '\uE000'; // stands for the space after a sentence end inside a link text, so that the sentence is not cut there
const LINK_WAIT = 200;  // a `[` that never closes holds back at most this many characters
const ENDS_SENTENCE = /[.!?]["')\]”’]*$/;

const lastPart = (word) => {
  const parts = word.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : word;
};
const isLongPath = (word) => /^[A-Za-z]:[\\/]/.test(word) || /^(?:~|\.\.?)\//.test(word) || (word.match(/[\\/]/g) || []).length >= 2;

// A link keeps its words; a sentence end inside them is glued to the next word.
const linkText = (text) => text.replace(/([.!?]["')\]”’]*)\s+/g, `$1${GLUE}`);

// cleanLine with the glue left in, for the sentence cutter.
function cleanGlued(s, atStart) {
  let t = String(s);
  if (atStart) t = t.replace(LINE_MARK, '');
  t = t.replace(/`[^`]*`/g, '').replace(/`/g, '');
  t = t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, (_, text) => linkText(text));
  t = t.replace(/(?:https?:\/\/|www\.)\S+/g, (url) => 'the link' + (url.match(/[.,;:!?)\]"']+$/) || [''])[0]);
  t = t.split(' ').map((word) => (isLongPath(word) ? lastPart(word) : word)).join(' ');
  t = t.replace(/\*\*|__|~~|\*/g, '');
  return t.replace(/\s+/g, ' ').replace(/ ([.,!?;:])/g, '$1').trim();
}

/**
 * Makes one line of an answer ready to be spoken: no marks, no code, no addresses, no long paths.
 * @param {string} s
 * @param {boolean} atStart the line's own start is in `s` (a heading, quote or list mark is removed)
 * @returns {string}
 */
export function cleanLine(s, atStart) {
  return cleanGlued(s, atStart).replaceAll(GLUE, ' ');
}

/**
 * One per turn: `push` takes the next piece of the answer and gives the sentences now ready to speak; `end` gives the rest.
 * @param {{limit?: number}} [options] `limit` in words
 * @returns {{push(text: string): string[], end(): string[]}}
 */
export function createSpoken({ limit = SPOKEN_LIMIT } = {}) {
  let raw = '';        // the text not read yet
  let inCode = false;  // inside a code block
  let midLine = false; // the start of the line in `raw` was read already
  let cleaned = '';    // the cleaned text not cut into sentences yet
  let spoken = 0;      // the words spoken
  let stopped = false; // the limit was reached, or the answer ended

  // Reads one line (or the read-ready start of one) into `cleaned`.
  const read = (line, complete) => {
    if (!midLine) {
      const trimmed = line.trim();
      if (/^(?:```|~~~)/.test(trimmed)) { inCode = !inCode; return; }
      if (inCode || trimmed.startsWith('|')) return;
    }
    let text = cleanGlued(line, !midLine);
    if (!text) return;
    if (complete && !ENDS_SENTENCE.test(text)) text = /[:;,]$/.test(text) ? text.slice(0, -1) + '.' : text + '.';
    cleaned += text + ' ';
  };

  // True while a `[` before `at` still waits for its `](...)`, unless it has waited for more than LINK_WAIT characters.
  const linkOpen = (at) => {
    const before = raw.slice(0, at);
    const open = before.lastIndexOf('[');
    if (open < 0 || at - open > LINK_WAIT) return false;
    const rest = before.slice(open);
    const close = rest.indexOf(']');
    if (close < 0) return true;
    return rest.startsWith('](', close) && rest.indexOf(')', close) < 0;
  };

  // The end of the last sentence of the unfinished line that has white space after it, or -1.
  const readyEnd = () => {
    const from = midLine ? 0 : (raw.match(LINE_MARK) || [''])[0].length;
    let end = -1;
    for (const m of raw.slice(from).matchAll(END_MARK)) {
      const at = from + m.index + m[0].length;
      if (/\s/.test(raw[at] ?? '') && (raw.slice(0, at).split('`').length - 1) % 2 === 0 && !linkOpen(at)) end = at;
    }
    return end;
  };

  const take = (final) => {
    let nl;
    while ((nl = raw.indexOf('\n')) >= 0) {
      read(raw.slice(0, nl), true);
      raw = raw.slice(nl + 1);
      midLine = false;
    }
    if (final) {
      if (raw) read(raw, true);
      raw = '';
      midLine = false;
    } else if (!inCode && (midLine || !/^[`~|]/.test(raw.trimStart()))) {
      const end = readyEnd();
      if (end > 0) {
        read(raw.slice(0, end), false);
        raw = raw.slice(end);
        midLine = true;
      }
    }
  };

  const cut = (final) => {
    const out = [];
    const say = (glued) => {
      const sentence = glued.replaceAll(GLUE, ' ');
      if (stopped || !/[A-Za-z]/.test(sentence)) return;
      const words = sentence.split(' ').length;
      if (spoken + words > limit) { out.push(REST_LINE); stopped = true; return; }
      spoken += words;
      out.push(sentence);
    };
    let m;
    const ends = /[.!?]["')\]”’]*(?=\s)/g;
    while ((m = ends.exec(cleaned)) !== null) {
      say(cleaned.slice(0, m.index + m[0].length).trim());
      cleaned = cleaned.slice(m.index + m[0].length).trimStart();
      ends.lastIndex = 0;
    }
    if (final) { say(cleaned.trim()); cleaned = ''; }
    return out;
  };

  return {
    /** The sentences that are ready now. */
    push(text) {
      if (stopped) return [];
      raw += String(text);
      take(false);
      return cut(false);
    },
    /** The answer is complete: the sentences that are left. */
    end() {
      if (stopped) return [];
      take(true);
      const out = cut(true);
      stopped = true;
      return out;
    },
  };
}

/**
 * All the sentences of a whole text.
 * @param {string} text
 * @param {{limit?: number}} [options]
 * @returns {string[]}
 */
export function spokenSentences(text, options) {
  const spoken = createSpoken(options);
  return [...spoken.push(text), ...spoken.end()];
}
