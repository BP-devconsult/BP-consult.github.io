// The stand-in speech engine of the tests. It hears and speaks nothing real: what it "hears" is a sentence of facts
// about the sound it was given, and what it "speaks" is a tone whose length follows the text. The room's emulator
// tests use it too (room/test/emulator/voice.mjs).
//
// settings: loadFails (createEngine throws), loadHangs (createEngine never ends), loadFailsRaw (it throws with the system's own raw words), only: 'hear' | 'speak' (the other half is missing),
// hearHangs (hear never answers), hearBreaks (hear runs into a programming mistake: the runtime throws a real TypeError), hearMs (how long hearing takes, 0 unless set), hears (a text it hears whatever
// the sound), hearsItself (it hears the text it spoke last, whatever the sound), longest (the most seconds it
// speaks for one text, 3 unless set), firstMs (how long it takes before the first spoken sound, 0 unless set),
// pieceMs (the pause after each tenth of a second of spoken sound, 5 unless set: a real engine takes its time),
// noPauses (it hands over all pieces of a text in one go, with no pause between them, so its process cannot take in a message meanwhile, as the real engine cannot while it computes),
// failVoice (a voice id: speaking with that voice rejects, as a voice whose file is missing does),
// announce (prints its process id), chatter (prints the three lines the real engine prints for sound that is not at 16 kHz, then one line of its own), tellTexts (prints how many characters long each text is that it starts to speak),
// tellEnv (prints that variable of its environment), keepsBusy (always has something scheduled, as an engine with
// threads of its own has).
// A text is spoken in the tone of the voice it is asked for (TONES; 440 Hz for none or one that is not there).
// Spoken texts: one that contains CRASH ends the process, one that contains HANG never ends.
const RATE = 22050;
const PIECE = RATE / 10;
/** The frequency of each voice's tone, in Hz. */
export const TONES = { amy: 440, ryan: 330, lessac: 550 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** How many samples the stand-in speaks for a text: 0.05 s for each character, `longest` seconds at most (3 unless said). */
export const spokenSamples = (text, longest = 3) => Math.round(Math.min(longest, text.length * 0.05) * RATE);

/**
 * The frequency of a tone, counted from its zero crossings: how often the sound goes from one side of zero to the
 * other, over how long it lasts. Good to a few Hz for a tenth of a second of sound, and for pieces joined together.
 * @param {Int16Array | Float32Array} pcm
 */
export function toneOf(pcm, rate) {
  let crossings = 0;
  for (let i = 1; i < pcm.length; i++) if ((pcm[i - 1] >= 0) !== (pcm[i] >= 0)) crossings++;
  return pcm.length > 0 ? (crossings / 2) / (pcm.length / rate) : 0;
}

export async function createEngine(settings = {}) {
  if (settings.announce) console.log('fake engine pid ' + process.pid);
  if (settings.tellEnv) console.log(`fake engine env ${settings.tellEnv}=${process.env[settings.tellEnv] ?? ''}`);
  if (settings.chatter) console.log('Creating a resampler:\n  in_sample_rate: 48000\n  output_sample_rate: 16000\nfake engine still prints this');
  if (settings.loadHangs) await new Promise(() => {});
  if (settings.loadFails) throw new Error('the stand-in engine was told not to load');
  if (settings.loadFailsRaw) throw new Error("Error: Cannot find module 'x'\n    at load (worker.js:10:5)");
  if (settings.keepsBusy) setInterval(() => {}, 1000);
  const engine = {};
  let lastSpoken = '';

  if (settings.only !== 'speak') {
    engine.hear = async (samples, rate) => {
      if (settings.hearHangs) await new Promise(() => {});
      if (settings.hearBreaks) { const nothing = {}; nothing.listen(); }
      if (settings.hearMs) await sleep(settings.hearMs);
      if (typeof settings.hears === 'string') return settings.hears;
      if (settings.hearsItself) return lastSpoken;
      let sum = 0;
      for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
      const level = samples.length ? Math.sqrt(sum / samples.length) : 0;
      return `heard ${(samples.length / rate).toFixed(1)} s at ${rate} Hz, level ${level.toFixed(2)}`;
    };
  }

  if (settings.only !== 'hear') {
    engine.speak = async (text, onAudio, { voice } = {}) => {
      if (text.includes('CRASH')) process.exit(3);
      if (text.includes('HANG')) await new Promise(() => {});
      if (voice && voice === settings.failVoice) throw new Error("ENOENT: no such file or directory, open 'voice.onnx'");
      if (settings.tellTexts) console.log(`fake engine speaks ${text.length} characters`);
      lastSpoken = text;
      const tone = Object.hasOwn(TONES, voice) ? TONES[voice] : TONES.amy;
      const total = spokenSamples(text, settings.longest);
      if (settings.firstMs) await sleep(settings.firstMs);
      for (let from = 0; from < total; from += PIECE) {
        const piece = new Float32Array(Math.min(PIECE, total - from));
        for (let i = 0; i < piece.length; i++) piece[i] = 0.5 * Math.sin(2 * Math.PI * tone * (from + i) / RATE);
        if (onAudio(piece, RATE) === false) return;
        if (!settings.noPauses) await sleep(settings.pieceMs ?? 5);
      }
    };
  }
  return engine;
}
