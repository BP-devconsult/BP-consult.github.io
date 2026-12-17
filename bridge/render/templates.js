// Pages for Chrome to draw (A2-5). pageFor turns an item and its bytes into one self-contained HTML string:
// all styles inline, no scripts, no links to the network, and a Content-Security-Policy that forbids every request
// (pictures only as data: URLs). Raw HTML found inside Markdown is shown as text, links are not clickable and pictures
// named by Markdown are shown as their description, so nothing in an item can run or fetch anything.
import { pictureSize } from './image-size.js';
import { EMBED_CAP_BYTES } from '../items/pictures.js';
import { pageText } from '../items/text.js';
import { Marked } from 'marked';
import hljs from 'highlight.js';

const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; script-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'";
const DEFAULTS = { textSize: 28, width: 1024 };

// The fonts: a fixed stack, so the same page draws the same on every PC that has them. The test font is the generic families
// only, which every Chrome has, so test pictures do not depend on what is installed.
const STACKS = {
  sans: '"Inter", "Segoe UI", "Noto Sans", "DejaVu Sans", "Helvetica Neue", Arial, sans-serif',
  mono: '"JetBrains Mono", "Cascadia Mono", "Consolas", "DejaVu Sans Mono", "Menlo", monospace',
};
const TEST_STACKS = { sans: 'sans-serif', mono: 'monospace' };

/** Escape text for HTML. */
export function esc(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const ext = (name) => (/\.([^./\\]+)$/.exec(String(name ?? '')) ?? [])[1]?.toLowerCase() ?? '';
const decode = pageText;

const EXT_LANG = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', rs: 'rust',
  go: 'go', java: 'java', kt: 'kotlin', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', rb: 'ruby', php: 'php', swift: 'swift',
  sh: 'bash', bash: 'bash', ps1: 'powershell', bat: 'dos', json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'ini', ini: 'ini', html: 'xml', htm: 'xml',
  xml: 'xml', svg: 'xml', css: 'css', sql: 'sql', lua: 'lua', r: 'r', vue: 'xml' };

/** The highlight.js name for a language or file, or '' when it has none. */
function languageFor(language, title) {
  for (const cand of [language, EXT_LANG[ext(title)], ext(title)]) {
    if (cand && hljs.getLanguage(String(cand).toLowerCase())) return String(cand).toLowerCase();
  }
  return '';
}

/** Color code: highlighted HTML (or escaped text when the language is unknown). */
function colorize(code, lang) {
  if (!lang) return esc(code);
  try { return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value; } catch { return esc(code); }
}

/** Cut highlighted HTML into lines, closing the colors still open at a line's end and opening them again on the next. */
function splitLines(html) {
  const lines = [];
  let open = [];
  let cur = '';
  const re = /<span[^>]*>|<\/span>|\n|[^<\n]+|</g;
  for (const m of html.matchAll(re)) {
    const t = m[0];
    if (t === '\n') { lines.push(cur + '</span>'.repeat(open.length)); cur = open.join(''); }
    else if (t.startsWith('<span')) { open.push(t); cur += t; }
    else if (t === '</span>') { open.pop(); cur += t; }
    else cur += t;
  }
  lines.push(cur + '</span>'.repeat(open.length));
  return lines;
}

/** Parse comma (or other) separated text. Quotes, doubled quotes and line breaks inside quotes are handled. */
export function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let any = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"' && cell === '') { quoted = true; any = true; }
    else if (ch === delimiter) { row.push(cell); cell = ''; any = true; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (any || cell !== '') { row.push(cell); rows.push(row); }
      row = []; cell = ''; any = false;
    } else { cell += ch; any = true; }
  }
  if (any || cell !== '') { row.push(cell); rows.push(row); }
  return rows;
}

/**
 * Parse a unified diff into rows for a side-by-side view. A row is {type:'file', text}, {type:'hunk', text},
 * {type:'same', left, right} or {type:'change', left, right} (either side may be null for a pure add or delete).
 */
