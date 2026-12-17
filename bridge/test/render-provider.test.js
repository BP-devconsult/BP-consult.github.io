// The shared Chrome: started on first use, one for every room, a plain refusal without Chrome, closed with the bridge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createChromeProvider, lazyChrome, NO_CHROME_SAY } from '../render/provider.js';

function fake() {
  const made = [];
  const create = (o) => { const c = { o, shots: [], closed: 0, screenshotHtml: async (p) => { c.shots.push(p); return Buffer.from('png'); }, pageHeight: async () => 500, close: async () => { c.closed += 1; } }; made.push(c); return c; };
  return { made, create };
}

test('nothing starts until a page is drawn, and then one chrome serves every call', async () => {
  const f = fake();
  const p = createChromeProvider({ dataDir: path.join('data', 'x'), find: () => 'chrome-exe', create: f.create });
  assert.equal(f.made.length, 0);
  assert.equal(p.started(), false);
  const lazy = lazyChrome(p.get);
  assert.equal(f.made.length, 0, 'making the lazy chrome starts nothing');
  await lazy.screenshotHtml({ html: 'a', width: 10 });
  assert.equal(await lazy.pageHeight({ html: 'a', width: 10 }), 500);
  assert.equal(f.made.length, 1);
  assert.equal(f.made[0].o.exe, 'chrome-exe');
  assert.equal(f.made[0].o.profileDir, path.join('data', 'x', 'chrome-profile'));
});

test('without Chrome the answer is one plain sentence and nothing is started', async () => {
  const f = fake();
  const p = createChromeProvider({ dataDir: 'd', find: () => null, create: f.create });
  await assert.rejects(p.get(), (e) => e.message === NO_CHROME_SAY && e.plain === true);
  assert.equal(NO_CHROME_SAY, 'The PC has no Chrome or Edge the room can use. Install Chrome and try again.');
  assert.equal(f.made.length, 0);
});

test('close stops the chrome it started once, and a closed provider starts none again', async () => {
  const f = fake();
  const p = createChromeProvider({ dataDir: 'd', find: () => 'x', create: f.create });
  await p.close(); // nothing started: nothing to close
  const q = createChromeProvider({ dataDir: 'd', find: () => 'x', create: f.create });
  await q.get();
  await q.close();
  await q.close();
  assert.equal(f.made[0].closed, 1);
  await assert.rejects(q.get(), /Chrome/);
  assert.equal(f.made.length, 1);
});

test('extra Chrome switches named in the environment reach the chrome; none are added otherwise', async () => {
  const f = fake();
  const withArgs = createChromeProvider({ dataDir: 'd', find: () => 'x', create: f.create, env: { BRIDGE_CHROME_ARGS: '--no-sandbox  --foo' } });
  await withArgs.get();
  assert.deepEqual(f.made[0].o.extraArgs, ['--no-sandbox', '--foo']);
  const plain = createChromeProvider({ dataDir: 'd', find: () => 'x', create: f.create, env: {} });
  await plain.get();
  assert.equal('extraArgs' in f.made[1].o, false);
});
