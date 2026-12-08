import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPACES, spaceNames, nextSpace, hexToRgba, domeFor } from '../src/spaces.js';

test('the five spaces are listed in the phase 1 order', () => {
  assert.deepEqual(spaceNames, ['dusk', 'dawn', 'ocean', 'white', 'night']);
  assert.deepEqual(Object.keys(SPACES), spaceNames);
});

test('nextSpace steps through the list and wraps', () => {
  assert.equal(nextSpace('dusk'), 'dawn');
  assert.equal(nextSpace('night'), 'dusk');
});

test('nextSpace of an unknown name is dusk', () => {
  assert.equal(nextSpace('nope'), 'dusk');
  assert.equal(nextSpace(undefined), 'dusk');
});

test('hexToRgba turns a hex colour into four numbers with four decimals', () => {
  assert.deepEqual(hexToRgba('#ffffff'), [1, 1, 1, 1]);
  assert.deepEqual(hexToRgba('#000000'), [0, 0, 0, 1]);
  assert.deepEqual(hexToRgba('#1b1f4b'), [0.1059, 0.1216, 0.2941, 1]);
});

test('domeFor gives the dome and floor colours of a space', () => {
  const ocean = domeFor('ocean');
  assert.deepEqual(ocean.sky, hexToRgba('#04203a'));
  assert.deepEqual(ocean.equator, hexToRgba('#0f6e8c'));
  assert.deepEqual(ocean.ground, hexToRgba('#5fd3c6'));
  assert.deepEqual(ocean.floor, hexToRgba('#0b3046'));
});

test('domeFor of an unknown name is null', () => {
  assert.equal(domeFor('x'), null);
  assert.equal(domeFor('toString'), null);
});

test('each space has the name phase 1 gave it in the picker on the page', () => {
  assert.deepEqual(spaceNames.map((name) => SPACES[name].label), ['Dusk gradient', 'Dawn gradient', 'Ocean gradient', 'White', 'Night']);
});
