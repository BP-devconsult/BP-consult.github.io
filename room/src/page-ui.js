// The flat page around the room: what you see in the browser window before you enter VR.
import { TALK_STATUS } from './voice/talk.js';

const $ = (id) => document.getElementById(id);

/**
 * @param spaces      the spaces the picker offers, in order: [{ name, label }]
 * @param handlers
 *   onEnter(kind)   an Enter button was pressed ('vr' or 'ar')
 *   onSpace(name)   a space was picked
 *   onFloor()       the Floor button was pressed
 *   onTalk(held)    the Hold to talk button was pressed (true) or let go (false)
 *   onPair(code)    a pairing code was typed
 *   onChat(text)    a message was typed in the page's own box
 *   inSession()     whether a VR or passthrough session runs
 */
export function createPageUi({ spaces, onEnter, onSpace, onFloor, onTalk, onPair, onChat, inSession }) {
  $('enterVR').addEventListener('click', () => onEnter('vr'));
  $('enterAR').addEventListener('click', () => onEnter('ar'));
  for (const { name, label } of spaces) $('space').append(new Option(label, name));
  $('space').addEventListener('change', () => onSpace($('space').value));
  $('floor').addEventListener('click', () => onFloor());
  // The talk button is held, not clicked: down is the press, and up, sliding off it or losing the pointer the release.
  // It lets go only what it pressed itself, and also when the window loses focus under a finger that is still down.
  let held = false;
  const letGo = () => { if (!held) return; held = false; onTalk(false); };
  $('mic').addEventListener('pointerdown', (e) => { if (e.button === 0) { held = true; onTalk(true); } });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) $('mic').addEventListener(type, letGo);
  window.addEventListener('blur', letGo);
  $('mic').addEventListener('contextmenu', (e) => e.preventDefault()); // a long press with a finger opens no menu
  $('pair').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('code').value.trim();
    if (!code) return;
    $('code').value = '';
    onPair(code);
  });
  $('chat').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('msg').value.trim();
    if (!text) return;
    $('msg').value = '';
    onChat(text);
  });
  const setStatus = (text) => { $('status').textContent = text; };

  return {
    setStatus,
    /** Which sessions the browser can start: buttons for the others stay disabled. */
    setSupport({ vr, ar }) { $('enterVR').disabled = !vr; $('enterAR').disabled = !ar; },
    /** The page's own Enter buttons. They are hidden while the keyboard frame shows its pair. */
    showOwnEnterButtons(on) { $('enterVR').hidden = $('enterAR').hidden = !on; },

    // ---- the toolbar shows the room as it is, whoever changed it ----
    showSpace(name) { $('space').value = name; },
    showFloor(on) { $('floor').textContent = `Floor: ${on ? 'on' : 'off'}`; },
    /** The talk button says what goes on (the microphone starts, the room listens, the bridge thinks), and otherwise how it is used. */
    showTalk(state) { $('mic').textContent = TALK_STATUS[state] || 'Hold to talk'; },

    // ---- the bridge link's corner of the page ----
    /** One line of the conversation in the page's log. */
    log(who, text) {
      const line = document.createElement('div');
      line.textContent = `${who}: ${text}`;
      $('log').append(line);
      $('log').scrollTop = 1e9;
    },
    /** The bridge wants a pairing code. */
    askForCode(message) {
      $('pair').hidden = false; $('chat').hidden = true;
      setStatus(message);
      if (!inSession()) $('code').focus(); // not during a session: it would pull the Quest keyboard away from the room
    },
    connected() { $('pair').hidden = true; $('chat').hidden = false; setStatus('Connected to bridge'); },
    offline(seconds) { $('chat').hidden = true; setStatus(`Bridge offline, retrying in ${seconds}s`); },
    /** No bridge behind this page (the demo on GitHub Pages): nothing to pair or chat with. */
    hideLink() { $('link').hidden = true; },
  };
}
