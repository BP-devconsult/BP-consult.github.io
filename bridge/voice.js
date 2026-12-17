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
// the room may send {type:'voice_stop'}. The voice it speaks with is the room's choice: the room sends {type:'voices_list'},
// {type:'voice_set', voiceId} or {type:'voice_sample', voiceId}. The bridge answers voices_list and voice_set with
// {type:'voices', voices: [{id, name}], voiceId} (the voices on this computer and the one in force). A sample is answered
// with the voice itself (voice_start, sound, voice_end), with 'voices' when the id is not on the list, and with nothing
// while the engine cannot speak: the room then says why in Settings.
import { forLog, plainProblem, whyOf } from './plain.js';
import { DEFAULT_VOICE } from './speech/voices.js';
import { cleanTranscript, frame, loudest, readFrame } from './speech/pcm.js';
import { TAIL_SECONDS, cutAt } from './speech/pieces.js';

/** One message may last this long. Sound past it is dropped. */
export const MAX_TALK_SECONDS = 60;
/** A shorter talk is a slip of the thumb: it is not handed to the engine. */
export const MIN_TALK_SECONDS = 0.25;
/**
 * Sound whose loudest half second (root mean square, 0..1) lies under this is silence: the engine would invent words
 * for it. The whole message is not asked: one short word in a long quiet hold would count as silence.
 */
export const QUIET = 0.003;
/** The engine is given at most so much of a text at a time. A longer text is spoken in parts, one after the other. */
export const MAX_SPOKEN_CHARS = 1000;
/**
 * A long talk is heard while the person still talks: once this many seconds (plus the 2 s that must follow a cut) are
 * not heard yet, the first piece of them, cut where the sound is quietest, goes to the engine at once.
 */
export const EARLY_SECONDS = 15;
/** A talk holds at most this many arrays of sound: past it they are joined into one, so tiny frames cost no memory. */
export const MAX_FRAMES = 256;
/** At most this many talks of one room are with the engine at a time. */
export const MAX_HEARING = 3;

const MIN_RATE = 8000, MAX_RATE = 96000;
/** Sound goes out in frames of at most this many bytes, so that a stop is never far away. */
const MAX_FRAME_BYTES = 32_000;
const FRAME_SAMPLES = Math.floor((MAX_FRAME_BYTES - 4) / 2);
const STILL_WORKING = 'The bridge is still working on what you said before. Wait a moment, then say it again.';
const BAD_RATE = 'The bridge cannot take sound at this rate.';
const NOT_HEARD = 'The bridge could not hear that. Say it again.';
const NOT_SPOKEN = 'The bridge could not speak this answer. Its text is in the chat.';
/** The agent a voice sample is spoken as. */
export const SAMPLE_AGENT = 'sample';
/** What a voice says when the person asks to hear it. */
export const sampleText = (name) => `Hello, I am ${name}. This is how I sound.`;

/**
 * Adds a frame of sound to a talk ({ frames, unheard, samples }) and counts it. Before a frame would make more than
 * MAX_FRAMES arrays, the arrays are joined into one.
 */
export function addFrame(talk, pcm) {
  if (talk.frames.length >= MAX_FRAMES) {
    const joined = new Int16Array(talk.frames.reduce((n, piece) => n + piece.length, 0));
    let at = 0;
    for (const piece of talk.frames) { joined.set(piece, at); at += piece.length; }
    talk.frames = [joined];
  }
  talk.frames.push(pcm);
  talk.unheard += pcm.length;
  talk.samples += pcm.length;
}

/**
 * The part of a text that is spoken first: all of it, trimmed, up to MAX_SPOKEN_CHARS characters. A longer text is cut after
 * the last sentence end (., ! or ? followed by a space or the end) within its first MAX_SPOKEN_CHARS characters when
 * that lies past the middle of them, else before the last space within them, else after MAX_SPOKEN_CHARS.
 */
export function spokenPart(text) {
  const all = String(text ?? '').trim();
  if (all.length <= MAX_SPOKEN_CHARS) return all;
  for (let i = MAX_SPOKEN_CHARS - 1; i >= MAX_SPOKEN_CHARS / 2; i--) {
    if ('.!?'.includes(all[i]) && (i + 1 === all.length || /\s/.test(all[i + 1]))) return all.slice(0, i + 1);
  }
  const space = all.lastIndexOf(' ', MAX_SPOKEN_CHARS - 1);
  return space > 0 ? all.slice(0, space).trimEnd() : all.slice(0, MAX_SPOKEN_CHARS);
}

