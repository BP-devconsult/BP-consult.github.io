// How wide each character of the panel's font is (the SDK's bundled Inter), in thousandths of the font size.
// Taken from @pmndrs/msdfonts: for every character the widest of the medium, semi-bold and bold weights,
// so a line measured here is never drawn wider than measured.
// No SDK import here, so this file can be unit-tested with plain Node.
const ADVANCE = {
  ' ': 273, '!': 341, '"': 545, '#': 659, '$': 659, '%': 1023, '&': 682, '\'': 341,
  '(': 386, ')': 386, '*': 568, '+': 682, ',': 341, '-': 477, '.': 341, '/': 386,
  '0': 682, '1': 432, '2': 636, '3': 636, '4': 682, '5': 614, '6': 659, '7': 591,
  '8': 659, '9': 659, ':': 341, ';': 341, '<': 682, '=': 682, '>': 682, '?': 568,
  '@': 1023, 'A': 750, 'B': 659, 'C': 750, 'D': 727, 'E': 614, 'F': 591, 'G': 750,
  'H': 750, 'I': 273, 'J': 591, 'K': 727, 'L': 568, 'M': 932, 'N': 773, 'O': 773,
  'P': 659, 'Q': 773, 'R': 659, 'S': 659, 'T': 659, 'U': 750, 'V': 750, 'W': 1045,
  'X': 727, 'Y': 727, 'Z': 659, '[': 386, '\\': 386, ']': 386, '^': 477, '_': 477,
  '`': 364, 'a': 591, 'b': 636, 'c': 591, 'd': 636, 'e': 591, 'f': 409, 'g': 636,
  'h': 614, 'i': 273, 'j': 273, 'k': 591, 'l': 273, 'm': 909, 'n': 614, 'o': 614,
  'p': 636, 'q': 636, 'r': 409, 's': 568, 't': 364, 'u': 614, 'v': 591, 'w': 841,
  'x': 591, 'y': 591, 'z': 568, '{': 477, '|': 364, '}': 477, '~': 682, '\u00a7': 568,
  '\u00b0': 455, '\u00c4': 750, '\u00d6': 773, '\u00dc': 750, '\u00df': 659, '\u00e4': 591, '\u00f6': 614, '\u00fc': 614,
};
const UNKNOWN = 1000; // a character the font lacks is drawn as a box about as wide as the font is tall

/** The width of a line of text, as a multiple of the font size. */
export function textWidth(text) {
  let width = 0;
  for (const ch of String(text)) width += ADVANCE[ch] ?? UNKNOWN;
  return width / 1000;
}
