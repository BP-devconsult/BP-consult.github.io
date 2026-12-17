// Claude room bridge: serves the room page, pairs a headset with a one-time code, and answers over a WebSocket,
// in text and, when the speech engine is set up, aloud (voice.js, speech/). Runs the same on Windows and Linux
// (Node 20+). Secrets never go in this repo: local settings live in config.json, which git ignores.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createSpeech, resolveEngine } from './speech/index.js';
import { createVoiceSession } from './voice.js';
import { createHub, upgradeFor, worldOf, WORLDS } from './hub.js';
import { checkMessage, PROTOCOL } from '../shared/protocol.js';
import { loadConfig } from './config.js';
import { findDataFolder, prepareDataFolder, TRYOUT_FOLDER } from './store/data-folder.js';
import { createDevices } from './store/devices.js';
import { createLog } from './log.js';
import { createFolderRule } from './agents/folders.js';
import { openPreferences } from './store/preferences.js';
import { openRooms } from './rooms/rooms.js';
import { createAutosave } from './rooms/autosave.js';
import { createPlacements } from './rooms/placements.js';
import { newRoomWithContext } from './rooms/new-room.js';
import { createRoomsService } from './rooms/service.js';
import { createSessionStore } from './agents/sessions.js';
import { createRequests } from './agents/requests.js';
import { createPermissions } from './agents/permissions.js';
import { createAgents } from './agents/agents.js';
import { createAgentsService } from './agents/service.js';
import { createFakeRuntime, realTimer } from './agents/fake-runtime.js';
import { createSdkRuntime } from './agents/sdk-runtime.js';
import { createSdkInfo, createTryoutInfo } from './agents/sdk-info.js';
import { BRIEF } from './agents/brief.js';
import { createRoomTools } from './agents/room-tools.js';
import { createViewer } from './items/wiring.js';
import { createChromeProvider, lazyChrome } from './render/provider.js';
import { createTileRoute, createTileServe } from './render/route.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, '..', 'web');

// BRIDGE_CONFIG names another settings file: the tests start a bridge of their own with it.
// ---------- a start that cannot go on ----------
// The shortcut runs the bridge in a minimized window that closes when the bridge ends. So a start that cannot go on
// says why in one plain sentence (never a stack, never a path of the person's folder), keeps it in the log file when
// there is one, and in a window waits for Enter, so that the reason stays in the taskbar.
const DATA_UNREACHABLE =
  'The bridge cannot reach its data folder. Check the setting "dataDir" in config.json, then start the bridge again.';
const portTaken = (port) =>
  `Port ${port} is in use. Another program uses it, or a bridge is already running (look for a minimized window). Close that one first, then start the bridge again.`;
const portFailed = (port) => `The bridge could not open port ${port}. Start it again, and if this stays, restart the PC.`;
const portProblem = (error, port) => (error?.code === 'EADDRINUSE' ? portTaken(port) : portFailed(port));
let log = null; // made once the data folder is ready
const early = []; // the lines printed before the log exists: the log gets each of them once it is made
const earlyLine = (text) => { console.log(text); early.push(text); };
/** Ends a start that cannot go on, with code 1. Never returns. */
async function fatalStart(sentence) {
  if (log) { log.line(sentence); await log.flush(); } else console.log(sentence);
  if (process.stdout.isTTY && process.stdin.isTTY) {
    console.log('Press Enter to close this window.');
    await new Promise((done) => { process.stdin.once('data', done); process.stdin.resume(); });
  }
  process.exit(1);
}

const cfgPath = process.env.BRIDGE_CONFIG || path.join(here, 'config.json');
const { config, problems } = loadConfig(cfgPath);
if (config === null) await fatalStart(problems.join(' '));
for (const text of problems) earlyLine(text);

// The data folder never lies inside this checkout, because the repo is public (rule X-1).
const found = findDataFolder({ dataDir: config.dataDir, home: os.homedir(), checkout: path.resolve(here, '..') });
if (found.refused) await fatalStart(found.refused);
const dataDir = found.dir;
// The port is tried before any file is opened, so that a second start beside a running bridge touches nothing.
const portError = await new Promise((done) => {
  const probe = net.createServer();
  probe.once('error', done);
  probe.listen(config.port, config.host, () => probe.close(() => done(null)));
});
if (portError !== null) await fatalStart(portProblem(portError, config.port));
// A store.json that cannot be read is set aside here and named by openRooms, which builds the list of rooms again.
const prepared = {};
try { prepared.real = await prepareDataFolder(dataDir); } catch { await fatalStart(DATA_UNREACHABLE); }
// From here on every line the bridge prints goes through the log, which also keeps it in a file of the data folder.
let echo = false; // the early lines are in the window already
log = createLog({ dir: dataDir, echo: (text) => { if (echo) console.log(text); } });
for (const text of early) log.line(text);
echo = true;
await log.purge();
const line = (text) => log.line(text);

