// The Quest keyboard recipe, run against a fake headset: a fake clock, a fake page box, a fake helper frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CLOSE_CONFIRM_MS, createKeyboard, KB_VERSION } from '../src/keyboard/recipe.js';
import { createWaits } from '../src/keyboard/waits.js';

/** A room with nothing real in it. `focused` is what document.hasFocus() answers during the session. */
function setup({ focused = false, frame = {}, keyboard = true, session = true } = {}) {
  const clock = { t: 1000 };
  const waits = createWaits(() => clock.t);
  const calls = { box: [], posts: [], typing: [], notices: [], sent: [], reports: [], dropFocus: 0 };
  const state = {
    focused,
    session: session ? { visibilityState: 'visible', isSystemKeyboardSupported: keyboard } : null,
    boxValue: '',
  };
  const frameState = Object.assign({
    present: true, ready: true, v: KB_VERSION, clicked: true,
    procText: () => 'own process yes (gap 12 ms)',
    post(m) { calls.posts.push(m); },
  }, frame);
  const env = {
    box: {
      show(on) { calls.box.push(on ? 'show' : 'hide'); },
      focus() { calls.box.push('focus'); },
      blur() { calls.box.push('blur'); },
      get value() { return state.boxValue; },
      set value(v) { state.boxValue = v; calls.box.push('value=' + v); },
    },
    doc: { hasFocus: () => state.focused, visibilityState: () => 'visible', dropFocus() { calls.dropFocus++; } },
    frame: frameState,
    session: () => state.session,
    browser: () => 'OculusBrowser/158.0.0.21.14',
    after: waits.after, cancel: waits.cancel, now: () => clock.t,
    ui: {
      typing(text, active) { calls.typing.push([text, active]); },
      notice(title, body) { calls.notices.push(title + ' | ' + body); },
    },
    send(text) { calls.sent.push(text); },
    report(line) { calls.reports.push(line); },
  };
  const kb = createKeyboard(env);
  /** Lets `ms` milliseconds pass, in steps of 10, as the room's own 100 ms tick and render loop would. */
  const advance = (ms) => { for (let left = ms; left > 0; left -= 10) { clock.t += 10; waits.run(); } };
  const view = (v) => { state.session.visibilityState = v; kb.visibility(v); };
  const posts = (cmd) => calls.posts.filter((m) => m.cmd === cmd).length;
  const focusCalls = () => calls.box.filter((c) => c === 'focus').length;
  return { kb, env, calls, state, clock, advance, view, posts, focusCalls };
}

/** One whole use on a Quest: trigger on the bar, keyboard up, handover, typing, check mark. */
function questUse(w, text) {
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  let typed = '';
  for (const ch of text) {
    typed += ch;
    w.kb.frameMessage({ ev: 'key', code: 229 });
    w.kb.frameMessage({ ev: 'text', value: typed });
  }
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS); // the room makes sure the keyboard is really gone
  w.kb.frameMessage({ ev: 'closed', value: typed, pf: true, vis: 'visible' });
}
const lastReport = (w) => w.calls.reports[w.calls.reports.length - 1] || '';
const lastNotice = (w) => w.calls.notices[w.calls.notices.length - 1] || '';

test('quest path: the page box opens the keyboard, the frame box takes the typing, the text is sent once', () => {
  const w = setup();
  w.kb.select(true);
  assert.deepEqual(w.calls.box, ['show', 'value=', 'blur', 'focus'], 'the box is emptied, then blur, then focus, inside the select');
  assert.equal(w.kb.typing, true);
  assert.deepEqual(w.calls.typing.at(-1), ['', true]);
  w.view('visible-blurred');
  w.advance(390);
  assert.equal(w.posts('open'), 0, 'no handover before 400 ms');
  w.advance(10);
  assert.deepEqual(w.calls.posts, [{ cmd: 'open' }], 'at +400 ms the frame is asked to take over');
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  for (const value of ['a', 'ab', 'abc']) w.kb.frameMessage({ ev: 'text', value });
  assert.deepEqual(w.calls.typing.at(-1), ['abc', true], 'the bar shows what is typed');
  w.view('visible');
  assert.equal(w.posts('close'), 0, 'not at once: the keyboard may only flicker');
  w.advance(CLOSE_CONFIRM_MS);
  assert.equal(w.posts('close'), 1, 'the frame is asked for its last word');
  assert.deepEqual(w.calls.sent, [], 'nothing is sent before the frame answered');
  w.kb.frameMessage({ ev: 'closed', value: 'abc', pf: true, vis: 'visible' });
  assert.deepEqual(w.calls.sent, ['abc']);
  assert.equal(w.kb.typing, false);
  assert.deepEqual(w.calls.typing.at(-1), ['', false]);
  assert.equal(w.focusCalls(), 1, 'the page box was focused exactly once');
  assert.equal(w.calls.dropFocus, 1, 'the focus goes back to the page itself');
  const line = lastReport(w);
  assert.match(line, /Closed by: keyboard closed\./);
  assert.match(line, /Box: frame box, own process yes \(gap 12 ms\)\./);
  assert.match(line, /Text updates: 3\./);
  assert.match(line, /Text length 3, keyboard seen true\./);
  assert.match(line, /frame box took over 400 ms after the keyboard came up \(frame tapped yes, frame page focused\)/);
  assert.match(line, /Page was open: NOT focused; keyboard up: NOT focused; handover: NOT focused; visible: NOT focused; close: NOT focused/);
  w.advance(3000);
  assert.deepEqual(w.calls.sent, ['abc'], 'and it is sent only once');
});

