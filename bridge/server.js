// Claude room bridge: serves the room page, pairs a headset with a one-time code, and answers over a WebSocket,
// in text and, when the speech engine is set up, aloud (voice.js, speech/). Runs the same on Windows and Linux
// (Node 20+). Secrets never go in this repo: local settings live in config.json, which git ignores.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createSpeech, resolveEngine } from './speech/index.js';
import { createVoiceSession } from './voice.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, '..', 'web');

const defaults = { port: 8787, host: '127.0.0.1', tokenHours: 12, publicHost: '', allowedOrigins: [], maxBadCodes: 5, lockSeconds: 60,
  lanPort: 0, lanCert: '', lanKey: '' }; // lanPort > 0: also serve https on the home network (see README)
// BRIDGE_CONFIG names another settings file: the tests start a bridge of their own with it.
const cfgPath = process.env.BRIDGE_CONFIG || path.join(here, 'config.json');
const config = { ...defaults, ...(fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {}) };

// ---------- pairing ----------
// 8 characters from 31 easy-to-read letters and digits (about 850 billion codes), single use.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
let pairCode = null, badCodes = 0, lockedUntil = 0;
const tokens = new Map(); // token -> expiry ms
function newPairCode() {
  pairCode = Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
  console.log(`\n  Pairing code: ${pairCode}  (single use; type it in the room page)\n`);
}
// After a few wrong codes, throw the code away and refuse pairing for a while, so guessing is useless.
function badCode() {
  if (++badCodes >= config.maxBadCodes) {
    badCodes = 0; lockedUntil = Date.now() + config.lockSeconds * 1000;
    console.log(`  ${config.maxBadCodes} wrong pairing codes: pairing locked for ${config.lockSeconds}s and a new code is below.`);
    newPairCode();
  }
}
function issueToken() {
  const t = crypto.randomBytes(32).toString('base64url');
  tokens.set(t, Date.now() + config.tokenHours * 3600_000);
  return t;
}
function tokenOk(t) {
  const exp = typeof t === 'string' && tokens.get(t);
  if (!exp) return false;
  if (exp < Date.now()) { tokens.delete(t); return false; }
  return true;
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
function answer(req, res) {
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
  lan.listen(config.lanPort, '0.0.0.0', () => console.log(`Home network: https://<this computer's Wi-Fi address>:${config.lanPort}/`));
}

// ---------- voice ----------
// One speech engine for the whole bridge (a process of its own, see speech/index.js). Every paired room is told
// what it can do, and again whenever that changes: while it loads, when it stops, when it is back.
const voiceRooms = new Set(); // one (state) => void for each paired room
const speechChoice = resolveEngine(config.speech, path.join(here, 'models'));
console.log(speechChoice.engine === 'none' ? `Voice: off. ${speechChoice.reason}` : 'Voice: on. The speech engine is loading.');
const speech = createSpeech({ ...speechChoice, log: (line) => console.log(line), onState: (state) => { for (const tell of voiceRooms) tell(state); } });

wss.on('connection', (ws) => {
  let authed = false;
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  const tellVoice = (state) => send({ type: 'voice', ...state });
  // The echo of phase 1, now also aloud. Phase 3 hands the text to a Claude agent instead.
  const answer = (text) => {
    const reply = `I heard: ${text.slice(0, 500)}`;
    send({ type: 'say', agent: 'bridge', text: reply });
    voice.say('bridge', reply);
  };
  const voice = createVoiceSession({ send, sendBinary: (data) => ws.readyState === 1 && ws.send(data), speech, onHeard: answer,
    voices: speechChoice.voices, log: (line) => console.log(line) });
  const authTimer = setTimeout(() => { if (!authed) ws.close(4001, 'auth timeout'); }, 30_000);

  // A broken frame or a message over the size limit ends that one connection (the socket library closes it).
  // Without this listener the error would stop the whole bridge.
  ws.on('error', () => {});
  ws.on('message', (raw, isBinary) => {
    if (isBinary) { if (authed) voice.binary(raw); return; } // sound. From a room that has not paired it is nobody's.
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m === null || typeof m !== 'object') return; // "null", a number, a bare text: not a message
    if (!authed) {
      if (m.type === 'hello' && tokenOk(m.token)) {
        authed = true;
      } else if (m.type === 'pair' && Date.now() < lockedUntil) {
        send({ type: 'auth_failed', locked: true }); return ws.close(4029, 'pairing locked');
      } else if (m.type === 'pair' && pairCode && sameCode(m.code, pairCode)) {
        authed = true; badCodes = 0; newPairCode(); // used up: show a fresh code for the next device
        send({ type: 'paired', token: issueToken() });
      } else {
        if (m.type === 'pair') badCode();
        send({ type: 'auth_failed' }); return ws.close(4003, 'auth failed');
      }
      clearTimeout(authTimer);
      send({ type: 'ready', bridge: 'stage2c', platform: process.platform, features: ['voices'] });
      voiceRooms.add(tellVoice);
      tellVoice(speech.state());
      send({ type: 'show_text', title: 'Connected', body: `The bridge on your ${process.platform === 'win32' ? 'Windows PC' : 'Linux machine'} is connected. Type a message to test it.` });
      return;
    }
    if (voice.message(m)) return; // talking, or stopping the voice
    if (m.type === 'chat' && typeof m.text === 'string') {
      answer(m.text);
    } else if (m.type === 'ping') {
      send({ type: 'pong', t: m.t });
    }
  });
  ws.on('close', () => { clearTimeout(authTimer); voiceRooms.delete(tellVoice); voice.close(); });
});

server.listen(config.port, config.host, () => {
  const { port } = server.address(); // the port it really got: "port": 0 in the config means any free one
  console.log(`Claude room bridge on http://${config.host}:${port}  (serving ${webRoot})`);
  console.log('Publish it to your tailnet with:  tailscale serve --bg ' + port);
  newPairCode();
});
