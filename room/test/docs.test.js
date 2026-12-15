// What the documents must tell, checked against the code. A switch that only the code knows helps nobody who
// stands in the headset, and the headset check has to carry what could not be tested from the build side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const roomDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (...parts) => fs.readFileSync(path.join(roomDir, ...parts), 'utf8');
const headsetCheck = () => read('..', 'docs', 'HEADSET-CHECK.md');
const bridgeReadme = () => read('..', 'bridge', 'README.md');

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(full) : entry.name.endsWith('.js') ? [full] : [];
  });
}

/** The switches the room reads from its address: each .get('name') or .has('name') in a source file that reads the address. */
function addressSwitches() {
  const found = new Set();
  for (const file of sourceFiles(path.join(roomDir, 'src'))) {
    const text = fs.readFileSync(file, 'utf8');
    if (!/URLSearchParams|searchParams/.test(text)) continue;
    for (const match of text.matchAll(/\.(?:get|has)\('([\w-]+)'\)/g)) found.add(match[1]);
  }
  return [...found].sort();
}

test('every switch the room reads from its address is told in the headset check or the bridge README', () => {
  const switches = addressSwitches();
  assert.ok(switches.includes('layers'), 'the search finds the layers switch: ' + switches.join(', '));
  const told = headsetCheck() + bridgeReadme();
  for (const name of switches) assert.ok(told.includes('?' + name + '='), `?${name}= is told in a document`);
});

test('the headset check says what to do when typing fails and what to send back', () => {
  const text = headsetCheck();
  assert.match(text, /\?layers=0/);
  assert.match(text, /kbtest\.log/);
  assert.match(text, /kbtest3\.html/);
});

test('the headset check carries what the build side could not test and what is new in this stage', () => {
  const text = headsetCheck();
  for (const [what, pattern] of [
    ['the floor against the lower edge of the panel', /floor[^.]*lower edge|lower edge[^.]*floor/i],
    ['the microphone question before VR', /asks for the microphone first/i],
    ['sharp text', /sharp/i],
    ['pairing again after the bridge restart', /pair/i],
    ['B or Y opens the Settings window', /B or Y opens the Settings window/],
    ['the talk pinch is thumb and middle finger', /thumb and middle finger/i],
    ['a tilted window stays at the same angle', /same angle/i],
    ['an older bridge is told to be restarted', /"Restart the bridge on the PC to finish the update\."/],
  ]) assert.match(text, pattern, what);
});

test('the bridge README sends the reader to the headset check', () => {
  assert.match(bridgeReadme(), /docs\/HEADSET-CHECK\.md/);
});

// DESIGN.md names one command for the emulator tests. It has to run every suite there is: one that is left out
// is a suite nobody runs.
test('npm run test:emulator runs every emulator suite', () => {
  const run = JSON.parse(read('package.json')).scripts['test:emulator'];
  const tools = ['harness.mjs', 'shot.mjs', 'temp.mjs']; // shared parts, and the picture taker: not suites
  const suites = fs.readdirSync(path.join(roomDir, 'test', 'emulator')).filter((name) => name.endsWith('.mjs') && !tools.includes(name));
  assert.ok(suites.length >= 5, 'the suites are found: ' + suites.join(', '));
  for (const name of suites) assert.ok(run.split(' && ').includes('node test/emulator/' + name), name + ' is run by: ' + run);
  assert.match(read('..', 'docs', 'DESIGN.md'), /npm run test:emulator/);
});

// ---------- phase 2B: the voice loop ----------

const design = () => read('..', 'docs', 'DESIGN.md');