test('fixed path: a page that stays focused keeps the typing, no handover', () => {
  const w = setup({ focused: true });
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(600);
  assert.equal(w.posts('open'), 0);
  w.state.boxValue = 'hi';
  w.kb.boxKey(72, false);
  w.kb.boxInput('hi');
  assert.deepEqual(w.calls.typing.at(-1), ['hi', true]);
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS);
  assert.deepEqual(w.calls.sent, ['hi']);
  const line = lastReport(w);
  assert.match(line, /Box: page box, own process yes/);
  assert.match(line, /page counts as focused, no handover/);
  assert.match(line, /Key presses: 0 empty, 1 other, 0 seen by the page itself\. Text updates: 1\./);
  assert.doesNotMatch(line, /took over/);
});

test('no frame: lost text is explained by the helper frame that did not load', () => {
  const w = setup({ frame: { present: true, ready: false } });
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  assert.equal(w.posts('open'), 0, 'there is no frame to hand over to');
  for (let i = 0; i < 4; i++) w.kb.boxKey(229, false); // empty key presses are all that reaches an unfocused page
  w.view('visible');
  assert.equal(w.kb.typing, true, 'the text may still be on its way');
  w.advance(CLOSE_CONFIRM_MS + 1490);
  assert.equal(w.kb.typing, true, 'the room looks for it for 1.5 s');
  w.advance(10);
  assert.equal(w.kb.typing, false);
  assert.deepEqual(w.calls.sent, []);
  assert.match(lastNotice(w), /^Keyboard closed \| The keyboard was used, but its text did not reach the room\.\nThe small helper frame from GitHub Pages did not load \(it needs internet\)\. Without it this browser drops the text\.\nClosed by: keyboard closed\. Box: page box, no frame\. Key presses: 4 empty, 0 other, 0 seen by the page itself\. Text updates: 0\.$/);
  assert.match(lastReport(w), /no frame to hand the typing to/);
});

test('did not open: after 3500 ms the room says the keyboard did not open', () => {
  const w = setup();
  w.kb.select(true);
  w.advance(3490);
  assert.equal(w.kb.typing, true);
  w.advance(10);
  assert.equal(w.kb.typing, false);
  assert.match(lastNotice(w), /^Quest keyboard \| The keyboard did not open\.\nClosed by: keyboard did not open\./);
  assert.match(lastReport(w), /keyboard seen false/);
  assert.deepEqual(w.calls.sent, []);
});

test('second use: two full uses send two texts', () => {
  const w = setup();
  questUse(w, 'one');
  w.advance(700);
  questUse(w, 'two');
  assert.deepEqual(w.calls.sent, ['one', 'two']);
  assert.equal(w.focusCalls(), 2);
  assert.equal(w.calls.reports.filter((l) => /Box: frame box/.test(l) && /took over/.test(l)).length, 2);
});

test('closed early: closing 200 ms after it came up sends nothing and the next use works', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(200);
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS + 1500);
  assert.equal(w.posts('open'), 0, 'the handover is not started for a keyboard that is gone');
  assert.equal(w.kb.typing, false);
  assert.deepEqual(w.calls.sent, []);
  assert.match(lastNotice(w), /^Keyboard closed \| Nothing was typed\./);
  questUse(w, 'again');
  assert.deepEqual(w.calls.sent, ['again']);
});

