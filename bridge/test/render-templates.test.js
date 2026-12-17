// The page templates: every kind becomes one self-contained page that cannot run scripts or reach the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageFor, parseCsv, parseDiff } from '../render/templates.js';

const bytes = (s) => Buffer.from(s, 'utf8');
const opts = { textSize: 28, width: 1024, testFont: true };

test('every page forbids all network access and has no script tag', () => {
  const pages = [
    pageFor({ kind: 'markdown', title: 'a.md' }, bytes('# Hi\n\ntext'), opts),
    pageFor({ kind: 'code', title: 'a.js', language: 'javascript' }, bytes('const a = 1;'), opts),
    pageFor({ kind: 'table', title: 'a.csv' }, bytes('a,b\n1,2'), opts),
    pageFor({ kind: 'diff', title: 'a.diff' }, bytes('--- a\n+++ b\n@@ -1 +1 @@\n-x\n+y\n'), opts),
    pageFor({ kind: 'text', title: 'a.txt' }, bytes('plain'), opts),
    pageFor({ kind: 'image', title: 'a.png' }, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), opts),
  ];
  for (const p of pages) {
    assert.match(p, /<!doctype html>/i);
    assert.match(p, /Content-Security-Policy/);
    assert.match(p, /default-src 'none'/);
    assert.ok(!/<script/i.test(p));
    assert.ok(!/(src|href)=["']https?:/i.test(p));
  }
});

test('raw HTML inside markdown is shown as text, never run', () => {
  const p = pageFor({ kind: 'markdown', title: 'x.md' }, bytes('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[go](javascript:alert(1)) ![pic](https://example.com/a.png)'), opts);
  assert.ok(!/<script/i.test(p));
  assert.ok(!/<img[^>]*onerror/i.test(p));
  assert.ok(!/href=["']javascript:/i.test(p));
  assert.ok(!/src=["']https:/i.test(p));
  assert.match(p, /&lt;script&gt;/);
});

test('markdown: headings, lists, code blocks and tables become elements', () => {
  const p = pageFor({ kind: 'markdown', title: 'x.md' }, bytes('# Title\n\n- one\n- two\n\n```js\nlet a = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n'), opts);
  assert.match(p, /<h1[^>]*>Title<\/h1>/);
  assert.match(p, /<li>one<\/li>/);
  assert.match(p, /<table/);
  assert.match(p, /hljs-keyword/);
});

test('code: colored, with a line number on every line', () => {
  const p = pageFor({ kind: 'code', title: 'a.js', language: 'javascript' }, bytes('/* one\n two */\nconst a = 1;\n'), opts);
  assert.match(p, /hljs-keyword/);
  assert.match(p, /hljs-comment/);
  const numbers = [...p.matchAll(/<span class="n">(\d+)<\/span>/g)].map((m) => Number(m[1]));
  assert.deepEqual(numbers, [1, 2, 3]);
  // every line's own markup is balanced, so a comment across lines does not leak colors
  for (const line of p.match(/<div class="l"[^>]*>.*?<\/div>/gs)) {
    assert.equal((line.match(/<span/g) ?? []).length, (line.match(/<\/span>/g) ?? []).length);
  }
});

test('code in an unknown language is still shown, escaped', () => {
  const p = pageFor({ kind: 'code', title: 'weird.zzz', language: 'nope' }, bytes('<b>&</b>'), opts);
  assert.match(p, /&lt;b&gt;&amp;&lt;\/b&gt;/);
});

test('CSV parsing handles quotes, commas, doubled quotes and line breaks inside cells', () => {
  assert.deepEqual(parseCsv('a,b,c\n1,"x,y","he said ""hi"""\n"two\nlines",,z\n'), [['a', 'b', 'c'], ['1', 'x,y', 'he said "hi"'], ['two\nlines', '', 'z']]);
  assert.deepEqual(parseCsv('a\tb\n1\t2', '\t'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a,b\r\n1,2\r\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv(''), []);
});

test('table: first row is the header, cells are escaped', () => {
  const p = pageFor({ kind: 'table', title: 'a.csv' }, bytes('name,note\nAda,"<i>x</i>"\n'), opts);
  assert.match(p, /<th data-col="0">name<\/th>/);
  assert.match(p, /<td data-col="1">&lt;i&gt;x&lt;\/i&gt;<\/td>/);
});

test('diff: parsed into side-by-side rows', () => {
  const text = 'diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1,3 +1,3 @@\n keep\n-old\n+new\n same\n';
  const rows = parseDiff(text);
  const kinds = rows.filter((r) => r.type !== 'file').map((r) => r.type);
  assert.deepEqual(kinds, ['hunk', 'same', 'change', 'same']);
  const change = rows.find((r) => r.type === 'change');
  assert.equal(change.left, 'old');
  assert.equal(change.right, 'new');
  const p = pageFor({ kind: 'diff', title: 'a.diff' }, bytes(text), opts);
  assert.match(p, /class="del"/);
  assert.match(p, /class="add"/);
});

test('image: a data URL with the right type, scaled to the page width', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  assert.match(pageFor({ kind: 'image', title: 'a.png' }, png, opts), /src="data:image\/png;base64,/);
  assert.match(pageFor({ kind: 'image', title: 'a.jpg' }, Buffer.from([0xff, 0xd8, 0xff, 0xe0]), opts), /data:image\/jpeg;base64,/);
});

test('text size and width reach the page; the test font uses only generic fonts', () => {
  const p = pageFor({ kind: 'text', title: 'a.txt' }, bytes('hi'), { textSize: 40, width: 800, testFont: true });
  assert.match(p, /font-size:\s*40px/);
  assert.match(p, /width:\s*800px/);
  assert.ok(!/DejaVu|Noto|Inter|Segoe|Arial/.test(p));
  const q = pageFor({ kind: 'text', title: 'a.txt' }, bytes('hi'), { textSize: 40, width: 800 });
  assert.match(q, /Inter|Segoe|Noto|DejaVu/);
});

test('a kind without a page says so in plain words', () => {
  const p = pageFor({ kind: 'file', title: 'a.bin' }, bytes('x'), opts);
  assert.match(p, /no viewer yet/i);
});

// Geometry marks (A2-10): the room points at a source line or a table cell, so the page says where each one is.
const marks = (p, attr) => [...p.matchAll(new RegExp(attr + '="(\\d+)"', 'g'))].map((m) => Number(m[1]));

test('code and text pages mark every source line, in order, and the body says it is a lines page', () => {
  const code = pageFor({ kind: 'code', title: 'a.js' }, bytes('a\n\nc\n'), opts);
  assert.deepEqual(marks(code, 'data-line'), [1, 2, 3]);
  assert.match(code, /<body data-layout="lines" data-total="3">/);
  const text = pageFor({ kind: 'text', title: 'a.txt' }, bytes('one\r\n\n<b>three</b>\n'), opts);
  assert.deepEqual(marks(text, 'data-line'), [1, 2, 3]);
  assert.match(text, /&lt;b&gt;three/);
  assert.doesNotMatch(text, /<b>three/);
});

test('table pages mark rows (header is row 0) and cells', () => {
  const p = pageFor({ kind: 'table', title: 'a.csv' }, bytes('a,b\n1,2\n3,4\n'), opts);
  assert.deepEqual(marks(p, 'data-row'), [0, 1, 2]);
  assert.deepEqual(marks(p, 'data-col'), [0, 1, 0, 1, 0, 1]);
  assert.match(p, /<body data-layout="rows">/);
});

test('markdown blocks carry the source line they start at and how many lines they cover; blank lines are skipped', () => {
  const p = pageFor({ kind: 'markdown', title: 'a.md' }, bytes('# Title\n\nfirst line\nsecond line\n\n- a\n- b\n\n```js\nx\n```\n'), opts);
  assert.deepEqual(marks(p, 'data-line'), [1, 3, 6, 9]);
  assert.deepEqual(marks(p, 'data-span'), [1, 2, 2, 3]);
  assert.match(p, /<body data-layout="lines" data-total="11">/);
  assert.match(p, /<h1>Title<\/h1>/);
});

test('diff pages have no line geometry (a row can hold two source lines), and the page still has no script', () => {
  const p = pageFor({ kind: 'diff', title: 'a.diff' }, bytes('@@ -1 +1 @@\n-a\n+b\n'), opts);
  assert.match(p, /<body data-layout="none">/);
  assert.doesNotMatch(p, /<script/);
});

// ---- I-11: the page reads a file the way item_read does ----
const utf16 = (s, be = false) => { const b = Buffer.from(s, 'utf16le'); if (be) b.swap16(); return Buffer.concat([Buffer.from(be ? [0xfe, 0xff] : [0xff, 0xfe]), b]); };
test('a Windows-1252 and a UTF-16 file are drawn as their letters, not as odd marks', () => {
  const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x71, 0x94, 0x0a]); // café "q" in Windows-1252
  assert.match(pageFor({ kind: 'text', title: 'a.txt' }, latin, opts), /café \u201cq\u201d/);
  assert.match(pageFor({ kind: 'code', title: 'a.txt', language: null }, latin, opts), /café/);
  for (const be of [false, true]) {
    const page = pageFor({ kind: 'text', title: 'a.txt' }, utf16('Zoë Ω\nline two\n', be), opts);
    assert.match(page, /Zoë Ω/);
    assert.match(page, /line two/);
    assert.ok(!page.includes('\ufeff'));
  }
  assert.match(pageFor({ kind: 'table', title: 'a.csv' }, utf16('name,age\nZoë,3\n'), opts), /Zoë/);
});

test('a line ending of CR LF leaves no CR in a line of text, code or markdown', () => {
  const crlf = bytes('one\r\ntwo\r\nthree\r\n');
  for (const kind of ['text', 'code', 'markdown']) {
    const page = pageFor({ kind, title: 'a.txt', language: null }, crlf, opts);
    assert.ok(!page.includes('\r'), kind);
  }
  assert.match(pageFor({ kind: 'code', title: 'a.txt', language: null }, crlf, opts), /data-line="3"/);
  assert.ok(!pageFor({ kind: 'code', title: 'a.txt', language: null }, crlf, opts).includes('data-line="4"'));
});
