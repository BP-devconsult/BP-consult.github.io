// Claude room, phase 1: the space, passthrough, one text panel, an agent orb and a mic test.
// No bridge yet: the page runs in demo mode. Nothing secret belongs in this file.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';

const $ = (id) => document.getElementById(id);
const statusEl = $('status');
const setStatus = (t) => { statusEl.textContent = t; };

// ---------- renderer, scene, camera ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 500);
camera.position.set(0, 1.6, 0.01);
// The rig carries you around: thumbstick movement moves the rig, and the headset and controllers ride on it.
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);

const controls = new OrbitControls(camera, renderer.domElement); // desktop preview only
controls.target.set(0, 1.5, -1.5);
controls.update();

scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.2));

// ---------- the space: gradient sky sphere ----------
const SPACES = {
  dusk:  { top: '#1b1f4b', mid: '#7a4b8f', bottom: '#f0a27a', floor: '#2a2350' },
  dawn:  { top: '#8fb8ff', mid: '#ffd9c2', bottom: '#fff4e6', floor: '#d9c9c0' },
  ocean: { top: '#04203a', mid: '#0f6e8c', bottom: '#5fd3c6', floor: '#0b3046' },
  white: { top: '#ffffff', mid: '#f2f2f5', bottom: '#e6e6ec', floor: '#d8d8e0' },
  night: { top: '#000004', mid: '#0a0a1a', bottom: '#151530', floor: '#0c0c1c' },
};

