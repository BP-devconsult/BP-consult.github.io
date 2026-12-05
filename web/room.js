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
const WELCOME = 'Phase 1 test room. No laptop bridge is connected yet, so this is demo mode.\n\n' +
  'Controllers: point and hold the grip button to grab and move this panel or the orb. ' +
  'A or X: start or stop the mic test (the orb pulses with your voice). B or Y: next space.';
function showText(title, body) { drawPanel(panel, title, body); }
showText('Claude room', WELCOME);

// ---------- mic test ----------
let analyser = null, micStream = null, levelBuf = null;
async function toggleMic() {
  if (micStream) {
    micStream.getTracks().forEach((t) => t.stop()); micStream = null; analyser = null;
    $('mic').textContent = 'Test mic'; setStatus('Mic off'); return;
  }
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(micStream);
    analyser = ctx.createAnalyser(); analyser.fftSize = 512; levelBuf = new Uint8Array(analyser.fftSize);
    src.connect(analyser);
    $('mic').textContent = 'Stop mic'; setStatus('Mic on: talk and watch the orb');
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
async function enter(kind) {
  if (renderer.xr.isPresenting) { renderer.xr.getSession().end(); return; }
  const type = kind === 'ar' ? 'immersive-ar' : 'immersive-vr';
  try {
    const session = await navigator.xr.requestSession(type, { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
    mode = kind;
    sky.visible = kind !== 'ar';
    renderer.setClearAlpha(kind === 'ar' ? 0 : 1);
    session.addEventListener('end', () => { mode = null; sky.visible = true; renderer.setClearAlpha(1); setStatus('Left the room'); });
    await renderer.xr.setSession(session);
    setStatus(kind === 'ar' ? 'Passthrough' : 'VR');
  } catch (e) { setStatus(`Could not start ${type}: ${e.message}`); }
}
async function checkXR() {
  if (!navigator.xr) { setStatus('WebXR not available here (desktop preview)'); return; }
  const [vr, ar] = await Promise.all([
    navigator.xr.isSessionSupported('immersive-vr').catch(() => false),
    navigator.xr.isSessionSupported('immersive-ar').catch(() => false),
  ]);
  $('enterVR').disabled = !vr; $('enterAR').disabled = !ar;
  setStatus(vr || ar ? 'Ready' : 'No headset found (desktop preview)');
}

// ---------- controllers: rays, grab, buttons ----------
const grabbables = [panel, orb];
const raycaster = new THREE.Raycaster();
const tmpMat = new THREE.Matrix4();
const factory = new XRControllerModelFactory();
const controllers = [0, 1].map((i) => {
  const c = renderer.xr.getController(i);
  const ray = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }));
  ray.scale.z = 3; c.add(ray);
  c.userData = { held: null, prevButtons: [] };
  c.addEventListener('connected', (e) => { c.userData.gamepad = e.data.gamepad; c.userData.hand = e.data.handedness; });
  c.addEventListener('squeezestart', () => {
    tmpMat.identity().extractRotation(c.matrixWorld);
    raycaster.ray.origin.setFromMatrixPosition(c.matrixWorld);
    raycaster.ray.direction.set(0, 0, -1).applyMatrix4(tmpMat);
    const hit = raycaster.intersectObjects(grabbables, true)[0];
    if (!hit) return;
    let obj = hit.object; while (obj.parent && !grabbables.includes(obj)) obj = obj.parent;
    c.attach(obj); c.userData.held = obj;
  });
  c.addEventListener('squeezeend', () => { if (c.userData.held) { scene.attach(c.userData.held); c.userData.held = null; } });
  scene.add(c);
  const grip = renderer.xr.getControllerGrip(i);
  grip.add(factory.createControllerModel(grip));
  scene.add(grip);
  return c;
});

const spaceNames = Object.keys(SPACES);
function pollButtons() {
  for (const c of controllers) {
    const gp = c.userData.gamepad; if (!gp) continue;
    const pressed = gp.buttons.map((b) => b.pressed);
    const edge = (i) => pressed[i] && !c.userData.prevButtons[i];
    if (edge(4)) toggleMic();                                  // A / X
    if (edge(5)) setEnvironment(spaceNames[(spaceNames.indexOf(currentSpace) + 1) % spaceNames.length]); // B / Y
    c.userData.prevButtons = pressed;
  }
}

// ---------- desktop UI ----------
$('enterVR').onclick = () => enter('vr');
$('enterAR').onclick = () => enter('ar');
$('space').onchange = (e) => setEnvironment(e.target.value);
$('floor').onclick = () => setFloor(!floorOn);
$('mic').onclick = toggleMic;
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
});

// ---------- loop ----------
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const t = clock.getElapsedTime();
  pollButtons();
  const lvl = micLevel();
  const s = 1 + lvl * 0.8 + Math.sin(t * 2) * 0.03;
  core.scale.setScalar(s); glow.scale.setScalar(0.45 * s);
  core.rotation.y = t * 0.3;
  if (!renderer.xr.isPresenting) controls.update();
  renderer.render(scene, camera);
});

checkXR();

// A small API the bridge (and tests) will drive later.
window.room = { setEnvironment, setFloor, showText, toggleMic, get space() { return currentSpace; }, get mode() { return mode; } };