// The headset can report the keyboard closed for a moment while it stays up (seen 2026-12-09: "view visible-blurred,
// view visible, view visible-blurred" right after it opened). The room waits CLOSE_CONFIRM_MS before it counts a close.
test('the room waits half a second before it counts the keyboard as closed', () => {
  assert.equal(CLOSE_CONFIRM_MS, 500);
});

test('a flicker (up, closed, up again within 300 ms) keeps the use, and the text typed after it is sent', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(100);
  w.view('visible'); // the flicker
  w.advance(150);
  w.view('visible-blurred');
  w.advance(300);
  assert.equal(w.posts('open'), 1, 'the handover happens as planned, 400 ms after the keyboard came up');
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.advance(2000);
  assert.equal(w.kb.typing, true, 'the use goes on');
  assert.deepEqual(w.calls.notices, [], 'no "Nothing was typed"');
  for (const value of ['h', 'hi']) { w.kb.frameMessage({ ev: 'key', code: 229 }); w.kb.frameMessage({ ev: 'text', value }); }
  w.view('visible'); // the real close
  w.advance(CLOSE_CONFIRM_MS);
  assert.equal(w.posts('close'), 1);
  w.kb.frameMessage({ ev: 'closed', value: 'hi', pf: true, vis: 'visible' });
  assert.deepEqual(w.calls.sent, ['hi']);
  assert.match(lastReport(w), /view visible, view visible-blurred, keyboard back up/);
});

test('a real close still sends, 500 ms after the keyboard went', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.kb.frameMessage({ ev: 'text', value: 'go' });
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS - 10);
  assert.equal(w.posts('close'), 0);
  assert.equal(w.kb.typing, true);
  w.advance(10);
  assert.equal(w.posts('close'), 1);
  w.kb.frameMessage({ ev: 'closed', value: 'go', pf: true, vis: 'visible' });
  assert.deepEqual(w.calls.sent, ['go']);
  assert.equal(w.kb.typing, false);
});

test('a keyboard that stays closed ends the use even with no other event', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.kb.frameMessage({ ev: 'text', value: 'silent' });
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS + 1500); // the frame never answers either
  assert.equal(w.kb.typing, false, 'typing is never left on');
  assert.deepEqual(w.calls.sent, ['silent']);
});

test('a trigger pull while the room makes sure the keyboard is gone is ignored', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.view('visible');
  w.advance(200);
  w.kb.select(true);
  assert.equal(w.focusCalls(), 1, 'no second keyboard request');
});

test('the headset menu during the wait does not keep the use open', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.kb.frameMessage({ ev: 'text', value: 'menu' });
  w.view('visible');
  w.advance(100);
  w.view('hidden');
  w.advance(CLOSE_CONFIRM_MS);
  assert.equal(w.posts('close'), 1, 'only the keyboard coming back up cancels the close');
  w.kb.frameMessage({ ev: 'closed', value: 'menu', pf: true, vis: 'visible' });
  assert.deepEqual(w.calls.sent, ['menu']);
});

test('a flicker at the moment of the handover: the handover comes 400 ms after the keyboard is back', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(350);
  w.view('visible'); // still closed at +400, so the planned handover does not happen
  w.advance(100);
  assert.equal(w.posts('open'), 0);
  w.view('visible-blurred');
  w.advance(390);
  assert.equal(w.posts('open'), 0);
  w.advance(10);
  assert.equal(w.posts('open'), 1, 'handed over once the keyboard was up again for 400 ms');
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.kb.frameMessage({ ev: 'text', value: 'late handover' });
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS);
  w.kb.frameMessage({ ev: 'closed', value: 'late handover', pf: true, vis: 'visible' });
  assert.deepEqual(w.calls.sent, ['late handover']);
  assert.equal(w.posts('open'), 1, 'and only once');
});

test('Enter in the frame while the room waits sends at once, and the wait ends with it', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.view('visible');
  w.advance(100);
  w.kb.frameMessage({ ev: 'done', value: 'quick' });
  assert.deepEqual(w.calls.sent, ['quick']);
  const reports = w.calls.reports.length;
  w.advance(CLOSE_CONFIRM_MS + 2000);
  assert.deepEqual(w.calls.sent, ['quick'], 'sent once');
  assert.equal(w.calls.reports.length, reports, 'one report line for the use');
  assert.equal(w.posts('close'), 1, 'the close from the finish only');
});

