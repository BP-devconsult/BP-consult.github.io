// The Quest's own keyboard, as a state machine with nothing of the browser in it (the room hands that in as `env`).
//
// Focusing a text box during a VR session brings up the Quest keyboard (Quest Browser 26.1+), and the session
// reports 'visible-blurred' while it is open. The keyboard's check mark only closes it, so closing it with text sends.
//
// Two things about Quest Browser 158 shape how this works. Both were measured on a Quest 3 (kbtest3.html):
//  1. While a VR session runs, the browser does not count the page as focused, and Chromium throws away keyboard
//     text for a page that is not focused: only empty key presses arrive. A frame that runs in a process of its
//     own is exempt from that check.
//  2. Only a text box in the page itself brings the keyboard up. A box in a frame does not, whichever of the two
//     runs the VR session.
// So the keyboard is opened with a box in the page, inside the trigger pull, and once it is up the typing is handed
// to a box in kb.html. That is a frame loaded from GitHub Pages: another site, so it gets a process of its own. The
// Enter buttons live in that frame too, so it has seen a tap before it is asked to take the focus.
// Without the frame (no internet, or the page itself on GitHub Pages) the keyboard still opens, but a browser with
// fault 1 loses its text. A browser that keeps the page focused gets the text in the page's box, with no handover.
//
// This is the phase 1 room's code (public/phase1/room.js), moved here with its timings and its report wording.
// Every change to it needs a new check on the headset.

/** kb.html says which version it is. The address carries it too, so an older saved copy is not used. */
export const KB_VERSION = 2;
/**
 * The headset can report the keyboard closed for a moment while it stays up (2026-12-09: "view visible-blurred, view
 * visible, view visible-blurred" right after it opened, and that use ended with nothing). A close counts only when
 * the keyboard has not come back up within this long.
 */
export const CLOSE_CONFIRM_MS = 500;

/** What the report and the notice call a session that opened right after the microphone question. */
const AFTER_QUESTION = 'the microphone question';

const stateText = (focused, visibility) => (focused ? 'focused' : 'NOT focused') + (visibility === 'visible' ? '' : ' and ' + visibility);
const sessionType = (kind) => (kind === 'ar' ? 'immersive-ar' : 'immersive-vr');

/**
 * @param env
 *   box      the page's own text box: { show(on), focus(), blur(), value }
 *   doc      { hasFocus(), visibilityState(), dropFocus() }
 *   frame    the helper frame: { present, ready, v, clicked, procText(), post(message) }
 *   session  () => the running XR session, or null
 *   browser  () => the browser's name and version, for the report
 *   after(ms, fn), cancel(handle), now()   waits that keep their pace in VR (waits.js)
 *   ui       { typing(text, active), notice(title, body) }
 *   send     (text) => void: a typed message
 *   report   (line) => void: one line for the bridge's log; counts and timings, never the text itself
 */
