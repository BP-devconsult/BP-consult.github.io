// What is spoken of an answer: only plain sentences, as they are written, to the end of the answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanLine, createSpoken, spokenSentences } from '../agents/spoken.js';

const LONG = Array.from({ length: 20 }, (_, i) => `Sentence ${i + 1} of the long answer tells you a little more about the room.`).join(' ');

test('sample 1: plain sentences are spoken as they are', () => {
  assert.deepEqual(spokenSentences('Hello. I found three files in the folder! Shall I open them?'),
    ['Hello.', 'I found three files in the folder!', 'Shall I open them?']);
});

test('sample 2: a code block is left out, and the line before it ends as a sentence', () => {
  assert.deepEqual(spokenSentences('Here is the change:\n\n```js\nconst size = 2;\nconsole.log(size);\n```\n\nI saved it, and you can try it now.'),
    ['Here is the change.', 'I saved it, and you can try it now.']);
});

test('sample 3: a long path becomes its last part', () => {
  assert.deepEqual(spokenSentences('I saved it in C:\\Users\\you\\projects\\room\\src\\main.js and you can try it now.'),
    ['I saved it in main.js and you can try it now.']);
  assert.deepEqual(spokenSentences('Look in /home/you/projects/room/notes.txt. It is short.'),
    ['Look in notes.txt.', 'It is short.']);
  assert.deepEqual(spokenSentences('Open src/main.js first.'), ['Open src/main.js first.']);
});

test('sample 4: headings, lists and bold marks are not read out', () => {
  assert.deepEqual(spokenSentences('## Summary\n\n- First, the room opens.\n- Then it saves\n1. **Bold** step\n* A _plain_ point'),
    ['Summary.', 'First, the room opens.', 'Then it saves.', 'Bold step.', 'A _plain_ point.']);
});

test('sample 5: a table is left out', () => {
  assert.deepEqual(spokenSentences('Here are the results:\n\n| File | Size |\n| --- | --- |\n| a.js | 2 kB |\n\nThat is all.'),
    ['Here are the results.', 'That is all.']);
});

test('sample 6: a command in code marks is said, and a link keeps only its words', () => {
  assert.deepEqual(spokenSentences('Run `npm test` in the [bridge folder](https://example.com/x). Then wait.'),
    ['Run npm test in the bridge folder.', 'Then wait.']);
});

test('a name in code marks is said, so that no sentence has a hole in it', () => {
  const said = (text) => spokenSentences(text).join(' ');
  assert.equal(said('The folder is `agent-test-1`, and it is currently empty.'), 'The folder is agent test 1, and it is currently empty.');
  assert.equal(said('It is the working directory for a test project under `vr-ai-interface`, and it has no Git repository yet.'),
    'It is the working directory for a test project under vr ai interface, and it has no Git repository yet.');
  assert.equal(said('It is in `C:\\Users\\you\\Documents\\vr-ai-interface\\agent-test-1`.'), 'It is in agent test 1.');
  assert.equal(said('It is in `C:\\Users\\you\\My Documents\\new room\\`.'), 'It is in new room.');
  assert.equal(said('It is under `Documents\\vr-ai-interface`.'), 'It is under vr ai interface.');
  assert.equal(said('It is **`agent-test-1`**. Open `src/main.js`.'), 'It is agent test 1. Open main.js.');
  assert.equal(said('Call `saveRoom()` with `max_size`.'), 'Call saveRoom with max size.');
  assert.equal(said('Run `npm run build --silent` now.'), 'Run npm run build silent now.');
  assert.equal(said('I changed `if (a > b) { return a; }` there.'), 'I changed some code there.');
  assert.equal(said('It is at `https://example.com/a-b`.'), 'It is at the link.');
  assert.equal(said('Nothing in `` or `->` here.'), 'Nothing in or here.');
});

test('sample 7: a bare address is spoken as "the link"', () => {
  assert.deepEqual(spokenSentences('See https://example.com/docs/page for more. Or www.example.com, if you like.'),
    ['See the link for more.', 'Or the link, if you like.']);
});

test('sample 8: a quote loses its mark', () => {
  assert.deepEqual(spokenSentences('> A quote here.\nAnd my answer!'), ['A quote here.', 'And my answer!']);
});

test('sample 9: an answer that is only code says nothing, also when the block is never closed', () => {
  assert.deepEqual(spokenSentences('```\nls -la\n```'), []);
  assert.deepEqual(spokenSentences('Look:\n```python\nprint(1)\nprint(2)'), ['Look.']);
  assert.deepEqual(spokenSentences(''), []);
  assert.deepEqual(spokenSentences('---\n42.\n'), []);
});

test('sample 10: a long answer is spoken to its end', () => {
  const got = spokenSentences(LONG);
  assert.equal(got.length, 20);
  assert.equal(got[0], 'Sentence 1 of the long answer tells you a little more about the room.');
  assert.equal(got[9], 'Sentence 10 of the long answer tells you a little more about the room.');
  assert.equal(got.join(' '), LONG);
  const many = Array.from({ length: 1000 }, (_, i) => `This is sentence ${i + 1}.`);
  assert.deepEqual(spokenSentences(many.join(' ')), many);
});

