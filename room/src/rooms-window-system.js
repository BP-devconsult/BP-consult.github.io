// The room list window's drawing: texts on one canvas, a pool of buttons made once. The rules are in windows/rooms-list.js and
// windows/rooms-layout.js; this is the wiring to the scene. Nothing is allocated in `update`.
import { CanvasTexture, Group, Mesh, MeshBasicMaterial, PlaneGeometry, RayInteractable, SRGBColorSpace, Vector3, createSystem } from '@iwsdk/core';
import { headOf } from './head.js';
import { onPress } from './ui/press.js';
import { barRise, bringPlace, windowFromBar } from './windows/frame.js';
import { faceMeAngles } from './windows/pose.js';
import { LABELS, NAMING_LINE, createRoomsList } from './windows/rooms-list.js';
import { BUTTON_H_M, HEAD_M, NAME_TEXT_M, NEW_W_M, PAD_M, ROOMS_SIZE, lineChars, roomsLayout, rowsShown, wrap } from './windows/rooms-layout.js';

const GROUND = '#1d1f24';
const BUTTON_FILL = '#3a3f4b';
const INK = { name: '#fafaf7', line: '#b9bdc6', problem: '#ffb4a8' };
const BUTTON_OFF = '#2e3036';
const BUTTON_OFF_INK = '#7b808a';
const BUTTON_INK = '#fafaf7';
const TEXT_PX_PER_M = 1000;
const LABEL_W_PX = 208;
const LABEL_H_PX = 72;
const ACTIONS_PER_ROW = 5;

/** What the list draws while it waits for a typed name: the line that says where to type, and one button, Back. */
function namingLayout(size) {
  const [w, h] = size;
  const left = -w / 2 + PAD_M;
  const top = h / 2 - PAD_M;
  const texts = wrap(NAMING_LINE, lineChars(w - 2 * PAD_M, NAME_TEXT_M))
    .map((text, i) => ({ text, x: left, y: top - HEAD_M - 0.02 - i * NAME_TEXT_M * 1.4, size: NAME_TEXT_M, tone: 'name' }));
  const buttons = [{ action: 'cancelName', roomId: null, label: LABELS.cancelName, center: [left + NEW_W_M / 2, -h / 2 + PAD_M + BUTTON_H_M / 2, 0.005], size: [NEW_W_M, BUTTON_H_M] }];
  return { first: 0, texts, buttons };
}

/** Gives every room list window of the frames its content. */
export class RoomsWindowSystem extends createSystem({}) {
  init() {
    this.model = null;
    this.frames = null;
    this.parts = null;
    this.list = null;
    this.stopList = null;
    this.records = new Map(); // placement id -> record
    this.all = [];            // the same records in a plain array, for the loop of every frame
    this.pending = null;      // the button pressed since the last frame
    this.pendingRec = null;
    this.refits = 0;          // how many times a list was laid out, for the tests
  }

  /**
   * Once: the parts this system works with. Windows that already have a frame are taken as added.
   * @param {{ model: object, frames: object, ask: Function, askText: Function, cancelText: () => boolean, currentRoomId: () => string|null,
   *   onOpen: (roomId: string) => void }} parts
   */
  bind(parts) {
    this.model = parts.model;
    this.frames = parts.frames;
    this.parts = parts;
    this.makeList(parts.ask, parts.askText, parts.cancelText);
    const stopFrames = parts.frames.onFrame((event, id) => {
      if (event === 'added') this.add(id);
      else if (event === 'resized') this.resized(id);
      else if (event === 'removed') this.remove(id);
    });
    const stopModel = parts.model.onChange((kind, what) => {
      if (kind !== 'place') return;
      const rec = this.records.get(what.id);
      if (rec && what.scroll !== rec.scroll) this.refit(rec);
    });
    this.cleanupFuncs.push(() => { stopFrames(); stopModel(); if (this.stopList) this.stopList(); });
    for (const id of parts.frames.ids()) this.add(id);
  }

  makeList(ask, askText, cancelText) {
    if (this.stopList) this.stopList();
    this.list = createRoomsList({ ask, askText, cancelText, currentRoomId: this.parts.currentRoomId, onOpen: this.parts.onOpen, now: () => Date.now() });
    this.stopList = this.list.onChange(() => { for (const rec of this.all) this.refit(rec); });
  }

  /** The room list's window: restored when it is minimized, else opened in front of the person, facing them. */
  open() {
    const held = this.model.list().find((p) => p.what.type === 'rooms');
    let id;
    if (held) {
      if (held.state === 'minimized') this.model.restore(held.id);
      id = held.id;
    } else {
      const head = headOf(this.world);
      const bar = bringPlace(head.position, head.forward, ROOMS_SIZE);
      const angles = faceMeAngles(bar, barRise(ROOMS_SIZE), head.position);
      const place = windowFromBar(bar, angles.yaw, angles.pitch, ROOMS_SIZE);
      const made = this.model.open({ what: { type: 'rooms' }, pos: place.pos, rot: place.rot, size: ROOMS_SIZE });
      if (!made.placement) return null;
      id = made.placement.id;
    }
    this.list.refresh();
    return id;
  }

