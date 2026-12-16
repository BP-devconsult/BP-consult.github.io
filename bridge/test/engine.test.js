// The adapter for the real engine, tried with stand-ins for its two packages: what it asks of them is checked against
// the packages' own examples (nodejs-addon-examples at sherpa-onnx v2.0.3). The real packages and models first run
// with `npm run voice-check` on the bridge computer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { FILES, VOICES_KEPT, createEngine, loadPackages } from '../speech/engines/sherpa.js';
import { MODELS } from '../speech/models.js';
import { VOICES } from '../speech/voices.js';
import { SILENCE_SECONDS, RETRY_SILENCE_SECONDS } from '../speech/loop-guard.js';
import { NOT_SET_UP, engineEnv, resolveEngine } from '../speech/index.js';

const DIR = path.join(path.sep, 'somewhere', 'models');
const under = (file) => path.join(DIR, ...file.split('/'));

/** Stand-ins for sherpa-onnx-node and piper-phonemize-node that note what they are asked. */
function standIns(options = {}) {
  // Spread, not default values: a test that hands in `undefined` means it.
  const { lang, heard, sentences, pieces } = { lang: 'en-us', heard: '  Hello there. ', sentences: [[104, 105], [], [106]], pieces: [[0.1, 0.2], [0.3]], ...options };
  const calls = { recognizer: null, tts: null, ttsConfigs: [], failing: new Set(), waves: [], options: [], decoded: 0, streams: 0, phonemize: [], generate: [], answers: [] };
  const buffers = pieces.map((p) => Float32Array.from(p));
  // A list: one answer for each decode, in order (a piece that is heard twice uses two). An answer is a text or
  // { text, tokens }, where tokens is how many tokens the decode said (or the tokens themselves).
  const texts = Array.isArray(heard) ? [...heard] : null;
  class GenerationConfig { constructor(options = {}) { Object.assign(this, options); } }
  const sherpa = {
    GenerationConfig,
    OfflineRecognizer: {
      async createAsync(config) {
        calls.recognizer = config;
        return {
          createStream: () => { calls.streams++; return { setOption(key, value) { calls.options.push([key, value]); }, acceptWaveform(wave) { calls.waves.push(wave); } }; },
          async decodeAsync() {
            calls.decoded++;
            const answer = texts ? texts.shift() : heard;
            if (answer === null || typeof answer !== 'object') return { text: answer };
            const { text, tokens } = answer;
            return tokens === undefined ? { text } : { text, tokens: Array.isArray(tokens) ? tokens : Array(tokens).fill('t') };
          },
        };
      },
    },
    OfflineTts: {
      async createAsync(config) {
        // `calls.failing`: model paths that cannot be loaded (a test adds the ending of one)
        if ([...calls.failing].some((ending) => config.model.vits.model.endsWith(ending))) throw new Error("ENOENT: no such file or directory, open '" + config.model.vits.model + "'");
        calls.tts = config;
        calls.ttsConfigs.push(config);
        const voice = path.basename(config.model.vits.model);
        return {
          lang, sampleRate: 22050,
          async generateAsync(request) {
            calls.generate.push(request);
            request.voice = voice; // which model made it
            for (const samples of buffers) {
              const answer = request.onProgress({ samples, progress: 0.5 });
              calls.answers.push(answer);
              if (answer === 0) break;
            }
            return { samples: new Float32Array(0), sampleRate: 22050 };
          },
        };
      },
    },
  };
  const phonemize = { phonemize(text, voice) { calls.phonemize.push([text, voice]); return sentences; } };
  return { sherpa, phonemize, calls, buffers };
}

test('loads the models from the models folder', async () => {
  const { sherpa, phonemize, calls } = standIns();
  await createEngine({ modelsDir: DIR, threads: 3 }, { sherpa, phonemize });
  assert.deepEqual(calls.recognizer, {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      whisper: { encoder: under('whisper-base.en/base.en-encoder.int8.onnx'), decoder: under('whisper-base.en/base.en-decoder.int8.onnx') },
      tokens: under('whisper-base.en/base.en-tokens.txt'),
      numThreads: 3, provider: 'cpu', debug: 0,
    },
  });
  assert.deepEqual(calls.tts, {
    model: {
      vits: { model: under('voice-en_US-amy-medium/en_US-amy-medium.onnx'), tokens: under('voice-en_US-amy-medium/tokens.txt') },
      numThreads: 3, provider: 'cpu', debug: false,
    },
    maxNumSentences: 1,
  });
});

