// Emulator tests for the Quest keyboard in the built room. Build first (npm run build), then:
//   node test/emulator/keyboard.mjs [mode ...]      (no mode: all of them)
//
// They drive the real room (IWSDK + Meta's WebXR emulator) against a small model of how the Quest keyboard
// behaved on Bobby's headset (Quest Browser 158):
//   - in VR the page does not count as focused (document.hasFocus() is false);
//   - the keyboard comes up only when a text box in the TOP page is focused; a box in a frame never brings it up;
//   - while the top page's box has the focus, typing arrives there as empty key presses (code 229) and no text;
//   - when a box in the frame from the other site takes the focus while the keyboard is up, the keyboard stays and
//     the text arrives in that box;
//   - the check mark drops the focus of the box and closes the keyboard.
// Modes:
//   quest    the model above. Two typed texts must reach room.onSend, each through the frame's box.
//   fixed    a browser without the fault (the page stays focused): the page's own box gets the text, no handover.
//   noframe  the model above, but the frame cannot load: the room must say that the text did not arrive.
//   early    the model above, but the keyboard is closed again 0.2 s after it came up; the next uses must work.
//   wipe     the model above; the first use types three letters and deletes them again: nothing is sent, and the
//            panel must not claim that text was lost.
//   double   the model above, with a slow session start and two more presses on the frame's Enter VR:
//            one request, one session, one "Session started" line.
//   near     the model above, with the controller 8 cm in front of the message bar, where the SDK may work with
//            the hand's touch or grab pointer instead of its ray: the trigger must still open the keyboard.
//   moved    the model above, after the panel was dragged 0.3 m to the right and 0.2 m up by its grab bar:
//            letting go of the bar must not open the keyboard, and typing must work at the panel's new place.
//   pinch    the model above, with tracked hands instead of controllers: pointing with the hand and pinching
//            opens the keyboard as a trigger pull does.
import fs from 'node:fs';
import path from 'node:path';
import { openBrowser, loadRoom, runModes, check, sleep, FRAME, repoRoot } from './harness.mjs';

const kbLog = path.join(repoRoot, 'bridge', 'kbtest.log');

/** Runs in every page and frame before their own code: the Quest's way of counting focus, and a count of the page box's focus calls. */
function questModel(questLike) {
  if (window.top !== window) { if (questLike) Document.prototype.hasFocus = () => false; return; }
  window.__pageFocused = true; window.__ownFocusCalls = 0;
  Document.prototype.hasFocus = function () { return !!window.__pageFocused; };
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function () { if (this.tagName === 'INPUT' && !this.id) window.__ownFocusCalls++; return focus.apply(this, arguments); };
}

