// Which kind an item is: from its file name and the first bytes of the file. The kinds are those of the shared description;
// this module names the ones the room can show in stage 3A.2 (text, markdown, code, image, table, diff, pdf) and `file` for
// everything else, which gets a "no viewer yet" card. The first bytes win over the name for pictures and PDFs.

const IMAGE_MAGIC = [
  (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a,
  (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  (b) => b.length >= 6 && ascii(b, 0, 4) === 'GIF8' && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61,
  (b) => b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP',
];
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);
const MARKDOWN_EXT = new Set(['md', 'markdown']);
const TABLE_EXT = new Set(['csv', 'tsv']);
const DIFF_EXT = new Set(['diff', 'patch']);
const TEXT_EXT = new Set(['txt', 'text', 'log']);
// svg and html are drawn as code, never run: a picture file with scripts in it is shown as its text.
const CODE_EXT = new Set(['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py', 'rs', 'go', 'java', 'kt', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'rb', 'php', 'swift',
  'sh', 'bash', 'ps1', 'bat', 'json', 'yaml', 'yml', 'toml', 'ini', 'html', 'htm', 'css', 'xml', 'svg', 'sql', 'lua', 'r', 'vue']);
const CODE_NAMES = new Set(['dockerfile', 'makefile']);
const TEXT_NAMES = new Set(['readme', 'license', 'notes', '.gitignore']);

function ascii(bytes, from, to) {
  let out = '';
  for (let i = from; i < to && i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

const isPdf = (b) => b.length >= 5 && ascii(b, 0, 5) === '%PDF-';

/** Whether the first bytes read as text: no zero byte, and valid UTF-8 (a cut-off last character is allowed). */
function looksLikeText(bytes) {
  if (bytes.length === 0) return true;
  for (const byte of bytes) if (byte === 0) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    // the head may end in the middle of a character: drop up to 3 bytes from the end and look again
    for (let cut = 1; cut <= 3 && cut < bytes.length; cut++) {
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytes.length - cut));
        return true;
      } catch { /* try a shorter head */ }
    }
    return false;
  }
}

/** Whether text starts like a code change: `diff --git`, or `--- ` followed by `+++ ` on the next line. */
function looksLikeDiff(text) {
  const t = text.replace(/^\ufeff/, '');
  if (t.startsWith('diff --git ') || t.startsWith('Index: ')) return true;
  return /^--- [^\n]*\n\+\+\+ /.test(t);
}

/**
 * The kind of an item.
 * @param {string} [fileName] the file's name or path
 * @param {Uint8Array} [bytesHead] the first bytes of the file (a few hundred are enough)
 * @returns {'text' | 'markdown' | 'code' | 'image' | 'table' | 'diff' | 'pdf' | 'file'}
 */
export function kindOf(fileName, bytesHead) {
  const head = bytesHead instanceof Uint8Array ? bytesHead : new Uint8Array(0);
  const hasHead = head.length > 0;
  const name = String(fileName ?? '').split(/[\\/]/).pop().toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1) : '';

  if (hasHead) {
    if (IMAGE_MAGIC.some((match) => match(head))) return 'image';
    if (isPdf(head)) return 'pdf';
  }
  if (IMAGE_EXT.has(ext) || ext === 'pdf') return hasHead ? 'file' : (ext === 'pdf' ? 'pdf' : 'image'); // the bytes did not match

  const text = hasHead ? looksLikeText(head) : true;
  // A known text, code, table or markdown name keeps its kind even when the head is not UTF-8 (an old Windows-1252 or UTF-16 file):
  // the viewer decodes it with a fallback. Only an unknown name with binary content is a plain file.
  if (DIFF_EXT.has(ext)) return 'diff';
  if (MARKDOWN_EXT.has(ext)) return 'markdown';
  if (TABLE_EXT.has(ext)) return 'table';
  if (CODE_EXT.has(ext) || CODE_NAMES.has(name)) return 'code';
  if (hasHead && text && looksLikeDiff(new TextDecoder().decode(head))) return 'diff';
  if (TEXT_EXT.has(ext) || TEXT_NAMES.has(name)) return 'text';
  if (hasHead && !text) return 'file';
  // an unknown name: plain text when the bytes say so, otherwise a file the room cannot show
  return hasHead ? 'text' : 'file';
}