test('two threads unless the settings say otherwise', async () => {
  const { sherpa, phonemize, calls } = standIns();
  await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  assert.equal(calls.recognizer.modelConfig.numThreads, 2);
  assert.equal(calls.tts.model.numThreads, 2);
});

test('every file the engine loads is in the list of models, and the list holds no other', () => {
  assert.deepEqual(Object.values(FILES).sort(), MODELS.map((entry) => entry.file).sort());
});

test('hear hands over the samples with their own rate and trims the text', async () => {
  const { sherpa, phonemize, calls } = standIns();
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  const samples = Float32Array.from([0.1, -0.1, 0.2]);
  assert.equal(await engine.hear(samples, 48000), 'Hello there.');
  assert.equal(calls.waves.length, 1);
  assert.equal(calls.waves[0].sampleRate, 48000);
  assert.deepEqual(soundOf(calls.waves[0]), samples);
  assert.equal(calls.decoded, 1);
});

test('hear answers an empty text when the engine gives none', async () => {
  for (const heard of [undefined, null, '   ']) {
    const { sherpa, phonemize } = standIns({ heard });
    const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
    assert.equal(await engine.hear(new Float32Array(10), 16000), '', String(heard));
  }
});

// ---- long messages ----
// Whisper takes in 30 s at a time: sherpa-onnx (v2.0.3, offline-recognizer-whisper-impl.h) hears the first 29.5 s of
// a sound and drops the rest. One message may last a minute, so the engine is given pieces of 25 s at most.
const RATE = 1000; // a low rate keeps these tests quick: the cut is counted in seconds
/** A loud sound that is nowhere the same twice, silent in the `quiet` stretches ([from, to] in seconds). */
function sound(seconds, quiet = []) {
  const samples = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < samples.length; i++) samples[i] = (i % 2 ? 0.5 : -0.5) * (0.5 + 0.5 * i / samples.length);
  for (const [from, to] of quiet) samples.fill(0, Math.round(from * RATE), Math.round(to * RATE));
  return samples;
}
/** The sound part of a wave: the wave less the silence the engine adds after it (which must be all zeros). */
const soundOf = (wave, silence = SILENCE_SECONDS) => {
  const keep = wave.samples.length - Math.round(silence * wave.sampleRate);
  assert.ok(wave.samples.subarray(keep).every((x) => x === 0), 'the wave ends in silence');
  return wave.samples.subarray(0, keep);
};
const joined = (waves) => {
  const parts = waves.map((wave) => soundOf(wave));
  const all = new Float32Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
};

test('sound of 25 s goes to the engine in one piece', async () => {
  const { sherpa, phonemize, calls } = standIns();
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  const samples = sound(25);
  await engine.hear(samples, RATE);
  assert.equal(calls.waves.length, 1);
  assert.deepEqual(soundOf(calls.waves[0]), samples);
});

