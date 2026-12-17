// Emulator tests for the viewer (stage 3A.2): item windows, the shelf, the tiles, the controls and the rules for agents, in the built room
// on the real bridge with the scripted stand-in agent. Build first (npm run build), then:
//   node test/emulator/viewer.mjs [mode ...]      (no mode: all of them)
// Modes:
//   show         the stand-in's show tool makes an item and a window; the shelf lists it
//   types        markdown, code, table, diff and picture files from the inbox folder each open and draw tiles; an unknown file gets the "no viewer yet" card
//   scroll       a 50-page text: ten screens of scrolling ask only for new tiles, a window holds at most 6, a minimized one holds none
//   controls     close, minimize, pin, text size, face me and ask about this (a pointed line, then a chat message that carries it)
//   shelf        30 items on the shelf: it scrolls, newest first; remove sends an item to the trash
//   agent-rules  a stand-in agent cannot close the person's window but can minimize it; a sixth window in one turn raises a card; hands off stops tools;
//                a grant allows close; undo restores
//   twenty       twenty item windows stay under the drawing budget of check S13
//   this         point at the second window, say "close this": the stand-in receives that window's id
import fs from 'node:fs';
import path from 'node:path';
import { openBrowser, loadRoom, pair, enterVR, runModes, check, sleep, aim, controllers, chatText, repoRoot, startBridge, stopBridge } from './harness.mjs';
import { pathToFileURL } from 'node:url';
import { rotOf } from '../../src/windows/pose.js';
import { S13_SIZE } from '../../src/windows/s13.js';
import { tempFolder } from './temp.mjs';

const { encodePng } = await import(pathToFileURL(path.join(repoRoot, 'bridge', 'render', 'png.js')).href);

/** A folder an agent of the stand-in bridge may work in, and the data folder of the bridge (so that the inbox of a room can be found). */
export const WORK = tempFolder('vr-viewer-work-');
export let DATA = tempFolder('vr-viewer-data-');
const bridgeConfig = () => ({ config: { speech: { engine: 'none' }, folders: [WORK], dataDir: DATA } });
export const SUITE_BRIDGE = bridgeConfig();

/** Every mode starts on a bridge of its own with an empty data folder, so that no item, window or agent of an earlier mode is there. */
async function freshBridge() {
  await stopBridge();
  DATA = tempFolder('vr-viewer-data-');
  await startBridge(bridgeConfig());
}

/** Calls `fn` every 50 ms until it gives a truthy value or `ms` pass (then false). */
export async function waitFor(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() >= end) return false;
    await sleep(50);
  }
}

/** Runs code in the page with the room's test handle `t` and the arguments. */
const handleOf = (page) => (code, ...args) => page.evaluate((code, args) => new (Object.getPrototypeOf(async () => {}).constructor)('t', '...args', code)(window.room._test, ...args), code, args);

/** Opens the room on the try-out world, pairs, enters VR, starts the stand-in agent and answers the helpers of a test. */
async function openViewer({ vr = true, agent = true } = {}) {
  await freshBridge();
  const opened = await openBrowser();
  const { page, errors } = opened;
  if (process.env.VIEWER_DEBUG) page.on('console', (m) => { if (m.type() === 'error') { console.log('  [page error at ' + new Date().toISOString().slice(17, 23) + ']', m.text()); for (const a of m.args()) a.evaluate((x) => (x && x.stack) || String(x)).then((t) => console.log('    ', String(t).slice(0, 700))).catch(() => {}); } });
  check('the room reports ready', await loadRoom(page, 'agent=fake'));
  check('the page pairs with the bridge', await pair(page));
  if (vr) await enterVR(page);
  const h = handleOf(page);
  const room = await waitFor(async () => { const t = await h('return [t.windows.roomId, t.link.homeRoomId]'); return t[0] && t[0] === t[1] ? t[0] : false; }, 8000);
  check('the room opens the home room', !!room, String(room));
  // The cards (questions to the person) the bridge puts up, kept by the page so that a test can read and answer them.
  await h('window.__cards = new Map(); t.link.on("request", (m) => window.__cards.set(m.request.id, m.request)); t.link.on("request_closed", (m) => window.__cards.delete(m.requestId));');
  const inbox = path.join(DATA, 'tryout', 'rooms', String(room), 'inbox');
  fs.mkdirSync(inbox, { recursive: true });
  const view = { ...opened, h, room, inbox, ...controllers(page) };
  view.agent = agent ? await startAgent(view) : null;
  if (agent) check('the stand-in agent started', view.agent !== null);
  return view;
}

/** Starts the stand-in agent as the Start button does (the same message) and answers { agentId, sessionId }. */
async function startAgent({ page, h, room }) {
  const folders = await h('const a = await t.link.ask({ type: "setup_get" }); return a.message?.result?.folders ?? []');
  const folder = folders.find((f) => f.path && path.basename(f.path) === path.basename(WORK)) ?? folders[0];
  if (!folder) return null;
  const made = await h('const a = await t.link.ask({ type: "agent_start", name: "Ada", cwd: args[0], model: "claude-opus-5-5", permission: "ask", roomId: args[1] }); return a.ok && a.message?.result ? a.message.result : { reason: a.reason ?? a.message?.reason }', folder.path, room);
  return made.agentId ? made : null;
}

