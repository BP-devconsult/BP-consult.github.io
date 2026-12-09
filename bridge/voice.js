// One room's talking and speaking. The bridge gives every paired socket a session: sound the room sends while the
// person holds the talk button is gathered and handed to the speech service, and texts the bridge wants spoken go
// back as sound. The speech service itself (speech/index.js) is shared by all rooms.
//
// A long talk is heard while the person still talks: whenever 17 s of it are not heard yet, the first 10 to 15 s of
// them, cut where the sound is quietest (speech/pieces.js), go to the engine at once. After the button is let go only
// the rest is left to hear, and one answer carries the whole text.
//
// On the wire (see docs/DESIGN.md): the room sends {type:'talk_start', id, rate}, sound frames with that id, then
// {type:'talk_end', id} or {type:'talk_cancel', id}; the bridge answers {type:'heard', id, text, problem?}. For a text
// it speaks, the bridge sends {type:'voice_start', id, rate, agent}, sound frames, {type:'voice_end', id, problem?};
// the room may send {type:'voice_stop'}.
import { cleanTranscript, frame, levelOf, readFrame } from './speech/pcm.js';
import { TAIL_SECONDS, cutAt } from './speech/pieces.js';

/** One message may last this long. Sound past it is dropped. */
export const MAX_TALK_SECONDS = 60;
/** A shorter talk is a slip of the thumb: it is not handed to the engine. */
export const MIN_TALK_SECONDS = 0.25;
/** Sound whose level (root mean square, 0..1) lies under this is silence: the engine would invent words for it. */
export const QUIET = 0.003;
/** Only so much of a text is spoken. */
export const MAX_SPOKEN_CHARS = 1000;
/**
 * A long talk is heard while the person still talks: once this many seconds (plus the 2 s that must follow a cut) are
 * not heard yet, the first piece of them, cut where the sound is quietest, goes to the engine at once.
 */
export const EARLY_SECONDS = 15;

const MIN_RATE = 8000, MAX_RATE = 96000;
/** Sound goes out in frames of at most this many bytes, so that a stop is never far away. */
const MAX_FRAME_BYTES = 32_000;
const FRAME_SAMPLES = Math.floor((MAX_FRAME_BYTES - 4) / 2);
const BAD_RATE = 'The bridge cannot take sound at this rate.';

const isId = (id) => Number.isInteger(id) && id >= 0 && id <= 0xffffffff;
const why = (e) => (e && e.message) || String(e);

/**
 * @param send        (message: object) => void: a message to this room
 * @param sendBinary  (data: Buffer) => void: a sound frame to this room
 * @param speech      what createSpeech answers
 * @param onHeard     (text: string) => void: what the person said, once it is understood
 * @returns {{
 *   message(m: object): boolean,              // true when the message was one of voice's
 *   binary(data: Buffer): void,               // a sound frame from the room
 *   say(agent: string, text: string): void,   // speaks, after whatever is being spoken
 *   close(): void,
 * }}
 */
