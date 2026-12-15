// What the bridge's voice messages do in the room, and what the orb shows of it. Most of it only passes a call on;
// the few rules that do more are here so that they can be tested without a browser.

/** After an answer in writing the orb waits this long for the voice that speaks it. */
export const VOICE_WAIT_MS = 6000;

/**
 * @param talk    what createTalk answers (voice/talk.js)
 * @param player  what createVoicePlayer answers (voice/player.js)
 * @param link    the link to the bridge: voice (what the bridge can do), voiceStop()
 * @param mic     the microphone: level()
 * @param notice  (title, body) => void: the room's panel
 * @param now     () => milliseconds
 * @returns the talk button (hold), handlers for the link (said, heard, voiceStart, voiceAudio, voiceEnd for its
 *          `room`, bridge for its `ui.voice`) and for the orb (orbState, orbLevel, bubbleState: all are asked in every frame
 *          and make nothing new)
 */
export function createRoomVoice({ talk, player, link, mic, notice, now }) {
  // An answer came in writing and the bridge is making its voice: until this moment the orb waits for the first
  // sound. A real engine needs a moment for it, and an orb that rests meanwhile looks as if nothing more came.
  let voiceDue = 0;

  return {
    /** The talk button, wherever it is. `by`: who holds it, 'controller' (A or X), 'hand' or 'page' (the page's own button). */
    hold(held, by = 'controller') {
      if (!held) { talk.release(); return; }
      voiceDue = 0; // the press stops whatever voice was on its way
      talk.press(by);
    },

    /** The bridge's answer came in writing. If the bridge speaks, its voice follows. */
    said() {
      talk.answered();
      if (link.voice.speak) voiceDue = now() + VOICE_WAIT_MS;
    },

    heard(id, text, problem) { talk.heard(id, text, problem); },

    voiceStart(id, rate) {
      voiceDue = 0;
      // Nothing speaks over the person. The text of the answer is in the chat.
      if (talk.state === 'listening' || talk.state === 'opening') { link.voiceStop(); return; }
      player.start(id, rate);
    },

    voiceAudio(id, pcm) { player.audio(id, pcm); },

    voiceEnd(id, problem) {
      voiceDue = 0; // also the end of a voice that never began
      player.end(id);
      if (problem) notice('Voice problem', problem);
    },

    /** What the bridge can do has changed, or the connection dropped (then it can do nothing). */
    bridge(state) {
      if (!state.hear) talk.offline(state.problem);
      // The sound that is here is the start of the answer: it plays out, though the rest of it will not come.
      if (!state.speak) { voiceDue = 0; player.finish(); }
    },

    /** 'listening' | 'speaking' | 'thinking' | 'idle' */
    orbState() {
      if (talk.state === 'listening') return 'listening';
      if (player.speaking) return 'speaking';
      // Also while the microphone is being opened: nothing is heard yet, and the orb shows that the room is busy.
      return talk.state === 'thinking' || talk.state === 'opening' || now() < voiceDue ? 'thinking' : 'idle';
    },

    /** 'idle' | 'starting' | 'listening' | 'sending' | 'answer': what the bubble at the wrist shows. While the orb speaks it rests. */
    bubbleState() {
      switch (talk.state) {
        case 'listening': return 'listening';
        case 'opening': return 'starting';
        case 'thinking': return talk.understood ? 'answer' : 'sending';
        default: return now() < voiceDue ? 'answer' : 'idle';
      }
    },

    /** How loud the sound is that the orb shows: the person while it listens, its own voice otherwise. */
    orbLevel() { return talk.state === 'listening' ? mic.level() : player.level(); },
  };
}