// ---------- files that were set aside (A1-1: "and the room says so") ----------
// Every sentence about a file that was set aside, at the start or later, is also told once to a headset of the world
// whose file it was: to every headset of that world that is connected, else to the first one that reaches `ready`.
// A phone is never told. The room's version holds no path: setAsideLine's path inside the data folder becomes the
// file's name.
const SET_ASIDE_LINE = /^The bridge could not read (\S+) in its data folder\. It kept that file as \S+ and started with a fresh one\. You can go on as usual\.$/;
const SET_ASIDE_TITLE = 'A file was set aside';
/** The room's version of a log line about a file that was set aside, or null for any other line. */
function setAsideNotice(text) {
  const named = SET_ASIDE_LINE.exec(text);
  if (named) return `The bridge could not read ${named[1].split('/').pop()} in its data folder. It set that file aside and started with a fresh one. You can go on as usual.`;
  return /\b(was|were) set aside\b/.test(text) ? text : null;
}
const waitingNotices = { real: [], tryout: [] }; // world -> sentences no headset has seen yet
const headsets = new Set(); // the connections of headsets that reached `ready`
const showSetAside = (body) => ({ type: 'show_text', title: SET_ASIDE_TITLE, body, level: 'trouble' });
/** Hands a log line of `world` on to its headsets when it is about a file that was set aside. */
function tellSetAside(world, text) {
  const notice = setAsideNotice(text);
  if (notice === null) return;
  const here = [...headsets].filter((c) => c.world === world);
  if (here.length === 0) waitingNotices[world].push(notice);
  else for (const conn of here) hub.outFor(world).toConn(conn, showSetAside(notice));
}
/** The log of one world: the window and the log file, and the headsets for a file that was set aside. */
const worldLine = (world) => (text) => { line(text); tellSetAside(world, text); };

// ---------- pairing ----------
// 8 characters from 31 easy-to-read letters and digits (about 850 billion codes), single use.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
let pairCode = null, badCodes = 0, lockedUntil = 0;
// Paired devices last for config.tokenDays and across restarts: one store for the whole bridge, in the real data folder.
const devices = createDevices({ dir: dataDir, tokenDays: config.tokenDays, log: worldLine('real') });
// The Chrome or Edge that draws pages for the viewer: started with the first page, closed when the bridge stops, with a profile folder of its own.
const chromeProvider = createChromeProvider({ dataDir, log: line });
function newPairCode() {
  pairCode = Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
  line(`\n  Pairing code: ${pairCode}  (single use; type it in the room page)\n`);
}
// After a few wrong codes, throw the code away and refuse pairing for a while, so guessing is useless.
function badCode() {
  if (++badCodes >= config.maxBadCodes) {
    badCodes = 0; lockedUntil = Date.now() + config.lockSeconds * 1000;
    line(`  ${config.maxBadCodes} wrong pairing codes: pairing locked for ${config.lockSeconds}s and a new code is below.`);
    newPairCode();
  }
}
const norm = (c) => (typeof c === 'string' ? c.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');
const sameCode = (a, b) => { a = norm(a); return a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)); };

