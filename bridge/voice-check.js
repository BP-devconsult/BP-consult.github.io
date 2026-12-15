// npm run voice-check: tries voice on this computer without the headset. The bridge's voice says a sentence and its
// ears have to hear it again. It starts the speech engine the way the bridge does (the `speech` entry of config.json,
// the models in bridge/models/), so what passes here is what the bridge will run. Ends with code 0 when voice works.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSpeech, resolveEngine } from './speech/index.js';
import { check } from './speech/check.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const print = (line) => console.log(line);

/** The `speech` entry of the bridge's config file, if there is one. The file's content is never printed. */
function speechConfig() {
  const file = process.env.BRIDGE_CONFIG || path.join(here, 'config.json');
  if (!fs.existsSync(file)) return undefined;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).speech; }
  catch { return null; }
}

const speech = speechConfig();
if (speech === null) {
  print('The bridge\'s config file could not be read: it is not valid JSON. The bridge would not start with it either.');
  print('The voice check failed.');
  process.exit(1);
}
const resolved = resolveEngine(speech, path.join(here, 'models'));
const { engine, settings, reason } = resolved;
process.exit(await check({ speech: createSpeech({ engine, settings, reason, log: print }), print, voices: resolved.voices() }));
