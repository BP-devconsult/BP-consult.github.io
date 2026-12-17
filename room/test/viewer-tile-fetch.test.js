// Tests for the tile fetcher: the pairing token goes in a header, a tile is fetched once per address, and a tile nobody holds is aborted and let go.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTileFetcher } from '../src/viewer/tile-fetch.js';

const BASE = 'https://bridge.test:8443/room.html';
const URL1 = '/api/items/it_aaaaaaaaaa/v/1/tile/0.png?s=28&w=1024';

function setup({ token = 'secret-token', status = 200, hold = false } = {}) {
  const calls = [];
  const closed = [];
  const fetch = (url, options) => {
    calls.push({ url: String(url), options });
    return new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      const done = () => resolve({ ok: status >= 200 && status < 300, status, blob: async () => ({ size: 3 }) });
      if (hold) calls.at(-1).finish = done; else done();
    });
  };
  const decode = async () => { const bitmap = { id: closed.length + calls.length, close() { closed.push(bitmap.id); } }; return bitmap; };
  const fetcher = createTileFetcher({ fetch, token: () => token, base: BASE, decode });
  return { fetcher, calls, closed };
}

test('a tile is fetched with the pairing token in the Authorization header and never in the address', async () => {
  const s = setup();
  const answer = await s.fetcher.get(URL1).promise;
  assert.equal(answer.ok, true);
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].options.headers.Authorization, 'Bearer secret-token');
  assert.ok(!s.calls[0].url.includes('secret-token'));
  assert.equal(s.calls[0].url, 'https://bridge.test:8443' + URL1);
});

test('the same address is fetched once however many hold it, and is let go when the last holder lets go', async () => {
  const s = setup();
  const a = s.fetcher.get(URL1);
  const b = s.fetcher.get(URL1);
  await a.promise;
  assert.equal(s.calls.length, 1);
  assert.equal(s.fetcher.size(), 1);
  a.release();
  a.release(); // twice counts once
  assert.equal(s.fetcher.size(), 1);
  assert.deepEqual(s.closed, []);
  b.release();
  assert.equal(s.fetcher.size(), 0);
  assert.equal(s.closed.length, 1);
});

test('letting go of a tile that is still coming aborts the fetch, and the answer says it was let go', async () => {
  const s = setup({ hold: true });
  const h = s.fetcher.get(URL1);
  h.release();
  const answer = await h.promise;
  assert.equal(answer.ok, false);
  assert.equal(answer.released, true);
  assert.equal(s.calls[0].options.signal.aborted, true);
  assert.equal(s.fetcher.size(), 0);
});

test('a tile that arrives after it was let go is closed at once', async () => {
  const closed = [];
  const fetch = async () => ({ ok: true, status: 200, blob: async () => ({}) });
  let finish;
  const decode = () => new Promise((resolve) => { finish = () => resolve({ close: () => closed.push(1) }); });
  const fetcher = createTileFetcher({ fetch, token: () => 't', base: BASE, decode });
  const h = fetcher.get(URL1);
  await new Promise((r) => setTimeout(r, 0));
  h.release();
  finish();
  const answer = await h.promise;
  assert.equal(answer.ok, false);
  assert.deepEqual(closed, [1]);
});

test('a refusal, a missing token and a foreign address give plain sentences and send nothing wrong', async () => {
  const noToken = setup({ token: null });
  const a = await noToken.fetcher.get(URL1).promise;
  assert.equal(a.ok, false);
  assert.match(a.reason, /pair/i);
  assert.equal(noToken.calls.length, 0);

  const refused = setup({ status: 401 });
  const b = await refused.fetcher.get(URL1).promise;
  assert.equal(b.ok, false);
  assert.match(b.reason, /pair/i);

  const gone = setup({ status: 404 });
  const c = await gone.fetcher.get(URL1).promise;
  assert.equal(c.ok, false);
  assert.doesNotMatch(c.reason, /404|Error|undefined/);

  const foreign = setup();
  for (const bad of ['https://evil.test/api/items/x/v/1/tile/0.png?s=1&w=1', '/other/path.png', '//evil.test/api/items/x', 'javascript:1']) {
    const d = await foreign.fetcher.get(bad).promise;
    assert.equal(d.ok, false);
  }
  assert.equal(foreign.calls.length, 0);
});

test('a failed tile is not kept: asking again tries again', async () => {
  const s = setup({ status: 500 });
  const first = s.fetcher.get(URL1);
  await first.promise;
  first.release();
  await s.fetcher.get(URL1).promise;
  assert.equal(s.calls.length, 2);
});

test('an address that carries a token in its query is not fetched', async () => {
  const s = setup();
  const answer = await s.fetcher.get(URL1 + '&token=abc').promise;
  assert.equal(answer.ok, false);
  assert.equal(s.calls.length, 0);
});
