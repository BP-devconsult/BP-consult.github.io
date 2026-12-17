// Shared parts of the emulator tests: the real bridge, headless Chrome, and Meta's WebXR emulator (IWER)
// in front of the BUILT room (web/). Nothing here is shipped to the headset.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeTempFolders, tempFolder } from './temp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '..', '..', '..');
export const PORT = Number(process.env.BRIDGE_PORT || 8787);
// The page comes from 127.0.0.1 and the keyboard frame from localhost: two different sites, as on the headset
// (bridge address there, GitHub Pages for the frame). Both count as secure, so WebXR and the mic work over http.
export const PAGE = `http://127.0.0.1:${PORT}`;
export const FRAME = `http://localhost:${PORT}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The bridge's keyboard log, where the room leaves its report lines (src/keyboard/report.js). */
export const KB_LOG = path.join(repoRoot, 'bridge', 'kbtest.log');
/** The log's length now: hand it to kbLogSince to read only what comes after it. */
export const kbLogLength = () => { try { return fs.statSync(KB_LOG).size; } catch { return 0; } };
/** The log's lines written since `from` (a kbLogLength), once one of them matches `want`, or after `timeout` ms. */
export async function kbLogSince(from, want = /./, timeout = 3000) {
  const read = () => { try { return fs.readFileSync(KB_LOG).subarray(from).toString('utf8').split('\n').filter(Boolean); } catch { return []; } };
  const end = Date.now() + timeout;
  while (Date.now() < end && !read().some((line) => want.test(line))) await sleep(100);
  return read();
}

const failures = [];
export function check(name, ok, detail = '') {
  console.log((ok ? '  ok    ' : '  FAIL  ') + name + (ok || !detail ? '' : '  -> ' + detail));
  if (!ok) failures.push(name);
  return ok;
}
export const failed = () => failures.slice();

async function healthy() {
  try { const r = await fetch(`${PAGE}/health`); return r.ok && (await r.text()) === 'ok'; } catch { return false; }
}

/** The stand-in speech engine of the bridge's own tests: it "hears" facts about the sound and "speaks" a tone. */
export const STAND_IN_ENGINE = path.join(repoRoot, 'bridge', 'test', 'fixtures', 'fake-engine.js');

let bridge = null;
let bridgeOptions = {};
export const bridgeLog = [];
/**
 * Starts bridge/server.js and waits until it answers. A bridge that already runs is not used: it may be running
 * older code, and its pairing code cannot be read from here.
 * options.config: settings for this run (the speech engine, for one). The bridge always reads a temporary file with
 * them (and a temporary data folder) in place of bridge/config.json. A later call without options starts the bridge the same way again.
 */
export async function startBridge(options = bridgeOptions) {
  bridgeOptions = options;
  if (await healthy()) throw new Error(`A bridge already answers at ${PAGE}. Stop it first: these tests start their own.`);
  const env = { ...process.env };
  // Always a config of its own, so that the data folder is a temporary one and never the person's.
  const file = path.join(tempFolder('room-bridge-'), 'config.json');
  fs.writeFileSync(file, JSON.stringify({ port: PORT, host: '127.0.0.1', dataDir: tempFolder('room-data-'), ...options.config }));
  env.BRIDGE_CONFIG = file;
  // The bridge's own Chrome (it draws the pages of items) cannot start as root without --no-sandbox, as in a cloud container.
  if (!env.BRIDGE_CHROME_ARGS && process.getuid?.() === 0) env.BRIDGE_CHROME_ARGS = '--no-sandbox';
  bridge = spawn(process.execPath, ['server.js'], { cwd: path.join(repoRoot, 'bridge'), stdio: ['ignore', 'pipe', 'pipe'], env });
  const keep = (b) => { bridgeLog.push(String(b)); if (bridgeLog.length > 200) bridgeLog.shift(); };
  bridge.stdout.on('data', keep); bridge.stderr.on('data', keep);
  for (let i = 0; i < 50; i++) { if (await healthy()) return { started: true }; await sleep(100); }
  throw new Error('The bridge did not start: ' + bridgeLog.join(''));
}
/** The pairing code the bridge printed last (only when this harness started it). */
export function pairingCode() {
  const all = bridgeLog.join('').match(/Pairing code: ([A-Z0-9]{8})/g);
  return all ? all[all.length - 1].slice(-8) : null;
}
let bridgeEnded = Promise.resolve();
export function stopBridge() {
  if (bridge) {
    const ending = bridge;
    bridgeEnded = new Promise((resolve) => { ending.once('exit', resolve); setTimeout(resolve, 8000).unref?.(); });
    bridge.kill();
    bridge = null;
  }
  return bridgeEnded; // resolves when the bridge has ended (it stops its own Chrome first)
}

const iwerSource = fs.readFileSync(path.join(here, '..', '..', 'node_modules', 'iwer', 'build', 'iwer.min.js'), 'utf8');

const browsers = []; // every browser openBrowser started, closed at the end if a mode left it open

/** Closes the browsers that are still open and removes the temporary folders of this run. */
async function cleanUp() {
  for (const browser of browsers.splice(0)) await browser.close().catch(() => {});
  removeTempFolders();
}

/**
 * Opens headless Chrome with the emulator installed in the top page before the room's own code runs.
 * options.inject(extra) may add its own page script (a model of the Quest keyboard, for example).
 */
export async function openBrowser({ inject = null, injectArg = null, slowStart = 0, failStarts = 0, media = false } = {}) {
  // Every outside address is blocked (rule X-8): only the two local names answer, anything else fails at once with
  // net::ERR_NAME_NOT_RESOLVED. The switch holds spaces, so it is one element here, never part of CHROME_ARGS.
  const args = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost', '--no-sandbox', '--no-proxy-server', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-certificate-errors'];
  // media: true gives the page Chrome's stand-in microphone (a beep twice a second) without a permission question;
  // a path to a .wav file makes that file the microphone's sound, played over and over.
  if (media) args.push('--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream');
  if (typeof media === 'string') args.push('--use-file-for-fake-audio-capture=' + media);
  args.push(...(process.env.CHROME_ARGS || '').split(' ').filter(Boolean));
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args, pipe: true }); // pipe: the browser ends with this process, also when it is killed outright
  browsers.push(browser);
  // As on a headset where the room's address was given the microphone before: Enter VR asks no question first
  // (mic-first.js). page.mjs's micfirst mode brings the question back with a page script of its own.
  await browser.defaultBrowserContext().setPermission(PAGE, { permission: { name: 'microphone' }, state: 'granted' });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('page error: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console error: ' + m.text()); });
  page.on('requestfailed', (r) => errors.push('request failed: ' + r.url() + ' ' + (r.failure()?.errorText || '')));
  await page.evaluateOnNewDocument((src, slowStart, failStarts) => {
    if (window.top !== window) return; // frames get no emulator
    (0, eval)(src);
    const device = new IWER.XRDevice(Object.assign({}, IWER.metaQuest3, { isSystemKeyboardSupported: true }));
    device.installRuntime({ forceInstall: true });
    // A real head is never at the exact middle of the room. At the emulator's own start (0, 1.6, 0, looking level)
    // the middle point of the floor lies exactly in the camera's plane, and Chrome's software renderer then draws
    // the whole floor wrongly: one flat colour, and in front of the lower half of the panel. A millionth of a
    // millimetre off is enough for a right picture (measured); the test headset stands 3 cm back.
    device.position.set(0, 1.6, 0.03);
    window.__dev = device;
    window.__requests = 0;
    const orig = navigator.xr.requestSession.bind(navigator.xr);
    navigator.xr.requestSession = async (...a) => {
      window.__requests++;
      window.__lastInit = a[1];
      window.__lastMode = a[0];
      if (slowStart) await new Promise((r) => setTimeout(r, slowStart)); // a headset takes a moment to start VR
      // The first `failStarts` requests are refused, as a browser does when the tap did not count for this page.
      if (window.__requests <= failStarts) throw new DOMException('The request needs a tap on this page.', 'SecurityError');
      const session = await orig(...a);
      Object.defineProperty(session, 'isSystemKeyboardSupported', { get: () => true });
      return session;
    };
  }, iwerSource, slowStart, failStarts);
  if (inject) await page.evaluateOnNewDocument(inject, injectArg);
  return { browser, page, errors };
}

/**
 * Loads the room and waits until it says it is ready. Returns false if it never does.
 * Unless the query names another one (?kb=...), the keyboard's helper frame comes from this bridge under its
 * other name: another site than the page's, as GitHub Pages is on the headset.
 */
export async function loadRoom(page, query = '', timeout = 30000) {
  const params = new URLSearchParams(query);
  if (!params.has('kb')) params.set('kb', FRAME + '/kb.html');
  if (!params.has('agent')) params.set('agent', 'fake');
  await page.goto(`${PAGE}/?${params}`, { waitUntil: 'load' });
  try { await page.waitForFunction(() => window.room && window.room.ready === true, { timeout }); return true; }
  catch { return false; }
}

/**
 * Loads the room in the real world: for the suites that start no agent and check the room's own first words
 * (room.mjs, controls.mjs). Every other suite uses loadRoom, which asks for the try-out world (?agent=fake).
 */
export function loadRealRoom(page, query = '', timeout = 30000) {
  const params = new URLSearchParams(query);
  params.set('agent', 'real');
  return loadRoom(page, params.toString(), timeout);
}

/** The helper frame (kb.html), once it has said hello and its Enter buttons can be pressed. */
export async function keyboardFrame(page, timeout = 8000) {
  await page.waitForFunction(() => window.room && window.room._test.frame.ready, { timeout });
  const frame = page.frames().find((f) => f !== page.mainFrame() && f.url().includes('kb.html'));
  await frame.waitForFunction(() => !document.getElementById('vr').disabled, { timeout });
  return frame;
}

/**
 * Pairs the page with the bridge this run started: types the code the bridge printed. Resolves to whether the
 * page is connected then.
 */
export async function pair(page) {
  await page.waitForFunction(() => !document.getElementById('pair').hidden, { timeout: 5000 }).catch(() => {});
  await page.type('#code', pairingCode() || '');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.getElementById('chat').hidden, { timeout: 5000 }).catch(() => {});
  return page.evaluate(() => !document.getElementById('chat').hidden);
}

/** Enters VR with a real tap on the helper frame's button, as on the headset. Returns the frame. */
export async function enterVR(page) {
  const frame = await keyboardFrame(page);
  await frame.click('#vr');
  await page.waitForFunction(() => window.room.mode === 'vr', { timeout: 5000 }).catch(() => {});
  check('the room is in VR', (await page.evaluate(() => window.room.mode)) === 'vr');
  await sleep(700); // a few frames, until the controllers are there
  return frame;
}

/** The emulated controllers of a page: set(hand, button, 0 or 1), press(hand, button), stick(hand, x, y). */
export function controllers(page) {
  const set = (hand, id, value) => page.evaluate((hand, id, value) => { window.__dev.controllers[hand].updateButtonValue(id, value); }, hand, id, value);
  const press = async (hand, id, hold = 250) => { await set(hand, id, 1); await sleep(hold); await set(hand, id, 0); await sleep(250); };
  const stick = (hand, x, y) => page.evaluate((hand, x, y) => { window.__dev.controllers[hand].updateAxes('thumbstick', x, y); }, hand, x, y);
  return { set, press, stick };
}

/**
 * Puts the controller (or, with `hands`, the tracked hand) of `side` `from` meters from `point` ([x, y, z] in the room),
 * on the straight way from the point to the head (`window.__dev.position`), pointing at the point. A controller's and a
 * hand's ray leave along their own -Z.
 */
export function aim(page, side, point, { hands = false, from = 0.5 } = {}) {
  return page.evaluate((side, point, hands, from) => {
    const head = window.__dev.position;
    const d = [head.x - point[0], head.y - point[1], head.z - point[2]];
    const length = Math.hypot(...d) || 1;
    const back = d.map((v) => v / length); // from the point towards the head
    // The turn that takes -Z to the way from the head to the point, which is -back: no roll.
    const from3 = [0, 0, -1], to = back.map((v) => -v);
    const dot = from3[0] * to[0] + from3[1] * to[1] + from3[2] * to[2];
    let q;
    if (dot < -0.999999) q = [0, 1, 0, 0];
    else {
      const axis = [from3[1] * to[2] - from3[2] * to[1], from3[2] * to[0] - from3[0] * to[2], from3[0] * to[1] - from3[1] * to[0]];
      q = [axis[0], axis[1], axis[2], 1 + dot];
      const n = Math.hypot(...q);
      q = q.map((v) => v / n);
    }
    const device = hands ? window.__dev.hands[side] : window.__dev.controllers[side];
    device.position.set(point[0] + back[0] * from, point[1] + back[1] * from, point[2] + back[2] * from);
    device.quaternion.set(q[0], q[1], q[2], q[3]);
  }, side, point, hands, from);
}

/** Where a controller (or hand) is and where it points: turn (left is positive), tilt up and roll, in degrees. */
export function place(page, hand, at, { turn = 0, up = 0, roll = 0 } = {}) {
  return page.evaluate((hand, at, turn, up, roll) => {
    const c = window.__dev.controllers[hand];
    const half = (deg) => (deg * Math.PI) / 360;
    // yaw, then pitch, then roll, each about the controller's own axis
    const [cy, sy, cx, sx, cz, sz] = [Math.cos(half(turn)), Math.sin(half(turn)), Math.cos(half(up)), Math.sin(half(up)), Math.cos(half(roll)), Math.sin(half(roll))];
    const q = { x: cy * sx * cz + sy * cx * sz, y: sy * cx * cz - cy * sx * sz, z: cy * cx * sz - sy * sx * cz, w: cy * cx * cz + sy * sx * sz };
    c.position.set(at[0], at[1], at[2]);
    c.quaternion.set(q.x, q.y, q.z, q.w);
  }, hand, at, turn, up, roll);
}

/** The conversation as "author: text | author: text". A long text fills several rows of the panel; here it is one again. */
export const chatText = (page) => page.evaluate(() => window.room.chat.entries.reduce((all, e) => all + (e.cont ? ' ' + e.text : (all ? ' | ' : '') + e.author + ': ' + e.text), ''));

/** A sound file for Chrome's stand-in microphone: bursts of a voice-like tone, 0.2 s on and 0.2 s off. */
export function voiceFile() {
  const rate = 48000, seconds = 2, n = rate * seconds;
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const on = Math.floor(t / 0.2) % 2 === 0;
    const v = on ? 0.2 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 660 * t)) : 0;
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  const file = path.join(tempFolder('room-mic-'), 'voice.wav');
  fs.writeFileSync(file, Buffer.concat([head, data]));
  return file;
}

/** The colour [r, g, b] of one point of what the page shows; x and y run from 0 to 1 across the window. */
export async function pixel(page, x, y) {
  const shot = await page.screenshot({ encoding: 'base64' });
  return page.evaluate(async (b64, x, y) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(Math.min(img.width - 1, Math.floor(x * img.width)), Math.min(img.height - 1, Math.floor(y * img.height)), 1, 1).data;
    return [d[0], d[1], d[2]];
  }, shot, x, y);
}

/** The brightest point (0 to 255) inside a box of the page, given in CSS pixels: text on a dark panel shows up here. */
export async function brightest(page, box) {
  const shot = await page.screenshot({ encoding: 'base64' });
  return page.evaluate(async (b64, box) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
    const w = Math.max(1, Math.min(img.width - x, Math.ceil(box.w))), h = Math.max(1, Math.min(img.height - y, Math.ceil(box.h)));
    const d = g.getImageData(x, y, w, h).data;
    let most = 0;
    for (let i = 0; i < d.length; i += 4) most = Math.max(most, (d[i] + d[i + 1] + d[i + 2]) / 3);
    return Math.round(most);
  }, shot, box);
}

/**
 * Runs the modes named on the command line (all of them when none is named) against the bridge, then reports.
 * `modes` maps a name to a function that returns the browser it opened, if any, for closing.
 * `bridgeOptions` goes to startBridge: { config } gives the bridge settings of this run's own.
 */
export async function runModes(title, modes, bridgeOptions = {}) {
  const asked = process.argv.slice(2);
  const list = asked.length ? asked : Object.keys(modes);
  const unknown = list.filter((m) => !modes[m]);
  if (unknown.length) { console.error('Unknown mode: ' + unknown.join(', ') + '. Modes: ' + Object.keys(modes).join(', ')); await cleanUp(); process.exit(2); }
  try { await startBridge(bridgeOptions); } catch (e) { console.error('FAILED: ' + (e.message || e)); stopBridge(); await cleanUp(); process.exit(2); }
  for (const mode of list) {
    console.log(title + ' emulator test: ' + mode);
    let browser = null;
    try { browser = await modes[mode](); }
    catch (e) { check(mode + ': the test ran to its end', false, e.stack || String(e)); }
    if (browser) await browser.close().catch(() => {});
  }
  await finish();
}

export async function finish() {
  stopBridge();
  await bridgeEnded; // the bridge stops its own Chrome first; its profile folder is removed after that
  await cleanUp();
  const bad = failed();
  console.log(bad.length ? `\nFAILED: ${bad.length} check(s): ${bad.join('; ')}` : '\nPASS');
  process.exit(bad.length ? 1 : 0);
}