  /** For the tests: the list again, with these in place of the link (and of the text target's cancel, when one is given). */
  standIns({ ask, askText, cancelText = this.parts.cancelText }) { this.makeList(ask, askText, cancelText); }

  /** For the tests: how many times a list was laid out. */
  refitCount() { return this.refits; }

  /** For the tests: the texts drawn now. */
  texts(id) { const rec = this.records.get(id); return rec ? rec.layout.texts.map((t) => t.text) : []; }

  /** For the tests: the shown buttons, with the point of their middle in the room. */
  buttons(id) {
    const rec = this.records.get(id);
    if (!rec) return [];
    const at = new Vector3();
    return rec.layout.buttons.map((b, i) => {
      const mesh = rec.pool[i].mesh;
      mesh.updateWorldMatrix(true, false);
      mesh.getWorldPosition(at);
      return { action: b.action, roomId: b.roomId, label: b.label, point: at.toArray() };
    });
  }

  /** For the tests: the list's view. */
  view() { return this.list.view(); }

  /** Makes the content of a room list window. */
  add(id) {
    const placement = this.model.get(id);
    const body = this.frames.body(id);
    if (!placement || placement.what.type !== 'rooms' || !body || this.records.has(id)) return;
    const size = placement.size;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(size[0] * TEXT_PX_PER_M);
    canvas.height = Math.round(size[1] * TEXT_PX_PER_M);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const rec = {
      id, size: [size[0], size[1]], canvas, ctx: canvas.getContext('2d'), texture, body, root: null, ground: null, plane: null,
      pool: [], layout: { first: 0, texts: [], buttons: [] }, scroll: null, visible: null, stops: [],
    };
    rec.root = this.world.createTransformEntity(new Group(), { parent: body });
    rec.ground = new Mesh(new PlaneGeometry(size[0], size[1]), new MeshBasicMaterial({ color: GROUND, toneMapped: false }));
    rec.plane = new Mesh(new PlaneGeometry(size[0], size[1]), new MeshBasicMaterial({ map: texture, transparent: true, toneMapped: false }));
    rec.ground.name = 'rooms-ground';
    rec.plane.name = 'rooms-text';
    rec.plane.position.z = 0.001;
    rec.groundEntity = this.world.createTransformEntity(rec.ground, { parent: rec.root });
    rec.planeEntity = this.world.createTransformEntity(rec.plane, { parent: rec.root });
    const count = 2 + ACTIONS_PER_ROW * rowsShown(size) + 2;
    for (let i = 0; i < count; i++) rec.pool.push(this.makeButton(rec));
    this.records.set(id, rec);
    this.all.push(rec);
    this.refit(rec);
    this.list.refresh();
  }

