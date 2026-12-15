// The microphone question comes before VR. Quest Browser cannot ask it inside VR: at the first headset check it left
// VR to ask in the page. The question comes for every new address of the room, so the page asks it itself, at the
// press of an Enter button, while the page is still flat. The room opens the microphone itself when it is needed
// (mic.js); here the answer is only collected, and the tracks are stopped at once.
//
// The press that asked may be spent by then: a browser starts VR only shortly after a tap, and the person may take a
// while to answer. If the start is refused after a question, the page says so (answerBefore), and the next press
// enters straight away, since the answer is known. A session that does open right after the question is watched by
// the keyboard: typing in it was never tried on the headset. No SDK import here, so this file can be unit-tested with plain Node.
import { MIC_ASK } from './mic.js';

/** The page's status line while the question is open. */
export const ASKING_STATUS = 'Allow the microphone, then the room opens.';

/**
 * @param env
 *   permissions               navigator.permissions (may be missing)
 *   getUserMedia(constraints) -> Promise<MediaStream>
 *   busy() -> boolean         a session runs, or one is being started
 *   enter(kind)               starts or leaves a session ('vr' or 'ar'): the session control's enter
 *   say(text)                 the page's status line
 *   needed() -> boolean       whether anything of the room needs the microphone (the demo page does not): asked at every press
 * @returns {{
 *   ready: Promise<void>,      // the permission has been read (or could not be)
 *   press(kind): any,          // what an Enter button does: enter's answer, or 'asking' while the question is open
 *   answerBefore(): 'granted' | 'denied' | null,   // after a start or a refused start: the answer to a question
 *                                                  // asked for the press that led to it, told once
 * }}
 */
export function createMicFirst({ permissions, getUserMedia, busy, enter, say, ask = MIC_ASK, needed = () => true }) {
  let state = 'unknown'; // the microphone permission as last read: 'prompt', 'granted', 'denied' or 'unknown'
  let asking = false;
  let lastAnswer = null; // the answer to the question asked for the last press, until a start or refusal reads it

  async function watch() {
    try {
      const status = await permissions.query({ name: 'microphone' });
      state = status.state;
      // The answer to our own question, a change in the site's settings: the next press goes by what is true then.
      status.onchange = () => { state = status.state; };
    } catch { state = 'unknown'; } // no Permissions API, or no microphone in it: the room asks in VR, as before
  }

  async function askThenEnter(kind) {
    asking = true;
    say(ASKING_STATUS);
    let answer = 'denied';
    try {
      const stream = await getUserMedia(ask);
      for (const track of stream.getTracks()) track.stop();
      answer = 'granted';
      state = 'granted';
    } catch { /* refused or dismissed: the room still opens, for typing */ }
    asking = false;
    lastAnswer = answer;
    return enter(kind);
  }

  return {
    ready: watch(),

    press(kind) {
      if (asking) return 'asking'; // never a second question, never a second start
      if (busy() || state !== 'prompt' || !needed()) { lastAnswer = null; return enter(kind); }
      return askThenEnter(kind);
    },

    answerBefore() {
      const answer = lastAnswer;
      lastAnswer = null;
      return answer;
    },
  };
}