test('stray select: a select while typing or within 600 ms after the keyboard closed does nothing', () => {
  const w = setup();
  w.kb.select(true);
  w.kb.select(true);
  assert.equal(w.focusCalls(), 1, 'while typing');
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.kb.frameMessage({ ev: 'text', value: 'x' });
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS);
  w.kb.frameMessage({ ev: 'closed', value: 'x', pf: true, vis: 'visible' });
  w.advance(590 - CLOSE_CONFIRM_MS);
  w.kb.select(true); // the trigger pull that pressed the check mark can still arrive here
  assert.equal(w.focusCalls(), 1, 'within 600 ms after the close');
  assert.equal(w.kb.typing, false);
  w.advance(10);
  w.kb.select(true);
  assert.equal(w.focusCalls(), 2, 'after that the bar opens the keyboard again');
});

test('not on the bar: a select elsewhere does nothing', () => {
  const w = setup();
  w.kb.select(false);
  assert.equal(w.kb.typing, false);
  assert.deepEqual(w.calls.box, []);
  assert.deepEqual(w.calls.reports, []);
});

test('wipe: text typed and deleted again sends nothing and does not claim lost text', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  for (const value of ['a', 'ab', 'abc', '']) { w.kb.frameMessage({ ev: 'key', code: 229 }); w.kb.frameMessage({ ev: 'text', value }); }
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS);
  w.kb.frameMessage({ ev: 'closed', value: '', pf: true, vis: 'visible' });
  assert.deepEqual(w.calls.sent, []);
  assert.match(lastNotice(w), /^Keyboard closed \| Nothing was typed\. Point at the message box and pull the trigger to type\.$/);
  assert.doesNotMatch(lastNotice(w), /did not reach/);
});

test('without a session nothing opens', () => {
  const w = setup({ session: false });
  assert.equal(w.kb.open(), false);
  w.kb.select(true);
  assert.equal(w.kb.typing, false);
  assert.deepEqual(w.calls.box, []);
});

test('a browser without the Quest keyboard says so', () => {
  const w = setup({ keyboard: false });
  assert.equal(w.kb.open(), false);
  assert.equal(w.kb.typing, false);
  assert.match(lastNotice(w), /^Quest keyboard \| This browser does not offer the Quest keyboard in VR \(needs Quest Browser 26\.1 or later\)\.$/);
});

test('Enter in the page box sends', () => {
  const w = setup({ focused: true });
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(500);
  w.state.boxValue = 'by enter';
  w.kb.boxInput('by enter');
  w.kb.boxKey(13, true);
  assert.deepEqual(w.calls.sent, ['by enter']);
  assert.match(lastReport(w), /Closed by: Enter\./);
});

test('Enter in an empty page box does not close the keyboard', () => {
  const w = setup({ focused: true });
  w.kb.select(true);
  w.view('visible-blurred');
  w.kb.boxKey(13, true);
  assert.equal(w.kb.typing, true);
});

test('Enter in the frame box sends', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.kb.frameMessage({ ev: 'done', value: 'done text' });
  assert.deepEqual(w.calls.sent, ['done text']);
  assert.match(lastReport(w), /Closed by: Enter\. Box: frame box/);
});

test('a frame box that does not take over leaves the typing with the page box', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: false, clicked: false, pf: false, vis: 'visible' });
  w.kb.frameMessage({ ev: 'text', value: 'ignored' }); // not the box that types
  w.state.boxValue = 'mine';
  w.kb.boxInput('mine');
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS);
  assert.deepEqual(w.calls.sent, ['mine']);
  assert.match(lastReport(w), /Box: page box/);
  assert.match(lastReport(w), /frame box did NOT take over 400 ms after the keyboard came up \(frame tapped no, frame page NOT focused\)/);
});

test('a frame that stays silent at the close still sends what arrived, 1500 ms later', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.kb.frameMessage({ ev: 'text', value: 'kept' });
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS + 1490);
  assert.deepEqual(w.calls.sent, []);
  w.advance(10);
  assert.deepEqual(w.calls.sent, ['kept']);
  assert.match(lastReport(w), /Closed by: keyboard closed, frame silent\./);
});

test('the frame\'s "closed" counts only once the keyboard has closed', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.kb.frameMessage({ ev: 'closed', value: 'early', pf: true, vis: 'visible' });
  assert.equal(w.kb.typing, true);
  assert.deepEqual(w.calls.sent, []);
});

