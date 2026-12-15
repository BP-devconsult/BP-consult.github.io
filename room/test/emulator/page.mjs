// Emulator tests for the flat page around the built room, and for what the bridge hands out.
// Build first (npm run build), then:
//   node test/emulator/page.mjs [mode ...]      (no mode: all of them)
// Modes:
//   toolbar  the space picker and the Floor button work, and they keep showing the room as it is when the space or
//            the floor is changed from elsewhere: the controller buttons in VR, the bridge, or room.* calls; the
//            Hold to talk button says why it does nothing while no bridge can hear (voice.mjs has it at work)
//   demo     the page as GitHub Pages serves it: in the repo's folder there, from the same site as the keyboard's
//            helper frame, and with no bridge. No connection is tried, there is no frame, the page shows its own
//            Enter buttons, and what is typed is shown as not sent
//   served   what the bridge hands out: the right file types, the keyboard log under any folder, and the old
//            room under /phase1/ as it is in the project
//   micfirst the microphone question comes in the flat page at Enter VR, before any session is asked for; once
//            allowed, Enter VR asks nothing more; the keyboard log marks the session that opened right after the
//            question; a start refused after the question says so, and one more press on the frame's button works
//            (the page keeps its own Enter buttons hidden)
//   survives what no page of ours sends: an address that cannot be read, a socket message that is not an object, a
//            broken socket frame, one that is too large. Each is refused or dropped, and the bridge keeps running
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openBrowser, loadRoom, enterVR, keyboardFrame, controllers, chatText, runModes, startBridge, check, sleep, aim, PAGE, repoRoot, kbLogLength, kbLogSince } from './harness.mjs';
import { KB_PAGES } from '../../src/keyboard/frame.js';

const webDir = path.join(repoRoot, 'web');

/**
 * Runs in the page before its own code: keeps every WebSocket the page makes in window.__sockets, and counts the
 * calls of getUserMedia in window.__asks.
 */
function watchSockets() {
  if (window.top !== window) return;
  window.__sockets = [];
  window.__asks = 0;
  if (navigator.mediaDevices) {
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (...a) => { window.__asks++; return ask(...a); };
  }
  const Real = window.WebSocket;
  window.WebSocket = class extends Real { constructor(...a) { super(...a); window.__sockets.push(this); } };
}

/**
 * Runs in the page before its own code: a microphone permission that the test sets (window.__mic.state, 'prompt' at
 * first) and a microphone question that waits until the test answers it with window.__mic.answer(true or false).
 * window.__mic.asked notes, for each question, how many session requests had been made before it.
 */
function stubMicrophone() {
  if (window.top !== window) return;
  const status = { state: 'prompt', onchange: null };
  const mic = window.__mic = { asked: [], stopped: 0, answer: null, status };
  mic.set = (state) => { status.state = state; if (status.onchange) status.onchange(); };
  const query = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = (what) => (what && what.name === 'microphone' ? Promise.resolve(status) : query(what));
  navigator.mediaDevices.getUserMedia = (constraints) => new Promise((resolve, reject) => {
    mic.asked.push({ requestsBefore: window.__requests, constraints });
    mic.answer = (yes) => {
      mic.answer = null;
      if (!yes) return reject(new DOMException('Permission denied', 'NotAllowedError'));
      mic.set('granted');
      resolve({ getTracks: () => [{ stop: () => { mic.stopped++; } }] });
    };
  });
}

/** Where GitHub Pages serves the built room (the folder the keyboard's helper frame comes from), and the file types it gives. */
const PAGES_HOME = new URL('.', KB_PAGES).href;
const PAGES_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.glb': 'model/gltf-binary' };

/**
 * Makes `page` see the built room at its GitHub Pages address: every request there is answered from web/, and
 * nothing goes out to the real site. Returns what was asked for outside the room's folder and what was not there.
 */
