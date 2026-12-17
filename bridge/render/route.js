// The HTTPS route of the drawn tiles (A2-6): GET /api/items/<item>/v/<n>/tile/<k>.png?s=<text size>&w=<width>. Only a paired device
// may fetch a tile: it sends the pairing token in the Authorization header ("Bearer <token>"). A token in the address is never
// taken, because addresses end up in logs. The tile itself comes from the tiler's `serve`.

const PATH = /^\/api\/items\/([A-Za-z0-9_-]+)\/v\/(\d+)\/tile\/(\d+)\.png$/;
const NUMBER = /^\d+(?:\.\d+)?$/;
const WIDTH = /^\d+$/;

/**
 * The tiler's key for a tile address, or null when the address is not a tile address.
 * @param {string} pathname
 * @param {URLSearchParams} query
 * @returns {string | null}
 */
export function tileKeyOf(pathname, query) {
  const m = PATH.exec(pathname);
  const s = query.get('s');
  const w = query.get('w');
  if (!m || s === null || w === null || !NUMBER.test(s) || !WIDTH.test(w) || Number(w) < 1) return null;
  return `${m[1]}/v${m[2]}/s${s}-w${w}/${m[3]}.png`;
}

/**
 * @param {{ serve: (key: string, device: object) => Promise<Buffer | null>, hello: (token: string) => Promise<object | null> }} parts
 *   serve is the tiler's (or one that asks the tilers of both worlds); hello is `devices.hello`
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => boolean}
 *   answers true when the request was this route's (and answers it), false when it is for something else
 */
export function createTileRoute({ serve, hello }) {
  return (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { return false; }
    if (!url.pathname.startsWith('/api/items/')) return false;
    const end = (status) => { if (!res.headersSent) res.writeHead(status, { 'content-type': 'text/plain' }); res.end(); };
    if (req.method !== 'GET') { end(405); return true; }
    const bearer = /^Bearer (\S+)$/.exec(String(req.headers.authorization ?? ''));
    if (!bearer || url.searchParams.has('token')) { end(401); return true; }
    const key = tileKeyOf(url.pathname, url.searchParams);
    (async () => {
      let device = null;
      try { device = await hello(bearer[1]); } catch { device = null; }
      if (!device) return end(401);
      if (key === null) return end(404);
      let tile = null;
      try { tile = await serve(key, device); } catch { tile = null; }
      if (!tile) return end(404);
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': tile.length, 'cache-control': 'private, max-age=3600' });
      return res.end(tile);
    })().catch(() => end(404));
    return true;
  };
}

/**
 * The `serve` of the route for a bridge with two worlds: a device is given tiles of the worlds it is connected to, and no other.
 * @param {{ worlds: string[], connectionsOf: (world: string) => Array<{ device: { id: string } }>, tileServe: (world: string, key: string) => Promise<Buffer | null> }} parts
 * @returns {(key: string, device: { id: string }) => Promise<Buffer | null>}
 */
export function createTileServe({ worlds, connectionsOf, tileServe }) {
  return async (key, device) => {
    for (const world of worlds) {
      if (!connectionsOf(world).some((conn) => conn.device?.id === device?.id)) continue;
      const tile = await tileServe(world, key);
      if (tile) return tile;
    }
    return null;
  };
}
