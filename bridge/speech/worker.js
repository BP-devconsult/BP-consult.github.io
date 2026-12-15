// The speech engine's own process. The bridge starts it (speech/index.js) and hands it one request at a time; a crash
// or a long calculation in here never stops the bridge. It loads one engine module: engines/sherpa.js, or a module the
// settings name (the tests' stand-in).
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { whyOf } from '../plain.js';
import { toFloat32, toInt16 } from './pcm.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const say = (message) => new Promise((done) => process.send(message, done));

let engine = null;
const stopped = new Set(); // ids of spoken texts that were told to stop

// The bridge is gone: do not stay behind with the models in memory.
process.on('disconnect', () => process.exit(0));

async function start({ engine: name, settings }) {
  try {
    const file = name === 'sherpa' ? path.join(here, 'engines', 'sherpa.js') : name;
    const module = await import(pathToFileURL(file).href);
    engine = await module.createEngine(settings || {});
    await say({ op: 'ready', hear: typeof engine.hear === 'function', speak: typeof engine.speak === 'function' });
  } catch (e) {
    // Starting again would fail the same way: say why and end.
    await say({ op: 'ready', hear: false, speak: false, problem: whyOf(e) });
    process.exit(0);
  }
}

async function transcribe({ id, pcm, rate }) {
  try {
    await say({ op: 'text', id, text: String(await engine.hear(toFloat32(pcm), rate) ?? '') });
  } catch (e) { await say({ op: 'failed', id, message: whyOf(e) }); }
}

async function speak({ id, text, voice }) {
  try {
    await engine.speak(text, (samples, rate) => {
      if (stopped.has(id)) return false;
      process.send({ op: 'audio', id, pcm: toInt16(samples), rate });
      return true;
    }, { voice });
    await say({ op: 'done', id });
  } catch (e) { await say({ op: 'failed', id, message: whyOf(e) }); }
  stopped.delete(id);
}

process.on('message', (m) => {
  if (!m || typeof m !== 'object') return;
  if (m.op === 'start') start(m);
  else if (m.op === 'stop') stopped.add(m.id);
  else if (!engine) say({ op: 'failed', id: m.id, message: 'The speech engine is not loaded.' });
  else if (m.op === 'transcribe') transcribe(m);
  else if (m.op === 'speak') speak(m);
});
