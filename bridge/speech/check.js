// The voice check (npm run voice-check): the bridge's own voice says a sentence, and its own ears have to hear the
// sentence again. That tries everything voice needs on this computer in one go: the two packages, the models, the
// engine's process. Then it tries what the headset will ask of the engine besides: sound at the headset's rate, a
// message of more than 25 s, and a voice that is stopped in the middle of a text. It is the only run of the real
// engine before the headset, so each step prints a line of its own.
// The command itself is ../voice-check.js; this is its logic, so that a test can run it.
import { STARTING } from './index.js';
import { DEFAULT_VOICE } from './voices.js';

export const SENTENCE = 'The quick brown fox jumps over the lazy dog.';
/** How many of the sentence's nine words have to come back. */
const ENOUGH = 6;

/**
 * A text that takes the voice more than 25 s. Plain words only: nothing a voice or an ear could stumble over.
 * The voice hands over one piece of sound for each sentence.
 */
export const LONG_TEXT = [
  'This is a longer text for the voice check.',
  'The bridge speaks it with its own voice and then listens to the sound again.',
  'A message in the room may last a whole minute.',
  'The engine hears only half a minute at a time.',
  'So a long message is cut into pieces at a quiet spot.',
  'Each piece is heard on its own, and the words are put together again.',
  'When most of these words come back, long messages work on this computer.',
  'The check also stops the voice in the middle of a text.',
  'That happens in the room when you press the talk button while the orb speaks.',
  'After a stop the voice must be ready for the next answer.',
  'Nothing of this leaves the computer, and nothing is paid for.',
].join(' ');
/** The engine cuts a sound that is longer than this into pieces (engines/sherpa.js). The long text has to make more. */
const LONG_SECONDS = 25;
/** The headset sends its sound at this rate (the rate of its audio context); the voice itself has another. */
export const HEADSET_RATE = 48000;
/** An engine that lets go this soon after a stop has stopped, however fast it makes a whole text. */
const QUICK_MS = 1000;