async function servePagesFromBuild(page) {
  const home = new URL(PAGES_HOME);
  const outside = [], missing = [];
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') { request.continue(); return; } // data: and blob: stay inside the page
    const asked = request.method() + ' ' + request.url();
    if (url.origin !== home.origin || !url.pathname.startsWith(home.pathname)) {
      outside.push(asked);
      request.respond({ status: 404, contentType: 'text/plain', body: 'outside the room' });
      return;
    }
    let name = decodeURIComponent(url.pathname.slice(home.pathname.length));
    if (name === '' || name.endsWith('/')) name += 'index.html';
    const file = path.join(webDir, name);
    const there = file.startsWith(webDir + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile();
    if (request.method() !== 'GET' || !there) {
      missing.push(asked);
      request.respond({ status: request.method() === 'GET' ? 404 : 405, contentType: 'text/plain', body: 'no such file' });
      return;
    }
    request.respond({ status: 200, contentType: PAGES_TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  return { outside, missing };
}

/** One plain request to the bridge, with the Origin header a page would send. */
function ask(method, pathname, { origin = null, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (origin) headers.origin = origin;
    if (body != null) { headers['content-type'] = 'text/plain'; headers['content-length'] = Buffer.byteLength(body); }
    const request = http.request(PAGE + pathname, { method, headers }, (response) => {
      const parts = [];
      response.on('data', (part) => parts.push(part));
      response.on('end', () => resolve({ status: response.statusCode, type: response.headers['content-type'] || '', body: Buffer.concat(parts) }));
    });
    request.on('error', reject);
    request.end(body == null ? undefined : body);
  });
}

/**
 * Asks the bridge for a WebSocket by hand, so that anything at all can be sent through it.
 * Resolves to { status, socket }: 101 and the open connection, or the bridge's refusal and null.
 */
function openSocket(pathname = '/ws', origin = PAGE) {
  return new Promise((resolve, reject) => {
    const headers = { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': crypto.randomBytes(16).toString('base64'), origin };
    const request = http.request(PAGE + pathname, { headers });
    request.on('upgrade', (response, socket) => { socket.on('error', () => {}); resolve({ status: response.statusCode, socket }); });
    request.on('response', (response) => { response.resume(); resolve({ status: response.statusCode, socket: null }); });
    request.on('error', reject);
    request.end();
  });
}

/**
 * One WebSocket frame as a browser sends it. `first` is its first byte: 0x81 for a whole text message.
 * `claims` lets a frame say it brings more bytes than it does.
 */
function socketFrame(first, text, claims = Buffer.byteLength(text)) {
  const size = claims < 126 ? Buffer.from([0x80 | claims])
    : claims < 65536 ? Buffer.from([0x80 | 126, claims >> 8, claims & 255])
      : Buffer.concat([Buffer.from([0x80 | 127]), Buffer.from(BigInt(claims).toString(16).padStart(16, '0'), 'hex')]);
  const mask = crypto.randomBytes(4);
  const body = Buffer.from(text);
  for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
  return Buffer.concat([Buffer.from([first]), size, mask, body]);
}

const modes = {
  async toolbar() {
    const { browser, page, errors } = await openBrowser({ inject: watchSockets });
    check('the room reports ready', await loadRoom(page));
    const bar = () => page.evaluate(() => ({
      space: document.getElementById('space').value,
      floor: document.getElementById('floor').textContent,
      mic: document.getElementById('mic').textContent,
      status: document.getElementById('status').textContent,
    }));
    const room = () => page.evaluate(() => ({ space: window.room.space, floor: window.room.floor, mic: window.room._test.mic.on }));

    const options = (await page.evaluate(() => [...document.getElementById('space').options].map((o) => o.value + '=' + o.textContent))).join(', ');
    check('the picker lists the five spaces under their phase 1 names', options === 'dusk=Dusk gradient, dawn=Dawn gradient, ocean=Ocean gradient, white=White, night=Night', options);
    let now = await bar();
    check('at the start the toolbar shows the dusk space, the floor on and the talk button', now.space === 'dusk' && now.floor === 'Floor: on' && now.mic === 'Hold to talk', JSON.stringify(now));

    // ---- the space picker ----
    await page.select('#space', 'ocean');
    check('picking Ocean puts the room into the ocean space', (await room()).space === 'ocean', (await room()).space);
    await page.evaluate(() => window.room.setEnvironment('night'));
    check('a space set from elsewhere shows in the picker', (await bar()).space === 'night', (await bar()).space);
    const refused = await page.evaluate(() => window.room.setEnvironment('nope'));
    now = await bar();
    check('an unknown space is refused and the picker stays where it is', refused === false && now.space === 'night' && (await room()).space === 'night', refused + ' ' + JSON.stringify(now));
    await page.evaluate(() => {
      const socket = window.__sockets[window.__sockets.length - 1];
      socket.onmessage({ data: JSON.stringify({ type: 'set_environment', name: 'white' }) });
    });
    check('a space the bridge asks for shows in the picker too', (await room()).space === 'white' && (await bar()).space === 'white', (await room()).space + ' / ' + (await bar()).space);

    // ---- the Floor button ----
    await page.click('#floor');
    now = await bar();
    check('the Floor button switches the floor off and says so', (await room()).floor === false && now.floor === 'Floor: off', JSON.stringify(now));
    await page.click('#floor');
    now = await bar();
    check('pressed again it switches the floor back on', (await room()).floor === true && now.floor === 'Floor: on', JSON.stringify(now));
    await page.evaluate(() => window.room.setFloor(false));
    check('a floor switched off from elsewhere shows on the button', (await bar()).floor === 'Floor: off', (await bar()).floor);
    await page.evaluate(() => window.room.setFloor(true));
    check('and so does a floor switched on', (await bar()).floor === 'Floor: on', (await bar()).floor);

    // ---- the Hold to talk button, with no bridge that can hear (this page is not paired) ----
    const button = await (await page.$('#mic')).boundingBox();
    await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2);
    await page.mouse.down();
    await sleep(600);
    await page.mouse.up();
    await sleep(300);
    now = await bar();
    const said = await chatText(page);
    check('held with no bridge that can hear, the talk button says why nothing happens', said.includes('Room: Not connected: The room is not connected to a bridge that can hear.'), said);
    check('and stays as it was, with the microphone closed', now.mic === 'Hold to talk' && (await room()).mic === false, JSON.stringify(now));

    // ---- in VR the Settings window changes the same things ----
    await enterVR(page);
    const { set } = controllers(page);
    await page.evaluate(() => window.room.settings.open());
    await sleep(500);
    await aim(page, 'right', await page.evaluate(() => window.room._test.settings.where('st-space-5')));
    await sleep(300);
    await set('right', 'trigger', 1); await sleep(150); await set('right', 'trigger', 0);
    await sleep(300);
    check('in VR, a space picked in Settings changes the room and the page\'s picker follows', (await room()).space === 'night' && (await bar()).space === 'night', (await room()).space + ' / ' + (await bar()).space);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async micfirst() {
    const status = (page) => page.evaluate(() => document.getElementById('status').textContent);
    const mic = (page) => page.evaluate(() => ({ asked: window.__mic.asked, stopped: window.__mic.stopped, requests: window.__requests, mode: window.room.mode }));
    const { browser, page, errors } = await openBrowser({ inject: stubMicrophone });
    check('the room reports ready', await loadRoom(page));
    await (await keyboardFrame(page)).click('#vr');
    await sleep(500);
    let now = await mic(page);
    check('with the microphone not yet allowed, Enter VR asks for it first', now.asked.length === 1 && now.asked[0].requestsBefore === 0, JSON.stringify(now));
    check('and the page says so', (await status(page)) === 'Allow the microphone, then the room opens.', await status(page));
    check('no session is asked for while the question is open', now.requests === 0 && now.mode !== 'vr', JSON.stringify(now));
    await (await keyboardFrame(page)).click('#vr');
    await sleep(300);
    check('a second press asks nothing more', (await mic(page)).asked.length === 1);
    const startLines = async (from) => (await kbLogSince(from, /Session started/)).filter((line) => line.includes('Session started'));
    let logFrom = kbLogLength();
    await page.evaluate(() => window.__mic.answer(true));
    await page.waitForFunction(() => window.room.mode === 'vr', { timeout: 5000 }).catch(() => {});
    now = await mic(page);
    check('once allowed, the room opens: one session request', now.mode === 'vr' && now.requests === 1, JSON.stringify(now));
    check('and the question\'s microphone is closed again at once', now.stopped === 1, JSON.stringify(now));
    let started = await startLines(logFrom);
    check('the keyboard log says this session opened right after the microphone question', started.length === 1 && started[0].includes('Session started (immersive-vr) right after the microphone question.'), started.join(' | '));
    await page.evaluate(() => window.room._test.world.exitXR());
    await page.waitForFunction(() => window.room.mode !== 'vr', { timeout: 5000 }).catch(() => {});
    await sleep(2700); // past the session control's guard against stray presses
    logFrom = kbLogLength();
    await (await keyboardFrame(page)).click('#vr');
    await page.waitForFunction(() => window.room.mode === 'vr', { timeout: 5000 }).catch(() => {});
    now = await mic(page);
    check('the next Enter VR asks nothing and enters', now.asked.length === 1 && now.mode === 'vr' && now.requests === 2, JSON.stringify(now));
    started = await startLines(logFrom);
    check('and its start line does not name the question', started.length === 1 && started[0].includes('Session started (immersive-vr). '), started.join(' | '));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    await browser.close();

    // The tap was spent on the question, as it can be on the headset: the start is refused, and one more press works.
    const second = await openBrowser({ inject: stubMicrophone, failStarts: 1 });
    check('the room reports ready', await loadRoom(second.page));
    await (await keyboardFrame(second.page)).click('#vr');
    await sleep(300);
    await second.page.evaluate(() => window.__mic.answer(true));
    await sleep(1000);
    check('a start refused after the question says the microphone is set', (await status(second.page)) === 'The microphone is set. Press Enter VR again.', await status(second.page));
    // The tap was spent, not lost: the frame's button works again, and the keyboard needs the tap there.
    check('the page keeps its own Enter buttons hidden', await second.page.evaluate(() => document.getElementById('enterVR').hidden && document.getElementById('enterAR').hidden));
    await (await keyboardFrame(second.page)).click('#vr');
    await second.page.waitForFunction(() => window.room.mode === 'vr', { timeout: 5000 }).catch(() => {});
    now = await mic(second.page);
    check('one more press on the frame\'s button enters, with no second question', now.mode === 'vr' && now.asked.length === 1 && now.requests === 2, JSON.stringify(now));
    const other = second.errors.filter((e) => !/Failed to start XR session/.test(e)); // the SDK's word on the refusal
    check('no other page errors', other.length === 0, other.slice(0, 5).join(' | '));
    return second.browser;
  },

  async demo() {
    const { browser, page, errors } = await openBrowser({ inject: watchSockets });
    const { outside, missing } = await servePagesFromBuild(page);
    await page.goto(PAGES_HOME, { waitUntil: 'load' });
    const ready = await page.waitForFunction(() => window.room && window.room.ready === true, { timeout: 30000 }).then(() => true, () => false);
    if (!check('the room reports ready at its GitHub Pages address', ready, errors.slice(0, 5).join(' | ') + ' ' + outside.concat(missing).slice(0, 5).join(' | '))) return browser;
    await sleep(2500); // a link that had tried the bridge would have tried again by now
    const seen = await page.evaluate(() => ({
      isDemo: window.room._test.link.isDemo,
      link: document.getElementById('link').hidden,
      frame: !!document.getElementById('kbframe'),
      ownVR: !document.getElementById('enterVR').hidden && !document.getElementById('enterVR').disabled,
      ownAR: !document.getElementById('enterAR').hidden && !document.getElementById('enterAR').disabled,
      sockets: window.__sockets.length,
      status: document.getElementById('status').textContent,
      panel: window.room._test.panel.statusText(),
    }));
    check('the room knows it is the demo', seen.isDemo === true, JSON.stringify(seen));
    check('no connection to a bridge was tried', seen.sockets === 0, String(seen.sockets));
    check('the corner for pairing and chat is hidden', seen.link === true, JSON.stringify(seen));
    check('there is no helper frame: it would come from this same site', seen.frame === false && page.frames().length === 1, seen.frame + ' ' + page.frames().length);
    check('the page shows its own Enter buttons, ready to press', seen.ownVR && seen.ownAR, JSON.stringify(seen));
    check('the panel says Demo and the page says Ready', seen.panel === 'Demo' && seen.status === 'Ready', JSON.stringify(seen));

    await page.select('#space', 'ocean');
    check('the toolbar works here as well', (await page.evaluate(() => window.room.space)) === 'ocean');
    await page.click('#enterVR');
    await page.waitForFunction(() => window.room.mode === 'vr', { timeout: 5000 }).catch(() => {});
    check('Enter VR on the page starts a session', (await page.evaluate(() => window.room.mode)) === 'vr');
    check('the demo never asked for the microphone', (await page.evaluate(() => window.__asks)) === 0, String(await page.evaluate(() => window.__asks)));
    await sleep(1200); // the controllers and their models arrive
    const sent = await page.evaluate(() => window.room._test.deliver('hello from the demo'));
    const talk = await chatText(page);
    check('what is typed is shown as not sent, with the reason', sent === false && talk.includes('Room: Not connected: You typed: hello from the demo') && talk.includes('This page is the demo without a bridge, so it was not sent.'), talk);
    check('every request stayed inside the room\'s own folder', outside.length === 0, outside.slice(0, 6).join(' | '));
    check('and every file asked for was there', missing.length === 0, missing.slice(0, 6).join(' | '));
    check('no connection was tried during the session either', (await page.evaluate(() => window.__sockets.length)) === 0);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },

  async served() {
    // ---- file types ----
    const types = { '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.uikitml': 'text/plain; charset=utf-8',
      '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
    const folder = path.join(webDir, 'served-test'); // web/ is build output; the next build empties it anyway
    fs.mkdirSync(folder, { recursive: true });
    try {
      for (const [ending, type] of Object.entries(types)) {
        fs.writeFileSync(path.join(folder, 'file' + ending), 'x');
        const got = await ask('GET', '/served-test/file' + ending);
        check(`a ${ending} file comes as ${type}`, got.status === 200 && got.type === type, got.status + ' ' + got.type);
      }
    } finally { fs.rmSync(folder, { recursive: true, force: true }); }
    const markup = await ask('GET', '/ui/main-panel.uikitml');
    check('the room\'s own panel markup comes as text', markup.status === 200 && markup.type === 'text/plain; charset=utf-8', markup.status + ' ' + markup.type);
    const script = await ask('GET', '/phase1/room.js');
    check('a script still comes as a script', script.status === 200 && script.type === 'text/javascript; charset=utf-8', script.status + ' ' + script.type);

    // ---- the keyboard log ----
    const mark = 'served-test ' + Date.now() + '-' + Math.random().toString(36).slice(2);
    const logFile = path.join(repoRoot, 'bridge', 'kbtest.log');
    const logged = (what) => { try { return fs.readFileSync(logFile, 'utf8').includes(mark + ' ' + what); } catch { return false; } };
    let got = await ask('POST', '/phase1/kblog', { origin: PAGE, body: `[test] ${mark} old room\n` });
    check('the old room under /phase1/ can leave its keyboard log line', got.status === 204 && logged('old room'), String(got.status));
    got = await ask('POST', '/kblog', { origin: PAGE, body: `[test] ${mark} new room\n` });
    check('the room at the top can as before', got.status === 204 && logged('new room'), String(got.status));
    got = await ask('POST', '/some/other/folder/kblog', { origin: PAGE, body: `[test] ${mark} any folder\n` });
    check('and so can a page in any other folder', got.status === 204 && logged('any folder'), String(got.status));
    got = await ask('POST', '/phase1/kblog', { origin: 'http://elsewhere.example', body: `[test] ${mark} stranger\n` });
    check('a page from another site is refused there as well', got.status === 403 && !logged('stranger'), String(got.status));
    got = await ask('POST', '/phase1/kblog', { body: `[test] ${mark} nobody\n` });
    check('and so is a post that names no page', got.status === 403 && !logged('nobody'), String(got.status));
    got = await ask('GET', '/phase1/kblog', { origin: PAGE });
    check('the log cannot be read back', got.status === 403 && got.body.length === 0, got.status + ' ' + got.body.length);
    got = await ask('GET', '/phase1/kblog.txt');
    check('a file whose name only starts like the log is just a file that is not there', got.status === 404, String(got.status));

    // ---- the files kept from phase 1 ----
    const kept = { '/phase1/': 'phase1/index.html', '/phase1/room.js': 'phase1/room.js', '/phase1/link.js': 'phase1/link.js',
      '/kb.html': 'kb.html', '/kbtest3.html': 'kbtest3.html' };
    for (const [address, name] of Object.entries(kept)) {
      const file = await ask('GET', address);
      const source = fs.readFileSync(path.join(repoRoot, 'room', 'public', name));
      check(`${address} is served as the project has it (public/${name})`, file.status === 200 && file.body.equals(source), file.status + ' ' + file.body.length + ' of ' + source.length + ' bytes');
    }
    return null;
  },

  async survives() {
    // After each try the bridge must still answer. If it does not, it is started again, so that every try is
    // judged on its own.
    const stillRuns = async (after) => {
      await sleep(300);
      const health = await ask('GET', '/health').catch(() => null);
      const runs = !!health && health.status === 200 && String(health.body) === 'ok';
      check('the bridge still runs after ' + after, runs);
      if (!runs) await startBridge();
    };

    // ---- addresses that cannot be read ----
    for (const [address, what] of [['/%', 'a lone percent sign'], ['/%00', 'a zero byte'], ['//', 'no name at all']]) {
      const got = await ask('GET', address).catch((e) => ({ status: 0, error: e.code || e.message }));
      check(`an address with ${what} (${address}) is refused as a bad request`, got.status === 400, got.status + ' ' + (got.error || ''));
      await stillRuns(`an address with ${what}`);
    }

    // ---- the socket ----
    let got = await openSocket('//').catch((e) => ({ status: 0, error: e.code || e.message }));
    check('a socket asked for at an address that cannot be read is refused', got.status === 403, got.status + ' ' + (got.error || ''));
    await stillRuns('that socket request');

    const sends = [
      ['a socket message that is the word null', socketFrame(0x81, 'null')],
      ['a socket message that is a number', socketFrame(0x81, '7')],
      ['a broken socket frame', socketFrame(0xc1, 'x')], // a bit that only a compressed message may carry
      ['a socket message of two megabytes', socketFrame(0x81, 'x', 2 * 1024 * 1024)],
    ];
    for (const [what, bytes] of sends) {
      got = await openSocket().catch((e) => ({ status: 0, error: e.code || e.message }));
      if (check('a socket opens for ' + what, got.status === 101, got.status + ' ' + (got.error || ''))) {
        got.socket.write(bytes);
        await stillRuns(what);
        got.socket.destroy();
      }
    }

    // ---- and it still does its work ----
    const home = await ask('GET', '/');
    check('afterwards the room page is still served', home.status === 200 && home.type === 'text/html; charset=utf-8', home.status + ' ' + home.type);
    got = await openSocket().catch((e) => ({ status: 0, error: e.code || e.message }));
    check('and a page can still open its socket', got.status === 101, got.status + ' ' + (got.error || ''));
    if (got.socket) got.socket.destroy();
    return null;
  },
};

await runModes('page', modes);
