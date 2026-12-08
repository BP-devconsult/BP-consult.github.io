// The panel's font (the SDK's bundled Inter) only has the plain ASCII characters and a few more.
// Anything else would be drawn as a filled box, so text is folded to what the font can show.
// No SDK import here, so this file can be unit-tested with plain Node.

// Section sign, degree sign and the German umlauts with sharp s.
const EXTRA = '\u00a7\u00b0\u00c4\u00d6\u00dc\u00df\u00e4\u00f6\u00fc';
const REPLACE = {
  // single and double quotes
  '\u2018': "'", '\u2019': "'", '\u201a': "'", '\u2032': "'",
  '\u201c': '"', '\u201d': '"', '\u201e': '"', '\u2033': '"', '\u00ab': '"', '\u00bb': '"',
  // hyphens, dashes and the minus sign
  '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2013': '-', '\u2014': '-', '\u2015': '-', '\u2212': '-',
  // ellipsis, bullets, arrows
  '\u2026': '...', '\u2022': '*', '\u00b7': '*', '\u2192': '->', '\u2190': '<-', '\u21d2': '=>',
  // times, divide, comparisons
  '\u00d7': 'x', '\u00f7': '/', '\u2264': '<=', '\u2265': '>=', '\u2260': '!=', '\u2248': '~',
  // euro, pound
  '\u20ac': 'EUR', '\u00a3': 'GBP',
  // letters that do not come apart into a base letter and an accent
  '\u00e6': 'ae', '\u00c6': 'AE', '\u00f8': 'o', '\u00d8': 'O', '\u0153': 'oe', '\u0152': 'OE', '\u0142': 'l', '\u0141': 'L',
};
const SPACES = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\t]/g;
// A run of emoji, their modifiers and the invisible characters that glue them together, with the spaces around it.
const DROPPED = /( *)[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200b-\u200d\u2060\ufe00-\ufe0f\ufeff\u{e0020}-\u{e007f}\u{1f1e6}-\u{1f1ff}]+( *)/gu;
const MARKS = /\p{M}/gu;

const shows = (ch) => (ch >= ' ' && ch <= '~') || ch === '\n' || EXTRA.includes(ch);

// What is left where an emoji stood: one space between two words, nothing at the start or the end of a line.
function gap(all, before, after, at, whole) {
  const end = at + all.length;
  const atEdge = at === 0 || whole[at - 1] === '\n' || end === whole.length || whole[end] === '\n';
  return atEdge || !(before || after) ? '' : ' ';
}

/** The text as the panel can draw it: plain quotes and dashes, no accents the font lacks, no emoji. */
export function plainText(text) {
  if (text == null) return '';
  let out = '';
  for (const ch of String(text).replace(/\r\n?/g, '\n').replace(SPACES, ' ').replace(DROPPED, gap)) {
    if (shows(ch)) { out += ch; continue; }
    if (REPLACE[ch] !== undefined) { out += REPLACE[ch]; continue; }
    const bare = ch.normalize('NFD').replace(MARKS, '');
    out += bare && [...bare].every(shows) ? bare : '?';
  }
  return out;
}