test('an older helper frame is named when text is lost', () => {
  const w = setup({ frame: { v: 1 } });
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.kb.frameMessage({ ev: 'key', code: 229 });
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS);
  w.kb.frameMessage({ ev: 'closed', value: '', pf: true, vis: 'visible' });
  assert.match(lastNotice(w), /The small helper frame is an older copy \(version 1\)\. Reload this page outside VR and try again\./);
});

test('key presses that still reach the page after the handover are counted', () => {
  const w = setup();
  w.kb.pageKey(); // not typing: not counted
  w.kb.select(true);
  w.kb.pageKey(); // before the handover: not counted
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.kb.pageKey(); w.kb.pageKey();
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS);
  w.kb.frameMessage({ ev: 'closed', value: '', pf: true, vis: 'visible' });
  assert.match(lastReport(w), /2 seen by the page itself/);
  assert.match(lastNotice(w), /did not reach the room/);
});

test('text that shows up in the page box a moment after the close is still sent', () => {
  const w = setup({ focused: true });
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(500);
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS + 300);
  assert.deepEqual(w.calls.sent, []);
  w.state.boxValue = 'late'; // no input event: the room looks at the box itself
  w.advance(100);
  assert.deepEqual(w.calls.sent, ['late']);
});

test('poll picks up a box that changed without an input event', () => {
  const w = setup({ focused: true });
  w.kb.poll();
  w.kb.select(true);
  w.view('visible-blurred');
  w.state.boxValue = 'quiet';
  w.kb.poll();
  assert.deepEqual(w.calls.typing.at(-1), ['quiet', true]);
  w.kb.poll();
  assert.equal(w.calls.typing.filter(([t]) => t === 'quiet').length, 1, 'the same value is not drawn again');
});

test('a composing keyboard shows its text while the box is still empty', () => {
  const w = setup({ focused: true });
  w.kb.select(true);
  w.view('visible-blurred');
  w.kb.boxComposition('ha');
  assert.deepEqual(w.calls.typing.at(-1), ['ha', true]);
  w.state.boxValue = 'hall';
  w.kb.boxComposition('ignored once the box has text');
  assert.deepEqual(w.calls.typing.at(-1), ['ha', true]);
});

test('the typed text is cut at 4000 characters and trimmed', () => {
  const w = setup();
  questUse(w, '');
  w.advance(700);
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS);
  w.kb.frameMessage({ ev: 'closed', value: '  ' + 'x'.repeat(5000), pf: true, vis: 'visible' });
  assert.equal(w.calls.sent.length, 1);
  assert.equal(w.calls.sent[0].length, 3998);
});

test('the report lines never carry the typed text', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  questUse(w, 'zebra crossing');
  w.advance(4000);
  assert.deepEqual(w.calls.sent, ['zebra crossing']);
  assert.ok(w.calls.reports.length >= 2);
  for (const line of w.calls.reports) assert.doesNotMatch(line, /zebra|crossing/);
});

test('session start: both boxes shown, focus on the page, one "Session started" line, a look at the frame two seconds in', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  assert.deepEqual(w.calls.box, ['show']);
  assert.deepEqual(w.calls.posts, [{ cmd: 'vr', on: true }]);
  assert.equal(w.calls.dropFocus, 1);
  assert.deepEqual(w.calls.reports, ['Session started (immersive-vr). Browser OculusBrowser/158.0.0.21.14. Keyboard frame ready (version 2), clicked true, own process yes (gap 12 ms). Page NOT focused']);
  w.advance(1990);
  assert.equal(w.posts('ping'), 0);
  w.advance(10);
  assert.equal(w.posts('ping'), 1);
  w.advance(120);
  w.kb.frameMessage({ ev: 'pong', pf: true, vis: 'visible' });
  assert.equal(w.calls.reports[1], 'Two seconds into immersive-vr: page NOT focused. Keyboard frame answered in 120 ms, its page focused');
  w.advance(2000);
  assert.equal(w.calls.reports.length, 2);
});

test('session start in passthrough, with no frame', () => {
  const w = setup({ focused: true, frame: { present: false, ready: false } });
  w.kb.sessionStarted(w.state.session, 'ar');
  assert.deepEqual(w.calls.reports, ['Session started (immersive-ar). Browser OculusBrowser/158.0.0.21.14. Keyboard frame not loaded. Page focused']);
  w.advance(2000);
  assert.equal(w.posts('ping'), 0);
  assert.equal(w.calls.reports[1], 'Two seconds into immersive-ar: page focused. Keyboard frame not loaded');
});