/** Says a text to the stand-in agent as the person types it. */
const say = (v, text) => v.h('return t.link.sendChat(args[0])', text);
/** The stand-in agent's tool call. */
const callTool = (v, name, input = {}) => say(v, `tool ${name} ${JSON.stringify(input)}`);
/** The texts the agent said, oldest first. */
const agentLines = (v) => v.h('return t.agents.store.rows(t.agents.roster.sessionsOf(args[0]), "Ada").filter((r) => r.author !== "You").map((r) => r.text)', v.agent.agentId);

/** Waits for a line of the agent that starts with `start` (after the rows already there: `skip`). Answers it and what follows, or ''. */
async function agentSaid(v, start, skip = 0) {
  // A message of several lines fills several rows: the line that starts with `start` and the rows after it are one text.
  const found = await waitFor(async () => {
    const rows = (await agentLines(v)).slice(skip);
    const at = rows.findIndex((l) => l.startsWith(start));
    return at < 0 ? false : rows.slice(at).join('\n');
  }, 15000);
  if (!found) return '';
  // The stand-in writes a long answer piece by piece: the text is read when it has stopped growing.
  let last = found;
  for (let i = 0; i < 20; i++) {
    await sleep(300);
    const rows = (await agentLines(v)).slice(skip);
    const at = rows.findIndex((l) => l.startsWith(start));
    const now = at < 0 ? last : rows.slice(at).join('\n');
    if (now === last) return now;
    last = now;
  }
  return last;
}

/** The cards that wait for the person: [{ id, tool, summary, ... }]. */
const cards = (v) => v.h('return [...window.__cards.values()]');
/** Answers a card as the person does with the Allow or Deny button. */
const answer = (v, requestId, choice) => v.h('return t.link.send({ type: "answer", requestId: args[0], choice: args[1] })', requestId, choice);

/** The item windows of the room: their ids in the order they were made. */
const itemWindows = (v) => v.h('return t.viewer.itemSystem.ids()');
const shown = (v, id) => v.h('return t.viewer.itemSystem.shown(args[0])', id);
const items = (v) => v.h('return t.viewer.items.list()');

/** A picture of the given size with a gradient, as PNG bytes. */
function picture(width, height) {
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 3; data[i] = (x * 255) / width; data[i + 1] = (y * 255) / height; data[i + 2] = 160; }
  return encodePng({ width, height, channels: 3, data });
}

/** Puts a file into the room's inbox folder and waits until its item is on the shelf. Answers the item or null. */
async function drop(v, name, bytes) {
  const known = (await items(v)).map((i) => i.id);
  fs.writeFileSync(path.join(v.inbox, name), bytes);
  return waitFor(async () => (await items(v)).find((i) => i.title === name && !known.includes(i.id)) ?? false, 8000).then((i) => i || null);
}

/** Opens an item from the shelf at a place ahead of the person and answers the id of its window. */
async function openFromShelf(v, itemId, at) {
  const known = await itemWindows(v);
  const answer = await v.h('return t.viewer.shelf.open(args[0], args[1])', itemId, at);
  const id = await waitFor(async () => (await itemWindows(v)).find((w) => !known.includes(w)) ?? false, 8000);
  return { answer, id: id || null };
}

/** A press of the right trigger with the ray on a point of the room. */
async function pressAt(v, point) {
  await aim(v.page, 'right', point);
  await sleep(300);
  await v.set('right', 'trigger', 1);
  await sleep(250);
  await v.set('right', 'trigger', 0);
  await sleep(300);
}
/** A press on a control of an item window (by name), with a ray, as the person does it. */
const pressControl = async (v, id, name) => pressAt(v, await v.h('return t.viewer.itemSystem.point(args[0], args[1])', id, name));
const placementOf = (v, id) => v.h('return t.windows.get(args[0])', id);
/** How far (degrees) the face of a window is turned away from the head. */
const turnedAway = (v, id) => v.h(`
  const p = t.windows.get(args[0]);
  const head = t.world.input.xr.xrOrigin.head; head.updateWorldMatrix(true, false);
  const e = head.matrixWorld.elements;
  const q = p.rot;
  const face = [2 * (q[0] * q[2] + q[3] * q[1]), 2 * (q[1] * q[2] - q[3] * q[0]), 1 - 2 * (q[0] * q[0] + q[1] * q[1])];
  const to = [e[12] - p.pos[0], e[13] - p.pos[1], e[14] - p.pos[2]];
  const dot = (face[0] * to[0] + face[1] * to[1] + face[2] * to[2]) / (Math.hypot(...face) * Math.hypot(...to));
  return Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
`, id);

