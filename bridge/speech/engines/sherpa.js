// The real speech engine: Whisper hears and a Piper voice speaks, both run on this computer's own processor by
// sherpa-onnx (npm sherpa-onnx-node). Nothing leaves the computer and nothing is paid for.
//
// sherpa-onnx 2.x no longer turns text into phonemes for a Piper voice, so that is done here with Piper's own
// phonemizer (npm piper-phonemize-node), as the package's example does:
// nodejs-addon-examples/test_tts_non_streaming_vits_piper_en_phonemize_async.js at tag v2.0.3.
//
// This module only runs in the engine's process (worker.js). The tests hand in stand-ins for the two packages; the
// real ones first run with `npm run voice-check`.
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** The model files this engine loads, as speech/models.json names them. */
export const FILES = {
  encoder: 'whisper-base.en/base.en-encoder.int8.onnx',
  decoder: 'whisper-base.en/base.en-decoder.int8.onnx',
  tokens: 'whisper-base.en/base.en-tokens.txt',
  voice: 'voice-en_US-amy-medium/en_US-amy-medium.onnx',
  voiceTokens: 'voice-en_US-amy-medium/tokens.txt',
};

const PACKAGES = [
  { key: 'sherpa', name: 'sherpa-onnx-node', native: 'sherpa-onnx' },
  { key: 'phonemize', name: 'piper-phonemize-node', native: 'piper-phonemize' },
];
const firstLine = (e) => String((e && e.message) || e).split(/\r?\n/)[0].trim();

/**
 * Loads the two packages. When one does not load, the error says in one line what to do about it.
 * @param load  (name) => module: `require`, or a test's stand-in
 * @returns {{ sherpa: object, phonemize: object }}
 */
export function loadPackages(load = require, { platform = process.platform, arch = process.arch } = {}) {
  const loaded = {};
  for (const { key, name, native } of PACKAGES) {
    try { loaded[key] = load(name); }
    catch (e) {
      if (e && e.code === 'MODULE_NOT_FOUND') throw new Error(`The speech package ${name} is not installed. In the bridge folder run: npm install`, { cause: e });
      // The package is there and its native part did not load. The package itself only lists where it looked, so
      // ask for that part directly: then the system says what is wrong.
      const part = `${native}-${platform === 'win32' ? 'win' : platform}-${arch}`;
      let deeper = null;
      try { load(`${part}/${native}.node`); } catch (reason) { deeper = reason; }
      if (deeper && deeper.code === 'MODULE_NOT_FOUND') throw new Error(`The speech package ${name} has no part for this computer (${part}). In the bridge folder run: npm install`, { cause: e });
      if (deeper) throw new Error(`The speech package ${name} did not load on this computer: ${firstLine(deeper)}`, { cause: deeper });
      throw new Error(`The speech package ${name} did not load: ${firstLine(e)} In the bridge folder run: npm install`, { cause: e });
    }
  }
  return loaded;
}

// Whisper takes in 30 s at a time. sherpa-onnx (v2.0.3, offline-recognizer-whisper-impl.h) hears the first 29.5 s of
// a sound and drops the rest, so a longer message is handed over in pieces, each cut where the sound is quietest.
const PIECE_SECONDS = 25;   // the longest piece
const LOOK_SECONDS = 5;     // the cut is looked for in the last seconds of a piece
const TAIL_SECONDS = 2;     // the last piece is never shorter: Whisper makes words up for scraps
const BLOCK_SECONDS = 0.1;  // loudness is measured over this long

/** Cuts a sound into pieces of at most 25 s. A sound that fits is answered as it is, not copied. */
function pieces(samples, rate) {
  const longest = Math.floor(PIECE_SECONDS * rate);
  if (samples.length <= longest) return [samples];
  const look = Math.floor(LOOK_SECONDS * rate);
  const tail = Math.floor(TAIL_SECONDS * rate);
  const block = Math.max(1, Math.floor(BLOCK_SECONDS * rate));
  const cut = [];
  let from = 0;
  while (samples.length - from > longest) {
    const last = Math.min(from + longest, samples.length - tail); // the latest place for this cut
    let at = last, quietest = Infinity;
    for (let b = last - look; b + block <= last; b += block) {
      let energy = 0;
      for (let i = b; i < b + block; i++) energy += samples[i] * samples[i];
      if (energy < quietest) { quietest = energy; at = b + (block >> 1); }
    }
    cut.push(samples.slice(from, at));
    from = at;
  }
  cut.push(samples.slice(from));
  return cut;
}

/**
 * @param settings  { modelsDir: the folder `npm run voice-setup` filled, threads: processor threads for each model }
 * @param packages  { sherpa, phonemize }: the two packages, or a test's stand-ins
 * @returns {Promise<{
 *   hear(samples: Float32Array, rate: number): Promise<string>,
 *   speak(text: string, onAudio: (samples: Float32Array, rate: number) => boolean): Promise<void>,
 * }>}
 */
export async function createEngine(settings = {}, packages = loadPackages()) {
  const { sherpa, phonemize } = packages;
  const file = (name) => path.join(settings.modelsDir, ...FILES[name].split('/'));
  const numThreads = settings.threads || 2;

  const recognizer = await sherpa.OfflineRecognizer.createAsync({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { whisper: { encoder: file('encoder'), decoder: file('decoder') }, tokens: file('tokens'), numThreads, provider: 'cpu', debug: 0 },
  });
  const tts = await sherpa.OfflineTts.createAsync({
    model: { vits: { model: file('voice'), tokens: file('voiceTokens') }, numThreads, provider: 'cpu', debug: false },
    maxNumSentences: 1, // one sentence at a time, so that the first one can be played while the next is made
  });

  return {
    /** The sound may have any rate: the engine brings it to Whisper's 16 kHz itself. */
    async hear(samples, rate) {
      const texts = [];
      for (const piece of pieces(samples, rate)) {
        const stream = recognizer.createStream();
        stream.acceptWaveform({ samples: piece, sampleRate: rate });
        const result = await recognizer.decodeAsync(stream);
        const text = String((result && result.text) ?? '').trim();
        if (text) texts.push(text);
      }
      return texts.join(' ');
    },

    /** `onAudio` gets each sentence's sound as soon as it is made. It answers false to stop the rest. */
    async speak(text, onAudio) {
      // The phonemizer may give empty sentences (after the last full stop, say) and the engine refuses those.
      const phonemeCodepoints = (phonemize.phonemize(text, tts.lang || 'en-us') || []).filter((sentence) => sentence && sentence.length > 0);
      if (phonemeCodepoints.length === 0) return;
      await tts.generateAsync({
        text: '', // the phonemes say it all
        enableExternalBuffer: false,
        generationConfig: new sherpa.GenerationConfig({ phonemeCodepoints, sid: 0, speed: 1.0, silenceScale: 0.2 }),
        // The samples are the engine's own memory: hand on a copy.
        onProgress: ({ samples }) => (onAudio(Float32Array.from(samples), tts.sampleRate) === false ? 0 : 1),
      });
    },
  };
}
