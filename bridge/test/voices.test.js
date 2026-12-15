// The voices the bridge can speak with: the list, which of them are on this computer, and what voice-setup fetches.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MODELS } from '../speech/models.js';
import { DEFAULT_VOICE, VOICES, filesOf, installedVoices, setupList, voiceById } from '../speech/voices.js';

test('the list holds Amy, Ryan and Lessac, each with a model and a token file from one fixed commit', () => {
  assert.deepEqual(VOICES.map((voice) => [voice.id, voice.name, voice.lang]), [['amy', 'Amy', 'en-us'], ['ryan', 'Ryan', 'en-us'], ['lessac', 'Lessac', 'en-us']]);
  for (const voice of VOICES) {
    const folder = `voice-en_US-${voice.id}-medium/`;
    const from = new RegExp(`^https://huggingface\\.co/csukuangfj/vits-piper-en_US-${voice.id}-medium/resolve/[0-9a-f]{40}/`);
    assert.equal(voice.model.file, folder + `en_US-${voice.id}-medium.onnx`);
    assert.equal(voice.tokens.file, folder + 'tokens.txt');
    assert.match(voice.model.url, from);
    assert.match(voice.tokens.url, from);
    assert.equal(voice.model.url.split('/resolve/')[1].split('/')[0], voice.tokens.url.split('/resolve/')[1].split('/')[0], 'both files from the same commit');
    assert.ok(voice.model.url.endsWith(`/en_US-${voice.id}-medium.onnx`) && voice.tokens.url.endsWith('/tokens.txt'));
    assert.ok(voice.model.bytes > 60_000_000 && voice.model.bytes < 70_000_000, 'a voice is about 63 MB');
    assert.match(voice.model.sha256, /^[0-9a-f]{64}$/);
    assert.equal(voice.tokens.bytes, 921);
    assert.match(voice.tokens.gitBlob, /^[0-9a-f]{40}$/);
    assert.deepEqual(filesOf(voice), [voice.model, voice.tokens]);
  }
  assert.equal(new Set(VOICES.map((voice) => voice.model.sha256)).size, 3, 'three different voices');
});

test('the fingerprints are the ones that were checked at Hugging Face on 2026-12-15', () => {
  assert.equal(voiceById('ryan').model.sha256, '8a4063318faeda9bf67f89d25b29cc4bd5fde8832422aa451a5d5d2647553081');
  assert.equal(voiceById('ryan').model.bytes, 63201425);
  assert.ok(voiceById('ryan').model.url.includes('/2784cf0f7510312ed567a5d227bcbec28dcd661e/'));
  assert.equal(voiceById('lessac').model.sha256, 'ea793a648ce0370665f99fbf891eae3b3a973565c72b08534bb5b2c04e8f2332');
  assert.equal(voiceById('lessac').model.bytes, 63201425);
  assert.ok(voiceById('lessac').model.url.includes('/83f7470750b36549037551ef7007fa3b4b8697e0/'));
  for (const voice of VOICES) assert.equal(voice.tokens.gitBlob, '82449830b618abdb4d2f1a2de38db6c322d906d4');
});

test('Amy is the default voice, and her files are the ones the speech models list names', () => {
  assert.equal(DEFAULT_VOICE, 'amy');
  assert.deepEqual(filesOf(voiceById(DEFAULT_VOICE)), MODELS.filter((entry) => entry.file.startsWith('voice-en_US-amy-medium/')));
});

test('voiceById finds a voice by its id, however it is written, and answers null for anything else', () => {
  assert.equal(voiceById('ryan').name, 'Ryan');
  assert.equal(voiceById(' Ryan ').id, 'ryan');
  for (const none of ['bob', '', undefined, null, 5, {}]) assert.equal(voiceById(none), null);
  assert.equal(voiceById('b', [{ id: 'a' }, { id: 'b', name: 'B' }]).name, 'B');
});

test('installedVoices lists the voices whose two files are in the folder, each with the right size', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voices-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const entry = (id, bytes) => ({ id, name: id.toUpperCase(), lang: 'en-us', model: { file: `voice-${id}/${id}.onnx`, bytes }, tokens: { file: `voice-${id}/tokens.txt`, bytes: 3 } });
  const catalog = [entry('a', 10), entry('b', 20), entry('c', 30)];
  const put = (file, bytes) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), Buffer.alloc(bytes)); };
  assert.deepEqual(installedVoices(dir, catalog), [], 'an empty folder has no voice');
  put('voice-a/a.onnx', 10); put('voice-a/tokens.txt', 3);
  put('voice-b/b.onnx', 20); // its token file is not there
  put('voice-c/c.onnx', 29); put('voice-c/tokens.txt', 3); // a model of another size: half fetched, or another file
  assert.deepEqual(installedVoices(dir, catalog).map((voice) => voice.id), ['a']);
  put('voice-b/tokens.txt', 3);
  assert.deepEqual(installedVoices(dir, catalog).map((voice) => voice.id), ['a', 'b']);
  assert.deepEqual(installedVoices(path.join(dir, 'nowhere'), catalog), [], 'a folder that is not there has no voice');
});

test('voice-setup without a name fetches the speech models, as before', () => {
  assert.deepEqual(setupList(), MODELS);
  assert.deepEqual(setupList([]), MODELS);
});

test('voice-setup with names adds the files of those voices, each file once', () => {
  const files = (list) => list.map((entry) => entry.file);
  assert.deepEqual(files(setupList(['ryan'])), [...files(MODELS), 'voice-en_US-ryan-medium/en_US-ryan-medium.onnx', 'voice-en_US-ryan-medium/tokens.txt']);
  assert.deepEqual(setupList(['amy']), MODELS, 'Amy is in the models list already');
  assert.deepEqual(files(setupList(['Lessac', ' ryan ', 'lessac'])), [...files(MODELS),
    'voice-en_US-lessac-medium/en_US-lessac-medium.onnx', 'voice-en_US-lessac-medium/tokens.txt',
    'voice-en_US-ryan-medium/en_US-ryan-medium.onnx', 'voice-en_US-ryan-medium/tokens.txt']);
  assert.equal(setupList(['ryan']).length, 7);
  assert.notEqual(setupList([]), MODELS, 'a list of its own: the models list is not changed');
  assert.equal(MODELS.length, 5);
});

test('voice-setup refuses a name that is no voice, in plain words that say which voices there are', () => {
  assert.throws(() => setupList(['bob']), { message: 'There is no voice named "bob". The voices are: amy, ryan, lessac.' });
  assert.throws(() => setupList(['ryan', ' Alan ']), { message: 'There is no voice named "Alan". The voices are: amy, ryan, lessac.' });
});
