// The PC's Chrome (or Edge), run headless with a profile folder of its own, for drawing pages into pictures (check S3).
// - No window on the desktop (headless), no sign-ins of yours (own profile folder), and the debugging port is chosen by the
//   system and open on 127.0.0.1 only.
// - Pictures are asked for over Chrome's debugging protocol on a WebSocket. This file uses the WebSocket that Node has built in
//   (Node 22 and later), so it needs no package; a different one can be passed as `WebSocket` (tests do).
// - Scripts are switched off in every page it draws, and close() stops the process this file started and nothing else.
import { spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs';
import { MEASURE_SCRIPT } from './layout.js';

const CANDIDATES = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'];

/** Where a Windows PC puts Chrome and Edge, by the folders the environment names (the per-user install is the usual one). */
function windowsCandidates(env) {
  const out = [];
  const roots = [env.LOCALAPPDATA, env.PROGRAMFILES, env['PROGRAMFILES(X86)']].filter((r) => typeof r === 'string' && r !== '');
  for (const root of roots) {
    const base = root.replace(/[\\/]+$/, '');
    out.push(base + '\\Google\\Chrome\\Application\\chrome.exe', base + '\\Microsoft\\Edge\\Application\\msedge.exe');
  }
  return out;
}

/**
 * The first Chrome or Edge found at the usual places, or null. On Windows the folders come from the environment
 * (LOCALAPPDATA, PROGRAMFILES), so a per-user install is found; `env` is injected in tests.
 */
export function findChrome(exists = fs.existsSync, env = process.env) {
  return [...windowsCandidates(env), ...CANDIDATES].find((p) => exists(p)) ?? null;
}

const NO_CHROME = 'Chrome or Edge could not start. Install Google Chrome or Microsoft Edge on this PC, then try again.';
const START_WAIT_MS = 20000;
const CALL_WAIT_MS = 30000;

/**
 * @param {{ exe: string, profileDir: string, spawn?: Function, log?: (line: string) => void, extraArgs?: string[], WebSocket?: any,
 *   suffix?: () => string, process?: { once: Function, off: Function } }} options
 *   suffix: the ending of a fresh profile folder name, used when the first start fails (an orphaned Chrome may still hold the
 *   lock of the first folder); process: where the "bridge ends" hook is put (tests give a stand-in)
 */
export function createChrome({ exe, profileDir, spawn = nodeSpawn, log = () => {}, extraArgs = [], WebSocket = globalThis.WebSocket,
  suffix = () => Date.now().toString(36), process: proc = process } = {}) {
  let child = null;
  let port = 0;
  let browserUrl = '';
  let socket = null;
  let nextId = 1;
  const waiting = new Map();
  let startPromise = null;
  let profile = profileDir;
  let args = [];
  let endHook = null;

  const argsFor = (dir) => [
    '--headless=new',
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    '--user-data-dir=' + dir,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--disable-sync', '--mute-audio', '--hide-scrollbars', '--disable-gpu', '--disable-lcd-text', '--font-render-hint=none',
    'about:blank',
    ...extraArgs,
  ];
  args = argsFor(profile);

  /** Forget the process and the connection, so the next picture starts a new Chrome. Kills the process when it still runs. */
  function drop(c, kill) {
    if (child === c) { child = null; startPromise = null; port = 0; }
    if (socket && socket.owner === c) { const s = socket; socket = null; try { s.ws.close(); } catch { /* already closed */ } }
    if (kill && c) { try { c.kill('SIGTERM'); } catch { /* already gone */ } }
    if (child === null && endHook) { proc.off?.('exit', endHook); endHook = null; }
  }

  /** One try at starting Chrome with this profile folder. */
  function launch(dir) {
    args = argsFor(dir);
    return new Promise((resolve, reject) => {
      let settled = false;
      let me = null;
      const fail = (why) => {
        if (settled) return;
        settled = true; log('chrome: ' + why); drop(me, true); reject(new Error(NO_CHROME));
      };
      try {
        me = spawn(exe, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      } catch (e) { fail(String(e?.message ?? e)); return; }
      child = me;
      // A bridge that ends without closing leaves no Chrome behind that would hold the profile folder.
      endHook = () => { try { me.kill('SIGTERM'); } catch { /* already gone */ } };
      proc.once?.('exit', endHook);
      let seen = '';
      me.stderr?.on('data', (chunk) => {
        if (settled) return;
        seen += chunk.toString();
        const m = /DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/\S+)/.exec(seen);
        if (m) { settled = true; profile = dir; browserUrl = m[1]; port = Number(m[2]); resolve({ port }); }
      });
      me.on('error', (e) => fail(String(e?.message ?? e)));
      // After the start, an exit means Chrome died (a crash, an out-of-memory kill): the next picture starts a new one.
      me.on('exit', (code) => { if (!settled) fail('exited with code ' + code); else { log('chrome: stopped with code ' + code); drop(me, false); } });
      setTimeout(() => fail('did not answer in time'), START_WAIT_MS).unref?.();
    });
  }

  function start() {
    if (startPromise) return startPromise;
    const p = (async () => {
      try {
        return await launch(profile);
      } catch {
        // The first folder may be locked by a Chrome left over from an earlier run: start again with a fresh folder name.
        return await launch(profileDir + '-' + suffix());
      }
    })();
    startPromise = p;
    p.catch(() => { if (startPromise === p) startPromise = null; });
    return p;
  }

  function connect() {
    if (socket) return socket.ready;
    if (!WebSocket) throw new Error(NO_CHROME);
    const owner = child;
    const ws = new WebSocket(browserUrl);
    const ready = new Promise((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(Object.assign(new Error(NO_CHROME), { chromeGone: true })));
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      if (msg.id && waiting.has(msg.id)) {
        const { resolve, reject, timer } = waiting.get(msg.id);
        waiting.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result ?? {});
      }
    });
    ws.addEventListener('close', () => {
      for (const { reject, timer } of waiting.values()) { clearTimeout(timer); reject(Object.assign(new Error('Chrome closed.'), { chromeGone: true })); }
      waiting.clear();
      if (socket && socket.ws === ws) socket = null;
    });
    socket = { ws, ready, owner };
    return ready;
  }

  /** Run one picture job; when Chrome is gone (died, or cannot be reached), stop it and start a new one once. */
  async function withRestart(job) {
    try {
      return await job();
    } catch (e) {
      if (!e?.chromeGone) throw e;
      log('chrome: gone, starting it again');
      drop(child, true);
      try { return await job(); } catch (e2) { if (e2?.chromeGone) drop(child, true); throw e2; }
    }
  }

  async function send(method, params = {}, sessionId) {
    await connect();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error('Chrome took too long to draw this page.')); }, CALL_WAIT_MS);
      timer.unref?.();
      waiting.set(id, { resolve, reject, timer });
      socket.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  /**
   * Draw a page (an HTML string; scripts off, no network) and return it as a PNG.
   * @param {{ html: string, width: number, height?: number, deviceScale?: number, y?: number }} page
   *   height: the picture's height in page pixels; left out, the whole page. y: where the picture starts (default 0).
   * @returns {Promise<Buffer>}
   */
  async function screenshotHtml(page) {
    return withRestart(() => screenshotOnce(page));
  }
  async function screenshotOnce({ html, width, height, deviceScale = 1, y = 0 }) {
    await start();
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    try {
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const call = (m, p) => send(m, p, sessionId);
      await call('Page.enable');
      await call('Emulation.setScriptExecutionDisabled', { value: true });
      await call('Emulation.setDeviceMetricsOverride', { width, height: height ?? 800, deviceScaleFactor: deviceScale, mobile: false });
      const { frameTree } = await call('Page.getFrameTree');
      await call('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
      // Wait for fonts and pictures, with scripts off for the page itself: the check runs in Chrome's own isolated context.
      await call('Emulation.setScriptExecutionDisabled', { value: false });
      await call('Runtime.evaluate', {
        expression: 'Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode().catch(() => {}))]).then(() => true)',
        awaitPromise: true,
      });
      const { result } = await call('Runtime.evaluate', { expression: 'Math.ceil(document.documentElement.getBoundingClientRect().height)', returnByValue: true });
      await call('Emulation.setScriptExecutionDisabled', { value: true });
      const pageHeight = Math.max(1, result.value);
      const h = height ?? Math.max(1, pageHeight - y);
      const { data } = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y, width, height: h, scale: 1 } });
      return Buffer.from(data, 'base64');
    } finally {
      await send('Target.closeTarget', { targetId }).catch(() => {});
    }
  }

  /** The height in page pixels of a page laid out at `width`. */
  async function pageHeight(page) {
    return withRestart(() => pageHeightOnce(page));
  }
  async function pageHeightOnce({ html, width }) {
    await start();
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    try {
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const call = (m, p) => send(m, p, sessionId);
      await call('Page.enable');
      await call('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
      const { frameTree } = await call('Page.getFrameTree');
      await call('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
      const { result } = await call('Runtime.evaluate', { expression: 'Math.ceil(document.documentElement.getBoundingClientRect().height)', returnByValue: true });
      return Math.max(1, result.value);
    } finally {
      await send('Target.closeTarget', { targetId }).catch(() => {});
    }
  }

  /**
   * Load a page once and read where its marked parts are (see layout.js): the page's height in page pixels and the geometry.
   * The page's own scripts stay off (the CSP of every page forbids them and script execution is switched off while it loads); scripts are
   * allowed only for the one reading call, which runs in Chrome's own context, and are switched off again right after.
   * @param {{ html: string, width: number }} page
   * @returns {Promise<{ height: number } & object>}
   */
  async function measure(page) {
    return withRestart(() => measureOnce(page));
  }
  async function measureOnce({ html, width }) {
    await start();
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    try {
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const call = (m, p) => send(m, p, sessionId);
      await call('Page.enable');
      await call('Emulation.setScriptExecutionDisabled', { value: true });
      await call('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
      const { frameTree } = await call('Page.getFrameTree');
      await call('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
      await call('Emulation.setScriptExecutionDisabled', { value: false });
      try {
        await call('Runtime.evaluate', {
          expression: 'Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode().catch(() => {}))]).then(() => true)',
          awaitPromise: true,
        });
        const { result, exceptionDetails } = await call('Runtime.evaluate', { expression: MEASURE_SCRIPT, returnByValue: true });
        if (exceptionDetails || !result || typeof result.value !== 'object' || result.value === null) throw new Error('Chrome could not measure this page.');
        return { ...result.value, height: Math.max(1, result.value.height) };
      } finally {
        await call('Emulation.setScriptExecutionDisabled', { value: true }).catch(() => {});
      }
    } finally {
      await send('Target.closeTarget', { targetId }).catch(() => {});
    }
  }

  /** Stop the Chrome this file started. It removes nothing, not even the profile folder. */
  async function close() {
    const c = child;
    drop(c, false);
    startPromise = null;
    if (c) {
      const gone = new Promise((resolve) => { c.on?.('exit', resolve); setTimeout(resolve, 3000).unref?.(); });
      c.kill('SIGTERM');
      await gone;
      // Chrome's helper processes stop a moment after it does; give them that moment so the profile folder is free again.
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  return { start, screenshotHtml, pageHeight, measure, close, get port() { return port; }, get args() { return args.slice(); } };
}