async function run(model) {
  const questLike = model !== 'fixed';
  const double = model === 'double';
  const near = model === 'near';
  fs.rmSync(kbLog, { force: true });
  const { browser, page, errors } = await openBrowser({ inject: questModel, injectArg: questLike, slowStart: double ? 600 : 0 });
  const kbUrl = model === 'noframe' ? 'http://localhost:9/kb.html' : FRAME + '/kb.html';
  check('the room reports ready', await loadRoom(page, '?kb=' + encodeURIComponent(kbUrl)));
  await sleep(model === 'noframe' ? 5000 : 3500); // the frame says hello and is tested for a process of its own; without it the page's buttons come back after 4 s
  const frame = page.frames().find((x) => x !== page.mainFrame() && x.url().includes('kb.html'));
  const state = () => page.evaluate(() => ({
    frame: { present: room._test.frame.present, ready: room._test.frame.ready, v: room._test.frame.v, clicked: room._test.frame.clicked, proc: room._test.frame.procText() },
    own: !document.getElementById('enterVR').hidden, mode: room.mode, requests: window.__requests,
  }));
  const loaded = await state();
  if (model === 'noframe') {
    check('the frame is in the page but never loads', loaded.frame.present && !loaded.frame.ready, JSON.stringify(loaded));
    check('so the page shows its own Enter buttons', loaded.own === true, JSON.stringify(loaded));
  } else {
    check('the frame has said hello, version 2', loaded.frame.ready && loaded.frame.v === 2, JSON.stringify(loaded));
    check('the page\'s own Enter buttons are hidden', loaded.own === false, JSON.stringify(loaded));
    check('the frame runs apart from the page or was at least measured', /own process (yes|no|unknown) \(gap \d+ ms\)/.test(loaded.frame.proc), loaded.frame.proc);
  }
  await page.evaluate(() => { window.__sent = []; room.onSend = (t) => { window.__sent.push(t); return true; }; });
  const panelText = () => page.evaluate(() => room.chat.entries.map((e) => e.author + ': ' + e.text).join(' | '));

  if (model === 'noframe') await page.click('#enterVR'); else await frame.click('#vr');
  if (double) {
    // On the headset the tapped Enter button sometimes gets a stray Enter key a moment later, which clicks it again.
    const again = () => frame.evaluate(() => document.getElementById('vr').click()); // (the emulator's VR view covers the button)
    await sleep(150); await again();          // while the first request is still open (the start takes 0.6 s here)
    await sleep(1000); await again();         // and once more after the session has started
    await sleep(300);
    const s = await state();
    check('two more presses on Enter VR leave the room in VR', s.mode === 'vr', JSON.stringify(s));
    check('and the browser was asked for VR once', s.requests === 1, JSON.stringify(s));
  }
  await sleep(400);
  if (questLike) await page.evaluate(() => { window.__pageFocused = false; }); // the Quest: about 0.4 s into the session the page stops counting as focused
  await sleep(1100);
  check('the room is in VR', (await state()).mode === 'vr', JSON.stringify(await state()));

  const boxes = async () => ({
    own: await page.evaluate(() => { const i = room._test.box.el; return i ? (i.hidden ? 'hidden' : 'shown') : 'none'; }),
    frame: frame && !frame.isDetached() ? await frame.evaluate(() => { const t = document.getElementById('t'), c = getComputedStyle(t); return c.opacity === '1' && c.pointerEvents !== 'none' ? 'shown' : 'hidden'; }) : 'n/a',
    topActive: await page.evaluate(() => document.activeElement.tagName),
    frameActive: frame && !frame.isDetached() ? await frame.evaluate(() => document.activeElement.tagName) : 'n/a',
  });
  const inVr = await boxes();
  check('during VR both text boxes are plain visible boxes', inVr.own === 'shown' && (!frame || inVr.frame === 'shown'), JSON.stringify(inVr));
  check('at the start of VR the focus is on the pages themselves', inVr.topActive === 'BODY' && (!frame || inVr.frameActive === 'BODY'), JSON.stringify(inVr));
  const kind = await page.evaluate(() => { const i = room._test.box.el; return { type: i.type, autocomplete: i.autocomplete, id: i.id, top: i.ownerDocument === document && i.parentNode === document.body }; });
  check('the page box is the kind that worked on the headset', kind.type === 'text' && kind.autocomplete === 'off' && kind.id === '' && kind.top, JSON.stringify(kind));

  const act = (ctx) => ctx.evaluate(() => { const a = document.activeElement; return a ? a.tagName + (a.id ? '#' + a.id : '') : 'none'; });
  const where = async () => ({ top: await act(page), frame: frame && !frame.isDetached() ? await act(frame) : 'n/a' });
  const key229 = (ctx, type) => ctx.evaluate((type) => { const t = document.activeElement || document.body; t.dispatchEvent(new KeyboardEvent(type, { key: 'Unidentified', keyCode: 229, which: 229, bubbles: true })); }, type);
  // The emulator's controllers, or its tracked hands ("pinch"): a hand points like a controller and pinches for a trigger pull.
  const tools = model === 'pinch' ? 'hands' : 'controllers';
  if (tools === 'hands') { await page.evaluate(() => { __dev.primaryInputMode = 'hand'; }); await sleep(600); }
  const squeeze = (hand, on) => page.evaluate((tools, hand, on) => {
    const tool = __dev[tools][hand];
    if (tools === 'hands') tool.updatePinchValue(on ? 1 : 0); else tool.updateButtonValue('trigger', on ? 1 : 0);
  }, tools, hand, on);
  const pull = async () => { await squeeze('right', true); await sleep(600); await squeeze('right', false); };

  const panelPlace = () => page.evaluate(() => room._test.panel.panel.position.toArray().map((v) => Math.round(v * 1000) / 1000));
  if (model === 'moved') {
    // Drag the panel by its grab bar: point at the bar from 1 m, hold the trigger, move, let go.
    const grip = await page.evaluate(() => room._test.handle.bar.position.toArray());
    const before = await panelPlace();
    const aim = (x, y) => page.evaluate((x, y, z) => { const r = __dev.controllers.right; r.position.set(x, y, z); r.quaternion.set(0, 0, 0, 1); }, x, y, grip[2] + 1);
    await page.evaluate(() => { const l = __dev.controllers.left; l.position.set(-0.6, 1.0, -0.3); l.quaternion.set(0, 0, 0, 1); });
    await aim(grip[0], grip[1]);
    await sleep(500);
    const calls = await page.evaluate(() => window.__ownFocusCalls);
    await page.evaluate(() => { __dev.controllers.right.updateButtonValue('trigger', 1); });
    await sleep(400);
    for (let i = 1; i <= 6; i++) { await aim(grip[0] + 0.05 * i, grip[1] + (0.2 * i) / 6); await sleep(140); }
    await sleep(300);
    await page.evaluate(() => { __dev.controllers.right.updateButtonValue('trigger', 0); });
    await sleep(700);
    const after = await panelPlace();
    check('the panel was dragged 0.3 m to the right and 0.2 m up', Math.abs(after[0] - before[0] - 0.3) < 0.012 && Math.abs(after[1] - before[1] - 0.2) < 0.012 && Math.abs(after[2] - before[2]) < 0.012, JSON.stringify({ before, after }));
    check('letting go of the grab bar opens no keyboard', (await page.evaluate(() => window.__ownFocusCalls)) === calls && !(await page.evaluate(() => room._test.keyboard.typing)));
  }
  const panelAtStart = await panelPlace();

  // The right controller points straight ahead at the middle of the message bar, from 1 m (or from 8 cm: "near");
  // the left one points away from it.
  const bar = await page.evaluate(() => room._test.panel.barWorld());
  await page.evaluate((tools, bar, back) => {
    const r = __dev[tools].right; r.position.set(bar[0], bar[1], bar[2] + back); r.quaternion.set(0, 0, 0, 1);
    const l = __dev[tools].left; l.position.set(-0.6, 1.0, -0.3); l.quaternion.set(0, 0, 0, 1);
  }, tools, bar, near ? 0.08 : 1);
  await sleep(500);
  const hover = await page.evaluate(() => ({
    right: room._test.panel.barHovered('right'), left: room._test.panel.barHovered('left'),
    kind: room._test.world.input.multiPointers.right.getActiveKind(),
  }));
  check('the right ' + (tools === 'hands' ? 'hand' : 'controller') + ' is on the message bar (with its ' + hover.kind + ' pointer), the left one is not', hover.right === true && hover.left === false, JSON.stringify(hover));
  if (tools === 'hands') {
    const sources = await page.evaluate(() => [...room._test.world.session.inputSources].map((s) => (s.hand ? 'hand' : 'controller')).join(','));
    check('the session works with tracked hands', sources === 'hand,hand', sources);
  }

  // A trigger pull with the LEFT controller, whose ray is elsewhere, must not open the keyboard.
  const before = await page.evaluate(() => window.__ownFocusCalls);
  await squeeze('left', true); await sleep(300);
  await squeeze('left', false); await sleep(400);
  check('a trigger pull that does not point at the bar opens nothing', (await page.evaluate(() => window.__ownFocusCalls)) === before && !(await page.evaluate(() => room._test.keyboard.typing)));

  let barWhileTyping = null;
  // One use of the keyboard: trigger pull, the model decides whether it comes up, typing, check mark.
  async function useKeyboard(text, { closeAfter = 0, wipe = false } = {}) {
    const calls = await page.evaluate(() => window.__ownFocusCalls);
    await pull();
    let opened = false;
    for (let i = 0; i < 40 && !opened; i++) { // only a box in the top page brings the keyboard up
      const s = await page.evaluate(() => ({ calls: window.__ownFocusCalls, a: document.activeElement ? document.activeElement.tagName + (document.activeElement.id || '') : '' }));
      if (s.calls > calls && s.a === 'INPUT') opened = true; else await sleep(75);
    }
    if (!opened) { console.log('  model: keyboard did NOT come up; focus', JSON.stringify(await where())); await sleep(3800); return false; }
    await sleep(250);
    await page.evaluate(() => __dev.updateVisibilityState('visible-blurred'));
    if (closeAfter) await sleep(closeAfter);
    else {
      await sleep(1200); // a person starts typing about a second after the keyboard shows
      const wipeBox = () => frame.evaluate(() => { if (document.activeElement.value) { document.execCommand('selectAll'); document.execCommand('delete'); } });
      let word = '';
      for (const ch of text) {
        const now = await where();
        if (ch === ' ') word = ''; else word += ch;
        if (!questLike) await page.keyboard.type(ch);                       // a browser without the fault: ordinary typing
        else if (now.top === 'IFRAME#kbframe' && now.frame === 'INPUT#t') { // the frame's box holds the typing: text arrives
          // like the Quest keyboard: at every key it takes the word typed so far out and puts the longer one in
          if (ch === ' ' || word.length === 1) { await key229(frame, 'keydown'); await page.keyboard.sendCharacter(ch); await key229(frame, 'keyup'); }
          else {
            await frame.evaluate((n) => { const t = document.activeElement; t.setSelectionRange(t.value.length - n, t.value.length); document.execCommand('delete'); }, word.length - 1);
            await key229(frame, 'keydown'); await page.keyboard.sendCharacter(word); await key229(frame, 'keyup');
          }
        } else { await key229(page, 'keydown'); await key229(page, 'keyup'); }   // the top page: empty key presses only
        await sleep(70);
      }
      if (wipe) { await sleep(200); await key229(frame, 'keydown'); await wipeBox(); await key229(frame, 'keyup'); }
      await sleep(400);
      if (barWhileTyping === null) barWhileTyping = await page.evaluate(() => room._test.panel.barText());
    }
    // check mark: the focused box loses its focus, then the keyboard goes away
    const w2 = await where();
    if (w2.top.startsWith('IFRAME') && frame) await frame.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });
    else await page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });
    await sleep(60);
    await page.evaluate(() => __dev.updateVisibilityState('visible'));
    await sleep(2600);
    return true;
  }

  if (model === 'early') {
    check('the keyboard came up (closed again at once)', await useKeyboard('', { closeAfter: 200 }));
    check('closing it at once sends nothing', (await page.evaluate(() => window.__sent)).length === 0);
  }
  if (model === 'wipe') {
    check('the keyboard came up (typing, then deleting)', await useKeyboard('abc', { wipe: true }));
    const panel = await panelText();
    check('after typing and deleting everything the panel says that nothing was typed', panel.includes('Nothing was typed') && !panel.includes('did not reach'), panel.slice(-200));
    barWhileTyping = null;
  }
  check('first use: the keyboard came up', await useKeyboard('hello room'));
  if (model !== 'noframe') check('while typing the message bar shows the text', barWhileTyping === 'hello room|', String(barWhileTyping));
  check('second use: the keyboard came up', await useKeyboard('second'));

  check('the trigger pulls on the message bar left the panel where it was', JSON.stringify(await panelPlace()) === JSON.stringify(panelAtStart), JSON.stringify(await panelPlace()) + ' from ' + JSON.stringify(panelAtStart));
  const after2 = await where();
  check('after a use the focus is back on the pages themselves', after2.top === 'BODY' && (!frame || after2.frame === 'BODY'), JSON.stringify(after2));
  await page.evaluate(() => room._test.world.session.end());
  await sleep(800);
  if (questLike) await page.evaluate(() => { window.__pageFocused = true; });

  const sent = await page.evaluate(() => window.__sent);
  const want = model === 'noframe' ? [] : ['hello room', 'second'];
  check(want.length ? 'both typed texts reached room.onSend' : 'nothing was sent', JSON.stringify(sent) === JSON.stringify(want), JSON.stringify(sent));
  const panel = await panelText();
  if (want.length) check('the panel shows them as yours', panel.includes('You: hello room') && panel.includes('You: second'), panel.slice(-200));

  let log = ''; try { log = fs.readFileSync(kbLog, 'utf8'); } catch { /* no line arrived */ }
  const starts = (log.match(/Session started \(immersive-vr\)/g) || []).length;
  check('the bridge log has one "Session started" line', starts === 1, starts + ' in:\n' + log);
  check('every line of the log is tagged as the room\'s', log.length > 0 && log.trim().split('\n').every((l) => /^\[room \d{4}-\d\d-\d\dT[\d:.]+Z\] /.test(l)), log.slice(0, 200));
  const uses = log.split('\n').filter((l) => l.includes('Closed by'));
  if (model !== 'noframe') check('the log names the frame version', log.includes('Keyboard frame ready (version 2)'), log.slice(0, 300));
  check('the log has a look at the frame two seconds in', /Two seconds into immersive-vr: page /.test(log), log.slice(0, 400));
  if (model === 'fixed') check('a browser that keeps the page focused gets no handover', uses.length === 2 && uses.every((l) => l.includes('Box: page box') && l.includes('no handover') && !l.includes('took over')), uses.join('\n'));
  if (['quest', 'early', 'wipe', 'double', 'near', 'moved', 'pinch'].includes(model)) check('the frame box took over in each full use', uses.filter((l) => l.includes('Box: frame box') && l.includes('took over')).length >= 2, uses.join('\n'));
  if (model === 'noframe') {
    check('without the frame the panel explains the lost text', panel.includes('did not reach the room') && panel.includes('helper frame'), panel.slice(-300));
    check('and the log says there was no frame', uses.length === 2 && uses.every((l) => l.includes('Box: page box, no frame') && l.includes('no frame to hand the typing to')), uses.join('\n'));
  }
  check('the log never holds a typed text', !/hello room|\bsecond\b|\babc\b/.test(log));
  const afterVr = await boxes();
  check('after VR both text boxes are hidden again', afterVr.own === 'hidden' && (!frame || afterVr.frame === 'hidden'), JSON.stringify(afterVr));
  // The unreachable frame of "noframe" is a failed request by design; nothing else may go wrong.
  const other = errors.filter((e) => !(model === 'noframe' && /localhost:9\//.test(e)) && !/ERR_UNSAFE_PORT|ERR_CONNECTION_REFUSED/.test(e));
  check('no page errors', other.length === 0, other.slice(0, 5).join(' | '));
  return browser;
}

const modes = ['quest', 'fixed', 'noframe', 'early', 'wipe', 'double', 'near', 'moved', 'pinch'];
await runModes('keyboard', Object.fromEntries(modes.map((mode) => [mode, () => run(mode)])));