const isId = (id) => Number.isInteger(id) && id >= 0 && id <= 0xffffffff;

/**
 * @param send        (message: object) => void: a message to this room
 * @param sendBinary  (data: Buffer) => void: a sound frame to this room
 * @param speech      what createSpeech answers
 * @param onHeard     (text: string) => void: what the person said, once it is understood
 * @param voices      () => { id, name }[]: the voices that can be spoken with right now, asked anew each time
 * @param log         (line: string) => void: what the engine said about a failure, for the bridge window only
 * @returns {{
 *   message(m: object): boolean,              // true when the message was one of voice's
 *   binary(data: Buffer): void,               // a sound frame from the room
 *   say(agent: string, text: string): void,   // speaks, after whatever is being spoken
 *   close(): void,
 * }}
 */
export function createVoiceSession({ send, sendBinary, speech, onHeard = () => {}, voices = () => [], log = () => {} }) {
  let closed = false;
  let talk = null;      // the open talk: { id, rate, frames: Int16Array[], unheard, samples, squares, loud, most, heard: Promise[] }
  let speaking = null;  // the text being spoken: { id, agent, started, stopped, stop }
  const waiting = [];   // the texts behind it: { agent, text, voice? } (voice: a sample's own, else the one in use)
  let hearing = 0;      // the talks that are with the engine now
  let nextVoice = 1;
  let chosen = '';      // the voice this room set with voice_set

  /** The voice in use: the chosen one if it is still listed, else Amy if listed, else the first listed, else ''. */
  function voiceInUse() {
    const ids = voices().map((v) => v.id);
    if (chosen && ids.includes(chosen)) return chosen;
    return ids.includes(DEFAULT_VOICE) ? DEFAULT_VOICE : (ids[0] ?? '');
  }

  function tellVoices() {
    send({ type: 'voices', voices: voices().map(({ id, name }) => ({ id, name })), voiceId: voiceInUse() });
  }

  /** What the room is told of a failure: the engine's words when they are plain, else our sentence (the words go to the log). */
  function problemFor(words, fallback, ...texts) {
    const told = plainProblem(words, fallback);
    if (told !== words && words) log('voice: ' + forLog(words, ...texts));
    return told;
  }

  /**
   * Hands one piece of a talk to the engine. The answer is { text } or { problem }: it never fails, so a piece whose
   * talk was dropped in the meantime leaves no failure behind that nobody waits for.
   */
  function hearPiece(pcm, rate, loud = loudest(pcm, rate)) {
    if (loud < QUIET) return Promise.resolve({ text: '' }); // the engine would invent words for silence
    let asked;
    try { asked = speech.transcribe(pcm, rate); } catch (e) { return Promise.resolve({ problem: whyOf(e) }); }
    return Promise.resolve(asked).then((text) => ({ text: cleanTranscript(text) })).catch((e) => ({ problem: whyOf(e) }));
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
    const first = pcm.subarray(0, at);
    const loud = loudest(first, t.rate);
    t.loud = Math.max(t.loud, loud);
    t.heard.push(hearPiece(first.slice(), t.rate, loud));
  }

  /** One answer for the whole talk, once every piece of it is heard. Whatever throws here is told as a problem, never left unhandled. */
  async function answer(id, heard) {
    let told = false;
    try {
      const results = await Promise.all(heard);
      if (closed) return;
      const failed = results.find((result) => result.problem);
      if (failed) return send({ type: 'heard', id, text: '', problem: problemFor(failed.problem, NOT_HEARD) });
      const text = cleanTranscript(results.map((result) => result.text).filter(Boolean).join(' '));
      send({ type: 'heard', id, text });
      told = true;
      if (text) onHeard(text);
    } catch (e) {
      log('voice: ' + forLog(whyOf(e)));
      if (told) return; // the room has its answer: only the log is left to tell
      try { send({ type: 'heard', id, text: '', problem: NOT_HEARD }); } catch { /* the room cannot be told */ }
    }
  }

  function endTalk() {
    const t = talk;
    talk = null;
    const rest = unheardOf(t);
    const loud = loudest(rest, t.rate);
    t.loud = Math.max(t.loud, loud);
    const level = t.samples > 0 ? Math.min(1, Math.sqrt(t.squares / t.samples)) : 0;
    log(`talk: ${(t.samples / t.rate).toFixed(1)} s, level ${level.toFixed(3)}, loudest half second ${t.loud.toFixed(3)}`); // numbers only
    if (t.heard.length === 0 && (t.samples / t.rate < MIN_TALK_SECONDS || loud < QUIET)) return send({ type: 'heard', id: t.id, text: '' });
    if (hearing >= MAX_HEARING) return send({ type: 'heard', id: t.id, text: '', problem: STILL_WORKING }); // its sound is dropped
    if (rest.length > 0) t.heard.push(hearPiece(rest, t.rate, loud));
    hearing++;
    answer(t.id, t.heard).finally(() => { hearing--; });
  }

  function speakNext() {
    if (closed || speaking || waiting.length === 0) return;
    const { agent, text, voice: own } = waiting.shift();
    const withVoice = own ?? voiceInUse();
    const voice = speaking = { id: nextVoice++, agent, started: false, stopped: false, stop: () => {} };
    let done;
    try {
      const spoken = speech.speak(text, (pcm, rate) => {
        if (voice.stopped) return; // stopped by the person, or the room is gone (close() stops it too)
        if (!voice.started) { voice.started = true; send({ type: 'voice_start', id: voice.id, rate, agent }); }
        for (let from = 0; from < pcm.length; from += FRAME_SAMPLES) sendBinary(frame(voice.id, pcm.subarray(from, from + FRAME_SAMPLES)));
      }, { voice: withVoice });
      voice.stop = spoken.stop;
      done = spoken.done;
    } catch (e) { done = Promise.reject(e); }
    done.then(() => spokenOut(voice, '', text), (e) => spokenOut(voice, whyOf(e), text));
  }

  function spokenOut(voice, problem, text) {
    if (speaking === voice) speaking = null;
    if (closed) return;
    // A text that made no sound was never announced, so it needs no end either. A problem is always told, except
    // one that came after the person had stopped the voice anyway.
    if (problem && !voice.stopped) send({ type: 'voice_end', id: voice.id, problem: problemFor(problem, NOT_SPOKEN, text) });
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
        talk = { id: m.id, rate, frames: [], unheard: 0, samples: 0, squares: 0, loud: 0, most: MAX_TALK_SECONDS * rate, heard: [] };
        return true;
      }
      if (m.type === 'talk_end') { if (talk && talk.id === m.id) endTalk(); return true; }
      if (m.type === 'talk_cancel') { if (talk && talk.id === m.id) talk = null; return true; }
      if (m.type === 'voice_stop') { stopSpeaking(); return true; }
      if (m.type === 'voices_list') { tellVoices(); return true; }
      if (m.type === 'voice_set') {
        if (typeof m.voiceId === 'string' && voices().some((v) => v.id === m.voiceId)) chosen = m.voiceId;
        tellVoices();
        return true;
      }
      if (m.type === 'voice_sample') {
        const listed = typeof m.voiceId === 'string' ? voices().find((v) => v.id === m.voiceId) : null;
        if (!listed) { tellVoices(); return true; }
        stopSpeaking();
        if (!closed && speech.state().speak) { waiting.push({ agent: SAMPLE_AGENT, text: sampleText(listed.name), voice: listed.id }); speakNext(); }
        return true;
      }
      return false;
    },

    binary(data) {
      if (closed || !talk) return;
      const got = readFrame(data);
      if (!got || got.id !== talk.id) return;
      const room = talk.most - talk.samples;
      if (room <= 0) return;
      const pcm = got.pcm.length > room ? got.pcm.subarray(0, room) : got.pcm;
      addFrame(talk, pcm);
      for (let i = 0; i < pcm.length; i++) { const x = pcm[i] / 32768; talk.squares += x * x; }
      if (talk.unheard >= (EARLY_SECONDS + TAIL_SECONDS) * talk.rate) hearEarly(talk);
    },

    say(agent, text) {
      if (closed) return;
      if (!speech.state().speak) return;
      let rest = String(text ?? '').trim();
      while (rest) {
        const words = spokenPart(rest);
        waiting.push({ agent: String(agent), text: words });
        rest = rest.slice(words.length).trim();
      }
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
