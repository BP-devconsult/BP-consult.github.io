import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAIN, SHARP, applyRenderQuality, drawingReport, renderQuality } from '../src/render-quality.js';

const quality = (search) => renderQuality(new URLSearchParams(search));

test('the room draws sharp by default: no foveation, render scale 1.5', () => {
  assert.deepEqual(SHARP, { foveation: 0, scale: 1.5 });
  assert.deepEqual(quality(''), SHARP);
  assert.deepEqual(quality('?layers=0'), SHARP, 'other switches leave it alone');
});

test('?sharp=0 gives three.js\'s own defaults, the look of the first headset check', () => {
  assert.deepEqual(PLAIN, { foveation: 1, scale: 1 });
  assert.deepEqual(quality('?sharp=0'), PLAIN);
  assert.deepEqual(quality('?sharp=1'), SHARP, 'only 0 switches it off');
});

test('?scale= tunes the render scale from 1 to 2, with no foveation', () => {
  assert.deepEqual(quality('?scale=1.3'), { foveation: 0, scale: 1.3 });
  assert.deepEqual(quality('?scale=1'), { foveation: 0, scale: 1 });
  assert.deepEqual(quality('?scale=2'), { foveation: 0, scale: 2 });
  for (const bad of ['0.9', '2.1', 'big', '', '1,3', 'Infinity', 'NaN']) {
    assert.deepEqual(quality('?scale=' + encodeURIComponent(bad)), SHARP, `scale=${bad} is ignored`);
  }
});

test('?sharp=0 wins over ?scale=', () => {
  assert.deepEqual(quality('?sharp=0&scale=1.8'), PLAIN);
});

test('applyRenderQuality sets the foveation, then the scale, on the renderer\'s xr', () => {
  const calls = [];
  const xr = { setFoveation: (v) => calls.push(['foveation', v]), setFramebufferScaleFactor: (v) => calls.push(['scale', v]) };
  applyRenderQuality(xr, SHARP);
  assert.deepEqual(calls, [['foveation', 0], ['scale', 1.5]]);
});

test('the answers cannot be changed by whoever holds them', () => {
  const got = quality('');
  got.scale = 3;
  assert.deepEqual(quality(''), { foveation: 0, scale: 1.5 });
});

// One line in the bridge's log at each session start, so the re-check can tell a sharper room from a scale the
// browser did not give: what was asked, which switch asked it, and the layer three.js got for the session.
const report = (search, layer) => drawingReport(new URLSearchParams(search), layer);
const PROJECTION = { textureWidth: 5040, textureHeight: 2640, fixedFoveation: 0 }; // an XRProjectionLayer ("layers")
const WEBGL = { framebufferWidth: 3360, framebufferHeight: 1760, fixedFoveation: 1 }; // an XRWebGLLayer (?layers=0)

test('the drawing report tells what was asked, from which switch, and what the browser gave', () => {
  assert.equal(report('', PROJECTION), 'Drawing: asked foveation 0, scale 1.5 (no switch). Got projection layer 5040 x 2640, foveation 0.');
  assert.equal(report('?sharp=0', WEBGL), 'Drawing: asked foveation 1, scale 1 (?sharp=0). Got WebGL layer 3360 x 1760, foveation 1.');
  assert.equal(report('?scale=1.3&layers=0', WEBGL), 'Drawing: asked foveation 0, scale 1.3 (?scale=1.3). Got WebGL layer 3360 x 1760, foveation 1.');
});

test('a ?scale= that is not taken is named in the report, cut short', () => {
  assert.equal(report('?scale=1,3', PROJECTION), 'Drawing: asked foveation 0, scale 1.5 (?scale=1,3 not taken: from 1 to 2 only). Got projection layer 5040 x 2640, foveation 0.');
  assert.match(report('?scale=' + '9'.repeat(200), PROJECTION), /\(\?scale=9{12} not taken: from 1 to 2 only\)/);
});

test('a layer that does not tell its foveation, or no layer at all, is said as such', () => {
  assert.equal(report('', { framebufferWidth: 1280, framebufferHeight: 800 }), 'Drawing: asked foveation 0, scale 1.5 (no switch). Got WebGL layer 1280 x 800, foveation not told.');
  assert.match(report('', { ...PROJECTION, fixedFoveation: null }), /Got projection layer 5040 x 2640, foveation not told\.$/);
  assert.match(report('', null), /Got no layer\.$/);
});