export function parseDiff(text) {
  const rows = [];
  let dels = [];
  let adds = [];
  const flush = () => {
    const n = Math.max(dels.length, adds.length);
    for (let i = 0; i < n; i++) rows.push({ type: 'change', left: dels[i] ?? null, right: adds[i] ?? null });
    dels = []; adds = [];
  };
  let inHunk = false;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('@@')) { flush(); inHunk = true; rows.push({ type: 'hunk', text: line }); continue; }
    if (!inHunk || line.startsWith('diff --git ') || line.startsWith('Index: ')) {
      if (line !== '') { flush(); inHunk = inHunk && !line.startsWith('diff --git '); rows.push({ type: 'file', text: line }); }
      continue;
    }
    if (line.startsWith('-')) dels.push(line.slice(1));
    else if (line.startsWith('+')) adds.push(line.slice(1));
    else if (line.startsWith('\\')) { flush(); }
    else { flush(); rows.push({ type: 'same', left: line.slice(1), right: line.slice(1) }); }
  }
  flush();
  // a trailing empty context line that only came from the final newline is dropped
  while (rows.length && rows[rows.length - 1].type === 'same' && rows[rows.length - 1].left === '' ) rows.pop();
  return rows;
}

function markdownToHtml(text) {
  const md = new Marked({
    renderer: {
      html: ({ text: raw }) => esc(raw),
      code({ text: code, lang }) { return '<pre class="code"><code>' + colorize(code, languageFor((lang ?? '').split(/\s/)[0], '')) + '</code></pre>\n'; },
      link({ tokens }) { return '<span class="link">' + this.parser.parseInline(tokens) + '</span>'; },
      image: ({ text: alt }) => '<span class="img">[picture: ' + esc(alt) + ']</span>',
    },
  });
  // Each block (paragraph, heading, list, table, code, quote...) is drawn inside a wrapper that says which source line it starts at
  // (data-line, from 1) and how many source lines it covers (data-span), so the page can be measured line by line (A2-10).
  const tokens = md.lexer(text);
  let line = 1;
  let html = '';
  for (const token of tokens) {
    const lines = (token.raw.match(/\n/g) ?? []).length;
    if (token.type !== 'space') {
      const part = Object.assign([token], { links: tokens.links });
      const trimmed = token.raw.replace(/\n+$/, '');
      const span = (trimmed.match(/\n/g) ?? []).length + 1;
      html += `<div class="blk" data-line="${line}" data-span="${span}">${md.parser(part)}</div>`;
    }
    line += lines;
  }
  return { html, total: (text.replace(/\n+$/, '').match(/\n/g) ?? []).length + (text.trim() === '' ? 0 : 1) };
}

function imageMime(bytes) {
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49) return 'image/webp';
  return 'image/png';
}

function shell(body, { textSize, width, testFont }, layout = { kind: 'none' }) {
  const f = testFont ? TEST_STACKS : STACKS;
  const css = `
html{background:#fff}
body{margin:0;padding:0;width:${width}px;background:#fff;color:#16181d;font-family:${f.sans};font-size:${textSize}px;line-height:1.5;overflow-wrap:anywhere}
.page{padding:${Math.round(textSize * 1.2)}px ${Math.round(textSize * 1.4)}px}
h1,h2,h3,h4{line-height:1.25;margin:1.1em 0 .4em}h1{font-size:1.7em}h2{font-size:1.4em}h3{font-size:1.2em}h4{font-size:1.05em}
p,ul,ol,blockquote,pre,table{margin:.6em 0}
blockquote{border-left:.2em solid #9aa4b2;padding-left:.8em;color:#3b4350}
code,pre,.mono{font-family:${f.mono}}
pre{white-space:pre-wrap;overflow-wrap:anywhere}
pre.code{background:#f1f3f6;padding:.6em .8em;border-radius:.3em;font-size:.9em}
.link{color:#0b5cad;text-decoration:underline}.img{color:#5a6472;font-style:italic}
table{border-collapse:collapse;max-width:100%}th,td{border:1px solid #b9c0ca;padding:.25em .6em;text-align:left;vertical-align:top;white-space:pre-wrap}
th{background:#e6eaf0}tr:nth-child(even) td{background:#f6f7f9}
.plain{white-space:pre-wrap;font-family:${f.mono};font-size:.95em}
.src{font-family:${f.mono};font-size:.9em}
.l{display:flex;white-space:pre-wrap}.n{flex:0 0 3.2em;text-align:right;padding-right:.8em;color:#7b8594;user-select:none}.c{flex:1 1 auto;min-width:0;white-space:pre-wrap;overflow-wrap:anywhere}
.d{width:100%;border-collapse:collapse;table-layout:fixed;font-family:${f.mono};font-size:.85em}
.d td{border:0;padding:0 .4em;white-space:pre-wrap;overflow-wrap:anywhere;width:50%}
.d tr.file td{background:#e6eaf0;font-weight:bold}.d tr.hunk td{background:#dbe7f7;color:#2c4a73}
.d td.del{background:#ffe1e1}.d td.add{background:#ddf5de}.d td.none{background:#eef0f3}
.pic{display:block;max-width:100%;height:auto;margin:0 auto}
.card{text-align:center;padding:2em}
.hljs-comment,.hljs-quote{color:#5c6773;font-style:italic}.hljs-keyword,.hljs-selector-tag,.hljs-literal,.hljs-doctag{color:#a626a4}
.hljs-string,.hljs-regexp,.hljs-addition,.hljs-attribute{color:#0a7a35}.hljs-number,.hljs-symbol,.hljs-bullet{color:#b4510a}
.hljs-title,.hljs-section,.hljs-title.function_,.hljs-title.class_{color:#0b5cad}.hljs-built_in,.hljs-type,.hljs-class{color:#9a6700}
.hljs-variable,.hljs-template-variable,.hljs-name,.hljs-tag{color:#b3262e}.hljs-meta{color:#6b7280}.hljs-emphasis{font-style:italic}.hljs-strong{font-weight:bold}`;
  return `<!doctype html>\n<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>${css}</style></head><body data-layout="${layout.kind}"${layout.total ? ` data-total="${layout.total}"` : ''}><div class="page">${body}</div></body></html>`;
}