test('longer sound is cut where it is quiet, and the texts are joined', async () => {
  const { sherpa, phonemize, calls } = standIns({ heard: [' one two', 'three. '] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  const samples = sound(40, [[22, 22.4]]);
  assert.equal(await engine.hear(samples, RATE), 'one two three.');
  assert.equal(calls.decoded, 2);
  assert.equal(calls.waves.length, 2);
  const cut = soundOf(calls.waves[0]).length / RATE;
  assert.ok(cut >= 22 && cut <= 22.4, 'the cut lies in the quiet stretch: ' + cut);
  assert.deepEqual(calls.waves.map((wave) => wave.sampleRate), [RATE, RATE]);
  assert.deepEqual(joined(calls.waves), samples, 'the pieces together are the whole sound, in order');
});

test('sound with no quiet in it is cut all the same: no piece is longer than 25 s', async () => {
  const { sherpa, phonemize, calls } = standIns({ heard: ['a', 'b', 'c'] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  const samples = sound(60);
  assert.equal(await engine.hear(samples, RATE), 'a b c');
  assert.equal(calls.waves.length, 3);
  for (const wave of calls.waves) assert.ok(soundOf(wave).length <= 25 * RATE, 'a piece of ' + soundOf(wave).length / RATE + ' s');
  assert.deepEqual(joined(calls.waves), samples);
});

test('the last piece is never a scrap: at least 2 s', async () => {
  // The quietest spot of the last five seconds is right at the end: a cut there would leave half a second for the
  // engine, and Whisper makes words up for scraps.
  const { sherpa, phonemize, calls } = standIns({ heard: ['a', 'b'] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  const samples = sound(25.3, [[24.7, 24.9]]);
  await engine.hear(samples, RATE);
  assert.equal(calls.waves.length, 2);
  assert.ok(soundOf(calls.waves[1]).length >= 2 * RATE, 'the last piece has ' + soundOf(calls.waves[1]).length / RATE + ' s');
  assert.deepEqual(joined(calls.waves), samples);
});

test('a piece without words leaves no gap in the text', async () => {
  const { sherpa, phonemize } = standIns({ heard: ['Hello', '  ', undefined] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  assert.equal(await engine.hear(sound(60), RATE), 'Hello');
});

test('the limit is in seconds, whatever the rate', async () => {
  const { sherpa, phonemize, calls } = standIns({ heard: ['a', 'b'] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  await engine.hear(new Float32Array(26 * 48000), 48000);
  assert.equal(calls.waves.length, 2);
  for (const wave of calls.waves) assert.ok(soundOf(wave).length <= 25 * 48000 && soundOf(wave).length >= 2 * 48000);
});

// ---- silence after the sound, and a word repeated in a loop ----
const loop = (n = 16) => ({ text: 'Hey '.repeat(n).trim(), tokens: n });
const zeros = (wave, seconds) => wave.samples.length === 0 || wave.samples.subarray(wave.samples.length - Math.round(seconds * wave.sampleRate)).every((x) => x === 0);

test('hear adds 2.5 s of silence after each piece', async () => {
  const { sherpa, phonemize, calls } = standIns();
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  const samples = sound(3);
  await engine.hear(samples, RATE);
  const wave = calls.waves[0];
  assert.equal(wave.samples.length, samples.length + Math.round(2.5 * RATE));
  assert.deepEqual(wave.samples.subarray(0, samples.length), samples);
  assert.ok(wave.samples.subarray(samples.length).every((x) => x === 0));
  assert.equal(wave.sampleRate, RATE);
});

test('hear sets 12 tokens a second on every stream', async () => {
  const { sherpa, phonemize, calls } = standIns({ heard: ['a', 'b'] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  await engine.hear(sound(40, [[22, 22.4]]), RATE);
  assert.equal(calls.streams, 2);
  assert.deepEqual(calls.options, [['max_tokens_per_second', '12'], ['max_tokens_per_second', '12']]);
});

test('an answer that loops is heard once more with 5 s of silence, and that answer is used', async () => {
  const { sherpa, phonemize, calls } = standIns({ heard: [loop(4), 'Hey Claude, are you there?'] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  const samples = sound(3);
  assert.equal(await engine.hear(samples, RATE), 'Hey Claude, are you there?');
  assert.equal(calls.decoded, 2);
  assert.equal(calls.streams, 2);
  assert.deepEqual(calls.options, [['max_tokens_per_second', '12'], ['max_tokens_per_second', '12']]);
  assert.equal(calls.waves[1].samples.length, samples.length + 5 * RATE);
  assert.ok(zeros(calls.waves[1], 5));
  assert.deepEqual(soundOf(calls.waves[1], RETRY_SILENCE_SECONDS), samples);
});

test('an answer that ran into the token cap is heard once more', async () => {
  // 3 s of sound and 2.5 s of silence is a wave of 5.5 s: a cap of 66 tokens.
  const { sherpa, phonemize, calls } = standIns({ heard: [{ text: 'Hello there, nice to see you.', tokens: 66 }, { text: 'Hello there, nice to see you.', tokens: 9 }] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  assert.equal(await engine.hear(sound(3), RATE), 'Hello there, nice to see you.');
  assert.equal(calls.decoded, 2);
});

test('a 25 s piece whose answer has 224 tokens is heard once more', async () => {
  // 25 s of sound and 4 s of silence is a wave of 29 s: the cap is 224 tokens.
  const { sherpa, phonemize, calls } = standIns({ heard: [{ text: 'A long answer that never ended.', tokens: 224 }, { text: 'The real answer.', tokens: 40 }] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  assert.equal(await engine.hear(sound(25), RATE), 'The real answer.');
  assert.equal(calls.decoded, 2);
});

test('two looping answers give no text for that piece, and the other piece is still heard', async () => {
  const { sherpa, phonemize, calls } = standIns({ heard: [loop(), loop(), 'the rest'] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  assert.equal(await engine.hear(sound(40, [[22, 22.4]]), RATE), 'the rest');
  assert.equal(calls.decoded, 3);
  const alone = standIns({ heard: [loop(), loop()] });
  const other = await createEngine({ modelsDir: DIR }, { sherpa: alone.sherpa, phonemize: alone.phonemize });
  assert.equal(await other.hear(sound(3), RATE), '');
  assert.equal(alone.calls.decoded, 2);
});

test('an empty piece never reaches the engine', async () => {
  const { sherpa, phonemize, calls } = standIns();
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  assert.equal(await engine.hear(new Float32Array(0), 48000), '');
  assert.equal(calls.streams, 0);
  assert.equal(calls.decoded, 0);
});

test('a 25 s piece with its silence stays at 29 s or less, also on the second try', async () => {
  const { sherpa, phonemize, calls } = standIns({ heard: [loop(), 'fine'] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  assert.equal(await engine.hear(sound(25), RATE), 'fine');
  assert.equal(calls.waves.length, 2);
  assert.equal(calls.waves[0].samples.length, 27.5 * RATE);
  assert.equal(calls.waves[1].samples.length, 29 * RATE);
});

test('a good answer is heard once', async () => {
  const { sherpa, phonemize, calls } = standIns({ heard: [{ text: 'Hello there.', tokens: 5 }] });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  assert.equal(await engine.hear(sound(3), RATE), 'Hello there.');
  assert.equal(calls.decoded, 1);
});

test('speak sends phonemes, not text', async () => {
  const { sherpa, phonemize, calls } = standIns();
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  const got = [];
  await engine.speak('Hi. J', (samples, rate) => { got.push([Array.from(samples), rate]); return true; });
  assert.deepEqual(calls.phonemize, [['Hi. J', 'en-us']]);
  assert.equal(calls.generate.length, 1);
  const request = calls.generate[0];
  assert.equal(request.text, '');
  assert.equal(request.enableExternalBuffer, false);
  assert.ok(request.generationConfig instanceof sherpa.GenerationConfig);
  assert.deepEqual({ ...request.generationConfig }, { phonemeCodepoints: [[104, 105], [106]], sid: 0, speed: 1.0, silenceScale: 0.2 });
  assert.equal(got.length, 2);
  assert.deepEqual(got.map(([, rate]) => rate), [22050, 22050]);
  assert.ok(Math.abs(got[0][0][1] - 0.2) < 1e-6 && Math.abs(got[1][0][0] - 0.3) < 1e-6);
  assert.deepEqual(calls.answers, [1, 1], 'the engine is told to go on');
});

test('the voice\'s language picks the phonemizer\'s voice, en-us when the model names none', async () => {
  for (const [lang, voice] of [['en-gb-x-rp', 'en-gb-x-rp'], ['', 'en-us'], [undefined, 'en-us']]) {
    const { sherpa, phonemize, calls } = standIns({ lang });
    const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
    await engine.speak('Hi', () => true);
    assert.deepEqual(calls.phonemize, [['Hi', voice]]);
  }
});

// ---- more than one voice ----
const nothing = () => true;
const modelOf = (config) => path.basename(config.model.vits.model);

test('the engine loads Amy at its start and no other voice', async () => {
  const { sherpa, phonemize, calls } = standIns();
  await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  assert.equal(calls.ttsConfigs.length, 1);
  assert.ok(calls.ttsConfigs[0].model.vits.model.endsWith('en_US-amy-medium.onnx'));
});

test('a text for another voice loads that voice once and speaks with it', async () => {
  const { sherpa, phonemize, calls } = standIns();
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  await engine.speak('Hi', nothing, { voice: 'ryan' });
  await engine.speak('Hi again', nothing, { voice: 'ryan' });
  assert.equal(calls.ttsConfigs.length, 2);
  assert.equal(calls.ttsConfigs[1].model.vits.model, under('voice-en_US-ryan-medium/en_US-ryan-medium.onnx'));
  assert.equal(calls.ttsConfigs[1].model.vits.tokens, under('voice-en_US-ryan-medium/tokens.txt'));
  assert.equal(calls.ttsConfigs[1].model.numThreads, 2);
  assert.equal(calls.ttsConfigs[1].maxNumSentences, 1);
  assert.deepEqual(calls.generate.map((request) => request.voice), ['en_US-ryan-medium.onnx', 'en_US-ryan-medium.onnx']);
});

test('no voice, or one the list does not have, speaks as Amy', async () => {
  const { sherpa, phonemize, calls } = standIns();
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  for (const options of [{}, { voice: '' }, { voice: 'nobody' }, undefined]) await engine.speak('Hi', nothing, options);
  assert.equal(calls.ttsConfigs.length, 1, 'nothing new was loaded');
  assert.deepEqual(calls.generate.map((request) => request.voice), Array(4).fill('en_US-amy-medium.onnx'));
});

test('only so many voices stay loaded, and the one used longest ago is let go', async () => {
  assert.equal(VOICES_KEPT, 3);
  const { sherpa, phonemize, calls } = standIns();
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize }, { kept: 2 });
  await engine.speak('Hi', nothing, { voice: 'ryan' });
  await engine.speak('Hi', nothing, { voice: 'lessac' }); // Amy goes
  await engine.speak('Hi', nothing, { voice: 'ryan' });
  assert.equal(calls.ttsConfigs.length, 3, 'Ryan was still loaded');
  await engine.speak('Hi', nothing, { voice: 'amy' }); // Lessac was used longest ago: Amy has to be loaded again
  assert.equal(calls.ttsConfigs.length, 4);
  assert.equal(modelOf(calls.ttsConfigs[3]), 'en_US-amy-medium.onnx');
  await engine.speak('Hi', nothing, { voice: 'ryan' });
  assert.equal(calls.ttsConfigs.length, 4, 'Ryan stayed, Lessac went');
});

test('a voice that cannot be loaded fails that text in plain words, and the others still speak', async () => {
  const { sherpa, phonemize, calls } = standIns();
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  calls.failing.add('en_US-ryan-medium.onnx');
  await assert.rejects(engine.speak('Hi', nothing, { voice: 'ryan' }), { message: 'The voice Ryan could not be loaded. On the PC, in the bridge folder, run: npm run voice-setup -- ryan' });
  await engine.speak('Hi', nothing, { voice: 'amy' });
  assert.equal(calls.generate.length, 1);
  assert.equal(calls.generate[0].voice, 'en_US-amy-medium.onnx');
  const before = calls.ttsConfigs.length;
  calls.failing.clear(); // the voice was fetched meanwhile: the next text tries again
  await engine.speak('Hi', nothing, { voice: 'ryan' });
  assert.equal(calls.ttsConfigs.length, before + 1);
  assert.equal(calls.generate.at(-1).voice, 'en_US-ryan-medium.onnx');
});

test('the phonemizer is told the voice\'s language', async () => {
  const { sherpa, phonemize, calls } = standIns({ lang: undefined });
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize }, { catalog: VOICES.map((voice) => (voice.id === 'ryan' ? { ...voice, lang: 'en-gb-x-rp' } : voice)) });
  await engine.speak('Hi', nothing, { voice: 'ryan' });
  await engine.speak('Hi', nothing, { voice: 'amy' });
  assert.deepEqual(calls.phonemize, [['Hi', 'en-gb-x-rp'], ['Hi', 'en-us']]);
});

test('speak with nothing to say makes no call', async () => {
  for (const sentences of [[], [[]], null]) {
    const { sherpa, phonemize, calls } = standIns({ sentences });
    const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
    let pieces = 0;
    await engine.speak('...', () => { pieces++; return true; });
    assert.equal(calls.generate.length, 0);
    assert.equal(pieces, 0);
  }
});

test('a piece handler that says stop makes onProgress answer 0', async () => {
  const { sherpa, phonemize, calls } = standIns();
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  let pieces = 0;
  await engine.speak('Hi', () => { pieces++; return false; });
  assert.deepEqual(calls.answers, [0]);
  assert.equal(pieces, 1);
});

test('the pieces are copies', async () => {
  const { sherpa, phonemize, buffers } = standIns();
  const engine = await createEngine({ modelsDir: DIR }, { sherpa, phonemize });
  const got = [];
  await engine.speak('Hi', (samples) => { got.push(samples); return true; });
  buffers[0][0] = 9; // the engine's own memory changes after the call
  assert.ok(Math.abs(got[0][0] - 0.1) < 1e-6, 'the piece kept its sound: ' + got[0][0]);
  assert.notEqual(got[0].buffer, buffers[0].buffer);
});

test('packages that are not installed give a plain reason', () => {
  const notFound = () => { const e = new Error("Cannot find module 'sherpa-onnx-node'"); e.code = 'MODULE_NOT_FOUND'; throw e; };
  assert.throws(() => loadPackages(notFound), (e) => /sherpa-onnx-node is not installed/.test(e.message) && /npm install/.test(e.message) && !/\n/.test(e.message));
  const broken = (name) => { if (name === 'piper-phonemize-node') throw new Error('Could not find piper-phonemize-node. Tried\n\n  ../build/Release/piper-phonemize.node\n'); return {}; };
  assert.throws(() => loadPackages(broken), (e) => /piper-phonemize-node/.test(e.message) && /npm install/.test(e.message) && !/\n/.test(e.message));
  const fine = (name) => ({ name });
  assert.deepEqual(loadPackages(fine), { sherpa: { name: 'sherpa-onnx-node' }, phonemize: { name: 'piper-phonemize-node' } });
});

// Both packages answer "Could not find ... Tried <paths>" whatever went wrong with their native part. The real reason
// (a library that is missing on this computer, say) only shows when that part is asked for directly.
test('a package whose native part does not load says the real reason', () => {
  const asked = [];
  const load = (name) => {
    asked.push(name);
    if (name === 'sherpa-onnx-node') throw new Error('Could not find sherpa-onnx-node. Tried\n\n  ../build/Release/sherpa-onnx.node\n');
    if (name === 'sherpa-onnx-linux-x64/sherpa-onnx.node') throw new Error('libonnxruntime.so: cannot open shared object file: No such file or directory\n    at somewhere');
    return {};
  };
  assert.throws(() => loadPackages(load, { platform: 'linux', arch: 'x64' }),
    (e) => /sherpa-onnx-node/.test(e.message) && /libonnxruntime\.so: cannot open shared object file: No such file or directory/.test(e.message) && !/\n/.test(e.message));
  assert.deepEqual(asked, ['sherpa-onnx-node', 'sherpa-onnx-linux-x64/sherpa-onnx.node']);
});

test('a package without its part for this computer says which part, and to run npm install', () => {
  const asked = [];
  const load = (name) => {
    asked.push(name);
    if (name === 'sherpa-onnx-node') return {};
    if (name === 'piper-phonemize-node') throw new Error('Could not find piper-phonemize-node. Tried\n\n  ...');
    const e = new Error(`Cannot find module '${name}'`); e.code = 'MODULE_NOT_FOUND'; throw e;
  };
  assert.throws(() => loadPackages(load, { platform: 'win32', arch: 'x64' }), (e) => /piper-phonemize-win-x64/.test(e.message) && /npm install/.test(e.message));
  assert.deepEqual(asked, ['sherpa-onnx-node', 'piper-phonemize-node', 'piper-phonemize-win-x64/piper-phonemize.node']);
});

// ---- which engine a bridge runs ----
/** What resolveEngine answers, less `voices` (a function, and the tests of it are below). */
const withoutVoices = ({ voices, ...rest }) => rest;
const none = () => ['whisper-base.en/base.en-encoder.int8.onnx'];
const all = () => [];

test('resolveEngine: auto without model files is none, with the reason to run voice-setup', () => {
  for (const speech of [undefined, {}, { engine: 'auto' }, { engine: 'sherpa' }]) {
    assert.deepEqual(withoutVoices(resolveEngine(speech, DIR, none)), { engine: 'none', settings: {}, reason: NOT_SET_UP });
  }
  assert.match(NOT_SET_UP, /npm install/);
  assert.match(NOT_SET_UP, /npm run voice-setup/);
});

const FOUR = { parallelism: 4 }; // a processor with four threads, like the Linux laptop's

test('resolveEngine: auto with all files is sherpa', () => {
  assert.deepEqual(withoutVoices(resolveEngine(undefined, DIR, all, FOUR)), { engine: 'sherpa', settings: { modelsDir: DIR, threads: 2 }, reason: '' });
  assert.deepEqual(withoutVoices(resolveEngine({ engine: 'auto', threads: 4 }, DIR, all, FOUR)), { engine: 'sherpa', settings: { modelsDir: DIR, threads: 4 }, reason: '' });
});

test('resolveEngine: the default is half the processor\'s threads, at least 2 and at most 4', () => {
  // Measured on the PC (8 threads), on battery: 4 threads heard 15 to 18 % faster than 2, and 8 no faster than 4.
  for (const [parallelism, threads] of [[1, 2], [2, 2], [3, 2], [4, 2], [6, 3], [8, 4], [16, 4], [64, 4]]) {
    assert.equal(resolveEngine(undefined, DIR, all, { parallelism }).settings.threads, threads, `${parallelism} processor threads`);
  }
});

test('resolveEngine: by default it asks this computer how many threads it has', () => {
  const half = Math.min(4, Math.max(2, Math.floor(os.availableParallelism() / 2)));
  assert.equal(resolveEngine(undefined, DIR, all).settings.threads, half);
});

test('resolveEngine: threads in config.json win over the default', () => {
  assert.equal(resolveEngine({ threads: 1 }, DIR, all, { parallelism: 8 }).settings.threads, 1);
  assert.equal(resolveEngine({ threads: 8 }, DIR, all, { parallelism: 2 }).settings.threads, 8);
});

test('resolveEngine: a thread count that makes no sense gives the default', () => {
  for (const threads of [0, -1, 2.5, '4', 99, null]) {
    assert.equal(resolveEngine({ threads }, DIR, all, FOUR).settings.threads, 2, String(threads));
    assert.equal(resolveEngine({ threads }, DIR, all, { parallelism: 8 }).settings.threads, 4, String(threads));
  }
});

test('resolveEngine: none stays none, also with all files', () => {
  const got = resolveEngine({ engine: 'none' }, DIR, all);
  assert.equal(got.engine, 'none');
  assert.match(got.reason, /switched off/i);
});

test('resolveEngine: a path is taken as it is, with speech.settings', () => {
  const file = path.join(path.sep, 'tests', 'fake-engine.js');
  assert.deepEqual(withoutVoices(resolveEngine({ engine: file, settings: { only: 'hear' } }, DIR, none)), { engine: file, settings: { only: 'hear' }, reason: '' });
  assert.deepEqual(resolveEngine({ engine: file }, DIR, none).settings, {});
});

test('resolveEngine: a typing mistake in speech.engine is no path: voice is off and the reason names the word', () => {
  const got = resolveEngine({ engine: 'sherpaa' }, DIR, all);
  assert.deepEqual(withoutVoices(got), { engine: 'none', settings: {}, reason: 'The bridge\'s config.json names a speech engine that does not exist: "sherpaa". Use "auto" or "none".' });
  assert.deepEqual(got.voices(), []);
});

test('resolveEngine: a path has a slash or ends in .js or .mjs', () => {
  for (const engine of ['engines/mine', 'engines\\mine', 'mine.js', 'mine.mjs', path.join(path.sep, 'tests', 'fake-engine.js')]) {
    assert.equal(resolveEngine({ engine }, DIR, none).engine, engine, engine);
  }
  for (const engine of ['mine', 'js', 'sherpa.json', 'Sherpa']) assert.equal(resolveEngine({ engine }, DIR, none).engine, 'none', engine);
});

test('resolveEngine: by default it looks at the real list of models', () => {
  assert.equal(resolveEngine(undefined, path.join(path.sep, 'no', 'such', 'folder')).engine, 'none');
});

test('resolveEngine: the real engine lists the voices whose files are there', () => {
  const lacking = (dir, files) => (files && files[0].file.includes('lessac') ? ['x'] : []);
  const { voices } = resolveEngine(undefined, DIR, lacking, FOUR);
  assert.deepEqual(voices(), [{ id: 'amy', name: 'Amy' }, { id: 'ryan', name: 'Ryan' }]);
});

test('resolveEngine: the list is asked anew each time', () => {
  let fetched = false;
  const lacking = (dir, files) => (files && files[0].file.includes('ryan') && !fetched ? ['x'] : []);
  const { voices } = resolveEngine(undefined, DIR, lacking, FOUR);
  assert.deepEqual(voices().map((v) => v.id), ['amy', 'lessac']);
  fetched = true;
  assert.deepEqual(voices().map((v) => v.id), ['amy', 'ryan', 'lessac']);
});

test('resolveEngine: a stand-in engine lists the voices its settings name, Amy when they name none', () => {
  const file = path.join(path.sep, 'tests', 'fake-engine.js');
  const named = [{ id: 'amy', name: 'Amy' }, { id: 'ryan', name: 'Ryan' }];
  assert.deepEqual(resolveEngine({ engine: file, settings: { voices: named } }, DIR, none).voices(), named);
  for (const voices of [undefined, [], 'amy', [{ id: 'ryan' }], [{ id: '', name: 'Ryan' }], [{ id: 'ryan', name: 5 }], [null]]) {
    assert.deepEqual(resolveEngine({ engine: file, settings: { voices } }, DIR, none).voices(), [{ id: 'amy', name: 'Amy' }], JSON.stringify(voices));
  }
  assert.deepEqual(resolveEngine({ engine: file }, DIR, none).voices(), [{ id: 'amy', name: 'Amy' }]);
});

test('resolveEngine: no engine, no voices', () => {
  assert.deepEqual(resolveEngine({ engine: 'none' }, DIR, all).voices(), []);
  assert.deepEqual(resolveEngine(undefined, DIR, none).voices(), []);
});

// ---- where the engine's process finds the packages' libraries ----
test('the engine\'s process is shown where the native packages lie', () => {
  const found = { 'sherpa-onnx-linux-x64/package.json': '/n/sherpa-onnx-linux-x64/package.json', 'piper-phonemize-linux-x64/package.json': '/n/piper-phonemize-linux-x64/package.json' };
  const resolve = (name) => { if (!found[name]) throw new Error('not found'); return found[name]; };
  const env = engineEnv({ HOME: '/h', LD_LIBRARY_PATH: '/usr/lib' }, { platform: 'linux', arch: 'x64', resolve, delimiter: ':' });
  assert.deepEqual(env, { HOME: '/h', LD_LIBRARY_PATH: '/n/sherpa-onnx-linux-x64:/n/piper-phonemize-linux-x64:/usr/lib' });
  assert.equal(engineEnv({}, { platform: 'linux', arch: 'x64', resolve, delimiter: ':' }).LD_LIBRARY_PATH, '/n/sherpa-onnx-linux-x64:/n/piper-phonemize-linux-x64');
});

test('on Windows the folders go into the path under the name it already has', () => {
  const resolve = (name) => { if (!name.startsWith('sherpa-onnx-win-x64/')) throw new Error('not found'); return 'C:\\n\\sherpa-onnx-win-x64\\package.json'; };
  const env = engineEnv({ Path: 'C:\\Windows' }, { platform: 'win32', arch: 'x64', resolve, delimiter: ';', dirname: path.win32.dirname });
  assert.deepEqual(env, { Path: 'C:\\n\\sherpa-onnx-win-x64;C:\\Windows' });
});

test('with no native package installed the environment stays as it is', () => {
  const base = { HOME: '/h' };
  assert.equal(engineEnv(base, { platform: 'linux', arch: 'x64', resolve: () => { throw new Error('not found'); }, delimiter: ':' }), base);
});
