// The voices the bridge can speak with, from voices.json: Amy comes with `npm run voice-setup`, another voice is
// fetched by its name (`npm run voice-setup -- ryan`), and the files are never part of the repo. Their fetching and
// checking is models.js; this module only says which files make which voice.
import fs from 'node:fs';
import { MODELS, missing } from './models.js';

/** The voices, from voices.json: { id, name, lang, model, tokens }. model and tokens are file entries like models.json's. */
export const VOICES = JSON.parse(fs.readFileSync(new URL('./voices.json', import.meta.url), 'utf8'));

export const DEFAULT_VOICE = 'amy';

/** The voice with that id, however it is written (" Ryan " finds ryan), or null when there is no such voice. */
export function voiceById(id, catalog = VOICES) {
  if (typeof id !== 'string') return null;
  const wanted = id.trim().toLowerCase();
  return catalog.find((voice) => voice.id === wanted) ?? null;
}

/** The two files a voice is made of. */
export function filesOf(voice) {
  return [voice.model, voice.tokens];
}

/** The voices whose two files are in `dir`, each with the right size, in the catalog's order. */
export function installedVoices(dir, catalog = VOICES, lacking = missing) {
  return catalog.filter((voice) => lacking(dir, filesOf(voice)).length === 0);
}

/**
 * What voice-setup fetches: the speech models, then the files of every named voice. A file that is already on the
 * list is not added twice. A name that is no voice throws, and the message says which voices there are.
 */
export function setupList(names = [], { models = MODELS, catalog = VOICES } = {}) {
  const list = [...models];
  const seen = new Set(models.map((entry) => entry.file));
  for (const name of names) {
    const voice = voiceById(name, catalog);
    if (!voice) throw new Error(`There is no voice named "${String(name).trim()}". The voices are: ${catalog.map((v) => v.id).join(', ')}.`);
    for (const file of filesOf(voice)) {
      if (seen.has(file.file)) continue;
      seen.add(file.file);
      list.push(file);
    }
  }
  return list;
}
