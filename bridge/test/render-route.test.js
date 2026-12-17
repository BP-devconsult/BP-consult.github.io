// The tile route: GET /api/items/<id>/v/<n>/tile/<k>.png?s=<size>&w=<width>, for a paired device only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createTileRoute, tileKeyOf } from '../render/route.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

async function serve(t, over = {}) {
  const asked = [];
  const route = createTileRoute({
    serve: async (key) => { asked.push(key); return key === 'it_aaaaaaaaaa/v2/s1-w800/3.png' ? PNG : null; },
    hello: async (token) => (token === 'good-token' ? { id: 'dv_aaaaaaaaaa' } : null),
    ...over,
  });
  const server = http.createServer((req, res) => { if (!route(req, res)) { res.writeHead(404); res.end('other'); } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const get = (path, headers = {}) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.address().port, path, headers }, (res) => {
      const parts = []; res.on('data', (c) => parts.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    }).on('error', reject);
  });
  return { asked, get };
}
const URL_OK = '/api/items/it_aaaaaaaaaa/v/2/tile/3.png?s=1&w=800';
const AUTH = { authorization: 'Bearer good-token' };

test('a paired device gets the tile as a PNG', async (t) => {
  const s = await serve(t);
  const r = await s.get(URL_OK, AUTH);
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'image/png');
  assert.deepEqual(r.body, PNG);
  assert.match(r.headers['cache-control'], /private/);
  assert.deepEqual(s.asked, ['it_aaaaaaaaaa/v2/s1-w800/3.png']);
});

test('no token, a wrong token and a token in the address are all refused, and nothing is looked up', async (t) => {
  const s = await serve(t);
  assert.equal((await s.get(URL_OK)).status, 401);
  assert.equal((await s.get(URL_OK, { authorization: 'Bearer nope' })).status, 401);
  assert.equal((await s.get(`${URL_OK}&token=good-token`)).status, 401);
  // a right token in the header does not make a token in the address acceptable: addresses end up in logs
  assert.equal((await s.get(`${URL_OK}&token=good-token`, AUTH)).status, 401);
  assert.deepEqual(s.asked, []);
});

test('a tile that does not exist is 404, and a broken address is refused without looking anything up', async (t) => {
  const s = await serve(t);
  assert.equal((await s.get('/api/items/it_aaaaaaaaaa/v/2/tile/9.png?s=1&w=800', AUTH)).status, 404);
  for (const bad of ['/api/items/..%2f..%2fx/v/2/tile/3.png?s=1&w=800', '/api/items/it_aaaaaaaaaa/v/2/tile/3.png', '/api/items/it_aaaaaaaaaa/v/x/tile/3.png?s=1&w=800',
    '/api/items/it_aaaaaaaaaa/v/2/tile/3.png?s=a&w=800', '/api/items/it_aaaaaaaaaa/v/2/tile/3.png?s=1&w=-5']) {
    assert.equal((await s.get(bad, AUTH)).status, 404, bad);
  }
  assert.deepEqual(s.asked, ['it_aaaaaaaaaa/v2/s1-w800/9.png']);
});

test('another address is not this route\'s, and only GET is taken', async (t) => {
  const s = await serve(t);
  const r = await s.get('/health');
  assert.equal(r.body.toString(), 'other');
  assert.equal(tileKeyOf('/api/items/it_aaaaaaaaaa/v/2/tile/3.png', new URLSearchParams('s=1.5&w=640')), 'it_aaaaaaaaaa/v2/s1.5-w640/3.png');
});

test('a lookup that fails is 404, not a stack', async (t) => {
  const s = await serve(t, { serve: async () => { throw new Error('C:\\secret'); } });
  const r = await s.get(URL_OK, AUTH);
  assert.equal(r.status, 404);
  assert.ok(!/secret/.test(r.body.toString()));
});

// ---- 3A.2 fix (M-3): a tile is served only from a world the device is connected to ----
import { createTileServe } from '../render/route.js';

test('a device connected to one world is served that world\'s tiles only, never the other world\'s', async () => {
  const tiles = { real: { 'it_aaaaaaaaaa/v1/s1-w1024/0.png': Buffer.from('real') }, tryout: { 'it_bbbbbbbbbb/v1/s1-w1024/0.png': Buffer.from('try') } };
  const connected = { real: [{ device: { id: 'dv_aaaaaaaaaa' } }], tryout: [{ device: { id: 'dv_bbbbbbbbbb' } }] };
  const serve = createTileServe({ worlds: ['real', 'tryout'], connectionsOf: (w) => connected[w], tileServe: async (w, key) => tiles[w][key] ?? null });
  const a = { id: 'dv_aaaaaaaaaa' };
  const b = { id: 'dv_bbbbbbbbbb' };
  assert.equal((await serve('it_aaaaaaaaaa/v1/s1-w1024/0.png', a)).toString(), 'real');
  assert.equal(await serve('it_bbbbbbbbbb/v1/s1-w1024/0.png', a), null, 'a real-world device cannot fetch a try-out tile');
  assert.equal((await serve('it_bbbbbbbbbb/v1/s1-w1024/0.png', b)).toString(), 'try');
  assert.equal(await serve('it_aaaaaaaaaa/v1/s1-w1024/0.png', b), null, 'a try-out device cannot fetch a real tile');
  assert.equal(await serve('it_aaaaaaaaaa/v1/s1-w1024/0.png', { id: 'dv_cccccccccc' }), null, 'a device that is connected nowhere gets nothing');
});

test('the route hands the device to serve', async (t) => {
  const seen = [];
  const s = await serve(t, { serve: async (key, device) => { seen.push(device.id); return PNG; } });
  assert.equal((await s.get(URL_OK, AUTH)).status, 200);
  assert.deepEqual(seen, ['dv_aaaaaaaaaa']);
});