test('sentences come out as soon as they are written', () => {
  const s = createSpoken();
  assert.deepEqual(s.push('Hello the'), []);
  assert.deepEqual(s.push('re. How are'), ['Hello there.']);
  assert.deepEqual(s.push(' you?'), []);
  assert.deepEqual(s.push(' Fine'), ['How are you?']);
  assert.deepEqual(s.end(), ['Fine.']);
  assert.deepEqual(s.push('More words. And more. '), []);
  assert.deepEqual(s.end(), []);
});

test('pushed letter by letter, every sample says the same as all at once', () => {
  const samples = [
    'Hello. I found three files in the folder! Shall I open them?',
    'Here is the change:\n\n```js\nconst size = 2;\n```\n\nI saved it in C:\\Users\\you\\projects\\room\\src\\main.js and you can try it now.',
    '## Summary\n\n- First, the room opens.\n- Then it saves\n1. **Bold** step',
    'Here are the results:\n\n| File | Size |\n| --- | --- |\n\nThat is all.',
    'Run `npm test` in the [bridge folder](https://example.com/x). Then wait.',
    LONG,
  ];
  for (const text of samples) {
    const s = createSpoken();
    const got = [];
    for (const letter of text) got.push(...s.push(letter));
    got.push(...s.end());
    assert.deepEqual(got, spokenSentences(text), text.slice(0, 30));
  }
});

// A small seeded generator, so that a failure can be repeated.
const seeded = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const randomCuts = (text, random) => {
  const pieces = [];
  for (let i = 0; i < text.length;) {
    const n = 1 + Math.floor(random() * 12);
    pieces.push(text.slice(i, i + n));
    i += n;
  }
  return pieces;
};
const speakInPieces = (pieces) => {
  const s = createSpoken();
  const got = [];
  for (const piece of pieces) got.push(...s.push(piece));
  got.push(...s.end());
  return got;
};

test('a link whose text holds a sentence end is spoken the same however it is cut', () => {
  const text = 'See [Hello. there](https://x.com/a) now. Then go.';
  const want = ['See Hello. there now.', 'Then go.'];
  assert.deepEqual(spokenSentences(text), want);
  for (let seed = 1; seed <= 200; seed++) {
    const pieces = randomCuts(text, seeded(seed));
    assert.deepEqual(speakInPieces(pieces), want, `seed ${seed}, cut ${JSON.stringify(pieces)}`);
  }
});

test('every sample is spoken the same in random pieces', () => {
  const samples = [
    'Hello. I found three files in the folder! Shall I open them?',
    'Here is the change:\n\n```js\nconst size = 2;\n```\n\nI saved it in C:\\Users\\you\\projects\\room\\src\\main.js and you can try it now.',
    '## Summary\n\n- First, the room opens.\n- Then it saves\n1. **Bold** step',
    'Here are the results:\n\n| File | Size |\n| --- | --- |\n\nThat is all.',
    'Run `npm test` in the [bridge folder](https://example.com/x). Then wait.',
    'See [Hello. there](https://x.com/a) now. Then go.',
    'The folder is `agent-test-1`. It is under `C:\\Users\\you\\vr-ai-interface`, and `a. b` is in it.',
    LONG,
  ];
  for (const text of samples) {
    const want = spokenSentences(text);
    for (let seed = 1; seed <= 50; seed++) {
      const pieces = randomCuts(text, seeded(seed));
      assert.deepEqual(speakInPieces(pieces), want, `seed ${seed}, cut ${JSON.stringify(pieces)}`);
    }
  }
});

test('a bracket that never closes does not hold the speech back', () => {
  const text = 'He wrote [1. Then nothing else came for a long while. ' + 'More words. '.repeat(30);
  const s = createSpoken();
  const early = s.push(text);
  const all = [...early, ...s.end()];
  assert.ok(all.length > 3);
  assert.ok(all.every((sentence) => sentence.split(' ').length <= 150));
  assert.ok(early.length >= 1, 'something is spoken before the answer ends');
  assert.ok(early.some((sentence) => sentence.includes('More words')), 'text past the first 200 characters is not held back');
});

test('a code fence split across pieces is still left out', () => {
  const s = createSpoken();
  const got = [...s.push('Here:\n``'), ...s.push('`js\nlet a = 1. b = 2. c\n``'), ...s.push('`\nDone.'), ...s.end()];
  assert.deepEqual(got, ['Here.', 'Done.']);
});

test('after the end nothing more is spoken', () => {
  const s = createSpoken();
  assert.deepEqual(s.push('One two. Three four. '), ['One two.', 'Three four.']);
  assert.deepEqual(s.end(), []);
  assert.deepEqual(s.push('Five. Six. '), []);
  assert.deepEqual(s.end(), []);
});

test('cleanLine on its own', () => {
  assert.equal(cleanLine('# Title', true), 'Title');
  assert.equal(cleanLine('# Title', false), '# Title');
  assert.equal(cleanLine('  - item `x` here  ', true), 'item x here');
  assert.equal(cleanLine('~~old~~ **new** words', true), 'old new words');
});
