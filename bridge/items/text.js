// How the bridge reads the words of a file (A2-19, I-11): the same way for what an agent reads, what a selection quotes and what the page draws.
// UTF-8 first (strictly); a UTF-16 file that starts with its byte order mark; anything else as Windows-1252, which every byte has a letter in.

/**
 * @param {Uint8Array} bytes
 * @param {{ keepBom?: boolean }} [options] keepBom keeps a leading byte order mark as the character U+FEFF (so that `item_read` gives back what the file holds)
 * @returns {string}
 */
export function decodeText(bytes, { keepBom = false } = {}) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le', { ignoreBOM: true }).decode(bytes);
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be', { ignoreBOM: true }).decode(bytes);
    else text = new TextDecoder('windows-1252').decode(bytes);
  }
  return keepBom || text.charCodeAt(0) !== 0xfeff ? text : text.slice(1);
}

/** The words of a file as lines are counted on the page: no byte order mark, and a line ends at CR LF, CR or LF. */
export const pageText = (bytes) => decodeText(bytes).replace(/\r\n?/g, '\n');
