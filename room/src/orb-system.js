import {
  AudioContext as SdkAudio, CanvasTexture, DataTexture, LinearFilter, RGBAFormat, SRGBColorSpace, Sprite, SpriteMaterial, UnsignedByteType,
  createSystem,
} from '@iwsdk/core';
import { createChimer } from './agents/chime.js';
import { CHIMES, CHIME_GAIN } from './agents/state-look.js';
import { awake } from './mic.js';
import { agentLook, orbLook } from './orb-look.js';
import { Orb } from './room-components.js';
import { GLOW_SIZE } from './scene-assets/orb.scene-asset.js';

const RING_SIZE = 0.26;           // meters across at scale 1
const ICON_SIZE = 0.05;
const ICON_AT = [0.09, -0.09, 0]; // from the orb's middle
const WORDS_AT = -0.12;           // meters under the orb's middle
const LABEL_AT = -0.17;
const BOX_ASPECT = 4;             // the words and the label sit in a box four times as wide as high
const WORDS_HEIGHT = 0.04;
const LABEL_HEIGHT = 0.04;

/** A part around the ball that light passes through: rays go on to the ball, which alone can be pointed at and grabbed. */
class Part extends Sprite {
  raycast() {}
}

// A white ring with three gaps, drawn from numbers: the gaps show how it turns.
function ringTexture(size = 128) {
  const pixels = new Uint8Array(size * size * 4);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - half;
      const dy = y + 0.5 - half;
      const r = Math.hypot(dx, dy) / half;
      const edge = Math.min(1, Math.max(0, Math.min(r - 0.84, 0.98 - r) / 0.04));
      const third = ((Math.atan2(dy, dx) / (2 * Math.PI)) * 3 + 3) % 1; // 0 to 1 within each third; a gap is centred on 0
      const gap = Math.min(1, Math.max(0, (Math.min(third, 1 - third) - 0.06) / 0.03));
      const i = (y * size + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
      pixels[i + 3] = Math.round(edge * gap * 255);
    }
  }
  const texture = new DataTexture(pixels, size, size, RGBAFormat, UnsignedByteType);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// The five small icons, drawn once in white on 64 by 64 canvases.
const ICONS = {
  dots(g) { for (const x of [16, 32, 48]) { g.beginPath(); g.arc(x, 32, 6, 0, Math.PI * 2); g.fill(); } },
  hand(g) {
    g.beginPath(); g.roundRect(16, 30, 32, 26, 8); g.fill();
    for (const x of [16, 25, 34, 43]) { g.beginPath(); g.roundRect(x, 8, 6, 30, 3); g.fill(); }
  },
  check(g) { g.lineWidth = 8; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(12, 34); g.lineTo(26, 48); g.lineTo(52, 16); g.stroke(); },
  exclamation(g) { g.beginPath(); g.roundRect(27, 6, 10, 34, 4); g.fill(); g.beginPath(); g.arc(32, 52, 6, 0, Math.PI * 2); g.fill(); },
  square(g) { g.fillRect(14, 14, 36, 36); },
};

function iconTextures() {
  const textures = {};
  for (const [name, draw] of Object.entries(ICONS)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const g = canvas.getContext('2d');
    g.fillStyle = g.strokeStyle = '#ffffff';
    draw(g);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    textures[name] = texture;
  }
  return textures;
}

// A small box with a line of text, drawn on its own canvas; drawn anew only when the text changes.
function textBox() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return { canvas, texture };
}

function drawBox(box, text, fill) {
  const g = box.canvas.getContext('2d');
  g.clearRect(0, 0, 256, 64);
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(2, 2, 252, 60, 22);
  g.fill();
  g.fillStyle = '#ffffff';
  g.font = 'bold 34px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 34);
  box.texture.needsUpdate = true;
}

const part = (name, map) => {
  const sprite = new Part(new SpriteMaterial({ map, transparent: true, depthWrite: false }));
  sprite.name = name;
  sprite.visible = false;
  sprite.userData.text = '';
  return sprite;
};

/**
 * Makes the orbs breathe and show what the agent is doing (orb-look.js says how each state looks).
 * The sound is the louder of `level`, which anyone may set, and of `source`, a function that is asked in every
 * frame. The state is `state`, which anyone may set, unless there is a `stateSource`: that function is asked in
 * every frame as well.
 */
export class OrbSystem extends createSystem({ orbs: { required: [Orb] } }) {
  init() {
    this.level = 0;
    /** @type {null | (() => number)} */
    this.source = null;
    /** 'idle' | 'listening' | 'thinking' | 'speaking' */
    this.state = 'idle';
    /** @type {null | (() => string)} */
    this.stateSource = null;
    this.turned = 0; // how far the ball has turned so far, in radians
    this.look = { size: 1, glow: 1, turn: 0 }; // filled anew in every frame
    /** What the orb shows of the agent: one session's state and its agent's permission level; `id` null shows nothing. */
    this.agent = { id: null, state: 'idle', permission: 'ask' };
    this.ringLook = {}; // filled anew in every frame by agentLook
    /** The names of the chimes that played, for the emulator test. */
    this.chimed = [];
    this.icons = null;  // the five icon textures, drawn at the first orb
    this.ringMap = null;
    this.chimer = createChimer({
      context: () => awake(SdkAudio.getContext()),
      output: () => awake(SdkAudio.getContext()).destination,
      talking: () => this.showing === 'listening',
      now: () => performance.now() / 1000,
      chimes: CHIMES,
      gain: CHIME_GAIN,
    });
  }