const words = (text) => String(text).toLowerCase().match(/[a-z0-9']+/g) || [];
const seconds = (ms) => (ms / 1000).toFixed(1);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const why = (e) => (e && e.message) || String(e);

/** How many words of `sentence` are in `heard`: capitals and points do not count, a word counts as often as the sentence has it. */
export function wordsBack(sentence, heard) {
  const left = new Map();
  for (const word of words(sentence)) left.set(word, (left.get(word) || 0) + 1);
  let back = 0;
  for (const word of words(heard)) {
    const open = left.get(word) || 0;
    if (open > 0) { left.set(word, open - 1); back++; }
  }
  return back;
}

/**
 * The same sound at another rate, with straight lines between the samples. Good enough to try a rate; not for the ear.
 * @param {Int16Array} sound
 * @returns {Int16Array}
 */
export function atRate(sound, from, to) {
  const out = new Int16Array(Math.round(sound.length * to / from));
  const last = sound.length - 1;
  for (let i = 0; i < out.length; i++) {
    const at = Math.min(last, i * from / to);
    const before = Math.floor(at);
    const after = Math.min(last, before + 1);
    out[i] = Math.round(sound[before] + (sound[after] - sound[before]) * (at - before));
  }
  return out;
}

/** Speaks `text` (with the voice `voice`, the engine's own when none) to its end: the sound, its rate, how many pieces it came in, and how long that took. */
async function spoken(speech, text, clock, voice = '') {
  const pieces = [];
  let rate = 0;
  const started = clock();
  await speech.speak(text, (pcm, itsRate) => { pieces.push(pcm); rate = itsRate; }, { voice }).done;
  const sound = new Int16Array(pieces.reduce((n, piece) => n + piece.length, 0));
  let at = 0;
  for (const piece of pieces) { sound.set(piece, at); at += piece.length; }
  return { sound, rate, pieces: pieces.length, ms: clock() - started, length: rate > 0 ? sound.length / rate : 0 };
}

/**
 * @param speech  what createSpeech answers. It is closed when the check is over.
 * @param print   (line) => void
 * @param waitMs  how long the engine may take to load
 * @param clock   () => milliseconds: what the times in the lines are measured with (a test hands in its own)
 * @param voices  [{ id, name }]: the voices that can be spoken with (resolveEngine's `voices()`). Each one but Amy,
 *                whose turn is the first step, says the sentence as well
 * @returns {Promise<number>}  the command's exit code: 0 when the voice was heard again and every step passed, else 1
 */
export async function check({ speech, print = console.log, waitMs = 120_000, clock = Date.now, voices = [] }) {
  const failed = (reason) => { print(reason); print('The voice check failed.'); return 1; };
  try {
    // Loading the models takes a moment; anything else that is not "ready" will not get better by waiting.
    const patience = Date.now() + waitMs;
    let state = speech.state();
    if (state.problem === STARTING) print('Loading the speech engine ...');
    while (state.problem === STARTING && Date.now() < patience) { await sleep(50); state = speech.state(); }
    if (state.problem === STARTING) return failed(`The speech engine did not get ready within ${seconds(waitMs)} s.`);
    if (!state.hear && !state.speak) return failed(state.problem || 'The speech engine is not ready.');
    if (!state.speak) return failed('The speech engine on this computer cannot speak.');
    if (!state.hear) return failed('The speech engine on this computer cannot hear.');

    // ---- the voice says the sentence, and the ears hear it again: without this nothing else is worth trying ----
    const said = await spoken(speech, SENTENCE, clock);
    if (said.sound.length === 0 || !(said.rate > 0)) return failed('The voice made no sound.');
    print(`Spoke: "${SENTENCE}" (${seconds(said.length * 1000)} s of sound, made in ${seconds(said.ms)} s)`);

    let started = clock();
    const heard = String(await speech.transcribe(said.sound, said.rate)).trim();
    print(`Heard: "${heard}" (in ${seconds(clock() - started)} s)`);

    const back = wordsBack(SENTENCE, heard);
    const all = words(SENTENCE).length;
    if (back < ENOUGH) return failed(`Only ${back} of ${all} words came back.`);

    // ---- what the room asks of the engine besides. Every step is tried, whatever the one before it did, so that
    // one run tells all there is to tell. ----
    const problems = [];
    /** Runs one step. It answers a problem in words, or nothing; what it throws is a problem too. */
    const tried = async (what, step) => {
      try { const problem = await step(); if (problem) problems.push(problem); }
      catch (e) { problems.push(`${what} failed: ${why(e)}`); }
    };

    // The headset's sound has another rate than the voice's own, and the engine has to bring it to Whisper's.
    await tried('Hearing at the headset\'s rate', async () => {
      const began = clock();
      const text = String(await speech.transcribe(atRate(said.sound, said.rate, HEADSET_RATE), HEADSET_RATE)).trim();
      print(`Heard at ${HEADSET_RATE} Hz, the headset's rate: "${text}" (in ${seconds(clock() - began)} s)`);
      const came = wordsBack(SENTENCE, text);
      if (came < ENOUGH) return `At ${HEADSET_RATE} Hz only ${came} of ${all} words came back.`;
    });

    // A message may last a minute, and the engine hears a sound of more than 25 s in pieces.
    let wholeMs = 0; // how long the engine takes for the whole long text: the measure for the stop below
    await tried('The long text', async () => {
      const long = await spoken(speech, LONG_TEXT, clock);
      wholeMs = long.ms;
      print(`Spoke a long text: ${seconds(long.length * 1000)} s of sound in ${long.pieces} pieces, made in ${seconds(long.ms)} s`);
      if (!(long.length > LONG_SECONDS)) return `The long text made only ${seconds(long.length * 1000)} s of sound. It takes more than ${LONG_SECONDS} s to try a long message.`;
      const began = clock();
      const text = String(await speech.transcribe(long.sound, long.rate)).trim();
      const came = wordsBack(LONG_TEXT, text);
      const of = words(LONG_TEXT).length;
      print(`Heard the long text: ${came} of ${of} words came back (in ${seconds(clock() - began)} s)`);
      if (came * 3 < of * 2) {
        print(`It heard: "${text}"`);
        return `Of the long text only ${came} of ${of} words came back. A message of more than ${LONG_SECONDS} s is not heard to its end.`;
      }
    });

    // Pressing the talk button while the orb speaks stops the voice. The engine has to let go of the text then,
    // or the next answer waits behind a voice that nobody hears, and it has to speak again afterwards.
    await tried('Stopping the voice', async () => {
      let stopped = false;
      let after = 0;
      let first = null;
      const firstPiece = new Promise((done) => { first = done; });
      const voice = speech.speak(LONG_TEXT, () => { if (stopped) after++; else first(true); });
      if (!(await Promise.race([firstPiece, voice.done.then(() => false)]))) return 'The long text made no sound, so stopping it could not be tried.';
      const began = clock();
      stopped = true;
      voice.stop();
      await voice.done;
      const lag = clock() - began;
      print(`Stopped a long text after its first piece: the engine let go ${seconds(lag)} s later`);
      if (after > 0) return `${after} pieces of sound came after the voice was stopped.`;
      if (lag > Math.max(QUICK_MS, wholeMs / 2)) return `The engine went on for ${seconds(lag)} s after the stop, and the whole text takes it ${seconds(wholeMs)} s. It does not stop in the middle of a text.`;
      const again = await spoken(speech, SENTENCE, clock);
      if (again.sound.length === 0) return 'After a stop the voice made no sound.';
      print(`Spoke again after the stop: ${seconds(again.length * 1000)} s of sound`);
    });

    // Each other voice says the sentence, and the ears have to hear it: a voice whose model does not match its
    // tokens, say, speaks nonsense that only a listener notices.
    for (const voice of voices.filter(({ id }) => id !== DEFAULT_VOICE)) {
      await tried(`The voice ${voice.name}`, async () => {
        const own = await spoken(speech, SENTENCE, clock, voice.id);
        if (own.sound.length === 0 || !(own.rate > 0)) return `The voice ${voice.name} made no sound.`;
        print(`Spoke as ${voice.name}: ${seconds(own.length * 1000)} s of sound, made in ${seconds(own.ms)} s`);
        const began = clock();
        const text = String(await speech.transcribe(own.sound, own.rate)).trim();
        const came = wordsBack(SENTENCE, text);
        print(`Heard ${voice.name}: ${came} of ${all} words came back (in ${seconds(clock() - began)} s)`);
        if (came < ENOUGH) return `The voice ${voice.name} was not understood: only ${came} of ${all} words came back.`;
      });
    }

    if (problems.length > 0) {
      for (const problem of problems) print('Problem: ' + problem);
      print('The voice check failed.');
      return 1;
    }
    print(`Voice works on this computer: ${back} of ${all} words came back.`);
    return 0;
  } catch (e) {
    return failed(why(e));
  } finally {
    await speech.close();
  }
}