test('the look at the frame reports a frame that does not answer', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  w.advance(2000 + 1490);
  assert.equal(w.calls.reports.length, 1);
  w.advance(10);
  assert.equal(w.calls.reports[1], 'Two seconds into immersive-vr: page NOT focused. Keyboard frame did not answer within 1.5 s');
  w.kb.frameMessage({ ev: 'pong', pf: true, vis: 'visible' }); // too late: no second line
  assert.equal(w.calls.reports.length, 2);
});

test('no look at the frame when the session is over by then', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  w.advance(500);
  w.state.session = null;
  w.kb.sessionEnded();
  w.advance(3000);
  assert.equal(w.posts('ping'), 0);
  assert.equal(w.calls.reports.length, 1);
});

test('session end while typing closes the use and hides the boxes', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.kb.frameMessage({ ev: 'text', value: 'half a thought' });
  w.state.session = null;
  w.kb.sessionEnded();
  assert.equal(w.kb.typing, false);
  assert.equal(w.calls.box.at(-1), 'hide');
  assert.deepEqual(w.calls.posts.slice(-2), [{ cmd: 'vr', on: false }, { cmd: 'close' }]);
  assert.match(lastReport(w), /Closed by: left the room\./);
  assert.deepEqual(w.calls.sent, ['half a thought'], 'what was typed is not thrown away');
});

// After the Quest's own passthrough (2026-12-09), eight keyboard uses in a row brought the keyboard up and handed over
// to the frame, and not one key press arrived anywhere, until the person left VR and entered again.
/** A use in which the keyboard comes up and the frame takes over, but nothing at all arrives. */
function deadUse(w) {
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS);
  w.kb.frameMessage({ ev: 'closed', value: '', pf: true, vis: 'visible' });
}
const LEAVE_AND_ENTER = /^Keyboard \| If you typed and nothing arrived: .*leave VR and enter again/;

test('a change of the view outside a keyboard use is logged', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  w.view('hidden');
  w.view('visible-blurred');
  w.view('visible');
  assert.deepEqual(w.calls.reports.slice(1), ['View hidden (no keyboard use)', 'View visible-blurred (no keyboard use)', 'View visible (no keyboard use)']);
  assert.equal(w.kb.typing, false);
});

test('after a hidden view, a use where nothing at all arrives tells how to get typing back', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  w.view('hidden'); // the Quest's own passthrough, or its menu
  w.view('visible');
  w.advance(700);
  deadUse(w);
  assert.deepEqual(w.calls.sent, []);
  assert.match(lastNotice(w), LEAVE_AND_ENTER);
  assert.match(lastReport(w), /After view hidden\./);
});

test('after the view was blurred by something other than the keyboard, the same', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  w.view('visible-blurred'); // no keyboard use is open: the headset put something over the room
  w.view('visible');
  w.advance(700);
  deadUse(w);
  assert.match(lastNotice(w), LEAVE_AND_ENTER);
  assert.match(lastReport(w), /After view visible-blurred\./);
});

test('without such a view the same use says Nothing was typed', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  deadUse(w);
  assert.match(lastNotice(w), /^Keyboard closed \| Nothing was typed\./);
  assert.doesNotMatch(lastReport(w), /After view/);
});

test('after a hidden view, a use that gets its text sends it with no notice', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  w.view('hidden');
  w.view('visible');
  w.advance(700);
  questUse(w, 'fine');
  assert.deepEqual(w.calls.sent, ['fine']);
  assert.deepEqual(w.calls.notices, []);
});

test('a use where keys arrive proves typing works: a later empty use says Nothing was typed again', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  w.view('hidden');
  w.view('visible');
  w.advance(700);
  questUse(w, 'works');
  w.advance(700);
  deadUse(w);
  assert.match(lastNotice(w), /^Keyboard closed \| Nothing was typed\./);
});

test('a hidden view during a use counts too', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  w.view('hidden');
  w.view('visible');
  w.advance(CLOSE_CONFIRM_MS);
  w.kb.frameMessage({ ev: 'closed', value: '', pf: true, vis: 'visible' });
  assert.match(lastNotice(w), LEAVE_AND_ENTER);
});

