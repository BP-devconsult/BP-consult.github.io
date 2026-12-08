// The stand-in speech engine of the tests. It hears and speaks nothing real: what it "hears" is a sentence of facts
// about the sound it was given, and what it "speaks" is a tone whose length follows the text. The room's emulator
// tests use it too (room/test/emulator/voice.mjs).
//
// settings: loadFails (createEngine throws), only: 'hear' | 'speak' (the other half is missing),
// hearHangs (hear never answers), hearMs (how long hearing takes, 0 unless set), hears (a text it hears whatever
// the sound), hearsItself (it hears the text it spoke last, whatever the sound), longest (the most seconds it
// speaks for one text, 3 unless set), firstMs (how long it takes before the first spoken sound, 0 unless set),
// pieceMs (the pause after each tenth of a second of spoken sound, 5 unless set: a real engine takes its time),
// announce (prints its process id),
// tellEnv (prints that variable of its environment), keepsBusy (always has something scheduled, as an engine with
// threads of its own has).
// Spoken texts: one that contains CRASH ends the process, one that contains HANG never ends.
const RATE = 22050;
const PIECE = RATE / 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** How many samples the stand-in speaks for a text: 0.05 s for each character, `longest` seconds at most (3 unless said). */
export const spokenSamples = (text, longest = 3) => Math.round(Math.min(longest, text.length * 0.05) * RATE);

export async function createEngine(settings = {}) {
  if (settings.announce) console.log('fake engine pid ' + process.pid);
  if (settings.tellEnv) console.log(`fake engine env ${settings.tellEnv}=${process.env[settings.tellEnv] ?? ''}`);
  if (settings.loadFails) throw new Error('the stand-in engine was told not to load');
  if (settings.keepsBusy) setInterval(() => {}, 1000);
  const engine = {};
  let lastSpoken = '';

  if (settings.only !== 'speak') {
    engine.hear = async (samples, rate) => {
      if (settings.hearHangs) await new Promise(() => {});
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
    engine.speak = async (text, onAudio) => {
      if (text.includes('CRASH')) process.exit(3);
      if (text.includes('HANG')) await new Promise(() => {});
      lastSpoken = text;
      const total = spokenSamples(text, settings.longest);
      if (settings.firstMs) await sleep(settings.firstMs);
      for (let from = 0; from < total; from += PIECE) {
        const piece = new Float32Array(Math.min(PIECE, total - from));
        for (let i = 0; i < piece.length; i++) piece[i] = 0.5 * Math.sin(2 * Math.PI * 440 * (from + i) / RATE);
        if (onAudio(piece, RATE) === false) return;
        await sleep(settings.pieceMs ?? 5);
      }
    };
  }
  return engine;
}