  /** One button of the pool: a square with its label on a small canvas of its own; hidden until the layout gives it a place. */
  makeButton(rec) {
    const canvas = document.createElement('canvas');
    canvas.width = LABEL_W_PX;
    canvas.height = LABEL_H_PX;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const mesh = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: texture, toneMapped: false }));
    mesh.name = 'rooms-button';
    mesh.visible = false;
    const entry = { mesh, canvas, texture, entity: this.world.createTransformEntity(mesh, { parent: rec.root }), label: null, action: null, roomId: null, shown: false, touchable: false };
    entry.stop = onPress(mesh, () => this.pressed(rec, entry));
    return entry;
  }

  /** A press is noted here and acted on in the next frame, not inside the pointer event: the buttons change with it. */
  pressed(rec, entry) {
    if (!entry.shown) return;
    this.pending = entry;
    this.pendingRec = rec;
  }

  act(rec, entry) {
    if (entry.action === 'up') this.model.scroll(rec.id, rec.layout.first - 1);
    else if (entry.action === 'down') this.model.scroll(rec.id, rec.layout.first + 1);
    else this.list.press(entry.action, entry.roomId);
  }

  /** Lays the view out again: the texts are drawn anew, the pool takes the buttons in order, the rest is hidden. */
  refit(rec) {
    const placement = this.model.get(rec.id);
    if (!placement) return;
    rec.scroll = placement.scroll;
    this.refits++;
    const view = this.list.view();
    rec.layout = view.naming ? namingLayout(rec.size) : roomsLayout(rec.size, view, placement.scroll);
    this.drawTexts(rec);
    for (let i = 0; i < rec.pool.length; i++) {
      const entry = rec.pool[i];
      const spec = rec.layout.buttons[i];
      entry.shown = !!spec;
      entry.mesh.visible = entry.shown && rec.visible !== false;
      if (spec) {
        entry.action = spec.action;
        entry.roomId = spec.roomId;
        entry.mesh.position.set(spec.center[0], spec.center[1], spec.center[2]);
        entry.mesh.scale.set(spec.size[0], spec.size[1], 1);
        this.drawLabel(entry, spec.label, spec.size, spec.disabled === true);
      }
      this.touchable(entry, entry.shown && rec.visible !== false);
    }
  }

  touchable(entry, on) {
    if (on === entry.touchable) return;
    entry.touchable = on;
    if (on) entry.entity.addComponent(RayInteractable);
    else if (entry.entity.hasComponent(RayInteractable)) entry.entity.removeComponent(RayInteractable);
  }

  drawTexts(rec) {
    const g = rec.ctx;
    const { width, height } = rec.canvas;
    g.clearRect(0, 0, width, height);
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    for (const t of rec.layout.texts) {
      const px = Math.round(t.size * TEXT_PX_PER_M);
      g.font = `${t.tone === 'name' ? 'bold ' : ''}${px}px sans-serif`;
      g.fillStyle = INK[t.tone];
      g.fillText(t.text, (t.x + rec.size[0] / 2) * TEXT_PX_PER_M, (rec.size[1] / 2 - t.y) * TEXT_PX_PER_M);
    }
    rec.texture.needsUpdate = true;
  }

  /** The label is drawn for the button's real shape: the canvas is stretched over the button, so the letters are drawn the other way stretched, and shrunk to fit. */
  drawLabel(entry, label, size = [LABEL_W_PX / LABEL_H_PX, 1], disabled = false) {
    const key = label + '|' + size[0].toFixed(3) + '|' + size[1].toFixed(3) + '|' + (disabled ? 1 : 0);
    if (key === entry.label) return;
    entry.label = key;
    const g = entry.canvas.getContext('2d');
    g.fillStyle = disabled ? BUTTON_OFF : BUTTON_FILL;
    g.fillRect(0, 0, LABEL_W_PX, LABEL_H_PX);
    g.fillStyle = disabled ? BUTTON_OFF_INK : BUTTON_INK;
    const squeeze = (size[0] / size[1]) / (LABEL_W_PX / LABEL_H_PX); // how much wider the button is than the canvas
    g.save();
    g.translate(LABEL_W_PX / 2, LABEL_H_PX / 2 + 1);
    g.scale(1 / squeeze, 1);
    let px = Math.round(LABEL_H_PX * 0.5);
    g.font = `bold ${px}px sans-serif`;
    const room = LABEL_W_PX * squeeze * 0.92;
    const width = g.measureText(label).width;
    if (width > room) { px = Math.max(8, Math.floor(px * room / width)); g.font = `bold ${px}px sans-serif`; }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, 0, 0);
    g.restore();
    entry.texture.needsUpdate = true;
  }

  /** The window was resized: the content scales with it; the shape is kept. */
  resized(id) {
    const rec = this.records.get(id);
    const placement = this.model.get(id);
    if (!rec || !placement) return;
    const k = placement.size[0] / rec.size[0];
    rec.root.object3D.scale.set(k, k, 1);
  }

  /** Acts on a press, and makes a hidden window (minimized) unhittable by a ray. */
  update() {
    if (this.pending) {
      const entry = this.pending;
      const rec = this.pendingRec;
      this.pending = null;
      this.pendingRec = null;
      if (this.records.get(rec.id) === rec) this.act(rec, entry);
    }
    for (let i = 0; i < this.all.length; i++) {
      const rec = this.all[i];
      const visible = rec.body.object3D.visible;
      if (visible === rec.visible) continue;
      rec.visible = visible;
      for (const entry of rec.pool) {
        entry.mesh.visible = entry.shown && visible;
        this.touchable(entry, entry.shown && visible);
      }
    }
  }

  /**
   * The window is gone: its content is let go. Every entity made for it is destroyed one by one, children first: destroying
   * the root alone would leave its child entities behind, and the SDK would hang them under the level root.
   */
  remove(id) {
    const rec = this.records.get(id);
    if (!rec) return;
    this.records.delete(id);
    this.all.splice(this.all.indexOf(rec), 1);
    for (const entry of rec.pool) {
      entry.stop();
      entry.entity.destroy();
      entry.mesh.geometry.dispose();
      entry.mesh.material.dispose();
      entry.texture.dispose();
    }
    rec.groundEntity.destroy();
    rec.planeEntity.destroy();
    rec.ground.geometry.dispose();
    rec.ground.material.dispose();
    rec.plane.geometry.dispose();
    rec.plane.material.dispose();
    rec.texture.dispose();
    rec.root.destroy();
  }
}
