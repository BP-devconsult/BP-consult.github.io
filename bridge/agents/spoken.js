// What is spoken of an agent's answer: only plain sentences, as they are written, to the end of the answer however
// long it is. No import here, so plain Node can test it.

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

// What is said for words in code marks. Agents write the names of folders, files and commands that way, so leaving them
// out would leave a hole in the sentence: names and short commands are said, a path by its last part, with spaces for
// the dashes and underscores. Anything with the signs of real code in it is called "some code".
const SAID_CODE = 80; // longer than this is not a name or a short command
function codeText(inside) {
  let t = inside.trim();
  if (/(?:https?:\/\/|www\.)\S/.test(t)) return t; // an address: the rule for addresses comes after this one
  if (/^(?:[A-Za-z]:[\\/]|~?[\\/]|\.\.?[\\/])/.test(t)) t = lastPart(t); // one path, also with spaces in it
  t = t.replace(/\(\)$/, '');
  if (!/[\p{L}\p{N}]/u.test(t)) return '';
  if (t.length > SAID_CODE || !/^[\p{L}\p{N}\s._\-\\/:~@#+,'’]+$/u.test(t)) return 'some code';
  return linkText(t.split(/\s+/).map(lastPart).join(' ').replace(/(^|\s)-+/g, '$1').replace(/[-_]+/g, ' ').trim());
}

// cleanLine with the glue left in, for the sentence cutter.
function cleanGlued(s, atStart) {
  let t = String(s);
  if (atStart) t = t.replace(LINE_MARK, '');
  t = t.replace(/`([^`]*)`/g, (_, inside) => codeText(inside)).replace(/`/g, '');
  t = t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, (_, text) => linkText(text));
  t = t.replace(/(?:https?:\/\/|www\.)\S+/g, (url) => 'the link' + (url.match(/[.,;:!?)\]"']+$/) || [''])[0]);
  t = t.split(' ').map((word) => (isLongPath(word) ? lastPart(word) : word)).join(' ');
  t = t.replace(/\*\*|__|~~|\*/g, '');
  return t.replace(/\s+/g, ' ').replace(/ ([.,!?;:])/g, '$1').trim();
}

/**
 * Makes one line of an answer ready to be spoken: no marks, no addresses, no long paths, and of code only names
 * and short commands.
 * @param {string} s
 * @param {boolean} atStart the line's own start is in `s` (a heading, quote or list mark is removed)
 * @returns {string}
 */
export function cleanLine(s, atStart) {
  return cleanGlued(s, atStart).replaceAll(GLUE, ' ');
}

/**
 * One per turn: `push` takes the next piece of the answer and gives the sentences now ready to speak; `end` gives the rest.
 * @returns {{push(text: string): string[], end(): string[]}}
 */
export function createSpoken() {
  let raw = '';        // the text not read yet
  let inCode = false;  // inside a code block
  let midLine = false; // the start of the line in `raw` was read already
  let cleaned = '';    // the cleaned text not cut into sentences yet
  let ended = false;   // the answer ended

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
      if (/[A-Za-z]/.test(sentence)) out.push(sentence);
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
      if (ended) return [];
      raw += String(text);
      take(false);
      return cut(false);
    },
    /** The answer is complete: the sentences that are left. */
    end() {
      if (ended) return [];
      take(true);
      ended = true;
      return cut(true);
    },
  };
}

/**
 * All the sentences of a whole text.
 * @param {string} text
 * @returns {string[]}
 */
export function spokenSentences(text) {
  const spoken = createSpoken();
  return [...spoken.push(text), ...spoken.end()];
}