const skyUniforms = {
  top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, bottom: { value: new THREE.Color() },
};
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(200, 48, 24),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: skyUniforms,
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vDir;
      void main(){ float h = vDir.y;
        vec3 c = h > 0.0 ? mix(mid, top, smoothstep(0.0, 0.7, h)) : mix(mid, bottom, smoothstep(0.0, -0.6, h));
        gl_FragColor = vec4(c, 1.0); }`,
  })
);
sky.renderOrder = -1;
scene.add(sky);

// Floor: a soft disc that fades out at the edge, so the space still feels infinite.
const floorMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  uniforms: { color: { value: new THREE.Color() } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `uniform vec3 color; varying vec2 vUv;
    void main(){ vec2 p = vUv - 0.5; float d = length(p) * 2.0;
      float grid = 0.0; vec2 g = abs(fract(p * 40.0) - 0.5); grid = 1.0 - smoothstep(0.0, 0.03, min(g.x, g.y));
      float a = (1.0 - smoothstep(0.2, 1.0, d)) * (0.55 + 0.25 * grid);
      gl_FragColor = vec4(color + grid * 0.08, a); }`,
});
const floor = new THREE.Mesh(new THREE.CircleGeometry(20, 64), floorMat);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

let currentSpace = 'dusk';
function setEnvironment(name) {
  const s = SPACES[name];
  if (!s) return false;
  currentSpace = name;
  skyUniforms.top.value.set(s.top); skyUniforms.mid.value.set(s.mid); skyUniforms.bottom.value.set(s.bottom);
  floorMat.uniforms.color.value.set(s.floor);
  $('space').value = name;
  return true;
}
setEnvironment('dusk');

let floorOn = true;
function setFloor(on) { floorOn = on; floor.visible = on; $('floor').textContent = `Floor: ${on ? 'on' : 'off'}`; }

// ---------- agent orb ----------
const orb = new THREE.Group();
orb.position.set(0.55, 1.45, -1.3);
const orbColor = new THREE.Color('#d97757');
const core = new THREE.Mesh(
  new THREE.IcosahedronGeometry(0.07, 3),
  new THREE.MeshStandardMaterial({ color: orbColor, emissive: orbColor, emissiveIntensity: 1.2, roughness: 0.3 })
);
orb.add(core);
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)'); grd.addColorStop(0.3, 'rgba(255,255,255,0.35)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
})();
const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: orbColor, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
glow.scale.setScalar(0.45);
orb.add(glow);
scene.add(orb);

// ---------- text panel (canvas texture) ----------
function makePanel(w = 1.0, h = 0.62, px = 1024) {
  const canvas = document.createElement('canvas');
  canvas.width = px; canvas.height = Math.round(px * h / w);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  mesh.userData = { canvas, tex, grabbable: true };
  return mesh;
}

function wrap(g, text, maxW) {
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const t = line ? line + ' ' + word : word;
      if (g.measureText(t).width > maxW && line) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}

function drawPanel(panel, title, body) {
  const { canvas, tex } = panel.userData;
  const g = canvas.getContext('2d'); const W = canvas.width, H = canvas.height, r = 36;
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(16,18,36,0.88)';
  g.beginPath(); g.roundRect(0, 0, W, H, r); g.fill();
  g.strokeStyle = 'rgba(217,119,87,0.8)'; g.lineWidth = 4; g.stroke();
  g.fillStyle = '#ffffff'; g.font = '600 46px system-ui, sans-serif';
  g.fillText(title, 48, 84);
  g.fillStyle = '#d6d8ea'; g.font = '34px system-ui, sans-serif';
  let y = 150;
  for (const line of wrap(g, body, W - 96)) { if (y > H - 30) break; g.fillText(line, 48, y); y += 46; }
  tex.needsUpdate = true;
}

const panel = makePanel();
panel.position.set(0, 1.5, -1.5);
scene.add(panel);
const WELCOME = 'Phase 1 test room.\n\n' +
  'Left stick: move. Right stick: turn. Point and hold grip: grab this panel or the orb. ' +
  'A or X: mic test (the orb pulses with your voice). B or Y: next space. ' +
  'To type: point at the message box below and pull the trigger (or click a thumbstick). The check mark on the keyboard sends.';
let onPanel = ['', ''];
function showText(title, body) { onPanel = [title, body]; drawPanel(panel, title, body); }
showText('Claude room', WELCOME);

// ---------- mic test ----------
let analyser = null, micStream = null, levelBuf = null, audioCtx = null;
// Browsers only start audio after a tap or click, so the Enter VR and Test mic buttons create it.
function ensureAudio() {
  if (!audioCtx) audioCtx = new AudioContext();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
async function toggleMic() {
  if (micStream) {
    micStream.getTracks().forEach((t) => t.stop()); micStream = null; analyser = null;
    $('mic').textContent = 'Test mic'; setStatus('Mic off');
    if (renderer.xr.isPresenting) showText('Mic off', 'Press A or X to test it again.');
    return;
  }
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const ctx = ensureAudio();
    const src = ctx.createMediaStreamSource(micStream);
    analyser = ctx.createAnalyser(); analyser.fftSize = 512; levelBuf = new Uint8Array(analyser.fftSize);
    src.connect(analyser);
    $('mic').textContent = 'Stop mic'; setStatus('Mic on: talk and watch the orb');
    if (renderer.xr.isPresenting) showText('Mic on', 'Talk and watch the orb pulse. Press A or X again to stop.');
  } catch (e) {
    micStream = null; setStatus('Mic failed: ' + e.message);
    showText('Mic problem', 'The browser did not give microphone access: ' + e.message);
  }
}
function micLevel() {
  if (!analyser) return 0;
  analyser.getByteTimeDomainData(levelBuf);
  let sum = 0; for (const v of levelBuf) { const d = (v - 128) / 128; sum += d * d; }
  return Math.min(1, Math.sqrt(sum / levelBuf.length) * 6);
}

// ---------- XR sessions ----------
let mode = null; // 'vr' | 'ar' | null
let entering = false, enteredAt = -1e9;
async function enter(kind) {
  // A second press right behind the first must not undo it. On the Quest the tapped Enter button sometimes gets a
  // stray Enter key a moment later, which counts as one more click (seen with web/kbtest3.html).
  if (entering || performance.now() - enteredAt < 2500) return;
  if (renderer.xr.isPresenting) { renderer.xr.getSession().end(); return; }
  ensureAudio();
  const type = kind === 'ar' ? 'immersive-ar' : 'immersive-vr';
  entering = true;
  try {
    const session = await navigator.xr.requestSession(type, { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
    mode = kind; enteredAt = performance.now();
    sky.visible = kind !== 'ar';
    renderer.setClearAlpha(kind === 'ar' ? 0 : 1);
    session.addEventListener('end', () => {
      mode = null; enteredAt = -1e9; sky.visible = true; renderer.setClearAlpha(1); setStatus('Left the room');
      if (sysField) sysField.hidden = true;
      toKb({ cmd: 'vr', on: false });
    });
    await renderer.xr.setSession(session);
    setStatus(kind === 'ar' ? 'Passthrough' : 'VR');
    // Both text boxes are plain visible boxes for as long as the session runs, and the focus starts on the page
    // itself, not on the button that was tapped: that is how it was in the headset test that got text through.
    ensureSysField().hidden = false;
    toKb({ cmd: 'vr', on: true });
    dropFocus();
    const ua = navigator.userAgent;
    keyboardReport('Session started (' + type + '). Browser ' + (ua.match(/OculusBrowser\/[\d.]+/) || ua.match(/Chrome\/[\d.]+/) || ['unknown'])[0] +
      '. Keyboard frame ' + (kb.ready ? 'ready (version ' + kb.v + '), clicked ' + kb.clicked + ', ' + procText() : 'not loaded') + '. Page ' + pageState());
    after(2000, () => { if (renderer.xr.getSession() === session) probeFrame('Two seconds into ' + type); });
  } catch (e) {
    setStatus(`Could not start ${type}: ${e.message}`);
    keyboardReport('Could not start ' + type + ': ' + e.name + '. Keyboard frame ' + (kb.ready ? 'ready, clicked ' + kb.clicked : 'not loaded'));
    // If the click on the frame's button did not count as a click on this page, offer this page's own buttons.
    if (kb.ready && e.name === 'SecurityError') showOwnEnterButtons(true);
  } finally { entering = false; }
}
async function checkXR() {
  if (!navigator.xr) { setStatus('WebXR not available here (desktop preview)'); return; }
  const [vr, ar] = await Promise.all([
    navigator.xr.isSessionSupported('immersive-vr').catch(() => false),
    navigator.xr.isSessionSupported('immersive-ar').catch(() => false),
  ]);
  $('enterVR').disabled = !vr; $('enterAR').disabled = !ar;
  xrSupport.vr = vr; xrSupport.ar = ar;
  if (kb.ready) toKb({ cmd: 'buttons', vr, ar });
  setStatus(vr || ar ? 'Ready' : 'No headset found (desktop preview)');
}

// ---------- message bar ----------
// A 'Type a message' box under the panel. Point at it and pull the trigger to open the Quest keyboard,
// like tapping a text field. It moves with the panel when you grab the panel.
const bar = makePanel(1.0, 0.11, 1024);
bar.position.set(0, -0.385, 0.002);
panel.add(bar);
function drawBar(text, active) {
  const { canvas, tex } = bar.userData; const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = active ? 'rgba(40,44,80,0.95)' : 'rgba(16,18,36,0.88)';
  g.beginPath(); g.roundRect(0, 0, canvas.width, canvas.height, 24); g.fill();
  g.strokeStyle = active ? '#d97757' : 'rgba(217,119,87,0.5)'; g.lineWidth = 4; g.stroke();
  g.fillStyle = text ? '#ffffff' : '#8a8fb0'; g.font = '40px system-ui, sans-serif'; g.textBaseline = 'middle';
  const shown = text ? (text.length > 44 ? '\u2026' + text.slice(-43) : text) + (active ? '|' : '') : 'Type a message\u2026';
  g.fillText(shown, 32, canvas.height / 2 + 2);
  g.textBaseline = 'alphabetic'; tex.needsUpdate = true;
}
drawBar('', false);

// ---------- the Quest's own keyboard ----------
// Focusing a text box during a VR session brings up the Quest keyboard (Quest Browser 26.1+), and the session
// reports 'visible-blurred' while it is open. The keyboard's check mark only closes it, so closing it with text sends.
//
// Two things about Quest Browser 158 shape how this works. Both were measured on a Quest 3 (web/kbtest3.html):
//  1. While a VR session runs, the browser does not count the page as focused, and Chromium throws away keyboard
//     text for a page that is not focused: only empty key presses arrive. A frame that runs in a process of its
//     own is exempt from that check.
//  2. Only a text box in the page itself brings the keyboard up. A box in a frame does not, whichever of the two
//     runs the VR session.
// So the keyboard is opened with a box in this page, inside the trigger pull, and once it is up the typing is handed
// to a box in kb.html. That is a frame loaded from GitHub Pages: another site, so it gets a process of its own. The
// Enter buttons live in that frame too, so it has seen a tap before it is asked to take the focus.
// Without the frame (no internet, or this page itself on GitHub Pages) the keyboard still opens, but a browser with
// fault 1 loses its text. A browser that keeps the page focused gets the text in this page's box, with no handover.
const KB_VERSION = 2; // kb.html says which version it is. The address carries it too, so an older saved copy is not used.
const KB_PAGES = 'https://bp-devconsult.github.io/BP-consult.github.io/web/kb.html?v=' + KB_VERSION;
const isLocalTest = ['localhost', '127.0.0.1'].includes(location.hostname); // only a local test may point elsewhere
const kbUrl = new URL((isLocalTest && new URLSearchParams(location.search).get('kb')) || KB_PAGES);
const kb = { el: null, ready: false, v: 0, clicked: false, separate: null, gap: null, tries: 0 };
const xrSupport = { vr: false, ar: false };
const toKb = (m) => { try { kb.el.contentWindow.postMessage(Object.assign({ k: 'roomkb' }, m), kbUrl.origin); } catch {} };
const showOwnEnterButtons = (on) => { $('enterVR').hidden = $('enterAR').hidden = !on; };
function setupKeyboardFrame() {
  if (location.origin === kbUrl.origin || location.protocol === 'file:') return; // same site: it would share this page's process
  const f = document.createElement('iframe');
  f.id = 'kbframe'; f.title = 'Enter VR and Enter passthrough'; f.allow = 'focus-without-user-activation';
  f.src = kbUrl.href;
  $('ui').prepend(f);
  kb.el = f;
  // The frame brings its own Enter buttons. This page's buttons come back if the frame never loads.
  showOwnEnterButtons(false);
  setTimeout(() => { if (!kb.ready) showOwnEnterButtons(true); }, 4000);
}

// Waits that keep their pace in VR. A browser may slow timers down for a page it counts as in the background, and it
// may slow the render loop down while the keyboard covers the room. So these waits are checked on both.
const due = [];
function after(ms, fn) { const item = { at: performance.now() + ms, fn }; due.push(item); return item; }
function cancel(item) { const i = due.indexOf(item); if (i >= 0) due.splice(i, 1); }
function runDue() {
  const now = performance.now();
  for (const item of due.filter((d) => d.at <= now)) {
    if (!due.includes(item)) continue; // an earlier one in this pass cancelled it
    cancel(item);
    try { item.fn(); } catch (e) { console.error(e); }
  }
}
setInterval(runDue, 100);

let typing = false, viaFrame = false, typed = '', sawKeyboard = false, kbEvents = [], openTimer = null, closeTimer = null;
let upAt = 0, useNo = 0, quietUntil = 0, probe = null;
// Counted per keyboard use: empty key presses (code 229: a key press that carries no letter), other key presses,
// key presses that reached this page after the frame's box took over, and text updates.
let counts = { empty: 0, other: 0, page: 0, text: 0 };
// Whether the browser counts this page as focused and visible, at each step of a keyboard use. This is the evidence
// for the cause described above, so it goes into the report line while the fix is being proven.
let pageTrail = [];
const stateText = (focused, visibility) => (focused ? 'focused' : 'NOT focused') + (visibility === 'visible' ? '' : ' and ' + visibility);
const pageState = () => stateText(document.hasFocus(), document.visibilityState);
const procText = () => 'own process ' + (kb.separate === null ? 'unknown' : kb.separate ? 'yes' : 'no') + (kb.gap === null ? '' : ' (gap ' + kb.gap + ' ms)');
const trail = (step) => { pageTrail.push(step + ': ' + pageState()); if (pageTrail.length > 8) pageTrail.shift(); };
const noteEvent = (name) => { if (kbEvents.length < 16) kbEvents.push(name); };
const showTyping = (t) => drawBar(t, true);
const gotText = (t) => { typed = String(t ?? '').slice(0, 4000); if (typing) showTyping(typed); };

addEventListener('message', (e) => {
  const m = e.data;
  if (!kb.el || e.source !== kb.el.contentWindow || e.origin !== kbUrl.origin || !m || m.k !== 'roomkb') return;
  if (m.ev === 'hello') {
    kb.ready = true; kb.clicked = !!m.clicked; kb.v = Number(m.v) || 1;
    if (renderer.xr.isPresenting) toKb({ cmd: 'vr', on: true });
    if (m.w > 100 && m.w < 600) kb.el.style.width = (m.w + 2) + 'px'; // as wide as its two buttons
    showOwnEnterButtons(false);
    toKb({ cmd: 'buttons', vr: xrSupport.vr, ar: xrSupport.ar });
    toKb({ cmd: 'stall' }); // is the frame in a process of its own? Block this page briefly and see if the frame keeps ticking.
  } else if (m.ev === 'stall-started') {
    const end = performance.now() + 400; while (performance.now() < end) { /* busy on purpose */ }
  } else if (m.ev === 'stall') {
    // Ticking through the block proves a process of its own. Not ticking can also be a busy moment, so look up to three times.
    kb.gap = Math.round(m.maxGap); kb.tries++;
    if (m.maxGap < 200) kb.separate = true;
    else if (kb.tries >= 3) kb.separate = false;
    else setTimeout(() => { if (!renderer.xr.isPresenting) toKb({ cmd: 'stall' }); }, 700);
  } else if (m.ev === 'enter') {
    kb.clicked = true; enter(m.kind === 'ar' ? 'ar' : 'vr');
  } else if (m.ev === 'pong') {
    if (probe) { const p = probe; probe = null; p.done('answered in ' + Math.round(performance.now() - p.at) + ' ms, its page ' + stateText(m.pf, m.vis)); }
  } else if (typing && viaFrame) {
    if (m.ev === 'opened') {
      kb.clicked = !!m.clicked;
      noteEvent('frame box ' + (m.focused ? 'took over' : 'did NOT take over') + ' ' + Math.round(performance.now() - upAt) + ' ms after the keyboard came up (frame tapped ' + (kb.clicked ? 'yes' : 'no') + ', frame page ' + stateText(m.pf, m.vis) + ')');
      if (!m.focused) viaFrame = false; // the typing stays with this page's box
    }
    else if (m.ev === 'text') { counts.text++; gotText(m.value); }
    else if (m.ev === 'key') { if (m.code === 229) counts.empty++; else counts.other++; }
    else if (m.ev === 'blur') noteEvent('frame box blurred');
    else if (m.ev === 'done') { gotText(m.value); finishTyping('Enter'); }
    else if (m.ev === 'closed' && closeTimer) { // the frame's last word
      noteEvent('frame page at close ' + stateText(m.pf, m.vis)); gotText(m.value); finishTyping('keyboard closed');
    }
  }
});
// Key presses that reach this page after the frame's box took over mean the browser still sends the keyboard here.
addEventListener('keydown', () => { if (typing && viaFrame) counts.page++; }, true);

// A look at this page and the frame while a session runs: is the page still focused, and does the frame still answer?
function probeFrame(label) {
  const page = pageState();
  if (!kb.ready) { keyboardReport(label + ': page ' + page + '. Keyboard frame not loaded'); return; }
  const mine = probe = { at: performance.now(), done: (frame) => keyboardReport(label + ': page ' + page + '. Keyboard frame ' + frame) };
  toKb({ cmd: 'ping' });
  after(1500, () => { if (probe === mine) { probe = null; mine.done('did not answer within 1.5 s'); } });
}

// The box in this page. Focusing it inside the trigger pull is what brings the keyboard up.
let sysField = null;
function ensureSysField() {
  if (sysField) return sysField;
  sysField = document.createElement('input');
  sysField.type = 'text'; sysField.autocomplete = 'off'; // the same kind of box as in the headset test that worked
  sysField.style.cssText = 'position:fixed;left:8px;top:60px;width:320px;font-size:18px;z-index:5';
  document.body.appendChild(sysField);
  sysField.addEventListener('input', () => { counts.text++; gotText(sysField.value); });
  sysField.addEventListener('compositionupdate', (e) => { counts.text++; if (!sysField.value && e.data) gotText(e.data); });
  sysField.addEventListener('keydown', (e) => {
    if (e.keyCode === 229) counts.empty++; else counts.other++;
    if (e.key === 'Enter' || e.keyCode === 13) { e.preventDefault(); if (sysField.value) { gotText(sysField.value); finishTyping('Enter'); } }
  });
  return sysField;
}
// Some Quest versions may update the box without firing input events, so check it every frame while typing.
function pollSystemField() {
  if (typing && !viaFrame && sysField && sysField.value && sysField.value !== typed) { counts.text++; gotText(sysField.value); }
}
function focusOwnBox() {
  ensureSysField(); sysField.hidden = false; sysField.value = ''; sysField.blur(); sysField.focus();
}
// Puts the focus back on the page itself, where it was before every round of the headset test.
function dropFocus() { const a = document.activeElement; if (a && a !== document.body) a.blur(); }
// The keyboard is up. A browser that does not count this page as focused would now throw the typing away, so the
// frame's box takes the focus. The 0.4 s pause is the one the headset test used when the text got through.
function planHandover() {
  const use = useNo;
  after(400, () => {
    const session = renderer.xr.getSession();
    if (!typing || use !== useNo || viaFrame || !session || session.visibilityState !== 'visible-blurred') return;
    if (document.hasFocus()) { noteEvent('page counts as focused, no handover'); return; }
    if (!kb.ready) { noteEvent('no frame to hand the typing to'); return; }
    viaFrame = true; trail('handover');
    toKb({ cmd: 'open' });
  });
}

// The text may arrive a little after the keyboard closes, so look for it for up to 1.5 s.
function finishWhenTextArrives(why, tries = 15) {
  if (!typing) return;
  pollSystemField();
  if (typed || tries <= 0) { finishTyping(why); return; }
  after(100, () => finishWhenTextArrives(why, tries - 1));
}
function finishTyping(why) {
  if (!typing) return;
  pollSystemField();
  typing = false; cancel(openTimer); cancel(closeTimer); closeTimer = null;
  trail('close');
  const t = typed.trim(); typed = '';
  drawBar('', false);
  // Drop the focus of both boxes, so the next trigger pull is a fresh request and opens the keyboard again.
  if (kb.ready) toKb({ cmd: 'close' });
  dropFocus();
  const how = (viaFrame ? 'frame box' : 'page box') + (kb.ready ? ', ' + procText() : ', no frame');
  const seen = 'Closed by: ' + why + '. Box: ' + how + '. Key presses: ' + counts.empty + ' empty, ' + counts.other + ' other, ' +
    counts.page + ' seen by the page itself. Text updates: ' + counts.text + '.';
  keyboardReport(seen + ' Text length ' + t.length + ', keyboard seen ' + sawKeyboard + '. Events: ' + (kbEvents.join(', ') || 'none') + '. Page was ' + pageTrail.join('; '));
  if (!t) {
    if (!sawKeyboard) showText('Quest keyboard', 'The keyboard did not open.\n' + seen);
    else if ((counts.empty || counts.page) && !counts.text) showText('Keyboard closed', 'The keyboard was used, but its text did not reach the room.\n' +
      (kb.el && !kb.ready ? 'The small helper frame from GitHub Pages did not load (it needs internet). Without it this browser drops the text.\n' :
        kb.ready && kb.v < KB_VERSION ? 'The small helper frame is an older copy (version ' + kb.v + '). Reload this page outside VR and try again.\n' : '') + seen);
    else showText('Keyboard closed', 'Nothing was typed. Point at the message box and pull the trigger to type.');
    return;
  }
  if (window.room.onSend) { showText('You', t); window.room.onSend(t); }
  else showText('Not connected', 'There is no bridge connected, so the message "' + t + '" went nowhere.');
}
// While the keyboard is being proven on the headset, each use leaves one line in the bridge's kbtest.log
// (what happened, never the text itself), so nobody has to read it off the panel.
function keyboardReport(line) {
  if (location.protocol !== 'https:' || location.hostname.endsWith('github.io')) return;
  fetch('kblog', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '[room ' + new Date().toISOString() + '] ' + line + '\n' }).catch(() => {});
}
let watchedSession = null;
function watchSession(session) {
  if (watchedSession === session) return;
  watchedSession = session;
  session.addEventListener('visibilitychange', () => {
    if (session.visibilityState === 'visible') quietUntil = performance.now() + 600;
    if (!typing) return;
    noteEvent('view ' + session.visibilityState);
    trail(session.visibilityState === 'visible-blurred' ? 'keyboard up' : session.visibilityState);
    if (session.visibilityState === 'visible-blurred' && !sawKeyboard) { sawKeyboard = true; upAt = performance.now(); planHandover(); }
    if (session.visibilityState === 'visible' && sawKeyboard && !closeTimer) {
      // The keyboard has closed. The frame is asked for its final text, which arrives behind any text still on its way.
      if (viaFrame) { toKb({ cmd: 'close' }); closeTimer = after(1500, () => finishTyping('keyboard closed, frame silent')); }
      else finishWhenTextArrives('keyboard closed');
    }
  });
  session.addEventListener('end', () => finishTyping('left the room'));
}
function openSystemKeyboard() {
  const session = renderer.xr.getSession();
  if (!session) return false;
  if (!session.isSystemKeyboardSupported) { showText('Quest keyboard', 'This browser does not offer the Quest keyboard in VR (needs Quest Browser 26.1 or later).'); return false; }
  watchSession(session);
  typed = ''; kbEvents = []; counts = { empty: 0, other: 0, page: 0, text: 0 }; sawKeyboard = false; pageTrail = []; typing = true;
  viaFrame = false; useNo++;
  trail('open');
  focusOwnBox(); // the frame's box takes over once the keyboard is up (see planHandover)
  drawBar('', true);
  // If the keyboard has not shown up after a while, stop waiting.
  cancel(openTimer);
  openTimer = after(3500, () => { if (typing && !sawKeyboard) finishTyping('keyboard did not open'); });
  return true;
}

const headPos = new THREE.Vector3(), headDir = new THREE.Vector3();
// Thumbstick click: open the Quest keyboard, or close it and send.
function toggleKeyboard() {
  if (typing) { finishTyping('thumbstick'); return; }
  openSystemKeyboard();
}
// The text box inside the room is grabbable too, so you can move it where it suits you.

// ---------- controllers: rays, grab, trigger, buttons, sticks ----------
// Raycast against meshes only (a Sprite would need the camera), then map hits back to what you grab.
const grabTargets = [panel, core];
const owner = (obj) => (obj === core ? orb : obj);
const raycaster = new THREE.Raycaster();
const tmpMat = new THREE.Matrix4();
function aim(c) {
  tmpMat.identity().extractRotation(c.matrixWorld);
  raycaster.ray.origin.setFromMatrixPosition(c.matrixWorld);
  raycaster.ray.direction.set(0, 0, -1).applyMatrix4(tmpMat);
}
const factory = new XRControllerModelFactory();
const controllers = [0, 1].map((i) => {
  const c = renderer.xr.getController(i);
  const ray = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }));
  ray.scale.z = 3; c.add(ray);
  c.userData = { held: null, prevButtons: [], turnLatch: false };
  c.addEventListener('connected', (e) => { c.userData.gamepad = e.data.gamepad; c.userData.hand = e.data.handedness; });
  c.addEventListener('disconnected', () => { c.userData.gamepad = null; });
  c.addEventListener('squeezestart', () => {
    aim(c);
    const hit = raycaster.intersectObjects(grabTargets.filter((o) => o.visible), false)[0];
    if (!hit) return;
    const obj = owner(hit.object);
    c.attach(obj); c.userData.held = obj;
  });
  c.addEventListener('squeezeend', () => { if (c.userData.held) { scene.attach(c.userData.held); c.userData.held = null; } });
  // Trigger pull on the message box opens the Quest keyboard. three.js passes on the session's select
  // event right away, so focus() here happens during the user action.
  c.addEventListener('select', () => {
    // Just after the keyboard closes, the trigger pull that pressed its check mark can still arrive here: ignore it.
    if (typing || performance.now() < quietUntil) return;
    aim(c);
    if (raycaster.intersectObject(bar, false)[0]) openSystemKeyboard();
  });
  rig.add(c);
  const grip = renderer.xr.getControllerGrip(i);
  grip.add(factory.createControllerModel(grip));
  rig.add(grip);
  return c;
});

const spaceNames = Object.keys(SPACES);
const UP = new THREE.Vector3(0, 1, 0), fwd = new THREE.Vector3(), side = new THREE.Vector3(), off = new THREE.Vector3();
const SPEED = 1.6, DEAD = 0.2, TURN = Math.PI / 6;
function pollControllers(dt) {
  for (const c of controllers) {
    const gp = c.userData.gamepad; if (!gp) continue;
    const pressed = gp.buttons.map((b) => b.pressed);
    const edge = (i) => pressed[i] && !c.userData.prevButtons[i];
    if (edge(4)) toggleMic();                                  // A / X
    if (edge(5)) setEnvironment(spaceNames[(spaceNames.indexOf(currentSpace) + 1) % spaceNames.length]); // B / Y
    if (edge(3)) toggleKeyboard();                             // thumbstick click: Quest keyboard
    c.userData.prevButtons = pressed;

    const sx = gp.axes[2] || 0, sy = gp.axes[3] || 0;
    const head = renderer.xr.getCamera();
    if (c.userData.hand === 'left' && Math.hypot(sx, sy) > DEAD) {
      head.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
      side.crossVectors(fwd, UP).normalize();
      rig.position.addScaledVector(fwd, -sy * SPEED * dt).addScaledVector(side, sx * SPEED * dt);
    }
    if (c.userData.hand === 'right') {
      if (Math.abs(sx) > 0.7 && !c.userData.turnLatch) {
        c.userData.turnLatch = true;
        const a = -Math.sign(sx) * TURN;
        head.getWorldPosition(headPos);
        off.copy(rig.position).sub(headPos).applyAxisAngle(UP, a);
        rig.position.copy(headPos).add(off);
        rig.rotation.y += a;
      } else if (Math.abs(sx) < 0.3) c.userData.turnLatch = false;
    }
  }
}

// ---------- desktop UI ----------
$('enterVR').onclick = () => enter('vr');
$('enterAR').onclick = () => enter('ar');
$('space').onchange = (e) => setEnvironment(e.target.value);
$('floor').onclick = () => setFloor(!floorOn);
$('mic').onclick = () => { ensureAudio(); toggleMic(); };
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
});

// ---------- loop ----------
const clock = new THREE.Clock();
let last = 0;
renderer.setAnimationLoop(() => {
  const t = clock.getElapsedTime(); const dt = Math.min(0.1, t - last); last = t;
  runDue();
  if (renderer.xr.isPresenting) { pollControllers(dt); pollSystemField(); }
  const lvl = micLevel();
  const s = 1 + lvl * 0.8 + Math.sin(t * 2) * 0.03;
  core.scale.setScalar(s); glow.scale.setScalar(0.45 * s);
  core.rotation.y = t * 0.3;
  if (!renderer.xr.isPresenting) controls.update();
  renderer.render(scene, camera);
});

setupKeyboardFrame();
checkXR();

// A small API the bridge (and tests) will drive later.
// link.js sets room.onSend so typed messages from the VR keyboard reach the bridge.
window.room = { setEnvironment, setFloor, showText, toggleMic, toggleKeyboard, onSend: null,
  _test: { bar, openSystemKeyboard, kb, controllers, get shown() { return onPanel; } },
  get space() { return currentSpace; }, get mode() { return mode; } };