export function createVoiceSession({ send, sendBinary, speech, onHeard = () => {} }) {
  let closed = false;
  let talk = null;      // the open talk: { id, rate, frames: Int16Array[], unheard, samples, most, heard: Promise[] }
  let speaking = null;  // the text being spoken: { id, agent, started, stopped, stop }
  const waiting = [];   // the texts behind it: { agent, text }
  let nextVoice = 1;

  /**
   * Hands one piece of a talk to the engine. The answer is { text } or { problem }: it never fails, so a piece whose
   * talk was dropped in the meantime leaves no failure behind that nobody waits for.
   */
  function hearPiece(pcm, rate) {
    if (levelOf(pcm) < QUIET) return Promise.resolve({ text: '' }); // the engine would invent words for silence
    let asked;
    try { asked = speech.transcribe(pcm, rate); } catch (e) { return Promise.resolve({ problem: why(e) }); }
    return Promise.resolve(asked).then((text) => ({ text: cleanTranscript(text) }), (e) => ({ problem: why(e) }));
  }

  /** The talk's sound that is not heard yet, as one piece. */
  function unheardOf(t) {
    if (t.frames.length === 1) return t.frames[0];
    const pcm = new Int16Array(t.unheard);
    let at = 0;
    for (const piece of t.frames) { pcm.set(piece, at); at += piece.length; }
    return pcm;
  }

  /** Enough of the talk is not heard yet: its first piece goes to the engine now. */
  function hearEarly(t) {
    const pcm = unheardOf(t);
    const at = cutAt(pcm, t.rate, 0, EARLY_SECONDS);
    const rest = pcm.slice(at);
    t.frames = [rest];
    t.unheard = rest.length;
    t.heard.push(hearPiece(pcm.slice(0, at), t.rate));
  }

  /** One answer for the whole talk, once every piece of it is heard. */
  async function answer(id, heard) {
    const results = await Promise.all(heard);
    if (closed) return;
    const failed = results.find((result) => result.problem);
    if (failed) return send({ type: 'heard', id, text: '', problem: failed.problem });
    const text = cleanTranscript(results.map((result) => result.text).filter(Boolean).join(' '));
    send({ type: 'heard', id, text });
    if (text) onHeard(text);
  }

  function endTalk() {
    const t = talk;
    talk = null;
    const rest = unheardOf(t);
    if (t.heard.length === 0 && (t.samples / t.rate < MIN_TALK_SECONDS || levelOf(rest) < QUIET)) return send({ type: 'heard', id: t.id, text: '' });
    if (rest.length > 0) t.heard.push(hearPiece(rest, t.rate));
    answer(t.id, t.heard);
  }

  function speakNext() {
    if (closed || speaking || waiting.length === 0) return;
    const { agent, text } = waiting.shift();
    const voice = speaking = { id: nextVoice++, agent, started: false, stopped: false, stop: () => {} };
    let done;
    try {
      const spoken = speech.speak(text, (pcm, rate) => {
        if (voice.stopped) return; // stopped by the person, or the room is gone (close() stops it too)
        if (!voice.started) { voice.started = true; send({ type: 'voice_start', id: voice.id, rate, agent }); }
        for (let from = 0; from < pcm.length; from += FRAME_SAMPLES) sendBinary(frame(voice.id, pcm.subarray(from, from + FRAME_SAMPLES)));
      });
      voice.stop = spoken.stop;
      done = spoken.done;
    } catch (e) { done = Promise.reject(e); }
    done.then(() => spokenOut(voice, ''), (e) => spokenOut(voice, why(e)));
  }

  function spokenOut(voice, problem) {
    if (speaking === voice) speaking = null;
    if (closed) return;
    // A text that made no sound was never announced, so it needs no end either. A problem is always told, except
    // one that came after the person had stopped the voice anyway.
    if (problem && !voice.stopped) send({ type: 'voice_end', id: voice.id, problem });
    else if (voice.started) send({ type: 'voice_end', id: voice.id });
    speakNext();
  }

  function stopSpeaking() {
    waiting.length = 0;
    if (!speaking || speaking.stopped) return;
    speaking.stopped = true;
    try { speaking.stop(); } catch { /* the engine's problem is not this room's */ }
  }

  return {
    message(m) {
      if (closed || !m || typeof m !== 'object') return false;
      if (m.type === 'talk_start') {
        talk = null; // a new talk drops the one before
        if (!isId(m.id)) return true;
        if (typeof m.rate !== 'number' || !(m.rate >= MIN_RATE && m.rate <= MAX_RATE)) { send({ type: 'heard', id: m.id, text: '', problem: BAD_RATE }); return true; }
        const rate = Math.round(m.rate);
        talk = { id: m.id, rate, frames: [], unheard: 0, samples: 0, most: MAX_TALK_SECONDS * rate, heard: [] };
        return true;
      }
      if (m.type === 'talk_end') { if (talk && talk.id === m.id) endTalk(); return true; }
      if (m.type === 'talk_cancel') { if (talk && talk.id === m.id) talk = null; return true; }
      if (m.type === 'voice_stop') { stopSpeaking(); return true; }
      return false;
    },

    binary(data) {
      if (closed || !talk) return;
      const got = readFrame(data);
      if (!got || got.id !== talk.id) return;
      const room = talk.most - talk.samples;
      if (room <= 0) return;
      const pcm = got.pcm.length > room ? got.pcm.subarray(0, room) : got.pcm;
      talk.frames.push(pcm);
      talk.unheard += pcm.length;
      talk.samples += pcm.length;
      if (talk.unheard >= (EARLY_SECONDS + TAIL_SECONDS) * talk.rate) hearEarly(talk);
    },

    say(agent, text) {
      if (closed) return;
      const words = String(text ?? '').trim().slice(0, MAX_SPOKEN_CHARS);
      if (!words || !speech.state().speak) return;
      waiting.push({ agent: String(agent), text: words });
      speakNext();
    },

    /** The room is gone: its talk and its texts are dropped, and nothing more is sent to it. */
    close() {
      if (closed) return;
      stopSpeaking();
      talk = null;
      closed = true;
    },
  };
}
