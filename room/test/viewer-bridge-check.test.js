// A bridge that does not name the 'viewer' feature is older than the room: the person is told once to restart it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createViewerCheck, VIEWER_RESTART } from '../src/viewer/bridge-check.js';
import { RESTART_BRIDGE } from '../src/voice/voice-choice.js';

test('a bridge without the viewer feature is told once, with the same words as the voice notice', () => {
  const check = createViewerCheck();
  assert.equal(VIEWER_RESTART, RESTART_BRIDGE);
  assert.equal(check.supported, null);
  assert.equal(check.ready(['voices']), true);
  assert.equal(check.supported, false);
  assert.equal(check.ready(['voices']), false, 'the second time says nothing');
});

test('a bridge with the viewer feature says nothing, and a bad features value counts as older', () => {
  const check = createViewerCheck();
  assert.equal(check.ready(['voices', 'viewer']), false);
  assert.equal(check.supported, true);
  const other = createViewerCheck();
  assert.equal(other.ready(undefined), true);
  assert.equal(other.supported, false);
  assert.equal(createViewerCheck().ready('viewer'), true);
});
