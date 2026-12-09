// How sharp the room is drawn in the headset. three.js starts every WebXR session with foveation at its maximum
// (the edges of the view drawn at a lower resolution) and at the browser's own render scale, 1.0: on a Quest 3 that is
// 1680 x 1760 pixels for each eye, below the display's 2064 x 2208, so the picture is enlarged on its way to the
// display. Meta warns that text shows foveation most, and the room is mostly text. So the room asks for no foveation
// and a render scale of 1.5. Both must be set before a session starts.
//
// Switches in the room's address (a URLSearchParams):
//   ?sharp=0      three.js's own defaults, the look of the first headset check, to compare
//   ?scale=1.3    another render scale, from 1 to 2, with no foveation: to tune it on the headset without a new build

export const SHARP = Object.freeze({ foveation: 0, scale: 1.5 });
export const PLAIN = Object.freeze({ foveation: 1, scale: 1 });
const LOWEST = 1, HIGHEST = 2;

/** The render scale that ?scale= asks for, or null when it is missing or not a plain number from 1 to 2. */
function scaleIn(query) {
  const asked = query.get('scale');
  const scale = asked !== null && /^\d+(\.\d+)?$/.test(asked) ? Number(asked) : NaN;
  return scale >= LOWEST && scale <= HIGHEST ? scale : null;
}

/** The drawing the address asks for. The answer is a fresh object. */
export function renderQuality(query) {
  if (query.get('sharp') === '0') return { ...PLAIN };
  const scale = scaleIn(query);
  return scale === null ? { ...SHARP } : { foveation: 0, scale };
}

/**
 * One line for the bridge's log at each session start: the drawing asked for, the switch that asked for it, and the
 * layer three.js got for the session (renderer.xr.getBaseLayer(): an XRProjectionLayer, or an XRWebGLLayer without
 * "layers"). Its size tells whether the browser gave the scale; a browser may give less than is asked.
 */
export function drawingReport(query, layer) {
  const asked = renderQuality(query);
  return 'Drawing: asked foveation ' + asked.foveation + ', scale ' + asked.scale + ' (' + switchText(query) + '). Got ' + layerText(layer) + '.';
}

function switchText(query) {
  if (query.get('sharp') === '0') return '?sharp=0';
  const asked = query.get('scale');
  if (asked === null) return 'no switch';
  return '?scale=' + asked.slice(0, 12) + (scaleIn(query) === null ? ' not taken: from 1 to 2 only' : '');
}

function layerText(layer) {
  if (!layer) return 'no layer';
  const foveation = typeof layer.fixedFoveation === 'number' ? 'foveation ' + layer.fixedFoveation : 'foveation not told';
  if ('textureWidth' in layer) return 'projection layer ' + layer.textureWidth + ' x ' + layer.textureHeight + ', ' + foveation;
  return 'WebGL layer ' + layer.framebufferWidth + ' x ' + layer.framebufferHeight + ', ' + foveation;
}

/** Hands the drawing to three.js's WebXR manager (world.renderer.xr). Call it before any session starts. */
export function applyRenderQuality(xr, quality) {
  xr.setFoveation(quality.foveation);
  xr.setFramebufferScaleFactor(quality.scale);
}
