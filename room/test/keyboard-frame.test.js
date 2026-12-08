// The helper frame's side of the Quest keyboard: where kb.html comes from, and the talk with it before any typing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { KB_PAGES, frameAddress, createFrameLink } from '../src/keyboard/frame.js';
import { reportAllowed, reportLine } from '../src/keyboard/report.js';
import { KB_VERSION } from '../src/keyboard/recipe.js';

const at = (href) => { const u = new URL(href); return { origin: u.origin, protocol: u.protocol, hostname: u.hostname, search: u.search }; };

test('the frame comes from GitHub Pages and its address carries the version', () => {
  assert.equal(KB_VERSION, 2);
  assert.equal(KB_PAGES, 'https://bp-devconsult.github.io/BP-consult.github.io/web/kb.html?v=2');
  assert.equal(frameAddress(at('https://bridge.example:8788/')).href, KB_PAGES);
});

test('only a local test may point the frame elsewhere', () => {
  const other = 'http://localhost:8787/kb.html';
  assert.equal(frameAddress(at('http://127.0.0.1:8787/?kb=' + encodeURIComponent(other))).href, other);
  assert.equal(frameAddress(at('http://localhost:8787/?kb=' + encodeURIComponent('http://127.0.0.1:8787/kb.html'))).href, 'http://127.0.0.1:8787/kb.html');
  assert.equal(frameAddress(at('https://bridge.example:8788/?kb=' + encodeURIComponent('https://elsewhere.example/kb.html'))).href, KB_PAGES);
});

test('no frame when it would come from the page\'s own site, or for a page opened as a file', () => {
  assert.equal(frameAddress(at('https://bp-devconsult.github.io/BP-consult.github.io/web/')), null);
  assert.equal(frameAddress(at('http://localhost:8787/?kb=' + encodeURIComponent('http://localhost:8787/kb.html'))), null);
  assert.equal(frameAddress({ origin: 'null', protocol: 'file:', hostname: '', search: '' }), null);
});

/** A frame link with everything around it faked. */
function setup({ presenting = false } = {}) {
  const calls = { posts: [], own: [], entered: [], passed: [], widths: [], busy: [] };
  const timers = [];
  const state = { presenting };
  const link = createFrameLink({
    post: (m) => calls.posts.push(m),
    isPresenting: () => state.presenting,
    onEnter: (kind) => calls.entered.push(kind),
    onMessage: (m) => calls.passed.push(m),
    showOwnEnterButtons: (on) => calls.own.push(on),
    setWidth: (px) => calls.widths.push(px),
    later: (ms, fn) => timers.push({ ms, fn }),
    busy: (ms) => calls.busy.push(ms),
  });
  const runTimers = (ms) => { for (const t of timers.filter((x) => x.ms === ms)) { timers.splice(timers.indexOf(t), 1); t.fn(); } };
  return { link, calls, timers, state, runTimers };
}

test('before the frame says hello it is not ready and nothing is posted to it', () => {
  const w = setup();
  assert.equal(w.link.ready, false);
  assert.equal(w.link.present, false);
  w.link.post({ cmd: 'open' });
  w.link.setSupport({ vr: true, ar: true });
  assert.deepEqual(w.calls.posts, []);
});

test('mounted: the page\'s own Enter buttons hide, and come back if the frame has not said hello after 4 s', () => {
  const w = setup();
  w.link.mounted();
  assert.equal(w.link.present, true);
  assert.deepEqual(w.calls.own, [false]);
  assert.deepEqual(w.timers.map((t) => t.ms), [4000]);
  w.runTimers(4000);
  assert.deepEqual(w.calls.own, [false, true]);
});

test('a frame that said hello keeps the page\'s own buttons hidden at 4 s', () => {
  const w = setup();
  w.link.mounted();
  w.link.message({ ev: 'hello', v: 2, clicked: false, w: 259 });
  w.runTimers(4000);
  assert.deepEqual(w.calls.own, [false, false]);
});

test('hello: ready with its version, as wide as its buttons, told which sessions exist, and tested for a process of its own', () => {
  const w = setup();
  w.link.mounted();
  w.link.setSupport({ vr: true, ar: false });
  w.link.message({ ev: 'hello', v: 2, clicked: true, w: 259 });
  assert.equal(w.link.ready, true);
  assert.equal(w.link.v, 2);
  assert.equal(w.link.clicked, true);
  assert.deepEqual(w.calls.widths, [261]);
  assert.deepEqual(w.calls.posts, [{ cmd: 'buttons', vr: true, ar: false }, { cmd: 'stall' }]);
  assert.equal(w.link.procText(), 'own process unknown');
});

