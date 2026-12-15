// Push-to-talk. While the talk button is held, the microphone's sound goes to the bridge; when it is let go, the
// bridge says what it heard, and answers. This file decides what happens when. It knows nothing of buttons, of the
// SDK or of the browser, so it is tested with plain Node and a clock that the test moves by hand.
import { toInt16 } from './pcm.js';

/** A shorter hold is a slip of the thumb: the message is taken back. */
export const MIN_TALK_MS = 300;
/** One message may last this long. */
export const MAX_TALK_MS = 60000;
/** So much of the sound just before the press goes along, because people start to talk as they press. */
export const PRE_ROLL_MS = 300;
/** How long the bridge may take to answer, on top of the message's own length. */
export const THINK_MS = 20000;
/** After this long without talking the microphone is closed. */
export const MIC_IDLE_MS = 120000;

/**
 * What the room shows while talk is in a state: on the panel's status line and on the page's button. While the
 * microphone is being opened nothing is heard yet; a person who cannot see that talks into nothing.
 */
export const TALK_STATUS = { opening: 'Mic starting', listening: 'Listening', thinking: 'Thinking' };

/** How to hold the talk button depends on who holds it: a controller, a hand, or the page's own button. */
const HINTS = {
  controller: { how: 'Hold A or X while you talk, and let go when you are done.', again: 'Hold A or X and say it again.' },
  hand: { how: 'Pinch thumb and middle finger and hold while you talk. Let go when you are done.', again: 'Pinch and hold, and say it again.' },
  page: { how: 'Hold the button while you talk, and let go when you are done.', again: 'Hold the button and say it again.' },
};
const STARTING = 'The microphone was still starting. ';
const NO_BRIDGE = 'The room is not connected to a bridge that can hear.';
const MUTED = 'The microphone was muted, so nothing was heard. Check that it is switched on, then say it again.';

/**
 * @param env
 *   mic      what createMic answers (src/mic.js). Its onBlock and onMute are taken over here.
 *   link     what createLink answers (src/link.js): voice, talkStart, talkAudio, talkEnd, talkCancel, voiceStop
 *   player   the orb's voice (voice/player.js): speaking, stop()
 *   now() -> number    milliseconds, counted from anywhere
 *   later(ms, fn)      calls fn after ms milliseconds
 *   ui: { state(name), notice(title, body), heard(text) }   heard: the person's own words, as the bridge understood them
 * @returns {{
 *   state: 'idle' | 'opening' | 'listening' | 'thinking',   // opening: the button is held, the microphone is not there yet
 *   understood: boolean,                 // the bridge has told the words of the newest message and its answer is awaited
 *   press(by): void, release(): void,    // the talk button; `by`: who pressed, 'controller' (the default), 'hand' or 'page'
 *   heard(id, text, problem): void,      // the bridge tells what it understood of message `id`
 *   answered(): void,                    // the bridge said something
 *   offline(problem): void,              // the bridge cannot hear any more (`problem`: its reason), or is gone (no reason)
 *   sessionEnded(): void,                // the person left VR
 * }}
 */
