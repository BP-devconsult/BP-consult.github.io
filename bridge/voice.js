// One room's talking and speaking. The bridge gives every paired socket a session: sound the room sends while the
// person holds the talk button is gathered and handed to the speech service, and texts the bridge wants spoken go
// back as sound. The speech service itself (speech/index.js) is shared by all rooms.
//
// On the wire (see docs/DESIGN.md): the room sends {type:'talk_start', id, rate}, sound frames with that id, then
// {type:'talk_end', id} or {type:'talk_cancel', id}; the bridge answers {type:'heard', id, text, problem?}. For a text
// it speaks, the bridge sends {type:'voice_start', id, rate, agent}, sound frames, {type:'voice_end', id, problem?};
// the room may send {type:'voice_stop'}.
import { cleanTranscript, frame, levelOf, readFrame } from './speech/pcm.js';

/** One message may last this long. Sound past it is dropped. */
export const MAX_TALK_SECONDS = 60;
/** A shorter talk is a slip of the thumb: it is not handed to the engine. */
export const MIN_TALK_SECONDS = 0.25;
/** Sound whose level (root mean square, 0..1) lies under this is silence: the engine would invent words for it. */
export const QUIET = 0.003;
/** Only so much of a text is spoken. */
export const MAX_SPOKEN_CHARS = 1000;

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
  let talk = null;      // the open talk: { id, rate, pieces: Int16Array[], samples, most }
  let speaking = null;  // the text being spoken: { id, agent, started, stopped, stop }
  const waiting = [];   // the texts behind it: { agent, text }
  let nextVoice = 1;

  async function hear(id, pcm, rate) {
    let text = '', problem = '';
    try { text = cleanTranscript(await speech.transcribe(pcm, rate)); } catch (e) { problem = why(e); }
    if (closed) return;
    send(problem ? { type: 'heard', id, text: '', problem } : { type: 'heard', id, text });
    if (text) onHeard(text);
  }

  function endTalk() {
    const { id, rate, pieces, samples } = talk;
    talk = null;
    const pcm = new Int16Array(samples);
    let at = 0;
    for (const piece of pieces) { pcm.set(piece, at); at += piece.length; }
    if (samples / rate < MIN_TALK_SECONDS || levelOf(pcm) < QUIET) return send({ type: 'heard', id, text: '' });
    hear(id, pcm, rate);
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
        talk = { id: m.id, rate, pieces: [], samples: 0, most: MAX_TALK_SECONDS * rate };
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
      talk.pieces.push(pcm);
      talk.samples += pcm.length;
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
