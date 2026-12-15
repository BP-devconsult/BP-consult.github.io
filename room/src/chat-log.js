// The conversation the panel shows: a list of entries with a window that can be scrolled back.
// No SDK import here, so this file can be unit-tested with plain Node.

/**
 * @returns {{
 *   add(author: string, text: any): {n: number, author: string, text: string},
 *   entries: {n: number, author: string, text: string}[],
 *   offset: number,
 *   view(rows: number): {n: number, author: string, text: string}[],
 *   window(rows: number): {lines: {n: number, author: string, text: string}[], shift: number},
 *   scroll(delta: number, rows: number): number,
 *   glide(delta: number, rows: number): number,
 *   onChange(fn: (kind: 'lines' | 'shift') => void): () => void,
 * }}
 */
/**
 * Splits a text into lines no wider than `width`: at line breaks, then at spaces, then inside long words.
 * `measure(line)` says how wide a line is; without it every character counts 1.
 */
export function splitText(text, width, measure = (line) => line.length) {
  const out = [];
  for (const paragraph of String(text).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').split('\n')) {
    let line = '';
    for (let word of paragraph.split(' ')) {
      if (line && measure(line + ' ' + word) > width) { out.push(line); line = ''; }
      while (measure(word) > width) {
        // The longest start of the word that still fits (at least one character, so this always ends).
        let cut = 1;
        while (cut < word.length && measure(word.slice(0, cut + 1)) <= width) cut++;
        out.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      line = line ? line + ' ' + word : word;
    }
    out.push(line);
  }
  return out;
}

/**
 * @param {{max?: number, wrap?: number, measure?: (line: string) => number}} [options]
 *   max: entries kept; wrap: the widest line (0 = never split), in characters or in whatever `measure` counts.
 *   A text wider than that becomes several entries, the followers marked `cont: true`.
 */
export function createChatLog({ max = 200, wrap = 0, measure } = {}) {
  const entries = [];
  const listeners = new Set();
  let count = 0;
  let offset = 0; // how many entries the window is moved back from the newest (a part of an entry while the chat glides)
  // kind: 'lines' = other lines are to be drawn, 'shift' = the same lines only moved
  const changed = (kind) => { for (const fn of [...listeners]) fn(kind); };

  return {
    entries,
    get offset() { return offset; },

    /** Appends a text (as one entry, or one per line when it is long) and jumps back to the newest. Returns its first entry. */
    add(author, text) {
      const whole = text == null ? '' : String(text);
      const made = (wrap > 0 ? splitText(whole, wrap, measure) : [whole]).map((line, i) => {
        const entry = { n: ++count, author: String(author), text: line };
        if (i > 0) entry.cont = true;
        return entry;
      });
      entries.push(...made);
      if (entries.length > max) entries.splice(0, entries.length - max);
      offset = 0;
      changed('lines');
      return made[0];
    },

    /** The `rows` entries in the window, oldest first, counted from the whole row at or under the offset. */
    view(rows) {
      const end = entries.length - Math.floor(offset);
      return entries.slice(Math.max(0, end - rows), end);
    },

    /**
     * What to draw while the chat glides: the lines of `view` and one more above them (when there is one), and
     * `shift`, how far they are moved down, as a part of a row (0 to under 1).
     */
    window(rows) {
      const base = Math.floor(offset);
      const end = entries.length - base;
      return { lines: entries.slice(Math.max(0, end - rows - 1), end), shift: offset - base };
    },

    /** Moves the window by whole rows from the nearest whole row: a negative delta goes back to older entries. Returns the offset. */
    scroll(delta, rows) {
      const most = Math.max(0, entries.length - rows);
      const next = Math.min(most, Math.max(0, Math.round(offset) - Math.trunc(delta)));
      if (next !== offset) { offset = next; changed('lines'); }
      return offset;
    },

    /** Moves the window by a part of a row: a negative delta goes back to older entries. Returns the offset. */
    glide(delta, rows) {
      if (!Number.isFinite(delta)) return offset;
      const most = Math.max(0, entries.length - rows);
      let next = Math.min(most, Math.max(0, offset - delta));
      if (Math.abs(next - Math.round(next)) < 1e-6) next = Math.round(next);
      if (next === offset) return offset;
      const kind = Math.floor(next) === Math.floor(offset) ? 'shift' : 'lines';
      offset = next;
      changed(kind);
      return offset;
    },

    /** Calls `fn` after every change. Returns a function that stops it. */
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