test('a new session forgets the hidden view', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr');
  w.view('hidden');
  w.view('visible');
  w.kb.sessionEnded();
  w.kb.sessionStarted(w.state.session, 'vr');
  w.advance(700);
  deadUse(w);
  assert.match(lastNotice(w), /^Keyboard closed \| Nothing was typed\./);
});

// The page asks the microphone question itself, just before VR (mic-first.js). Typing in a session that opened right
// after that question was never tried on the headset, so the room watches it as it watches typing after passthrough.
test('a session that opened right after the microphone question says so in its start line', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr', { afterQuestion: true });
  assert.match(w.calls.reports[0], /^Session started \(immersive-vr\) right after the microphone question\. Browser /);
});

test('in such a session, a use where nothing at all arrives tells how to get typing back', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr', { afterQuestion: true });
  deadUse(w);
  assert.deepEqual(w.calls.sent, []);
  assert.match(lastNotice(w), LEAVE_AND_ENTER);
  assert.match(lastNotice(w), /microphone question/);
  assert.match(lastReport(w), /After the microphone question\./);
});

test('in such a session, a use where keys arrive proves typing works: a later empty use says Nothing was typed', () => {
  const w = setup();
  w.kb.sessionStarted(w.state.session, 'vr', { afterQuestion: true });
  questUse(w, 'works');
  w.advance(700);
  deadUse(w);
  assert.match(lastNotice(w), /^Keyboard closed \| Nothing was typed\./);
  assert.doesNotMatch(lastReport(w), /After the microphone question/);
});

test('a start that was refused leaves a line', () => {
  const w = setup();
  w.kb.startFailed('vr');
  assert.deepEqual(w.calls.reports, ['Could not start immersive-vr. Keyboard frame ready, clicked true']);
  const none = setup({ frame: { present: false, ready: false } });
  none.kb.startFailed('ar');
  assert.deepEqual(none.calls.reports, ['Could not start immersive-ar. Keyboard frame not loaded']);
});

test('finish with nothing open does nothing', () => {
  const w = setup();
  w.kb.finish('thumbstick');
  assert.deepEqual(w.calls.reports, []);
  assert.equal(w.calls.dropFocus, 0);
});

test('the events of one use are capped at 16 and the page trail at 8', () => {
  const w = setup();
  w.kb.select(true);
  w.view('visible-blurred');
  w.advance(400);
  w.kb.frameMessage({ ev: 'opened', focused: true, clicked: true, pf: true, vis: 'visible' });
  for (let i = 0; i < 40; i++) w.kb.frameMessage({ ev: 'blur' });
  for (let i = 0; i < 6; i++) { w.view('hidden'); w.view('visible-blurred'); }
  w.kb.finish('thumbstick');
  const line = lastReport(w);
  const events = line.split('Events: ')[1].split('. Page was ')[0].split(', ');
  assert.equal(events.length, 17, '16 events, one of which holds a comma');
  assert.equal(line.split('Page was ')[1].split('; ').length, 8);
});

// ---------- waits ----------

test('waits: a wait runs once, when its time has come', () => {
  let t = 0; const ran = [];
  const waits = createWaits(() => t);
  waits.after(100, () => ran.push('a'));
  t = 99; waits.run();
  assert.deepEqual(ran, []);
  t = 100; waits.run(); waits.run();
  assert.deepEqual(ran, ['a']);
});

test('waits: a cancelled wait does not run, also when an earlier one of the same pass cancels it', () => {
  let t = 0; const ran = [];
  const waits = createWaits(() => t);
  const gone = waits.after(50, () => ran.push('gone'));
  waits.cancel(gone);
  let second = null;
  waits.after(60, () => { ran.push('first'); waits.cancel(second); });
  second = waits.after(70, () => ran.push('second'));
  t = 100; waits.run();
  assert.deepEqual(ran, ['first']);
});

test('waits: a wait made during a pass waits for the next pass, and one failing wait does not stop the others', () => {
  let t = 0; const ran = [];
  const waits = createWaits(() => t, () => {});
  waits.after(10, () => { ran.push('a'); waits.after(0, () => ran.push('c')); });
  waits.after(10, () => { throw new Error('broken'); });
  waits.after(10, () => ran.push('b'));
  t = 10; waits.run();
  assert.deepEqual(ran, ['a', 'b']);
  waits.run();
  assert.deepEqual(ran, ['a', 'b', 'c']);
});