export function createKeyboard(env) {
  const { box, doc, frame, ui, after, cancel, now } = env;

  let typing = false, viaFrame = false, typed = '', sawKeyboard = false, kbEvents = [], openTimer = null, closeTimer = null;
  let confirmTimer = null; // runs while the room makes sure that a closed keyboard is really gone (CLOSE_CONFIRM_MS)
  // What came between the room and the keyboard since the last use that worked: the headset took the view away
  // ('view hidden', or 'view visible-blurred' outside a keyboard use: its own passthrough, its menu), or the session
  // opened right after the microphone question (AFTER_QUESTION). After the Quest's own passthrough, keys stopped
  // reaching the frame until the person left VR and entered again (2026-12-09). null while nothing like that happened.
  let awayAs = null;
  let upAt = 0, useNo = 0, quietUntil = 0, probe = null;
  // Counted per keyboard use: empty key presses (code 229: a key press that carries no letter), other key presses,
  // key presses that reached the page after the frame's box took over, and text updates.
  let counts = { empty: 0, other: 0, page: 0, text: 0 };
  // Whether the browser counts the page as focused and visible, at each step of a keyboard use. This is the evidence
  // for the cause described above, so it goes into the report line.
  let pageTrail = [];

  const pageState = () => stateText(doc.hasFocus(), doc.visibilityState());
  const trail = (step) => { pageTrail.push(step + ': ' + pageState()); if (pageTrail.length > 8) pageTrail.shift(); };
  const noteEvent = (name) => { if (kbEvents.length < 16) kbEvents.push(name); };
  const gotText = (t) => { typed = String(t ?? '').slice(0, 4000); if (typing) ui.typing(typed, true); };

  /** A message from the helper frame (kb.html). */
  function frameMessage(m) {
    if (!m) return;
    if (m.ev === 'pong') {
      if (probe) { const p = probe; probe = null; p.done('answered in ' + Math.round(now() - p.at) + ' ms, its page ' + stateText(m.pf, m.vis)); }
      return;
    }
    if (!typing || !viaFrame) return;
    if (m.ev === 'opened') {
      noteEvent('frame box ' + (m.focused ? 'took over' : 'did NOT take over') + ' ' + Math.round(now() - upAt) + ' ms after the keyboard came up (frame tapped ' + (m.clicked ? 'yes' : 'no') + ', frame page ' + stateText(m.pf, m.vis) + ')');
      if (!m.focused) viaFrame = false; // the typing stays with the page's box
    }
    else if (m.ev === 'text') { counts.text++; gotText(m.value); }
    else if (m.ev === 'key') { if (m.code === 229) counts.empty++; else counts.other++; }
    else if (m.ev === 'blur') noteEvent('frame box blurred');
    else if (m.ev === 'done') { gotText(m.value); finish('Enter'); }
    else if (m.ev === 'closed' && closeTimer) { // the frame's last word
      noteEvent('frame page at close ' + stateText(m.pf, m.vis)); gotText(m.value); finish('keyboard closed');
    }
  }

  /** A key press that reached the page itself. After the frame's box took over, it means the browser still sends the keyboard here. */
  function pageKey() { if (typing && viaFrame) counts.page++; }

  // A look at the page and the frame while a session runs: is the page still focused, and does the frame still answer?
  function probeFrame(label) {
    const page = pageState();
    if (!frame.ready) { env.report(label + ': page ' + page + '. Keyboard frame not loaded'); return; }
    const mine = probe = { at: now(), done: (answer) => env.report(label + ': page ' + page + '. Keyboard frame ' + answer) };
    frame.post({ cmd: 'ping' });
    after(1500, () => { if (probe === mine) { probe = null; mine.done('did not answer within 1.5 s'); } });
  }

  /** The page's box changed. */
  function boxInput(value) { counts.text++; gotText(value); }
  /** The keyboard is composing a word in the page's box. */
  function boxComposition(data) { counts.text++; if (!box.value && data) gotText(data); }
  /** A key press in the page's box. */
  function boxKey(code, isEnter) {
    if (code === 229) counts.empty++; else counts.other++;
    if (isEnter && box.value) { gotText(box.value); finish('Enter'); }
  }
  /** Some Quest versions may update the box without firing input events, so the room calls this every frame. */
  function poll() {
    if (typing && !viaFrame && box.value && box.value !== typed) { counts.text++; gotText(box.value); }
  }

  // Focusing the page's box inside the trigger pull is what brings the keyboard up.
  function focusOwnBox() { box.show(true); box.value = ''; box.blur(); box.focus(); }

  // The keyboard is up. A browser that does not count the page as focused would now throw the typing away, so the
  // frame's box takes the focus. The 0.4 s pause is the one the headset test used when the text got through.
  function planHandover() {
    const use = useNo;
    after(400, () => {
      const session = env.session();
      if (!typing || use !== useNo || viaFrame || !session || session.visibilityState !== 'visible-blurred') return;
      if (doc.hasFocus()) { noteEvent('page counts as focused, no handover'); return; }
      if (!frame.ready) { noteEvent('no frame to hand the typing to'); return; }
      viaFrame = true; trail('handover');
      frame.post({ cmd: 'open' });
    });
  }

  // The text may arrive a little after the keyboard closes, so look for it for up to 1.5 s.
  function finishWhenTextArrives(why, tries = 15) {
    if (!typing) return;
    poll();
    if (typed || tries <= 0) { finish(why); return; }
    after(100, () => finishWhenTextArrives(why, tries - 1));
  }

  /** Ends the keyboard use: sends what was typed, or says why there is nothing. */
  function finish(why) {
    if (!typing) return;
    poll();
    typing = false; cancel(openTimer); cancel(closeTimer); closeTimer = null; cancel(confirmTimer); confirmTimer = null;
    trail('close');
    const t = typed.trim(); typed = '';
    ui.typing('', false);
    // Drop the focus of both boxes, so the next trigger pull is a fresh request and opens the keyboard again.
    if (frame.ready) frame.post({ cmd: 'close' });
    doc.dropFocus();
    const how = (viaFrame ? 'frame box' : 'page box') + (frame.ready ? ', ' + frame.procText() : ', no frame');
    const seen = 'Closed by: ' + why + '. Box: ' + how + '. Key presses: ' + counts.empty + ' empty, ' + counts.other + ' other, ' +
      counts.page + ' seen by the page itself. Text updates: ' + counts.text + '.';
    env.report(seen + ' Text length ' + t.length + ', keyboard seen ' + sawKeyboard + '. Events: ' + (kbEvents.join(', ') || 'none') + '. Page was ' + pageTrail.join('; ') +
      (awayAs ? '. After ' + awayAs + '.' : ''));
    const nothingArrived = !counts.empty && !counts.other && !counts.page && !counts.text;
    const deadAfterAway = awayAs && sawKeyboard && viaFrame && nothingArrived;
    if (!nothingArrived) awayAs = null; // keys arrived: the typing works
    if (!t) {
      if (!sawKeyboard) ui.notice('Quest keyboard', 'The keyboard did not open.\n' + seen);
      else if (deadAfterAway) ui.notice('Keyboard', 'If you typed and nothing arrived: ' + (awayAs === AFTER_QUESTION
        ? 'typing may not reach the room in a session that opened right after the microphone question.'
        : 'after the headset\'s own passthrough or menu, typing can stop reaching the room.') + ' To get it back, leave VR and enter again.');
      else if ((counts.empty || counts.page) && !counts.text) ui.notice('Keyboard closed', 'The keyboard was used, but its text did not reach the room.\n' +
        (frame.present && !frame.ready ? 'The small helper frame from GitHub Pages did not load (it needs internet). Without it this browser drops the text.\n' :
          frame.ready && frame.v < KB_VERSION ? 'The small helper frame is an older copy (version ' + frame.v + '). Reload this page outside VR and try again.\n' : '') + seen);
      else ui.notice('Keyboard closed', 'Nothing was typed. Point at the message box and pull the trigger to type.');
      return;
    }
    env.send(t);
  }

  // The keyboard has closed. The frame is asked for its final text, which arrives behind any text still on its way.
  function keyboardGone() {
    if (viaFrame) { frame.post({ cmd: 'close' }); closeTimer = after(1500, () => finish('keyboard closed, frame silent')); }
    else finishWhenTextArrives('keyboard closed');
  }

  /** The session's view changed: 'visible-blurred' while the keyboard is up, 'visible' when it is gone. */
  function visibility(state) {
    if (state === 'visible') quietUntil = now() + 600;
    if (state === 'hidden' || (state === 'visible-blurred' && !typing)) awayAs = awayAs || 'view ' + state;
    if (!typing) { env.report('View ' + state + ' (no keyboard use)'); return; }
    noteEvent('view ' + state);
    trail(state === 'visible-blurred' ? 'keyboard up' : state);
    if (state === 'visible-blurred' && !sawKeyboard) { sawKeyboard = true; upAt = now(); planHandover(); }
    else if (state === 'visible-blurred' && confirmTimer) {
      // Only a flicker: the use goes on. A handover that found the keyboard gone is planned again.
      cancel(confirmTimer); confirmTimer = null;
      noteEvent('keyboard back up');
      if (!viaFrame) planHandover();
    }
    if (state === 'visible' && sawKeyboard && !closeTimer && !confirmTimer) {
      const use = useNo;
      confirmTimer = after(CLOSE_CONFIRM_MS, () => { confirmTimer = null; if (typing && use === useNo) keyboardGone(); });
    }
  }

  /** Opens the Quest keyboard. Must run inside the trigger pull (the session's select event). */
  function open() {
    const session = env.session();
    if (!session) return false;
    if (!session.isSystemKeyboardSupported) { ui.notice('Quest keyboard', 'This browser does not offer the Quest keyboard in VR (needs Quest Browser 26.1 or later).'); return false; }
    typed = ''; kbEvents = []; counts = { empty: 0, other: 0, page: 0, text: 0 }; sawKeyboard = false; pageTrail = []; typing = true;
    viaFrame = false; useNo++;
    trail('open');
    focusOwnBox(); // the frame's box takes over once the keyboard is up (see planHandover)
    ui.typing('', true);
    // If the keyboard has not shown up after a while, stop waiting.
    cancel(openTimer);
    openTimer = after(3500, () => { if (typing && !sawKeyboard) finish('keyboard did not open'); });
    return true;
  }

  /** A trigger pull or pinch. `barHovered`: whether it pointed at the message bar. */
  function select(barHovered) {
    // Just after the keyboard closes, the trigger pull that pressed its check mark can still arrive here: ignore it.
    if (typing || now() < quietUntil) return;
    if (barHovered) open();
  }

  /**
   * A session has started. `kind` is 'vr' or 'ar'. `afterQuestion`: it opened right after the page's microphone
   * question (mic-first.js), with no other tap on an Enter button in between.
   */
  function sessionStarted(session, kind, { afterQuestion = false } = {}) {
    const type = sessionType(kind);
    awayAs = afterQuestion ? AFTER_QUESTION : null;
    // Both text boxes are plain visible boxes for as long as the session runs, and the focus starts on the page
    // itself, not on the button that was tapped: that is how it was in the headset test that got text through.
    box.show(true);
    frame.post({ cmd: 'vr', on: true });
    doc.dropFocus();
    env.report('Session started (' + type + ')' + (afterQuestion ? ' right after the microphone question' : '') + '. Browser ' + env.browser() + '. Keyboard frame ' +
      (frame.ready ? 'ready (version ' + frame.v + '), clicked ' + frame.clicked + ', ' + frame.procText() : 'not loaded') + '. Page ' + pageState());
    after(2000, () => { if (env.session() === session) probeFrame('Two seconds into ' + type); });
  }

  /** The session is over. */
  function sessionEnded() {
    box.show(false);
    frame.post({ cmd: 'vr', on: false });
    finish('left the room');
  }

  /** The browser did not start the session that was asked for. */
  function startFailed(kind) {
    env.report('Could not start ' + sessionType(kind) + '. Keyboard frame ' + (frame.ready ? 'ready, clicked ' + frame.clicked : 'not loaded'));
  }

  return {
    get typing() { return typing; },
    open, select, finish, poll, visibility, frameMessage, pageKey,
    boxInput, boxComposition, boxKey,
    sessionStarted, sessionEnded, startFailed,
  };
}