export function createTalk({ mic, link, player, now, later, ui }) {
  let state = 'idle';
  let nextId = 1;
  let latest = 0;          // the newest message's id
  let understood = false;  // the bridge has told the newest message's words: now its answer is awaited
  let startedAt = 0;       // when listening to it began
  let pressedAt = 0;       // when the talk button went down for it: earlier, if the microphone had to be opened first
  let rests = 0;           // counts the times the microphone came to rest: only the newest one's two minutes count
  let by = 'controller';   // who pressed last (not counting a press that found the button held already): the hints follow
  let muted = false;       // the newest message was recorded with a muted microphone
  let opening = null;      // the press that waits for the microphone: { held }
  const kept = [];         // the newest sound while nobody listens: { from, samples }, never more than 0.3 s of it
  let keptSamples = 0;

  function setState(next) {
    if (next === state) return;
    state = next;
    ui.state(next);
  }

  function forget() { kept.length = 0; keptSamples = 0; }

  mic.onBlock = (samples) => {
    if (state === 'listening') { link.talkAudio(latest, toInt16(samples)); return; }
    const rate = mic.rate();
    kept.push({ from: now() - (samples.length / rate) * 1000, samples });
    keptSamples += samples.length;
    const most = (rate * PRE_ROLL_MS) / 1000;
    while (keptSamples > most) keptSamples -= kept.shift().samples.length;
  };

  mic.onMute = () => { if (state === 'listening') muted = true; };

  /**
   * The microphone is open and nobody needs it right now. After two minutes like that it is closed. The timer does
   * not ask the clock whether its two minutes are over: a browser's timer can run a moment before the clock says so.
   */
  function rest() {
    const mine = ++rests;
    later(MIC_IDLE_MS, () => {
      if (mine === rests && mic.on && state !== 'listening') mic.close();
    });
  }

  function cannot(voice) {
    if (voice.problem) ui.notice('Voice is not ready', voice.problem);
    else ui.notice('Not connected', NO_BRIDGE);
  }

  /** Starts a message. The microphone is open. `withBefore`: the 0.3 s before the press go along. */
  function listen(withBefore) {
    const voice = link.voice;
    if (!voice.hear) { setState('idle'); cannot(voice); return; }
    const id = nextId++;
    if (!link.talkStart(id, mic.rate())) { setState('idle'); cannot(voice); return; }
    latest = id;
    understood = false;
    muted = mic.muted;
    startedAt = now();
    if (withBefore) {
      for (const piece of kept) if (piece.from >= startedAt - PRE_ROLL_MS) link.talkAudio(id, toInt16(piece.samples));
    }
    forget();
    setState('listening');
    later(MAX_TALK_MS, () => {
      if (state !== 'listening' || latest !== id) return;
      send(id);
      ui.notice('Talked for a minute', 'That is the longest one message can be, so it was sent.');
    });
  }

  /** The message is complete: it goes to the bridge, and the wait for the answer begins. */
  function send(id) {
    const length = now() - startedAt;
    link.talkEnd(id);
    setState('thinking');
    rest();
    later(THINK_MS + length, () => { // a long message takes the engine longer
      if (state !== 'thinking' || latest !== id) return;
      setState('idle');
      ui.notice('No answer', 'The bridge did not answer.');
    });
  }

  return {
    get state() { return state; },
    get understood() { return understood; },

    press(who = 'controller') {
      if (state === 'opening' || state === 'listening') return; // held already: the other hand, or the page's button
      by = Object.hasOwn(HINTS, who) ? who : 'controller';
      const voice = link.voice;
      const quiet = !player.speaking;
      player.stop();
      if (voice.speak) link.voiceStop(); // also a voice that is still on its way must not start over the person
      if (!voice.hear) { cannot(voice); return; }
      pressedAt = now();
      if (mic.on && mic.muted) mic.close(); // a muted microphone only sends silence: a fresh one is asked for
      if (mic.on) { listen(quiet); return; } // while the orb spoke, its own voice is in the sound before the press

      const attempt = opening = { held: true };
      forget(); // sound from before the microphone was closed is never sent
      setState('opening');
      const arrived = (ok) => {
        if (ok) rest();
        if (opening !== attempt) return; // a later press, a dropped connection or the session's end took its place
        if (!ok) setState('idle'); // the microphone has said why itself
        else if (attempt.held) listen(false);
        else ui.notice('Mic ready', STARTING + HINTS[by].again); // the button was let go before the microphone was there: nothing was heard
      };
      mic.open().then(arrived, () => arrived(false));
    },

    release() {
      if (state === 'opening') { opening.held = false; setState('idle'); return; }
      if (state !== 'listening') return;
      const at = now();
      if (at - startedAt >= MIN_TALK_MS) { send(latest); return; }
      link.talkCancel(latest);
      setState('idle');
      rest();
      // Held long enough, and still too little of it was heard: the microphone came late. That is no slip of the
      // thumb, and the hint how to hold the button would be wrong.
      if (at - pressedAt >= MIN_TALK_MS) ui.notice('Mic ready', STARTING + HINTS[by].again);
      else ui.notice('Hold to talk', HINTS[by].how);
    },

    heard(id, text, problem) {
      if (text) ui.heard(text);
      if (problem) ui.notice('Voice problem', problem);
      else if (!text && id === latest) {
        if (muted) { // the words were lost because nothing came from the microphone: say that, and ask for a fresh one
          ui.notice('Mic problem', MUTED);
          mic.close();
        } else ui.notice('Did not catch that', HINTS[by].again);
      }
      if (id !== latest) return; // an earlier message: the newest one goes on
      if (state === 'thinking') {
        if (text) understood = true;
        else setState('idle');
      } else if (state === 'listening' && problem) { // the bridge refused the message at its start
        setState('idle');
        rest();
      }
    },

    answered() {
      if (state === 'thinking' && understood) setState('idle');
    },

    offline(problem = '') {
      opening = null;
      if (state === 'listening' || state === 'opening') {
        if (problem) ui.notice('Voice is not ready', 'What you said was not heard. ' + problem);
        else ui.notice('Connection lost', 'What you said did not reach the bridge. Say it again when the panel says Connected.');
      } else if (state === 'thinking' && !problem) {
        ui.notice('Connection lost', 'The bridge went away before it answered. Say it again when the panel says Connected.');
      }
      if (state === 'listening') rest();
      setState('idle');
    },

    sessionEnded() {
      opening = null;
      if (state === 'listening') link.talkCancel(latest);
      if (state === 'listening' || state === 'opening') setState('idle');
      mic.close();
    },
  };
}