// ---------- static files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.uikitml': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
// Whatever goes wrong while one request is answered (an address that cannot be read, for example) is that request's
// problem: it gets "400 Bad Request", and the bridge goes on.
function handleRequest(req, res) {
  try { answer(req, res); } catch { if (!res.headersSent) res.writeHead(400); res.end(); }
}
// The drawn tiles of the viewer: /api/items/<item>/v/<n>/tile/<k>.png?s=<size>&w=<width>, for a paired device (its token in the Authorization header).
const tileRoute = createTileRoute({
  // A device gets the tiles of the worlds it is connected to, and no other world's.
  serve: createTileServe({ worlds: WORLDS, connectionsOf: (world) => hub.connections(world), tileServe: (world, key) => viewersOf[world]?.tileServe(key) ?? null }),
  hello: (token) => devices.hello(token),
});
function answer(req, res) {
  if (tileRoute(req, res)) return;
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);
  if (p === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  if (p.endsWith('/kblog')) return keyboardTestLog(req, res); // under any folder: the old room posts to /phase1/kblog
  if (p.endsWith('/')) p += 'index.html';
  const file = path.resolve(webRoot, '.' + p);
  if (!file.startsWith(webRoot + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const headers = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' };
    // Pages ask the browser for a process of their own. The room wants that for its Quest keyboard frame (see
    // web/kb.html): on Android browsers this header is what moves a frame from another site into a separate process
    // (checked on desktop Chrome with Android's settings). The keyboard test compares both ways, so it gets the
    // header only with ?coop=1.
    const isTest = path.basename(file).startsWith('kbtest');
    if (path.extname(file) === '.html' && (!isTest || url.searchParams.get('coop') === '1')) headers['cross-origin-opener-policy'] = 'same-origin';
    res.writeHead(200, headers);
    res.end(data);
  });
}
// The keyboard test page (web/kbtest3.html) posts its event log here, and the room posts a few lines per session about
// its keyboard (counts and timings, never the typed text), so nobody has to copy a log out of the headset.
// Only a page this bridge served may post, each post is small, and the file is capped. It lands in kbtest.log (git ignores it).
function keyboardTestLog(req, res) {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  let same = false;
  try { same = new URL(req.headers.origin).host === host; } catch {}
  if (req.method !== 'POST' || !same) { res.writeHead(403); return res.end(); }
  const parts = []; let size = 0, tooBig = false;
  req.on('data', (c) => { size += c.length; if (size > 100_000) tooBig = true; else parts.push(c); });
  req.on('end', () => {
    if (tooBig) { res.writeHead(413); return res.end(); }
    const file = path.join(here, 'kbtest.log');
    try { if (fs.statSync(file).size > 2_000_000) fs.renameSync(file, path.join(here, 'kbtest-old.log')); } catch {}
    const text = Buffer.concat(parts).toString('utf8').replace(/[^\n\x20-\x7e\u00a0-\uffff]/g, '?');
    fs.appendFile(file, text, () => { res.writeHead(204); res.end(); });
  });
}
const server = http.createServer(handleRequest);

// ---------- websocket ----------
function originAllowed(origin, host) {
  if (!origin) return false;
  try {
    const o = new URL(origin);
    // With Tailscale, set publicHost in config.json to this computer's own ts.net name: only that page may connect.
    if (config.publicHost) return o.protocol === 'https:' && o.host === config.publicHost || config.allowedOrigins.includes(origin);
    return o.host === host || config.allowedOrigins.includes(origin);
  } catch { return false; }
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
// Opens the socket for a request that asks for /ws from a page that may connect (`allowed` says which), and refuses
// every other one, also one whose address cannot be read.
function socketRequests(allowed) {
  return (req, socket, head) => {
    socket.on('error', () => {}); // a connection that breaks off here must not stop the bridge
    let ok = false;
    try { ok = new URL(req.url, 'http://x').pathname === '/ws' && allowed(req); } catch {}
    if (!ok) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); return socket.destroy(); }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
  };
}
server.on('upgrade', socketRequests((req) => originAllowed(req.headers.origin, req.headers['x-forwarded-host'] || req.headers.host)));

// Home network: https straight from this computer with a self-signed certificate. No proxy in between,
// so the page must come from exactly the address the headset used.
if (config.lanPort > 0) {
  const lan = https.createServer({ cert: fs.readFileSync(path.resolve(here, config.lanCert)), key: fs.readFileSync(path.resolve(here, config.lanKey)) }, handleRequest);
  lan.on('upgrade', socketRequests((req) => req.headers.origin === `https://${req.headers.host}`));
  lan.listen(config.lanPort, '0.0.0.0', () => line(`Home network: https://<this computer's Wi-Fi address>:${config.lanPort}/`));
}

// ---------- voice ----------
// One speech engine for the whole bridge (a process of its own, see speech/index.js). Every paired room is told
// what it can do, and again whenever that changes: while it loads, when it stops, when it is back.
const voiceRooms = new Set(); // one (state) => void for each paired room
const speechChoice = resolveEngine(config.speech, path.join(here, 'models'));
line(speechChoice.engine === 'none' ? `Voice: off. ${speechChoice.reason}` : 'Voice: on. The speech engine is loading.');
const speech = createSpeech({ ...speechChoice, log: line, onState: (state) => { for (const tell of voiceRooms) tell(state); } });