test('hello without a version is version 1, and an odd width is left alone', () => {
  const w = setup();
  w.link.mounted();
  w.link.message({ ev: 'hello', w: 5000 });
  assert.equal(w.link.v, 1);
  assert.equal(w.link.clicked, false);
  assert.deepEqual(w.calls.widths, []);
});

test('hello during a session shows the frame\'s box at once', () => {
  const w = setup({ presenting: true });
  w.link.mounted();
  w.link.message({ ev: 'hello', v: 2, clicked: true, w: 259 });
  assert.deepEqual(w.calls.posts[0], { cmd: 'vr', on: true });
});

test('sessions that become known after hello are passed on', () => {
  const w = setup();
  w.link.mounted();
  w.link.message({ ev: 'hello', v: 2, w: 259 });
  w.calls.posts.length = 0;
  w.link.setSupport({ vr: true, ar: true });
  assert.deepEqual(w.calls.posts, [{ cmd: 'buttons', vr: true, ar: true }]);
});

test('stall test: the page blocks itself for 400 ms; a frame that kept ticking has a process of its own', () => {
  const w = setup();
  w.link.mounted();
  w.link.message({ ev: 'hello', v: 2, w: 259 });
  w.link.message({ ev: 'stall-started' });
  assert.deepEqual(w.calls.busy, [400]);
  w.link.message({ ev: 'stall', maxGap: 11.6 });
  assert.equal(w.link.procText(), 'own process yes (gap 12 ms)');
});

test('stall test: a frame that stood still is asked again, and after three times it shares the page\'s process', () => {
  const w = setup();
  w.link.mounted();
  w.link.message({ ev: 'hello', v: 2, w: 259 });
  w.calls.posts.length = 0;
  w.link.message({ ev: 'stall', maxGap: 410 });
  assert.equal(w.link.procText(), 'own process unknown (gap 410 ms)');
  w.runTimers(700);
  assert.deepEqual(w.calls.posts, [{ cmd: 'stall' }]);
  w.link.message({ ev: 'stall', maxGap: 405 });
  w.runTimers(700);
  w.link.message({ ev: 'stall', maxGap: 402 });
  assert.equal(w.link.procText(), 'own process no (gap 402 ms)');
  assert.equal(w.timers.filter((t) => t.ms === 700).length, 0, 'no fourth try');
});

test('stall test: no new try while a session runs', () => {
  const w = setup();
  w.link.mounted();
  w.link.message({ ev: 'hello', v: 2, w: 259 });
  w.calls.posts.length = 0;
  w.link.message({ ev: 'stall', maxGap: 410 });
  w.state.presenting = true;
  w.runTimers(700);
  assert.deepEqual(w.calls.posts, []);
});

test('a tap on the frame\'s Enter buttons starts the session and counts as a tap on the frame', () => {
  const w = setup();
  w.link.mounted();
  w.link.message({ ev: 'hello', v: 2, clicked: false, w: 259 });
  w.link.message({ ev: 'enter', kind: 'vr' });
  w.link.message({ ev: 'enter', kind: 'ar' });
  w.link.message({ ev: 'enter', kind: 'something else' });
  assert.deepEqual(w.calls.entered, ['vr', 'ar', 'vr']);
  assert.equal(w.link.clicked, true);
});

test('typing messages go on to the keyboard; "opened" also says whether the frame was tapped', () => {
  const w = setup();
  w.link.mounted();
  w.link.message({ ev: 'hello', v: 2, clicked: true, w: 259 });
  w.link.message({ ev: 'opened', focused: true, clicked: false });
  w.link.message({ ev: 'text', value: 'a' });
  w.link.message({ ev: 'pong', pf: true, vis: 'visible' });
  assert.deepEqual(w.calls.passed.map((m) => m.ev), ['opened', 'text', 'pong']);
  assert.equal(w.link.clicked, false);
  assert.deepEqual(w.calls.entered, []);
});

// ---------- the report lines ----------

test('report lines go to a bridge only: not on GitHub Pages, not from a plain http page on the network', () => {
  assert.equal(reportAllowed(at('https://bridge.example:8788/')), true);
  assert.equal(reportAllowed(at('http://127.0.0.1:8787/')), true);
  assert.equal(reportAllowed(at('http://localhost:8787/')), true);
  assert.equal(reportAllowed(at('https://bp-devconsult.github.io/BP-consult.github.io/web/')), false);
  assert.equal(reportAllowed(at('http://bridge.example:8787/')), false);
  assert.equal(reportAllowed({ origin: 'null', protocol: 'file:', hostname: '', search: '' }), false);
});

test('a report line carries the room\'s tag and the time', () => {
  assert.equal(reportLine('Session started', new Date('2026-12-08T01:02:03.004Z')), '[room 2026-12-08T01:02:03.004Z] Session started\n');
});