/**
 * The page for an item.
 * @param {{ kind: string, title?: string, language?: string | null }} item
 * @param {Uint8Array} bytes the item's file
 * @param {{ textSize?: number, width?: number, testFont?: boolean }} [options] textSize is the body font in page pixels
 * @returns {string}
 */
export function pageFor(item, bytes, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const title = item?.title ?? '';
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(0);
  switch (item?.kind) {
    case 'markdown': {
      const made = markdownToHtml(decode(data));
      return shell(made.html, o, { kind: 'lines', total: made.total });
    }
    case 'code': {
      const lang = languageFor(item.language, title);
      const lines = splitLines(colorize(decode(data).replace(/\n$/, ''), lang));
      return shell('<div class="src">' + lines.map((l, i) => `<div class="l" data-line="${i + 1}"><span class="n">${i + 1}</span><span class="c">${l === '' ? ' ' : l}</span></div>`).join('') + '</div>', o, { kind: 'lines', total: lines.length });
    }
    case 'table': {
      const rows = parseCsv(decode(data), ext(title) === 'tsv' ? '\t' : ',');
      const [head, ...rest] = rows;
      const body = rows.length === 0 ? '<p>This table is empty.</p>'
        : '<table><thead><tr data-row="0">' + head.map((c, k) => `<th data-col="${k}">${esc(c)}</th>`).join('') + '</tr></thead><tbody>'
          + rest.map((r, i) => `<tr data-row="${i + 1}">` + r.map((c, k) => `<td data-col="${k}">${esc(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
      return shell(body, o, { kind: rows.length === 0 ? 'none' : 'rows' });
    }
    case 'diff': {
      const rows = parseDiff(decode(data));
      const cell = (cls, text) => `<td class="${cls}">${text === null ? '' : esc(text) || ' '}</td>`;
      const html = rows.map((r) => {
        if (r.type === 'file' || r.type === 'hunk') return `<tr class="${r.type}"><td colspan="2">${esc(r.text)}</td></tr>`;
        if (r.type === 'same') return `<tr>${cell('', r.left)}${cell('', r.right)}</tr>`;
        return `<tr>${cell(r.left === null ? 'none' : 'del', r.left)}${cell(r.right === null ? 'none' : 'add', r.right)}</tr>`;
      }).join('');
      return shell(`<table class="d">${html}</table>`, o);
    }
    case 'image': {
      // Never a picture of more than 20 MB as base64: the page says so instead. A picture over 4,096 pixels is scaled by Chrome here.
      if (data.byteLength > EMBED_CAP_BYTES) return shell(`<div class="card"><h2>${esc(title || 'This picture')}</h2><p>This picture is too large to draw. Save a smaller copy of it and add that one.</p></div>`, o);
      const size = pictureSize(data);
      const big = size !== null && Math.max(size.width, size.height) > 4096;
      return shell(`<img class="pic" alt=""${big ? ' style="max-width:100%;max-height:4096px"' : ''} src="data:${imageMime(data)};base64,${Buffer.from(data).toString('base64')}">`, o);
    }
    case 'text':
    {
      const lines = decode(data).replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
      return shell('<div class="plain">' + lines.map((l, i) => `<div data-line="${i + 1}">${l === '' ? ' ' : esc(l)}</div>`).join('') + '</div>', o, { kind: 'lines', total: lines.length });
    }
    default:
      return shell(`<div class="card"><h2>${esc(title || 'This file')}</h2><p>There is no viewer yet for this kind of file.</p></div>`, o);
  }
}