// ---------- worlds ----------
// The real world uses the person's plan through the Agent SDK; the try-out world (`agent: 'fake'`) uses the scripted stand-in
// and keeps its data in the `tryout` folder. Each has its own rooms, agents and cards.
const NOT_SDK = 'The setting agents.runtime in config.json is not sdk, so the bridge cannot start an agent. Set it to sdk, then restart the bridge.';
let realRuntime;
if (config.agents.runtime !== 'sdk') {
  line(NOT_SDK);
  realRuntime = { name: 'none', start: async () => { throw new Error(NOT_SDK); } };
} else {
  realRuntime = createSdkRuntime({ claudePath: config.agents.claudePath, env: process.env });
}
const folderRule = createFolderRule({ folders: config.folders, dataDir, checkout: path.resolve(here, '..') });
for (const problem of folderRule.problems) line(problem);

const roomsOf = {}; // world -> the rooms store
const servicesOf = {}; // world -> the agents service
const viewersOf = {}; // world -> the viewer (items, tools, drawn tiles)
const worldParts = []; // what a stop closes, one entry for each world
const hub = createHub({ log: line, homeRoomId: (world) => roomsOf[world].homeRoomId() });
const parts = new Map(); // connection id -> { voice }, made when the socket opens

for (const world of WORLDS) {
  const dirW = world === 'real' ? dataDir : path.join(dataDir, TRYOUT_FOLDER);
  if (world === 'tryout') {
    try { prepared.tryout = await prepareDataFolder(dirW); } catch { await fatalStart(DATA_UNREACHABLE); }
  }
  const out = hub.outFor(world);
  const wline = worldLine(world);
  const prefs = await openPreferences({ dir: dirW, log: wline });
  const rooms = await openRooms({ dir: dirW, log: wline, storeSetAside: prepared[world].setAside[0] ?? null });
  roomsOf[world] = rooms;
  const autosave = createAutosave({ log: wline });
  const placements = createPlacements({ roomDir: rooms.roomDir, dataDir: dirW, autosave, log: wline });
  const sessions = createSessionStore({ dataDir: dirW, timer: realTimer, log: wline });
  const requests = createRequests({ dataDir: dirW, timer: realTimer, log: wline });
  const permissions = createPermissions({ preferences: prefs, folderRule });
  const runtime = world === 'real' ? realRuntime : createFakeRuntime({ timer: realTimer });
  const openList = () => rooms.list().filter((r) => r.state !== 'trashed').map((r) => ({ id: r.id, name: r.name }));
  const roomTools = {
    list: async () => openList(),
    create: async ({ name, context }) => {
      const a = context === null ? await rooms.create({ name }) : await newRoomWithContext(rooms, { name, ...context });
      if (!a.ok) throw new Error(a.reason);
      return { id: a.room.id, name: a.room.name };
    },
  };
  let viewer; // made below, once the agents exist; the brief reads it when an agent starts
  const agents = createAgents({
    dataDir: dirW, runtime, sessions, requests, permissions, folderRule, timer: realTimer,
    defaults: { model: config.agents.model, effort: config.agents.effort },
    // Every agent gets the room tools and the 13 viewer tools (undo is the person's and is not among them).
    brief: (agent, roomId) => ({
      text: BRIEF,
      tools: [
        ...createRoomTools({ roomId, rooms: roomTools, openRoom: async (id) => { out.toRoom(roomId, { type: 'command', name: 'room_open', args: { roomId: id } }); } }),
        ...viewer.toolsFor(agent, roomId),
      ],
    }),
    roomOf: (id) => rooms.get(id),
    log: wline,
  });
  await agents.open(rooms.list().map((r) => r.id));
  const agentOfPlacement = async (roomId, placementId) => (await placements.load(roomId)).find((p) => p.id === placementId && p.what.type === 'chat')?.what.id ?? null;
  viewer = createViewer({ out, dataDir: dirW, rooms, placements, prefs, requests, agents, sessions, folderRule,
    chrome: lazyChrome(chromeProvider.get), onFocus: (conn, message) => service.handle(conn, message), log: wline });
  viewersOf[world] = viewer;
  await viewer.purgeAll(); // trashed items of 30 days or more go
  const service = createAgentsService({
    out, agents, sessions, requests, permissions, folderRule,
    info: world === 'real' ? createSdkInfo({ claudePath: config.agents.claudePath, env: process.env }) : createTryoutInfo(),
    agentOfPlacement, person: viewer.personService, roomList: async () => openList(),
    speak: (conn, agent, text) => parts.get(conn.id)?.voice.say(agent, text),
    agentText: (message, conn, agentId) => viewer.itemsService.agentText(message, conn, agentId),
    log: wline,
  });
  servicesOf[world] = service;
  const roomsService = createRoomsService({ out, rooms, placements, prefs, agents: service, viewer: viewer.hooks, log: wline });
  worldParts.push({ roomsService, agents, autosave, viewer });
  // `focus` is named by the agents service and by the items service: the items service takes it and hands it on to the agents service.
  hub.use(world, { ...service, types: service.types.filter((type) => type !== 'focus') });
  hub.use(world, viewer.itemsService);
  hub.use(world, viewer.personService);
  hub.use(world, roomsService);
  // Sound: talking, the voices and the ping. What was heard goes on to the agents service (see `onHeard` below).
  hub.use(world, {
    types: ['ping', 'talk_start', 'talk_end', 'talk_cancel', 'voice_stop', 'voices_list', 'voice_set', 'voice_sample'],
    name: 'sound',
    handle(conn, m) {
      if (m.type === 'talk_start' && typeof m.sessionId === 'string') servicesOf[conn.world].talking(conn, m.sessionId);
      if (m.type === 'voice_stop') servicesOf[conn.world].silenced(conn);
      if (parts.get(conn.id).voice.message(m)) return;
      if (m.type === 'ping') out.toConn(conn, { type: 'pong', t: m.t });
    },
  });
}