test('the headset check tells how to talk and what to send back about it', () => {
  const text = headsetCheck();
  assert.match(text, /^# .*stage 2C/m);
  assert.match(text, /hold A or X/i);
  assert.match(text, /voice-check/);
  for (const [what, pattern] of [
    ['the voice is set up before the headset is put on', /npm run voice-setup/],
    ['the page is reloaded', /reload/i],
    ['a short tap sends nothing', /\btap\b/i],
    ['saying nothing must not bring words', /say nothing/i],
    ['what to send back about talking', /What to send back[\s\S]*first try[\s\S]*voice-check/],
  ]) assert.match(text, pattern, what);
});

test('what the headset check quotes from the room is what the room says', () => {
  const text = headsetCheck();
  const uikitml = fs.readdirSync(path.join(roomDir, 'public', 'ui')).filter((name) => name.endsWith('.uikitml')).map((name) => read('public', 'ui', name));
  const room = sourceFiles(path.join(roomDir, 'src')).map((file) => fs.readFileSync(file, 'utf8')).join('\n') + read('index.html') + uikitml.join('\n');
  for (const said of ['Hold to talk', 'Listening', 'Thinking', 'Mic starting', 'Did not catch that', 'Voice is not ready', 'Mic problem',
    'A or X: hold and talk.', 'Allow the microphone, then the room opens.', 'Face me', 'Bring the chat here', 'Chat moved', 'With controllers',
    'With hands', 'In use', 'Restart the bridge on the PC to finish the update.']) {
    assert.ok(text.includes(said), `the headset check quotes: ${said}`);
    assert.ok(room.includes(said), `the room says: ${said}`);
  }
  assert.doesNotMatch(text, /Test mic/, 'the page has no Test mic button any more');
});

/** The part of a document from the line that starts it to the line that starts the next part (or to the end). */
function part(text, from, to) {
  const start = text.indexOf(from);
  assert.ok(start >= 0, 'the part is found: ' + from);
  const end = to ? text.indexOf(to, start + from.length) : -1;
  return text.slice(start, end < 0 ? undefined : end);
}

// What only a Quest can show about stage 2C: the keyboard still types, windows keep their angle, hands talk without
// listening by themselves, the wrist ball, Settings, scrolling on whole rows, the frame rate, and a pause.
test('the headset check asks for what only a Quest can show about stage 2C', () => {
  const text = headsetCheck();
  for (const [from, to, checks] of [
    ['2. **Type.**', '3. **Move and tilt.**', [['the Quest keyboard types (rule X-4)', /Quest keyboard/], ['the check mark sends', /check mark/]]],
    ['3. **Move and tilt.**', '4. **Talk with a controller.**', [['"Face me" turns the chat back', /"Face me"/], ['the place comes back after a reload', /reload/i], ['at the same angle', /same angle/i],
      ['"Bring the chat here" brings it in front', /"Bring the chat here"/], ['the chat is told to have moved', /"Chat moved"/], ['typing again afterwards', /type once more/i]]],
    ['5. **Talk with your hands.**', '6. **The wrist bubble.**', [['ten short messages by hand', /ten short messages/i], ['how many were heard at the first try', /first try/i],
      ['the room never listens by itself', /never start to listen by itself/i], ['a hand behind the back ends the message', /behind your back/i]]],
    ['6. **The wrist bubble.**', '7. **Settings.**', [['a tap by the index finger of the other hand', /index finger of your other hand/i], ['the Settings window opens', /Settings window opens/i]]],
    ['7. **Settings.**', '8. **Scroll.**', [['B or Y', /B or Y/], ['the help card', /"Help"/], ['a voice is tried', /"Play"/], ['the voice in use', /"In use"/], ['the choice stays after a reload', /Reload the page/]]],
    ['8. **Scroll.**', '9. **Smoothness.**', [['the text rests on a whole row', /whole row/i]]],
    ['9. **Smoothness.**', '10. **After a pause.**', [['the frame meter switch', /`\?fps=1`/], ['the frame rate to hold', /72 or more/], ['the switch is taken out again', /take `\?fps=1` out/i]]],
    ['10. **After a pause.**', '11. **Passthrough.**', [['the headset off for half a minute', /headset off for half a minute/i], ['what the panel says when the microphone failed', /"Mic problem"/]]],
  ]) {
    const body = part(text, from, to);
    for (const [what, pattern] of checks) assert.match(body, pattern, `${from}: ${what}`);
  }
  const back = part(text, '## What to send back', '## Switches').split('\n');
  const fromHands = back.find((line) => line.startsWith('- From step 5:'));
  assert.ok(fromHands, 'what to send back from step 5');
  for (const [what, pattern] of [
    ['how many messages were heard at the first try', /first try/i],
    ['whether the room listened when it had not been asked', /had not asked/i],
  ]) assert.match(fromHands, pattern, what);
  const fromSmooth = back.find((line) => line.startsWith('- From step 9:'));
  assert.ok(fromSmooth, 'what to send back from step 9');
  assert.match(fromSmooth, /lowest frame rate/i, 'the lowest frame rate');
});

test('the headset check counts its steps as it numbers them', () => {
  const text = headsetCheck();
  const numbers = [...text.matchAll(/^(\d+)\. \*\*/gm)].map((match) => Number(match[1]));
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1), 'the steps are numbered in order');
  for (const match of text.matchAll(/\bsteps? (\d+)/gi)) assert.ok(numbers.includes(Number(match[1])), 'a step that is named exists: ' + match[0]);
});