  /**
   * Shows the look of one session: its state around the ball and the label of its agent's permission level. Never chimes.
   * @param {string | null} sessionId null hides the ring, the icon, the words and the label
   * @param {string} state
   * @param {string} permission
   */
  showAgent(sessionId, state, permission) {
    this.agent.id = sessionId;
    this.agent.state = state;
    this.agent.permission = permission;
  }

  /**
   * Plays the chime of that name, unless the person is talking or another chime just played.
   * @param {string} name
   * @returns {'played' | 'talking' | 'busy' | 'unknown'}
   */
  chime(name) {
    const answer = this.chimer.chime(name);
    if (answer === 'played') this.chimed.push(name);
    return answer;
  }

  /** The look of the first orb's agent parts, read back from the parts themselves. */
  agentLookNow() {
    for (const entity of this.queries.orbs.entities) {
      const parts = entity.object3D && entity.object3D.userData.agentParts;
      if (!parts) continue;
      const { ring, icon, words, label } = parts;
      return {
        shown: ring.visible,
        ring: '#' + ring.material.color.getHexString(),
        turn: ring.material.rotation,
        scale: ring.scale.x / RING_SIZE,
        icon: icon.visible ? icon.userData.text : '',
        words: words.visible ? words.userData.text : '',
        label: label.visible ? label.userData.text : '',
      };
    }
    return { shown: false, ring: '', turn: 0, scale: 1, icon: '', words: '', label: '' };
  }

  // Adds the ring, the icon, the words and the label to an orb, once. Each is hidden until an agent is shown.
  dress(orb) {
    this.ringMap ??= ringTexture();
    this.icons ??= iconTextures();
    const ring = part('ring', this.ringMap);
    ring.scale.setScalar(RING_SIZE);
    const icon = part('state-icon', null);
    icon.scale.setScalar(ICON_SIZE);
    icon.position.set(...ICON_AT);
    const words = part('state-words', null);
    words.userData.box = textBox();
    words.material.map = words.userData.box.texture;
    words.scale.set(WORDS_HEIGHT * BOX_ASPECT, WORDS_HEIGHT, 1);
    words.position.set(0, WORDS_AT, 0);
    const label = part('state-label', null);
    label.userData.box = textBox();
    label.material.map = label.userData.box.texture;
    label.scale.set(LABEL_HEIGHT * BOX_ASPECT, LABEL_HEIGHT, 1);
    label.position.set(0, LABEL_AT, 0);
    ring.userData.color = '';
    icon.userData.color = '';
    orb.add(ring, icon, words, label);
    const parts = { ring, icon, words, label };
    orb.userData.agentParts = parts;
    return parts;
  }

  // Sets the parts of one orb to the look in `this.ringLook`, changing what changed only.
  showParts({ ring, icon, words, label }, look, on) {
    ring.visible = on;
    icon.visible = on && look.icon !== 'none';
    words.visible = on && look.words !== '';
    label.visible = on && look.label !== '';
    if (!on) return;
    if (ring.userData.color !== look.ring) {
      ring.userData.color = look.ring;
      ring.material.color.set(look.ring);
    }
    ring.material.rotation = look.turn;
    ring.scale.setScalar(RING_SIZE * look.scale);
    ring.material.opacity = 0.85 * look.glow;
    if (icon.visible) {
      if (icon.userData.text !== look.icon) {
        icon.userData.text = look.icon;
        icon.material.map = this.icons[look.icon];
        icon.material.needsUpdate = true;
      }
      if (icon.userData.color !== look.ring) {
        icon.userData.color = look.ring;
        icon.material.color.set(look.ring);
      }
    }
    if (words.visible && words.userData.text !== look.words) {
      words.userData.text = look.words;
      drawBox(words.userData.box, look.words, 'rgba(20, 22, 28, 0.85)');
    }
    if (label.visible && (label.userData.text !== look.label || label.userData.color !== look.labelColor)) {
      label.userData.text = look.label;
      label.userData.color = look.labelColor;
      drawBox(label.userData.box, look.label, look.labelColor);
    }
  }

  /** The state the orbs show right now. */
  get showing() {
    return this.stateSource ? this.stateSource() : this.state;
  }

  /** The glowing ball of the first orb, or null while there is none. */
  core() {
    for (const entity of this.queries.orbs.entities) {
      const core = entity.object3D && entity.object3D.getObjectByName('core');
      if (core) return core;
    }
    return null;
  }

  update(delta, time) {
    const heard = this.source ? Number(this.source()) || 0 : 0;
    const look = orbLook(this.showing, Math.max(Number(this.level) || 0, heard), time, this.look);
    this.turned += delta * look.turn;
    const agent = agentLook(this.agent.state, this.agent.permission, time, this.ringLook);
    const showing = this.agent.id !== null;
    for (const entity of this.queries.orbs.entities) {
      const orb = entity.object3D;
      if (!orb) continue;
      const core = orb.getObjectByName('core');
      const glow = orb.getObjectByName('glow');
      if (core) { core.scale.setScalar(look.size); core.rotation.y = this.turned; }
      if (glow) glow.scale.setScalar(GLOW_SIZE * look.glow);
      this.showParts(orb.userData.agentParts ?? this.dress(orb), agent, showing);
    }
  }
}