const pairedSockets = new Set(); // every socket that has paired, in both worlds
const LINK_TYPES = ['devices_forget'];
for (const world of WORLDS) {
  const out = hub.outFor(world);
  hub.use(world, {
    types: LINK_TYPES,
    async handle(conn, m) {
      if (conn.device.kind === 'phone') {
        out.toConn(conn, { type: 'refused', rid: m.rid, reason: 'Only the headset can forget devices. Use the headset, or the PC.' });
        return;
      }
      const n = await devices.forgetAll();
      out.toConn(conn, { type: 'ok', rid: m.rid, result: { forgotten: n } });
      line(`The bridge forgot every paired device (${n} in all).`);
      for (const ws of [...pairedSockets]) ws.close(4003, 'devices forgotten'); // each room asks for a new code when it connects again
    },
  });
}

wss.on('connection', (ws) => {
  let settling = false, authed = false, conn = null, told = false;
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  const tellVoice = (state) => send({ type: 'voice', ...state });
  // What the sound part heard goes to the agents service of the connection's world (the voice session sends `heard` itself).
  const onHeard = (text) => {
    if (conn) Promise.resolve(servicesOf[conn.world].heard(conn, text)).catch(() => line('A heard sentence could not be handled.'));
  };
  const voice = createVoiceSession({ send, sendBinary: (data) => ws.readyState === 1 && ws.send(data), speech, onHeard,
    voices: speechChoice.voices, log: line });
  const authTimer = setTimeout(() => { if (!authed) ws.close(4001, 'auth timeout'); }, 30_000);

  // A broken frame or a message over the size limit ends that one connection (the socket library closes it).
  // Without this listener the error would stop the whole bridge.
  ws.on('error', () => {});
  const fail = (wrongCode) => {
    if (wrongCode) badCode();
    send({ type: 'auth_failed' });
    ws.close(4003, 'auth failed');
  };
  /** The room is let in: `device` is the record of its pairing, `paired` is set only right after a new pairing. */
  const join = (m, device, paired) => {
    if (ws.readyState !== 1) return; // the room left while it was being settled
    authed = true;
    clearTimeout(authTimer);
    if (paired) send({ type: 'paired', token: paired.token, deviceId: paired.deviceId, expiresAt: paired.expiresAt });
    conn = hub.connect({ device: { id: device.id, kind: device.kind, name: device.name }, world: worldOf(m), send });
    pairedSockets.add(ws);
    parts.set(conn.id, { voice });
    send({ type: 'ready', protocol: PROTOCOL, roomId: hub.homeRoomId(conn.world), bridge: 'stage2c', platform: process.platform, features: ['voices', 'viewer'] });
    voiceRooms.add(tellVoice);
    tellVoice(speech.state());
    send({ type: 'show_text', title: 'Connected', body: `The bridge on your ${process.platform === 'win32' ? 'Windows PC' : 'Linux machine'} is connected. To talk to an agent, open its chat window. To start one, press New agent in Settings.` });
    if (conn.device.kind !== 'phone') {
      headsets.add(conn);
      for (const notice of waitingNotices[conn.world].splice(0)) hub.outFor(conn.world).toConn(conn, showSetAside(notice));
    }
  };
  ws.on('message', (raw, isBinary) => {
    if (isBinary) { if (authed) voice.binary(raw); return; } // sound. From a room that has not paired it is nobody's.
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m === null || typeof m !== 'object') return; // "null", a number, a bare text: not a message
    if (!authed) {
      if (settling) return; // the room waits for `ready` before it sends anything else
      const why = checkMessage(m, 'room');
      if (why) line(`A connection sent a message the bridge refused before pairing: ${why}`);
      else if (!told && (m.type === 'hello' || m.type === 'pair')) { // an older room is told once, before anything else is answered
        const upgrade = upgradeFor(m);
        if (upgrade) send(upgrade);
        told = true;
      }
      if (!why && m.type === 'hello') {
        settling = true;
        devices.hello(m.token).then((device) => (device ? join(m, device, null) : fail(false)), () => fail(false));
      } else if (!why && m.type === 'pair' && Date.now() < lockedUntil) {
        send({ type: 'auth_failed', locked: true }); return ws.close(4029, 'pairing locked');
      } else if (!why && m.type === 'pair' && pairCode && sameCode(m.code, pairCode)) {
        settling = true;
        badCodes = 0; newPairCode(); // used up: show a fresh code for the next device
        devices.pair(m.device ?? {}).then((paired) => join(m, { id: paired.deviceId, kind: m.device?.kind === 'phone' ? 'phone' : 'headset', name: typeof m.device?.name === 'string' ? m.device.name : '' }, paired), () => fail(false));
      } else fail(m.type === 'pair');
      return;
    }
    hub.message(conn, m);
  });
  ws.on('close', () => {
    clearTimeout(authTimer); voiceRooms.delete(tellVoice); voice.close(); pairedSockets.delete(ws);
    if (conn) { hub.close(conn); parts.delete(conn.id); headsets.delete(conn); }
  });
});