// Nobody agreed to a download by reading "run npm install again": wherever a document asks for it, it says what
// comes with it and how to leave it out.
test('wherever a document asks for npm install in the bridge folder, it says what that fetches', () => {
  const readme = bridgeReadme();
  const size = part(readme, '\n## Voice\n', '\n## ').match(/about \d+ MB on Windows and \d+ MB on Linux/);
  assert.ok(size, 'the Voice part gives the size of the two speech packages');
  const updating = part(readme, '\n## Updating\n', '\n## ');
  assert.match(updating, /npm install/);
  assert.match(updating, /two speech packages/);
  assert.ok(updating.includes(size[0]), 'the Updating part gives their size: ' + size[0]);
  assert.ok(updating.includes('`npm install --omit=optional`'), 'and how to leave them out');
  const before = part(headsetCheck(), '## Before you start', '\n## ');
  assert.match(before, /npm install/);
  assert.match(before, /two speech packages/);
  assert.ok(before.includes(size[0]), 'the headset check gives their size: ' + size[0]);
});

test('the bridge README tells how to set voice up', () => {
  const text = bridgeReadme();
  assert.match(text, /^## Voice$/m);
  for (const word of ['npm install', 'npm run voice-setup', 'npm run voice-check', 'BRIDGE_CONFIG', 'huggingface.co', '"engine": "none"']) assert.ok(text.includes(word), word);
});

test('the bridge README lists the model files as the setup fetches them', () => {
  const text = bridgeReadme();
  const models = JSON.parse(read('..', 'bridge', 'speech', 'models.json'));
  assert.equal(models.length, 5);
  assert.match(text, /\bfive files\b/);
  for (const model of models) assert.ok(text.includes('`' + path.basename(model.file) + '`'), model.file);
  for (const repo of new Set(models.map((model) => model.url.split('/').slice(3, 5).join('/')))) assert.ok(text.includes(repo), 'where they come from: ' + repo);
  const megabytes = Math.round(models.reduce((sum, model) => sum + model.bytes, 0) / 1e6);
  assert.ok(text.includes(megabytes + ' MB'), `the size of the download: ${megabytes} MB`);
  assert.ok(headsetCheck().includes(megabytes + ' MB'), `the headset check gives the same size: ${megabytes} MB`);
});

test('the bridge README shows what a good voice check prints, in the check\'s own words', () => {
  const check = read('..', 'bridge', 'speech', 'check.js');
  const text = bridgeReadme();
  for (const line of ['Voice works on this computer', 'The voice check failed.']) {
    assert.ok(check.includes(line), 'the check prints: ' + line);
    assert.ok(text.includes(line), 'the README shows: ' + line);
  }
  const sentence = check.match(/SENTENCE = '([^']+)'/)[1];
  assert.ok(text.includes(sentence), 'the sentence the check speaks: ' + sentence);
});

