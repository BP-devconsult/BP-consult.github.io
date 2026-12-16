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
import { pieces } from '../pieces.js';
import { TOKENS_PER_SECOND, SILENCE_SECONDS, RETRY_SILENCE_SECONDS, looped, ranIntoCap, silenceFor } from '../loop-guard.js';
import { VOICES, voiceById, DEFAULT_VOICE } from '../voices.js';

const require = createRequire(import.meta.url);

/** The model files this engine loads, as speech/models.json names them. */
export const FILES = {
  encoder: 'whisper-base.en/base.en-encoder.int8.onnx',
  decoder: 'whisper-base.en/base.en-decoder.int8.onnx',
  tokens: 'whisper-base.en/base.en-tokens.txt',
  voice: 'voice-en_US-amy-medium/en_US-amy-medium.onnx',
  voiceTokens: 'voice-en_US-amy-medium/tokens.txt',
};

/** How many voices stay loaded at once: each one is about 60 MB in memory. */
export const VOICES_KEPT = 3;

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

// A message longer than Whisper takes in is heard in pieces, each cut where the sound is quietest (pieces.js).

/**
 * @param settings  { modelsDir: the folder `npm run voice-setup` filled, threads: processor threads for each model }
 * @param packages  { sherpa, phonemize }: the two packages, or a test's stand-ins
 * @param options   { catalog: the voices there are (voices.json), kept: how many stay loaded }
 * @returns {Promise<{
 *   hear(samples: Float32Array, rate: number): Promise<string>,
 *   speak(text: string, onAudio: (samples: Float32Array, rate: number) => boolean, options?: { voice?: string }): Promise<void>,
 * }>}
 */
export async function createEngine(settings = {}, packages = loadPackages(), { catalog = VOICES, kept = VOICES_KEPT } = {}) {
  const { sherpa, phonemize } = packages;
  const file = (name) => path.join(settings.modelsDir, ...FILES[name].split('/'));
  const numThreads = settings.threads || 2;

  const recognizer = await sherpa.OfflineRecognizer.createAsync({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { whisper: { encoder: file('encoder'), decoder: file('decoder') }, tokens: file('tokens'), numThreads, provider: 'cpu', debug: 0 },
  });
  const amy = voiceById(DEFAULT_VOICE, catalog);
  const loadVoice = (model, tokens) => sherpa.OfflineTts.createAsync({
    model: { vits: { model, tokens }, numThreads, provider: 'cpu', debug: false },
    maxNumSentences: 1, // one sentence at a time, so that the first one can be played while the next is made
  });
  const where = (entry) => path.join(settings.modelsDir, ...entry.file.split('/'));
  // In the order of use: the first is the one used longest ago. Amy is loaded now, from the files of FILES.
  const loaded = new Map([[amy.id, await loadVoice(file('voice'), file('voiceTokens'))]]);

  /** The loaded voice for `entry`, loaded now when it is not. A voice that cannot be loaded fails this one text. */
  async function voiceFor(entry) {
    const have = loaded.get(entry.id);
    if (have) { loaded.delete(entry.id); loaded.set(entry.id, have); return have; }
    let tts;
    try { tts = await loadVoice(where(entry.model), where(entry.tokens)); }
    catch { throw new Error(`The voice ${entry.name} could not be loaded. On the PC, in the bridge folder, run: npm run voice-setup -- ${entry.id}`); }
    while (loaded.size >= kept) loaded.delete(loaded.keys().next().value);
    loaded.set(entry.id, tts);
    return tts;
  }

  return {
    /**
     * The sound may have any rate: the engine brings it to Whisper's 16 kHz itself. Each piece is heard with silence
     * after it and 12 tokens a second allowed, because Whisper sometimes falls into a loop on a clip that ends too
     * soon after its last word. An answer that loops is heard once more with longer silence, and when that loops
     * too the piece gives no text (loop-guard.js). An empty piece is never handed over: it crashed the engine once.
     */
    async hear(samples, rate) {
      const once = async (piece, silenceSeconds) => {
        const wave = new Float32Array(piece.length + Math.round(silenceFor(piece.length / rate, silenceSeconds) * rate));
        wave.set(piece); // the rest stays zero: that is the silence
        const stream = recognizer.createStream();
        stream.setOption('max_tokens_per_second', String(TOKENS_PER_SECOND));
        stream.acceptWaveform({ samples: wave, sampleRate: rate });
        const result = await recognizer.decodeAsync(stream);
        const text = String((result && result.text) ?? '').trim();
        const capped = Array.isArray(result && result.tokens) && ranIntoCap(result.tokens.length, wave.length / rate);
        return { text, capped };
      };
      const texts = [];
      for (const piece of pieces(samples, rate)) {
        if (piece.length === 0) continue;
        let heard = await once(piece, SILENCE_SECONDS);
        if (looped(heard.text, heard.capped)) {
          heard = await once(piece, RETRY_SILENCE_SECONDS);
          if (looped(heard.text, heard.capped)) heard = { text: '' };
        }
        if (heard.text) texts.push(heard.text);
      }
      return texts.join(' ');
    },

    /** `onAudio` gets each sentence's sound as soon as it is made. It answers false to stop the rest. */
    async speak(text, onAudio, { voice } = {}) {
      const entry = voiceById(voice, catalog) ?? amy;
      const tts = await voiceFor(entry);
      // The phonemizer may give empty sentences (after the last full stop, say) and the engine refuses those.
      const phonemeCodepoints = (phonemize.phonemize(text, tts.lang || entry.lang || 'en-us') || []).filter((sentence) => sentence && sentence.length > 0);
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
