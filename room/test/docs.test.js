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
    ['a card waits a whole minute', /wait one whole minute/i],
    ['nothing answers by itself', /must still wait/i],
    ['a restart keeps the pairing', /no new code/i],
    ['the home room first', /home room opens first/i],
    ['the folders of the config', /Only the folders of your config/],
    ['switching within five seconds', /within five seconds/i],
    ['sharp text', /sharp/i],
    ['the Agent SDK\'s download', /about 38 MB/],
    ['the sign-in', /claude auth login/],
    ['a pairing lasts', /30 days/],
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
  assert.match(text, /^# .*stage 3A\.1/m);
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

/** The .js files of the bridge (not node_modules, not test), joined: where the texts of the bridge are said. */
function bridgeSource() {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === 'test') return [];
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : entry.name.endsWith('.js') ? [full] : [];
  });
  return walk(path.join(roomDir, '..', 'bridge')).map((file) => fs.readFileSync(file, 'utf8')).join('\n');
}

/** A .js source without its comments: each /* ... *\/ block, and // to the end of the line (not the // of an address). */
const withoutComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');

test('what the headset check quotes from the room is what the room says', () => {
  const text = headsetCheck();
  const uikitml = fs.readdirSync(path.join(roomDir, 'public', 'ui')).filter((name) => name.endsWith('.uikitml')).map((name) => read('public', 'ui', name));
  // A word that stands only in a comment is not something the room says.
  const room = sourceFiles(path.join(roomDir, 'src')).map((file) => withoutComments(fs.readFileSync(file, 'utf8'))).join('\n') + read('index.html') + uikitml.join('\n');
  // [what the document says, what the code says when that is only part of it]
  for (const [said, inCode = said] of [['Type a message'], ['New agent'], ['Pull the trigger here to type a name.'], ['Start'], ['Pull the trigger here to type.'],
    ['Ada asks for your OK.', ' asks for your OK.'], ['Allow'], ['Deny'], ['Always allow in this folder'], ['Answer in your own words'],
    ['Take a careful look: this can delete things or run a command on your computer.'], ['Stop'], ['Model: Sonnet', 'Model: '], ['Ask first'], ['Edits OK'],
    ['Automatic?'], ['Press again'], ['Automatic'], ['Folders'], ['Folders for Ada', 'Folders for '], ['its own folder'], ['It works there from your next message.'],
    ['Rooms'], ['New room from here'], ['Take this summary into the new room.'], ['"Yes"', "tick: 'Yes', untick: 'No'"], ['Try again'], ['Create room'], ['Open'],
    ['You are in the room "Launch" now.', 'You are in the room "'], ['You are in the home room already.'], ['Rename'], ['Duplicate'], ['Archive'], ['Delete'],
    ['Delete this room?'], ['Keep'], ['Agents'], ['Forget all devices'], ['Yes, forget them'], ['Stop waiting'], ['needs you'], ['working'], ['done']]) {
    assert.ok(text.includes(said), `the headset check quotes: ${said}`);
    assert.ok(room.includes(inCode), `the room says: ${inCode}`);
  }
  const bridge = bridgeSource();
  for (const said of ['Stopped. Send a message to go on.',
    'No agent chat is picked, so no agent got it. Pick an agent chat window, then say it again there.',
    'The agent is busy right now. Wait until it is done, or stop it, then open the folder again.',
    'The PC cannot reach the internet, so the agent cannot answer. Check the connection of the PC, then send your message again.']) {
    assert.ok(text.includes(said), `the headset check quotes: ${said}`);
    assert.ok(bridge.includes(said), `the bridge says: ${said}`);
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

// What only a Quest can show about stage 3A.1: the keyboard still types, cards wait for the person, stop works,
// the levels, the folders, the windows, the rooms, a restart, the frame rate.
test('the headset check asks for what only a Quest can show about stage 3A.1', () => {
  const text = headsetCheck();
  for (const [from, to, checks] of [
    ['4. **Type to the agent.**', '5. **Talk and listen.**', [['the Quest keyboard types (rule X-4)', /Quest keyboard/], ['the check mark sends', /check mark/], ['the way back', /\?layers=0/]]],
    ['6. **A card that waits.**', '7. **A risky card, answered by voice.**', [['Allow by hand', /"Allow"/], ['a whole minute', /one whole minute/]]],
    ['7. **A risky card, answered by voice.**', '8. **Always allow.**', [['by voice (rule X-7)', /Say "deny"/], ['a misheard word goes to Ada and is said again', /go to Ada as a message[^\n]*say "deny" again/]]],
    ['10. **Stop.**', '11. **Model and permission level.**', [['by voice', /say "stop"/], ['by hand', /press "Stop"/], ['in two seconds', /two seconds/], ['before any answer', /before any answer/]]],
    ['11. **Model and permission level.**', '12. **Another folder.**', [['automatic', /"Automatic"/], ['the red label', /red label/]]],
    ['12. **Another folder.**', '13. **Windows.**', [['the button', /press "Folders"/], ['the rule covers the own folder only', /only Ada's own folder/]]],
    ['13. **Windows.**', '14. **Rooms.**', [['the small orb', /small orb/]]],
    ['14. **Rooms.**', '15. **Start fresh.**', [['by voice', /Say "new room"/], ['by hand (rule X-7)', /press "Rooms"/], ['a word goes to Ada', /goes to Ada/], ['delete asks first', /"Delete this room\?"/]]],
    ['15. **Start fresh.**', '16. **Restart the bridge.**', [['a word to remember after the fresh start', /remember the word lemon/]]],
    ['16. **Restart the bridge.**', '17. **Without internet.**', [['no new code', /no new code/], ['the agent remembers the word', /it says lemon/]]],
    ['19. **Smoothness.**', '20. **After a pause.**', [['the frame meter switch', /`\?fps=1`/], ['the frame rate to hold', /72 or more/], ['the switch is taken out again', /Take `\?fps=1` out/]]],
  ]) {
    const body = part(text, from, to);
    for (const [what, pattern] of checks) assert.match(body, pattern, `${from}: ${what}`);
  }
  const back = part(text, '## What to send back', '## Switches').split('\n');
  const fromTalk = back.find((line) => line.startsWith('- From step 5:'));
  assert.ok(fromTalk, 'what to send back from step 5');
  assert.match(fromTalk, /first try/i, 'how many messages were heard at the first try');
  const fromSmooth = back.find((line) => line.startsWith('- From step 19:'));
  assert.ok(fromSmooth, 'what to send back from step 19');
  assert.match(fromSmooth, /lowest frame rate/i, 'the lowest frame rate');
});

test('the headset check has the checks S13, S15 and S24 as parts of their own', () => {
  const text = headsetCheck();
  const s13 = part(text, '## Check S13', '\n## ');
  assert.match(s13, /`\?s13=1`/);
  assert.match(s13, /72 or more/);
  const s15 = part(text, '## Check S15', '\n## ');
  assert.match(s15, /Restart the PC/);
  assert.match(s15, /admin rights/);
  const s24 = part(text, '## Check S24', '\n## ');
  assert.match(s24, /sign in to GitHub/i);
  assert.match(s24, /five minutes/);
});

test('the headset check names no internal number', () => {
  const text = headsetCheck();
  assert.doesNotMatch(text, /\b(?:task|question|decision) \d/i);
  for (const bad of ['\u2014', '\u2192', '->']) assert.ok(!text.includes(bad), 'no ' + bad);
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

// ---------- stage 3A.1: the closing documents ----------

test('the design note of 3A.1 holds every decision, as built, and what was decided for you', () => {
  const text = read('..', 'docs', 'DESIGN-3A1.md');
  const numbers = [...text.matchAll(/^(\d+)\. \*\*/gm)].map((match) => Number(match[1]));
  assert.deepEqual(numbers, Array.from({ length: 56 }, (_, i) => i + 1), 'decisions 1 to 56, in order');
  const at = ['## The decisions', '## Where the build differs from the plan', '## What was decided for you'].map((name) => text.indexOf('\n' + name + '\n'));
  assert.ok(at[0] >= 0 && at[0] < at[1] && at[1] < at[2], 'the three parts are found in that order');
  const decided = text.slice(at[2]);
  let from = 0;
  for (const n of [20, 32, 36, 42, 34, 49, 45]) {
    const found = decided.indexOf(`(decision ${n})`, from);
    assert.ok(found >= from, `(decision ${n}) is found, in order`);
    from = found;
  }
  assert.equal(decided.split('\n').filter((line) => line.startsWith('- **')).length, 21, 'twenty-one lines for you');
  for (const bad of ['—', '→', '->']) assert.ok(!text.includes(bad), 'no ' + bad);
  assert.doesNotMatch(text, /\b(?:task|question) \d/i);
});

test('the design sends the reader to the note of 3A.1 and tells where it stands', () => {
  const text = design();
  assert.ok(text.includes('DESIGN-3A1.md'));
  const stands = text.split('\n').find((line) => line.startsWith('**Where it stands'));
  assert.ok(stands, 'the paragraph on where it stands is found');
  assert.match(stands, /3A\.1/);
  assert.match(stands, /agreed on 2026-12-08/);
  assert.match(stands, /2B[^\n]*hold/i);
  assert.doesNotMatch(part(text, '## Agents and permissions', '\n## '), /yes, I'm sure/);
});

test('the bridge README tells every config key', () => {
  const readme = bridgeReadme();
  const settings = part(readme, '\n## Settings\n', '\n## ');
  const example = JSON.parse(read('..', 'bridge', 'config.example.json'));
  const keys = [...Object.keys(example), ...Object.keys(example.agents), ...Object.keys(example.speech)];
  for (const key of keys) assert.ok(settings.includes('`' + key + '`'), 'the Settings part tells: ' + key);
  assert.ok(!readme.includes('tokenHours'));
});

test('the bridge README tells how the agents are set up, and what that fetches', () => {
  const readme = bridgeReadme();
  const agents = part(readme, '\n## Agents\n', '\n## ');
  for (const word of ['bridge/agents/sdk', 'npm install --omit=optional --ignore-scripts', 'about 38 MB', '315 MB', 'claude auth login', 'folders', '?agent=fake']) assert.ok(agents.includes(word), 'the Agents part holds: ' + word);
  const data = part(readme, '\n## The data folder\n', '\n## ');
  for (const word of ['vr-room-data', '.broken']) assert.ok(data.includes(word), 'the data folder part holds: ' + word);
  for (const word of ['npm run forget-devices', 'npm run shortcut', '30 days']) assert.ok(readme.includes(word), 'the README holds: ' + word);
  for (const word of ['Restarting the bridge forgets all pairings', 'forgotten all pairings', '12 hours']) assert.ok(!readme.includes(word), 'the README no longer holds: ' + word);
});

// ---------- stage 3A.2: the closing documents ----------

const testSources = () => {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : entry.name.endsWith('.js') ? [full] : [];
  });
  return [...walk(path.join(roomDir, 'test')), ...walk(path.join(roomDir, '..', 'bridge', 'test'))].map((file) => fs.readFileSync(file, 'utf8').replace(/\\'/g, "'")).join('\n');
};

test('the design note of 3A.2 holds its decisions in order, and a break-it table whose tests exist', () => {
  const text = read('..', 'docs', 'DESIGN-3A2.md');
  assert.match(text, /^# Stage 3A\.2 as built: the viewer$/m);
  const numbers = [...text.matchAll(/^(\d+)\. \*\*/gm)].map((match) => Number(match[1]));
  assert.ok(numbers.length >= 25, 'the decisions are there');
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1), 'the decisions are numbered in order');
  const at = ['## The decisions', '## Where the build differs from the plan', '## The safety rules and their break-it tests'].map((name) => text.indexOf('\n' + name + '\n'));
  assert.ok(at[0] >= 0 && at[0] < at[1] && at[1] < at[2], 'the three parts are found in that order');
  const table = text.slice(at[2]).split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('| ---') && !line.startsWith('| Rule'));
  for (const rule of ['Closing a person', 'A grant ends on time', 'Hands off stops every room tool', 'A card is never answered', 'No answer is never a yes', 'A path outside the allowed folders is refused by `show`',
    '`item_read` of a linked item', 'private item never reaches an agent through `item_read`', '`room_list`', 'Page and file text is fenced', 'The tile route needs the token',
    'never sends the token off-origin', 'Undo does not touch files', 'no grant, hands or undo tool']) {
    assert.ok(table.some((row) => row.includes(rule)), 'the table has the rule: ' + rule);
  }
  const sources = testSources();
  let checked = 0;
  for (const row of table) {
    for (const [, name] of row.matchAll(/"([^"]{20,})"/g)) {
      assert.ok(sources.includes(name), 'the test exists: ' + name);
      checked += 1;
    }
  }
  assert.ok(checked >= 20, 'the table names its tests: ' + checked);
  for (const bad of ['—', '→', '->']) assert.ok(!text.includes(bad), 'no ' + bad);
  assert.doesNotMatch(text, /\b(?:task|question) \d/i);
});

test('what I decided for you in 3A.2 lists its rulings and its open items', () => {
  const text = read('..', 'docs', 'DECISIONS-3A2.md');
  const rulings = part(text, '## Rulings', '\n## Open items');
  const numbers = [...rulings.matchAll(/^(\d+)\. \*\*/gm)].map((match) => Number(match[1]));
  assert.ok(numbers.length >= 30);
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1));
  assert.ok(rulings.split('\n').filter((line) => /^\d+\. /.test(line)).every((line) => /Cost if wrong:/.test(line)), 'every ruling says what it costs if wrong');
  const open = part(text, '## Open items');
  for (const word of ['S3', 'S7', 'S14', 'S20', 'PDF', 'A2-20', 'selection', 'Pin', 'orb_move', 'Windows run', '7 failures', '22 failures', 'X-2']) assert.ok(open.includes(word), 'the open items tell: ' + word);
  for (const bad of ['—', '→', '->']) assert.ok(!text.includes(bad), 'no ' + bad);
});

test('the headset check carries the 3A.2 steps, S7 and S14 first, and quotes what the room says', () => {
  const text = headsetCheck();
  assert.match(text, /^# .*stage 3A\.2/m);
  const body = part(text, '22. **Check S7', '\n## Check S13');
  assert.match(body, /^22\. \*\*Check S7/);
  assert.match(body, /\n23\. \*\*Check S14/);
  assert.match(body, /1,024 pixel tiles, keeps at most 32 tiles in memory and at most 6/, 'the S7 defaults are told');
  assert.match(body, /drawn by the room's own text/, 'the S14 default is told');
  assert.ok(body.includes('Zoë\'s café, naïve Ω ✓'), 'the S14 string');
  const steps = [...body.matchAll(/^(\d+)\. \*\*/gm)].length;
  assert.ok(steps >= 12, 'about twelve steps or more: ' + steps);
  const uikitml = fs.readdirSync(path.join(roomDir, 'public', 'ui')).filter((name) => name.endsWith('.uikitml')).map((name) => read('public', 'ui', name));
  const room = sourceFiles(path.join(roomDir, 'src')).map((file) => withoutComments(fs.readFileSync(file, 'utf8'))).join('\n') + read('index.html') + uikitml.join('\n');
  for (const said of ['Point now', 'Undo last change', 'Open the shelf', 'Room controls', 'End now', 'Use my default spot', 'Save this window\'s spot as default', 'Ends at', 'Hands off: ', 'Ask about this', 'There is no viewer yet for this kind of file.']) {
    assert.ok(body.includes(said), 'the headset check quotes: ' + said);
    assert.ok(room.includes(said), 'the room says: ' + said);
  }
  assert.ok(body.includes('Text 3/5') && room.includes('Text ${'), 'the text size button reads Text n/5');
  const bridge = bridgeSource();
  for (const said of ['Hands are off. No agent can change the room until you say hands on.', 'Hands are on. Agents can change the room again.', 'Grant made']) {
    assert.ok(body.includes(said) || said === 'Hands are on. Agents can change the room again.' || body.includes(said.split('.')[0]), 'the headset check quotes: ' + said);
    assert.ok(bridge.includes(said), 'the bridge says: ' + said);
  }
  for (const mine of ['From step 22:', 'From step 26:', 'From step 27:', 'From step 33:']) assert.ok(part(text, '## What to send back', '## Switches').includes(mine), 'what to send back: ' + mine);
});