test('the bridge README shows a line for every step of the voice check, and says how a failed check tells why', () => {
  const check = read('..', 'bridge', 'speech', 'check.js');
  const voice = part(bridgeReadme(), '\n## Voice\n', '\n## ');
  for (const line of ['Hz, the headset\'s rate:', 'Spoke a long text:', 'Heard the long text:',
    'Stopped a long text after its first piece: the engine let go', 'Spoke again after the stop:']) {
    assert.ok(check.includes(line), 'the check prints: ' + line);
    assert.ok(voice.includes(line), 'the README shows: ' + line);
  }
  assert.ok(check.includes("'Problem: '"), 'the check starts each thing that went wrong with "Problem: "');
  assert.match(voice, /"Problem:"/, 'the README says which lines tell why a check failed');
  assert.match(voice, /two thirds/i, 'and how much of the long text is enough');
  const rate = check.match(/HEADSET_RATE = (\d+)/)[1];
  assert.ok(voice.includes(`Heard at ${rate} Hz, the headset's rate:`), 'the rate in the sample is the check\'s: ' + rate);
});

test('the design tells every voice message that goes over the wire', () => {
  const text = design();
  assert.match(read('..', 'bridge', 'voice.js'), /see docs\/DESIGN\.md/, 'the bridge\'s voice module sends its reader there');
  for (const type of ['talk_start', 'talk_end', 'talk_cancel', 'voice_stop', 'heard', 'voice_start', 'voice_end', 'voices_list', 'voices', 'voice_set', 'voice_sample']) assert.ok(text.includes(`\`${type}\``), type);
  assert.match(text, /16-bit/, 'and how the sound itself is sent');
});

// The design is where decisions are written down. Free and local speech is Bobby's decision, and so is the way
// the two models are run: he said yes to it on 2026-12-08, together with the download that comes with it.
test('the design tells that the way speech is run is confirmed, and still shows what it said first', () => {
  const lines = design().split('\n');
  const engine = lines.find((line) => line.startsWith('- Speech engine:'));
  assert.ok(engine, 'the speech engine line is found');
  assert.match(engine, /free and local only[^.]*decided|decided[^.]*free and local only/i, 'free and local speech is decided');
  assert.doesNotMatch(engine, /not yet confirmed/i, 'how the models are run no longer waits for a yes');
  assert.match(engine, /confirmed on 2026-12-08/, 'it is confirmed, and the line says since when');
  assert.match(engine, /whisper\.cpp/, 'it names what the design said first, so that the change can be seen');
  assert.match(engine, /downloads nothing by itself/i, 'and the bridge still fetches nothing by itself');
  const tech = lines.find((line) => line.startsWith('- Bridge: Node'));
  assert.ok(tech, 'the bridge line under Tech is found');
  assert.doesNotMatch(tech, /not yet confirmed/i, 'the Tech part no longer waits either');
  assert.match(tech, /confirmed on 2026-12-08/, 'the Tech part says the same of the two packages');
  const stands = lines.find((line) => line.startsWith('**Where it stands'));
  assert.ok(stands, 'the paragraph on where it stands is found');
  assert.doesNotMatch(stands, /once its download is agreed/i, 'where it stands no longer waits for the download to be agreed');
  assert.match(stands, /agreed on 2026-12-08/, 'it says that the download is agreed, and since when');
});

test('the design tells what the room does while the microphone starts and when it ends by itself', () => {
  const text = design();
  assert.match(text, /"Mic starting"/, 'what the panel says while the microphone starts');
  assert.match(text, /"Mic ready"/, 'what it says when too little was heard because of that');
  assert.match(text, /ends by itself/, 'a microphone that ends by itself');
});

test('the design says how the speech engines are run and which button talks', () => {
  const text = design();
  for (const [what, pattern] of [
    ['Whisper base.en hears', /Whisper base\.en/],
    ['a Piper voice speaks', /Piper voice/],
    ['both run through sherpa-onnx', /sherpa-onnx/],
    ['with Piper\'s phonemizer beside it', /phonemizer/],
    ['A or X is the talk button', /A or X/],
    ['where 2B stands', /Where it stands[^\n]*2B[^\n]*hold/i],
  ]) assert.match(text, pattern, what);
});