/** A place for the nth window of a test: in a row ahead of the person, 0.8 m apart. */
const spot = (n, size = [0.7, 0.5]) => ({ pos: [-1.6 + (n % 5) * 0.8, 0.95 + Math.floor(n / 5) * 0.65, -1.8], rot: [0, 0, 0, 1], size });

const modes = {
  async show() {
    const v = await openViewer();
    const { page, errors } = v;
    const before = (await agentLines(v)).length;
    await callTool(v, 'show', { title: 'Notes.md', content: '# Notes\n\nHello from the stand-in agent.\n' });
    const said = await agentSaid(v, 'show answered:', before);
    check('the show tool answers with an item and a window', /is on the shelf\. Item id: it_[a-z0-9]+\. It is open in a window\. Window id: pl_[a-z0-9]+\./.test(said), said);
    const list = await waitFor(async () => { const l = await items(v); return l.length === 1 ? l : false; });
    check('the item reaches the room, made by the agent', !!list && list[0].title === 'Notes.md' && list[0].kind === 'markdown' && list[0].madeBy.type === 'agent' && list[0].madeBy.id === v.agent.agentId, JSON.stringify(list));
    const win = await waitFor(async () => (await itemWindows(v))[0] ?? false);
    check('a window of the item opens', !!win);
    const s = win ? await waitFor(async () => { const x = await shown(v, win); return x && x.loaded.length > 0 ? x : false; }, 15000) : false;
    check('the window draws the page: its tiles arrive', !!s && s.title === 'Notes.md' && s.tiles >= 1 && s.status === '', JSON.stringify(s));
    const rows = await v.h('t.viewer.openShelf(); return t.viewer.shelf.rows()');
    check('the shelf lists it with its name and its maker', rows.length === 1 && rows[0].name === 'Notes.md' && rows[0].madeBy === 'Ada', JSON.stringify(rows));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return v.browser;
  },

  async types() {
    const v = await openViewer();
    const { errors } = v;
    const markdown = '# A heading\n\nSome *words* and a list:\n\n- one\n- two\n';
    const code = 'export function add(a, b) {\n  return a + b; // plain\n}\n';
    const table = 'name,count\napples,3\npears,5\n';
    const diff = 'diff --git a/x.js b/x.js\n--- a/x.js\n+++ b/x.js\n@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 2;\n keep\n';
    const files = [['guide.md', markdown, 'markdown'], ['add.js', code, 'code'], ['counts.csv', table, 'table'], ['change.diff', diff, 'diff'], ['photo.png', picture(120, 80), 'image'], ['blob.xyz', Buffer.from([0, 1, 2, 3, 0, 255, 254, 0]), 'file']];
    let n = 0;
    for (const [name, bytes, kind] of files) {
      const item = await drop(v, name, bytes);
      check(`${name} reaches the shelf within 8 seconds as a ${kind}`, item !== null && item.kind === kind, JSON.stringify(item));
      if (!item) continue;
      const { answer, id } = await openFromShelf(v, item.id, spot(n++));
      check(`${name} opens as a window`, answer.ok === true && id !== null, JSON.stringify(answer));
      if (!id) continue;
      if (kind === 'file') {
        const s = await shown(v, id);
        check(`${name} gets the "no viewer yet" card with its name, type and size`, s.card !== null && s.card[0] === name && s.card[1].startsWith('File') && /no viewer yet/.test(s.card[2]) && s.held.length === 0 && s.tiles === 0, JSON.stringify(s));
        const said = await waitFor(async () => /no viewer yet/i.test(await chatText(v.page)), 3000);
        check('the room says "no viewer yet" for the file', !!said, (await chatText(v.page)).slice(-200));
      } else {
        const s = await waitFor(async () => { const x = await shown(v, id); return x && x.loaded.length > 0 ? x : false; }, 20000);
        check(`${name} draws tiles`, !!s && s.tiles >= 1 && s.held.length >= 1 && s.pageHeight > 0 && s.status === '', JSON.stringify(s));
      }
    }
    if (process.env.VIEWER_SHOT) { await sleep(1500); await v.page.screenshot({ path: process.env.VIEWER_SHOT }); }
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return v.browser;
  },

  async scroll() {
    const v = await openViewer();
    const { page, errors } = v;
    const urls = [];
    page.on('request', (r) => { if (/\/tile\/\d+\.png/.test(r.url())) urls.push(new URL(r.url()).pathname); });
    // About fifty pages of plain text: 46 lines of about 70 characters make a page.
    const lines = Array.from({ length: 50 * 46 }, (_, i) => `Line ${i + 1}: a fox jumps, page ${Math.floor(i / 46) + 1}.`);
    // A text so long that the page passes the limit of the drawing: the window says why in plain words and nothing crashes.
    const huge = await drop(v, 'huge.txt', Array.from({ length: 2300 }, (_, i) => `Line ${i + 1}: the quick brown fox jumps over the lazy dog, page ${Math.floor(i / 46) + 1}, and so on.`).join('\n') + '\n');
    const hugeWindow = huge ? (await openFromShelf(v, huge.id, spot(4))).id : null;
    const said = hugeWindow ? await waitFor(async () => { const x = await shown(v, hugeWindow); return /too long to draw/.test(x.status) ? x.status : false; }, 30000) : false;
    check('a page over the limit says so in plain words', said === 'This page is too long to draw. Ask for a shorter part of it, or split it into smaller files.', String(said));
    const item = await drop(v, 'fifty-pages.txt', lines.join('\n') + '\n');
    check('the 50-page text reaches the shelf', item !== null && item.kind === 'text', JSON.stringify(item));
    if (!item) return v.browser;
    const { id } = await openFromShelf(v, item.id, spot(0, [0.8, 0.6]));
    check('the window opens', id !== null);
    if (!id) return v.browser;
    const first = await waitFor(async () => { const x = await shown(v, id); return x && x.loaded.length > 0 ? x : false; }, 30000);
    check('the page is long: many tiles, the first ones held', !!first && first.tiles >= 20 && first.held.length >= 1 && first.held.length <= 6, JSON.stringify(first));
    await sleep(1500);
    const total = first ? first.tiles : 0;
    const press = (name) => v.h('return t.viewer.itemSystem.press(args[0], args[1])', id, name);
    let most = 0;
    let biggest = 0;
    const start = urls.length;
    for (let screen = 0; screen < 10; screen++) {
      const moved = await press('down');
      await sleep(700);
      const x = await shown(v, id);
      most = Math.max(most, x.held.length);
      biggest = Math.max(biggest, await v.h('return t.viewer.budget.size()'));
      if (!moved) check(`screen ${screen + 1} scrolls`, false, JSON.stringify(x));
    }
    await sleep(800);
    const after = await shown(v, id);
    const asked = urls.slice(start);
    check('ten screens moved the page down by about ten times 0.8 of the view (6,144 picture pixels)', after.offset >= 6000 && after.offset <= 6200, JSON.stringify({ offset: after.offset, scroll: after.scroll, pageHeight: after.pageHeight }));
    check('scrolling asked only for new tiles: no address twice', new Set(urls).size === urls.length, JSON.stringify(urls.slice(0, 40)));
    check('ten screens asked for fewer tiles than the page holds', asked.length > 0 && asked.length < total, JSON.stringify({ asked: asked.length, total }));
    console.log(`  info  ${total} tiles in the page, ${asked.length} asked for in ten screens, most held by the window ${most}, most in the room ${biggest}`);
    check('a window never holds more than 6 tiles', most <= 6, String(most));
    check('the room holds at most 32 tiles in all', biggest <= 32, String(biggest));
    check('the tiles in view are held and drawn', after.held.length >= 1 && after.held.some((n) => after.loaded.includes(n)), JSON.stringify(after));

    // The right stick scrolls the window under the ray by lines.
    await aim(page, 'right', await v.h('return t.viewer.itemSystem.point(args[0])', id));
    await sleep(400);
    const rest = (await shown(v, id)).offset;
    await v.stick('right', 0, 1); await sleep(500); await v.stick('right', 0, 0); await sleep(800);
    const pushed = (await shown(v, id)).offset;
    await v.stick('right', 0, -1); await sleep(500); await v.stick('right', 0, 0); await sleep(800);
    const pulled = (await shown(v, id)).offset;
    check('the stick scrolls the page under the ray, one way and back', pushed !== rest && pulled !== pushed, JSON.stringify([rest, pushed, pulled]));

    // A minimized window holds none; restoring it asks for what is in view again.
    await press('minimize');
    const minimized = await waitFor(async () => { const x = await shown(v, id); return x.minimized && x.held.length === 0 && x.loaded.length === 0 ? x : false; }, 3000);
    check('a minimized window holds no tiles', !!minimized && (await v.h('return t.viewer.budget.size()')) === 0, JSON.stringify(minimized));
    const quiet = urls.length;
    await sleep(1000);
    check('and asks for none', urls.length === quiet);
    await v.h('t.frames.restore(args[0])', id);
    const back = await waitFor(async () => { const x = await shown(v, id); return !x.minimized && x.loaded.length > 0 ? x : false; }, 10000);
    check('restoring it asks for the tiles in view again', !!back && back.held.length >= 1 && back.held.length <= 6, JSON.stringify(back));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return v.browser;
  },

  async controls() {
    const v = await openViewer();
    const { page, errors } = v;
    const urls = [];
    page.on('request', (r) => { if (/\/tile\/\d+\.png/.test(r.url())) urls.push(r.url()); });
    const poem = Array.from({ length: 12 }, (_, i) => `Verse ${i + 1} of the poem`).join('\n') + '\n';
    const item = await drop(v, 'poem.txt', poem);
    const { id } = item ? await openFromShelf(v, item.id, { pos: [-0.5, 1.35, -1.4], rot: [0, 0, 0, 1], size: [0.8, 0.6] }) : { id: null };
    check('a text item opens as a window', !!id);
    if (!id) return v.browser;
    await waitFor(async () => (await shown(v, id)).loaded.length > 0, 20000);
    const first = await shown(v, id);
    check('the window has the six controls and the two scroll buttons', JSON.stringify(first.controls) === JSON.stringify(['up', 'down', 'close', 'minimize', 'pin', 'text', 'face', 'ask']), JSON.stringify(first.controls));

    // Text size: a press makes the next step and the PC draws the item again at that size; the new tiles are asked for.
    const was = urls.length;
    await pressControl(v, id, 'text');
    const bigger = await waitFor(async () => { const x = await shown(v, id); return x.step === 4 && x.loaded.length > 0 ? x : false; }, 20000);
    const newUrls = urls.slice(was);
    check('Text size steps up, and the tiles are asked for again at the new size', !!bigger && bigger.fontPx > first.fontPx && newUrls.length >= 1 && newUrls.every((u) => u.includes('s=' + bigger.fontPx)),
      JSON.stringify([bigger && [bigger.step, bigger.fontPx], first.fontPx, newUrls]));
    check('the new size is kept in the window record', (await placementOf(v, id)).textSize !== 1);

    // Pin: the button toggles; a pinned window cannot be closed or minimized from its strip until it is unpinned.
    await pressControl(v, id, 'pin');
    check('Pin pins the window', (await placementOf(v, id)).pinned === true && (await shown(v, id)).pinned === true);
    await pressControl(v, id, 'close');
    await pressControl(v, id, 'minimize');
    check('a pinned window stays open and in view when Close and Minimize are pressed', (await itemWindows(v)).includes(id) && (await placementOf(v, id)).state === 'open');
    check('and the person is told to unpin first', /Unpin first/.test(await chatText(page)), (await chatText(page)).slice(-300));
    await pressControl(v, id, 'pin');
    check('Unpin lets it go', (await placementOf(v, id)).pinned === false);

    // Face me: turn the window away, then press; it turns to the head.
    await v.h('t.windows.move(args[0], [-0.5, 1.35, -1.4], [0, 0.5, 0, 0.8660254]); t.frames.sync();', id);
    await sleep(500);
    const away = await turnedAway(v, id);
    await pressControl(v, id, 'face');
    const faced = await waitFor(async () => (await turnedAway(v, id)) < 8, 4000);
    check('Face me turns the window to the head', away > 40 && !!faced, JSON.stringify([away, await turnedAway(v, id)]));

    // Ask about this: arm, point at a line, and the next chat message carries the selection.
    await pressControl(v, id, 'ask');
    check('Ask about this is armed', (await shown(v, id)).armed === true);
    // Where line 3 is really drawn: the bands of dark ink in the first tile.
    const bands = await v.h(`
      const rec = t.viewer.itemSystem.records.get(args[0]);
      const bmp = rec.bitmaps.get(0);
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
      const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
      const px = g.getImageData(0, 0, Math.min(600, bmp.width), bmp.height).data;
      const w = Math.min(600, bmp.width);
      const out = []; let from = -1;
      for (let y = 0; y <= bmp.height; y++) {
        let ink = false;
        if (y < bmp.height) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (px[i] + px[i + 1] + px[i + 2] < 330) { ink = true; break; } }
        if (ink && from < 0) from = y;
        if (!ink && from >= 0) { out.push([from, y]); from = -1; }
      }
      return { bands: out, offset: rec.offset, viewH: rec.viewH };
    `, id);
    check('the first tile shows the verses as bands of ink', bands.bands.length >= 3, JSON.stringify(bands.bands));
    const middle = bands.bands[2] ? (bands.bands[2][0] + bands.bands[2][1]) / 2 : 100;
    const v3 = (middle - bands.offset) / bands.viewH; // the middle of the ink of line 3
    const target = await v.h('return t.viewer.itemSystem.point(args[0], { u: 0.2, v: args[1] })', id, v3);
    await pressAt(v, target);
    const marked = await waitFor(async () => (await v.h('return t.viewer.ask.selection()')), 3000);
    check('a point on a line marks that line', !!marked && marked.kind === 'lines' && marked.lines.from === 3 && marked.lines.to === 3 && marked.itemId === item.id, JSON.stringify([marked, v3, (await chatText(page)).slice(-200), await shown(v, id)]));
    const lines = (await agentLines(v)).length;
    check('before it is sent, the chat context holds the line', (await v.h('return t.viewer.ask.context()'))?.selection?.lines?.from === 3);
    await say(v, 'what is this');
    check('the chat message carried the selection and spent it', (await v.h('return t.viewer.ask.selection()')) === null);
    await waitFor(async () => (await agentLines(v)).length > lines, 5000);
    await say(v, 'remember');
    const heard = await agentSaid(v, 'Before this you said:', lines);
    check('the stand-in agent received the pointed line, marked as data', /lines 3 to 3 of item it_[a-z0-9]+, version 1/.test(heard) && heard.includes('Verse 3 of the poem'), JSON.stringify([heard.slice(0, 800), (await agentLines(v)).slice(-4)]));

    // Minimize and Close.
    await pressControl(v, id, 'minimize');
    const mini = await waitFor(async () => (await placementOf(v, id)).state === 'minimized' && (await shown(v, id)).minimized, 4000);
    check('Minimize puts the window in the dock', !!mini);
    await v.h('t.frames.restore(args[0])', id);
    await waitFor(async () => (await placementOf(v, id)).state === 'open', 4000);
    await sleep(500);
    await pressControl(v, id, 'close');
    const gone = await waitFor(async () => !(await itemWindows(v)).includes(id) && (await placementOf(v, id)) === null, 4000);
    check('Close takes the window away, and its tiles with it', !!gone && (await v.h('return t.viewer.budget.size()')) === 0);
    check('the item stays on the shelf', (await items(v)).some((i) => i.id === item.id));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return v.browser;
  },

  async shelf() {
    const v = await openViewer();
    const { page, errors } = v;
    const shelfId = await v.h('return t.viewer.openShelf()');
    check('the shelf window opens', typeof shelfId === 'string' && (await v.h('return t.viewer.shelfSystem.ids()')).includes(shelfId));
    const pressShelf = async (region) => pressAt(v, await v.h('return t.viewer.shelfSystem.point(args[0], args[1])', shelfId, region));
    const rows = () => v.h('return t.viewer.shelfSystem.shown(args[0])', shelfId);
    check('an empty shelf says so', (await rows()).rows.length === 0 && /empty|nothing/i.test((await rows()).note), JSON.stringify(await rows()));

    // Thirty items, one after the other so that their times differ.
    const names = Array.from({ length: 30 }, (_, i) => `item-${String(i + 1).padStart(2, '0')}.txt`);
    let all = true;
    for (const name of names) all = (await drop(v, name, `The text of ${name}\n`)) !== null && all;
    check('thirty files reach the shelf from the inbox', all && (await items(v)).length === 30, String((await items(v)).length));
    const first = await rows();
    check('the shelf shows six rows, newest first', first.rows.length === 6 && first.rows.map((r) => r.name).join(',') === names.slice(24).reverse().join(','), JSON.stringify(first.rows.map((r) => r.name)));
    check('each row has the name, the maker and the time', first.rows.every((r) => r.madeBy === 'You' && r.when === 'just now' && r.icon === 'text'), JSON.stringify(first.rows[0]));
    check('the shelf counts all thirty', first.position.total === 30 && first.position.first === 0 && first.position.canUp === false && first.position.canDown === true, JSON.stringify(first.position));

    // Scroll with the buttons, then with the stick.
    await pressShelf('scroll:down');
    const one = await rows();
    check('Down scrolls a page, keeping one row for the eye', one.position.first === 5 && one.rows[0].name === 'item-25.txt', JSON.stringify([one.position, one.rows[0]]));
    for (let i = 0; i < 6; i++) await v.h('return t.viewer.shelfSystem.press(args[0], "scroll:down")', shelfId);
    const end = await rows();
    check('the end of the shelf shows the oldest item last', end.position.first === 24 && end.position.canDown === false && end.rows.at(-1).name === 'item-01.txt', JSON.stringify([end.position, end.rows.map((r) => r.name)]));
    await v.h('t.viewer.shelf.scrollTo(12)');
    await aim(page, 'right', await v.h('return t.viewer.shelfSystem.point(args[0], "row:2")', shelfId));
    await sleep(400);
    const pushed = async (y) => { await v.stick('right', 0, y); await sleep(400); await v.stick('right', 0, 0); await sleep(800); return (await rows()).position.first; };
    const down = await pushed(-1);
    const up = await pushed(1);
    check('the stick scrolls the shelf under the ray, one way and back', down !== 12 && up !== down, JSON.stringify([12, down, up]));
    await v.h('t.viewer.shelf.scrollTo(0)');
    check('and back to the top', (await rows()).rows[0].name === 'item-30.txt');

    // Open one: the person is asked where unless there is a default spot (A2-4).
    await pressShelf('row:1');
    const where = await waitFor(async () => (await cards(v)).find((c) => c.tool === 'item_open') ?? false, 5000);
    check('opening an item with no default spot asks where', !!where && /Where should item-29\.txt go\?/.test(where.summary), JSON.stringify(where));
    check('and opens nothing yet', (await itemWindows(v)).length === 0);
    if (where) await answer(v, where.id, 'allow');
    const opened = await waitFor(async () => (await itemWindows(v)).length === 1, 5000);
    check('the window opens when the person says yes', !!opened);
    await v.h('t.windows.remove(args[0]); t.frames.sync();', (await itemWindows(v))[0] ?? '');

    // Remove the newest: it goes to the trash, and the shelf closes up.
    const trash = path.join(DATA, 'tryout', 'trash');
    const trashed = () => (fs.existsSync(trash) ? fs.readdirSync(trash, { recursive: true }).length : 0);
    const before = trashed();
    await pressShelf('remove:0');
    const gone = await waitFor(async () => (await items(v)).length === 29, 5000);
    const after = await rows();
    check('Remove takes the newest item off the shelf', !!gone && after.rows[0].name === 'item-29.txt' && after.position.total === 29, JSON.stringify([after.position, after.rows[0]]));
    check('and sends it to the trash folder for 30 days', trashed() > before, `${before} -> ${trashed()}`);
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return v.browser;
  },

  async 'agent-rules'() {
    const v = await openViewer();
    const { errors } = v;
    const { agentId } = v.agent;
    /** The agent calls one tool; answers the line it says about the call. */
    const ask = async (name, input) => {
      const skip = (await agentLines(v)).length;
      await callTool(v, name, input);
      return agentSaid(v, name + ' ', skip);
    };
    const open = (id) => v.h('return t.windows.get(args[0])', id);

    // The person's window.
    const doc = await drop(v, 'mine.md', '# Mine\n\nThe person opened this window.\n');
    const { id: W } = doc ? await openFromShelf(v, doc.id, spot(0)) : { id: null };
    check('the person opens a window', !!W);
    if (!W) return v.browser;
    check('its owner is the person', (await open(W)).owner.type === 'you');

    // A2-13: closing the person's window is refused, minimizing it is not.
    const closed = await ask('close', { windowId: W });
    check('an agent that closes the person\'s window is refused with the reason', /opened by the person, so closing it needs a grant/.test(closed), closed);
    check('and the window is still open', (await itemWindows(v)).includes(W) && (await open(W)).state === 'open');
    const mini = await ask('minimize', { windowId: W });
    check('the agent may minimize it', /is minimized/.test(mini), mini);
    check('and the window is minimized in the room, holding no tiles', !!(await waitFor(async () => (await open(W)).state === 'minimized' && (await shown(v, W)).minimized && (await shown(v, W)).held.length === 0, 4000)));
    check('the agent may bring it back', /./.test(await ask('restore', { windowId: W })) && !!(await waitFor(async () => (await open(W)).state === 'open', 4000)));

    // A2-13: the sixth window of one turn asks the person first.
    const six = Array.from({ length: 6 }, (_, i) => ({ name: 'show', input: { title: `six-${i + 1}.md`, content: `# Window ${i + 1}\n` } }));
    const before = (await itemWindows(v)).length;
    await say(v, 'tools ' + JSON.stringify(six));
    const card = await waitFor(async () => (await cards(v)).find((c) => c.tool === 'place') ?? false, 40000);
    check('the sixth window in one turn raises a card', !!card && card.kind === 'ask_first' && /more than five windows/.test(card.summary), JSON.stringify(card));
    const five = await waitFor(async () => (await itemWindows(v)).length === before + 5, 20000);
    check('five windows opened before the card', !!five, String((await itemWindows(v)).length - before));
    check('the sixth has not opened while the person has not answered', (await itemWindows(v)).length === before + 5);
    if (card) await answer(v, card.id, 'deny');
    const said = await agentSaid(v, 'show answered: six-6.md is on the shelf', 0);
    check('a no keeps the sixth window shut, and the item is on the shelf', /No window was opened: The person said no/.test(said) && (await itemWindows(v)).length === before + 5 && (await items(v)).some((i) => i.title === 'six-6.md'), said);
    for (const id of (await itemWindows(v)).filter((id) => id !== W)) await v.h('t.windows.remove(args[0])', id);
    await v.h('t.frames.sync()');

    // A2-16: hands off stops the tools; show still shelves.
    await v.h('return t.link.send({ type: "hands", off: true })');
    await sleep(600);
    const off = await ask('minimize', { windowId: W });
    check('hands off stops the room tools', /Hands off is on\. Wait for hands on\./.test(off) && (await open(W)).state === 'open', off);
    const shelved = await ask('show', { title: 'waiting.md', content: '# Waiting\n' });
    check('while hands off, show puts it on the shelf and opens no window', /waiting\.md is on the shelf/.test(shelved) && /Hands off is on, so no window was opened/.test(shelved) && (await itemWindows(v)).length === 1, shelved);
    await v.h('return t.link.send({ type: "hands", off: false })');
    await sleep(600);
    const on = await ask('minimize', { windowId: W });
    check('hands on lets the tools work again', /is minimized/.test(on), on);
    await ask('restore', { windowId: W });
    await waitFor(async () => (await open(W)).state === 'open', 4000);

    // A2-14 and A2-15: a grant allows close; undo brings the window back.
    const where = (await open(W)).pos;
    await v.h('return t.link.send({ type: "grant", agentId: args[0], right: "close_windows", minutes: 60 })', agentId);
    await sleep(600);
    const closedNow = await ask('close', { windowId: W });
    check('with a grant, close works', /The window is closed/.test(closedNow) && !!(await waitFor(async () => (await open(W)) === null, 4000)), closedNow);
    await v.h('return t.link.send({ type: "undo" })');
    const back = await waitFor(async () => (await open(W)) ?? false, 5000);
    check('undo brings the window back where it was', !!back && back.pos.every((x, i) => Math.abs(x - where[i]) < 1e-6) && back.state === 'open', JSON.stringify(back));
    check('and it draws again', !!(await waitFor(async () => { const x = await shown(v, W); return x && x.loaded.length > 0; }, 20000)));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return v.browser;
  },

  async twenty() {
    // The budget of check S13 (src/windows/s13.js, windows.mjs twenty): twenty windows on an arc add at most 160 draw calls to the room without them.
    const v = await openViewer({ vr: false });
    const { page, errors } = v;
    const calls = () => page.evaluate(() => window.room._test.world.renderer.info.render.calls);
    await sleep(800);
    const base = await calls();
    const opened = [];
    for (let i = 0; i < 20; i++) {
      const item = await drop(v, `twenty-${String(i + 1).padStart(2, '0')}.md`, `# Window ${i + 1}\n\nSome words for window ${i + 1}.\n`);
      if (!item) break;
      const yaw = (((i % 5) - 2) * 22 * Math.PI) / 180;
      const at = { pos: [2 * Math.sin(yaw), 0.85 + Math.floor(i / 5) * 0.45, -2 * Math.cos(yaw)], rot: rotOf(0 - yaw, 0), size: [...S13_SIZE] };
      const { id } = await openFromShelf(v, item.id, at);
      if (id) opened.push(id);
    }
    check('twenty item windows open', opened.length === 20, String(opened.length));
    const drawn = await waitFor(async () => {
      const all = await Promise.all(opened.map((id) => shown(v, id)));
      return all.every((x) => x && x.loaded.length > 0) ? all : false;
    }, 60000);
    check('every one of them draws its page', !!drawn);
    await sleep(1500);
    const twenty = await calls();
    const info = await v.h('return { windows: t.windows.list().length, tiles: t.viewer.budget.size() }');
    console.log(`  info  draw calls: ${base} before, ${twenty} with twenty item windows (${twenty - base} more); ${info.tiles} tiles held`);
    check('twenty item windows add at most 160 draw calls', twenty - base <= 160, `before ${base}, with twenty windows ${twenty}, so ${twenty - base} more`);
    check('and hold at most 32 tiles in all', info.tiles <= 32 && info.windows === 20, JSON.stringify(info));
    check('the room has no room for a 21st window', await v.h('return t.windows.open({ what: { type: "item", id: null }, pos: [0, 1, -1], rot: [0, 0, 0, 1], size: [0.5, 0.4] }).refused') === 'full');
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return v.browser;
  },

  async this() {
    const v = await openViewer();
    const { page, errors } = v;
    const a = await drop(v, 'first.md', '# First\n');
    const b = await drop(v, 'second.md', '# Second\n');
    const A = a ? (await openFromShelf(v, a.id, { pos: [-0.9, 1.35, -1.5], rot: [0, 0, 0, 1], size: [0.7, 0.5] })).id : null;
    const B = b ? (await openFromShelf(v, b.id, { pos: [0.9, 1.35, -1.5], rot: [0, 0, 0, 1], size: [0.7, 0.5] })).id : null;
    check('two windows open', !!A && !!B && A !== B);
    if (!A || !B) return v.browser;
    // The right ray rests on the second window; the room reports what it points at at most twice a second.
    await aim(page, 'right', await v.h('return t.viewer.itemSystem.point(args[0])', B));
    const pointed = await waitFor(async () => (await v.h('return t.viewer.itemSystem.pointer()'))?.placementId === B, 3000);
    check('the ray is on the second window', !!pointed);
    await sleep(900);
    const lines = (await agentLines(v)).length;
    await say(v, 'close this');
    await waitFor(async () => (await agentLines(v)).length > lines, 8000);
    const skip = (await agentLines(v)).length;
    await say(v, 'remember');
    const heard = await agentSaid(v, 'Before this you said:', skip);
    check('the stand-in is told the window the person points at: the second one', heard.includes(`window ${B}`) && heard.includes(`item ${b.id}`) && !heard.includes(A), heard.slice(0, 400));
    check('and "close this" itself reaches it unchanged', heard.includes('"close this'));

    // The stand-in acts on the id it was given (with a grant, as the person's windows need one): the second window closes, the first stays.
    const given = /window (pl_[a-z0-9]{10})/.exec(heard)?.[1];
    await v.h('return t.link.send({ type: "grant", agentId: args[0], right: "close_windows", minutes: 60 })', v.agent.agentId);
    await sleep(600);
    const skip2 = (await agentLines(v)).length;
    await callTool(v, 'close', { windowId: given });
    await agentSaid(v, 'close answered:', skip2);
    const closed = await waitFor(async () => !(await itemWindows(v)).includes(B), 5000);
    check('closing the window it was told closes the second window and not the first', !!closed && (await itemWindows(v)).includes(A));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return v.browser;
  },
};

await runModes('viewer', modes, SUITE_BRIDGE);