// The port was free a moment ago; if another program took it since, the start ends in plain words all the same.
server.on('error', (error) => { fatalStart(portProblem(error, config.port)); });
server.listen(config.port, config.host, () => {
  const { port } = server.address(); // the port it really got: "port": 0 in the config means any free one
  line(`Claude room bridge on http://${config.host}:${port}  (serving ${webRoot})`);
  line('Publish it to your tailnet with:  tailscale serve --bg ' + port);
  newPairCode();
});

// ---------- stop ----------
// Ctrl+C in the window, closing the window (SIGHUP on Windows; Ctrl+Break is SIGBREAK) or a stop signal: take no more
// connections, save what waits, then end. Each world stops in its own try, so a throw in one skips neither the other
// world's saves nor the log. A write that sticks never keeps the window open: after 3 s the bridge ends anyway, with code 1.
const STOP_TROUBLE = 'Something could not be saved while the bridge stopped. The last saved state is kept.';
let stopping = false;
async function stopBridge() {
  if (stopping) return;
  stopping = true;
  const stuck = setTimeout(() => process.exit(1), 3000);
  stuck.unref();
  let ok = true;
  try {
    server.close();
    for (const ws of [...wss.clients]) ws.terminate();
  } catch {
    ok = false;
  }
  for (const { roomsService, agents, autosave, viewer } of worldParts) {
    try {
      roomsService.stop();
      await viewer.stop();
      await agents.close();
      await autosave.flush();
    } catch {
      ok = false;
    }
  }
  try { await chromeProvider.close(); } catch { ok = false; }
  if (!ok) line(STOP_TROUBLE);
  try { await log.flush(); } catch { ok = false; }
  process.exit(ok ? 0 : 1);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, stopBridge);
// Windows cannot send a stop signal to another program (the tests would only kill it): with BRIDGE_STOP_ON_STDIN=1 the word
// "stop" on standard input stops the bridge the same way. Never set by the shortcut or the start script.
if (process.env.BRIDGE_STOP_ON_STDIN === '1') process.stdin.on('data', (d) => { if (/stop/.test(String(d))) stopBridge(); });
