// The real Chrome measures a drawn page for "ask about this" (A2-10). Skipped, with a message, when this machine has no Chrome or Edge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createChrome, findChrome } from '../render/chrome.js';
import { pageFor } from '../render/templates.js';
import { layoutFrom } from '../render/layout.js';

const exe = findChrome();
const bytes = (s) => new TextEncoder().encode(s);
const increasing = (list) => list.every((n, i) => i === 0 || n > list[i - 1]);

test('real Chrome: a table gives increasing row tops (header is row 0) and column lefts; code and Markdown give line tops',
  { skip: exe ? false : 'No Chrome or Edge found on this machine, so the real layout measuring test is skipped.' }, async () => {
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'room-layout-'));
    const chrome = createChrome({ exe, profileDir, log: () => {}, extraArgs: process.getuid?.() === 0 ? ['--no-sandbox'] : [] });
    const measure = async (item, text) => {
      const geo = await chrome.measure({ html: pageFor(item, bytes(text), { textSize: 28, width: 1024, testFont: true }), width: 1024 });
      return { geo, layout: layoutFrom(geo, 1) };
    };
    try {
      const table = await measure({ kind: 'table', title: 'a.csv' }, 'name,city,note\nAda,London,"two\nlines"\nGrace,Paris,ok\nLin,Rome,fine\n');
      assert.equal(table.layout.kind, 'rows');
      assert.equal(table.layout.rowTops.length, 4);
      assert.ok(increasing(table.layout.rowTops), 'row tops increase');
      assert.equal(table.layout.colLefts.length, 3);
      assert.ok(increasing(table.layout.colLefts), 'column lefts increase');
      assert.ok(table.layout.rowTops[0] > 0, 'the header row is below the top margin of the page');
      assert.ok(table.layout.rowBottom > table.layout.rowTops[3]);
      assert.ok(table.layout.colRight > table.layout.colLefts[2]);
      // the row with a two-line cell is taller than the others
      const heights = table.layout.rowTops.slice(1).map((t, i) => t - table.layout.rowTops[i]);
      assert.ok(heights[1] > heights[0] && heights[1] > heights[2]);
      assert.ok(table.geo.height >= table.layout.rowBottom);

      const code = await measure({ kind: 'code', title: 'a.js', language: 'javascript' }, 'one\ntwo\n\nfour\n');
      assert.equal(code.layout.kind, 'lines');
      assert.equal(code.layout.lineTops.length, 4);
      assert.ok(increasing(code.layout.lineTops));

      const md = await measure({ kind: 'markdown', title: 'a.md' }, '# Title\n\nfirst\nsecond\n\n- a\n- b\n');
      assert.equal(md.layout.kind, 'lines');
      assert.equal(md.layout.lineTops.length, 7);
      assert.ok(md.layout.lineTops.every((n, i, a) => i === 0 || n >= a[i - 1]));
      assert.ok(md.layout.lineTops[2] > md.layout.lineTops[0], 'the paragraph is below the heading');

      const none = await measure({ kind: 'diff', title: 'a.diff' }, '@@ -1 +1 @@\n-a\n+b\n');
      assert.deepEqual(none.layout, { kind: 'none' });
    } finally {
      await chrome.close();
      fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
