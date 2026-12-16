// The frame of every window: a title bar to grab, the buttons and the body, wired to the window model and the scene.
import {
  BufferGeometry, CanvasTexture, DistanceGrabbable, Float32BufferAttribute, Grabbed, Group, Hovered, LineBasicMaterial, LineLoop, Mesh,
  MeshBasicMaterial, MovementMode, PlaneGeometry, Quaternion, RayInteractable, SRGBColorSpace, Vector3, createSystem,
} from '@iwsdk/core';
import { headOf } from './head.js';
import { GRAB_BAR_COLOURS } from './scene-assets/grab-bar.scene-asset.js';
import { onPress } from './ui/press.js';
import { TILE_CHARS, TILE_H_M, TILE_W_M, dockLayout, dockPlace } from './windows/dock.js';
import {
  BAR_HEIGHT_M, BUTTON_M, GRIP_M, barFromWindow, barLayout, barRise, bringPlace, buttonsOf, fitTitle, floorLift, gripCenter,
  resizeKeepingCorner, titleOf, widthFromGrip, windowFromBar,
} from './windows/frame.js';
import { EASE_S, anglesOf, clampTilt, easePose, faceMeAngles, needsRescue, rotOf, turn } from './windows/pose.js';

const RESCUE_DELAY_S = 0.2; // how long after a session began the rescue looks
const MOVE_EPSILON_M = 0.001; // a record this far from its bar (or more) is eased there
const TURN_EPSILON = (0.1 * Math.PI) / 180; // and so is one this many radians from it
const LIFT_EPSILON_M = 0.0005; // a window that must rise less than this is not lifted
const RESIZE_EPSILON_M = 0.0005; // a grip let go this near the old width (or nearer) changes nothing
const MOST_TILES = 20;
const TILE_PX_PER_M = 800;
const TITLE_HEIGHT_M = 0.04;
const TITLE_PX_PER_M = 800;
const TITLE_INK = '#1d1f24';
const BUTTON_FILL = '#3a3f4b';
const BUTTON_INK = '#fafaf7';
// The SDK clamps in Euler angles. Tipped past upright they flip (the turn by 180 degrees, the roll by 180 degrees), and
// a roll held at 0 would then turn the window to face backward. So the SDK is let go wide here; this system holds the
// tilt at its limit and takes the roll out, from the quaternion (see holdTilt).
const GRIP_GRAB = {
  movementMode: MovementMode.MoveFromTarget, rotate: false, scale: false, translateMin: [-10, 0.15, -10], translateMax: [10, 3, 10],
};
const GRAB = {
  movementMode: MovementMode.MoveFromTarget, rotateMin: [-Math.PI, -4, -Math.PI], rotateMax: [Math.PI, 4, Math.PI], scale: false,
  translateMin: [-10, 0.15, -10], translateMax: [10, 3, 10],
};

const turnBetween = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** The picture on a button: a dark square with a light sign, drawn once. */
function buttonTexture(name) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const g = canvas.getContext('2d');
  g.fillStyle = BUTTON_FILL;
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = BUTTON_INK;
  g.lineWidth = 5;
  g.lineCap = 'round';
  g.beginPath();
  if (name === 'close') {
    g.moveTo(20, 20); g.lineTo(44, 44); g.moveTo(44, 20); g.lineTo(20, 44);
  } else if (name === 'minimize') { // one light line low in the square
    g.moveTo(18, 44); g.lineTo(46, 44);
  } else if (name === 'grip') { // a light corner
    g.moveTo(46, 20); g.lineTo(46, 46); g.lineTo(20, 46);
  } else { // face: two rings, a window that looks at you
    g.arc(32, 32, 18, 0, Math.PI * 2); g.moveTo(40, 32); g.arc(32, 32, 8, 0, Math.PI * 2);
  }
  g.stroke();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/**
 * Gives every window of the window model its frame: a title bar that a hand or a controller grabs to move, turn and
 * tilt the window, a Face me button, a Minimize button, a Close button where the window can be closed, a grip on the lower right corner that resizes it, the dock of minimized windows, and a body that content hangs on.
 * The rules (where things sit, what a grab makes of a pose) are in windows/frame.js; this is the wiring to the scene.
 * The bar is the one thing the SDK moves. The body and the buttons follow it in every frame and are not its children,
 * so that a press on a button never starts a grab of the bar.
 */
export class FrameSystem extends createSystem({}) {
  init() {
    this.model = null;
    this.say = null;
    this.frames = new Map(); // id -> frame
    this.list = []; // the same frames in one plain array, for the loop of every frame
    this.listeners = new Set();
    this.clock = 0;
    this.rescueAt = null;
    this.head = { position: [0, 0, 0], forward: [0, 0, -1] };
    this.step = { position: [0, 0, 0], yaw: 0, pitch: 0 };
    this.made = { pos: [0, 0, 0], rot: [0, 0, 0, 1] };
    this.quat = [0, 0, 0, 1]; // scratch: a bar's turn
    this.read = { yaw: 0, pitch: 0 }; // scratch: the angles read from it
    this.at = [0, 0, 0]; // scratch: a bar's place
    this.back = { position: [0, 0, 0], yaw: 0, pitch: 0 };
    this.v = new Vector3();
    this.cleanup = null;
    this.settling = null; // the frame whose grip was just let go: the model's two changes do not move it by themselves
    this.offset = [0, 0]; // scratch: the grip's place from the noted corner
    this.corner = new Vector3(); // scratch: a window's upper left corner
    this.gripAt = [0, 0, 0]; // scratch: the way from a window's middle to its grip
    this.tiles = []; // the twenty tiles of the dock, made once in bind
    this.tilePressed = null; // the window whose tile was pressed, until the next frame
    // The bar buttons pressed since the last frame, as pairs of window id and button name. A press is acted on in the next
    // frame, not inside the pointer event: Minimize and Close take listeners off the very button whose listeners the
    // pointer code is still calling, and it calls them from a list it does not copy.
    this.barPresses = [];
    this.tiled = []; // the ids the tiles show, in order
    this.tileSpots = []; // where the tiles are in the dock's own directions
    this.dockPose = { position: [0, 0, 0], yaw: 0, pitch: 0 };
    this.dockFrom = { position: [0, 0, 0], yaw: 0, pitch: 0 };
    this.dockStep = { position: [0, 0, 0], yaw: 0, pitch: 0 };
    this.dockEase = null; // { elapsed } while the dock eases to a new place
    this.tileQuat = [0, 0, 0, 1];
    this.tileAt = [0, 0, 0];
  }

  /**
   * Says where the windows are and how to tell the person: { model, notice(title, body) }. Once.
   * The frames follow every change the model tells; a load or an apply, which tell nothing, are followed by sync().
   */
  bind({ model, notice }) {
    this.model = model;
    this.say = notice || null;
    this.makeTiles();
    this.cleanup = model.onChange((kind, what) => {
      if (kind === 'remove') this.drop(what.id);
      else this.follow(what);
      this.updateDock();
    });
    this.cleanupFuncs.push(() => { if (this.cleanup) this.cleanup(); });
    this.sync();
  }

  /** Makes the frames match the model: a new window gets its frame, a gone one loses it, a moved one eases to its place. */
  sync() {
    if (!this.model) return;
    const list = this.model.list();
    const ids = new Set(list.map((p) => p.id));
    for (const id of [...this.frames.keys()]) if (!ids.has(id)) this.drop(id);
    for (const placement of list) this.follow(placement);
    this.updateDock();
  }

  /** The frame ids, in the order of the model. */
  ids() { return this.model ? this.model.list().map((p) => p.id).filter((id) => this.frames.has(id)) : []; }

  /** The window's body: an entity at the window's middle that content hangs on, facing +z. */
  body(id) { return this.frames.get(id)?.body ?? null; }

  /**
   * Listens for frames made and gone.
   * @param {(event: 'added' | 'resized' | 'removed', id: string) => void} fn
   * @returns {() => void} takes the listener off
   */
  onFrame(fn) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  /**
   * Gives a window the title of a name, and its dock tile a text of its own in place of that title (null: the tile shows the title).
   * A call without `tile` takes such a text away again. False for an unknown window.
   */
  setTitle(id, name, tile = null) {
    const frame = this.frames.get(id);
    if (!frame) return false;
    frame.name = name;
    frame.tile = tile;
    this.drawTitle(frame);
    this.updateDock();
    return true;
  }

  /** What a button does. False for an unknown window or a name the window has no button for. */
  press(id, name) {
    const frame = this.frames.get(id);
    if (!frame || !buttonsOf(frame.what).includes(name)) return false;
    if (name === 'face') return this.faceMe(id);
    if (name === 'minimize') return this.model.minimize(id) !== null;
    if (name === 'close') return this.model.close(id);
    return false;
  }

  /**
   * A tile's press: the window comes back where it was, and is brought in front of the person when that place is behind them or too close.
   * @param {string} id the window
   * @returns {boolean} false, and nothing, for an unknown window or one that is not minimized
   */
  restore(id) {
    const placement = this.model.get(id);
    if (!placement || placement.state !== 'minimized') return false;
    this.model.restore(id);
    headOf(this.world, this.head);
    if (needsRescue(placement.pos, this.head.position, this.head.forward)) this.bringHere(id);
    return true;
  }

  /** Eases the window so that its middle looks at the head; the bar stays. False, and nothing, for an unknown, minimized or held window. */
  faceMe(id) {
    const frame = this.frames.get(id);
    if (!frame || frame.hidden || this.stateOf(frame) === 'held') return false;
    headOf(this.world, this.head);
    const position = frame.barObj.position.toArray();
    this.startEase(frame, position, faceMeAngles(position, barRise(frame.size), this.head.position), true);
    return true;
  }

  /** Eases the bar to 1.2 m in front of the person, the window's middle 0.15 m under their eyes, turned to face them. False, and nothing, as faceMe. */
  bringHere(id, k = 0) {
    const frame = this.frames.get(id);
    if (!frame || frame.hidden || this.stateOf(frame) === 'held') return false;
    headOf(this.world, this.head);
    const position = bringPlace(this.head.position, this.head.forward, frame.size, k);
    this.startEase(frame, position, faceMeAngles(position, barRise(frame.size), this.head.position), true);
    return true;
  }

  /** The caller tells that a session began: once, a little later, the windows out of reach are brought in front of the person. */
  sessionStarted() { this.rescueAt = this.clock + RESCUE_DELAY_S; }

  /** The bar's place and turn: { position, yaw, pitch }, or null for an unknown window. */
  pose(id) {
    const frame = this.frames.get(id);
    if (!frame) return null;
    const angles = this.anglesOfBar(frame.barObj);
    return { position: frame.barObj.position.toArray(), yaw: angles.yaw, pitch: angles.pitch };
  }

  /** 'held' while a hand holds the bar, 'hover' while a ray is on it, 'idle' otherwise, or null for an unknown window. */
  state(id) {
    const frame = this.frames.get(id);
    return frame ? this.stateOf(frame) : null;
  }

  /** Where in the room the middle of 'bar', 'title' or a button of that name is; null when the window has no such part. */
  point(id, part) {
    const frame = this.frames.get(id);
    if (!frame || frame.hidden) return null;
    if (part === 'grip') return frame.grip.mesh.position.toArray();
    let offset = null;
    if (part === 'bar') offset = [0, 0, 0];
    else if (part === 'title') offset = frame.layout.title.center;
    else offset = frame.layout.buttons.find((b) => b.name === part)?.center ?? null;
    if (!offset) return null;
    return this.v.set(offset[0], offset[1], offset[2]).applyQuaternion(frame.barObj.quaternion).add(frame.barObj.position).toArray();
  }

  /** True while the room moves the window by an ease. */
  moving(id) { return this.frames.get(id)?.ease != null; }

  /** The size a frame is built at, or null for an unknown window. */
  size(id) {
    const frame = this.frames.get(id);
    return frame ? [...frame.size] : null;
  }

  /** The width the outline shows while the grip is held, else null. */
  outline(id) { return this.frames.get(id)?.outlineWidth ?? null; }

  /** The ids the dock's tiles show, in order. */
  dockIds() { return [...this.tiled]; }

  /** Whether the dock shows at least one tile. */
  dockShown() { return this.tiled.length > 0; }

  /** Where in the room the middle of a window's tile is, or null when the dock has no tile for it. */
  dockPoint(id) {
    const i = this.tiled.indexOf(id);
    return i < 0 ? null : this.tiles[i].mesh.position.toArray();
  }

  // ---- making and dropping frames ----

  stateOf(frame) {
    if (frame.bar.hasComponent(Grabbed)) return 'held';
    return frame.bar.hasComponent(Hovered) ? 'hover' : 'idle';
  }

  tell(event, id) { for (const fn of [...this.listeners]) fn(event, id); }

  /** The frame of a placement the model told about or listed: made, shown or hidden, or eased to the record's place. */
  follow(placement) {
    let frame = this.frames.get(placement.id);
    const open = placement.state === 'open';
    if (!frame) {
      frame = this.make(placement);
      this.frames.set(placement.id, frame);
      this.list.push(frame);
      this.putAt(frame, placement);
      this.layoutFollow(frame);
      if (!open) this.hide(frame, true);
      this.tell('added', placement.id);
      return;
    }
    const resized = placement.size[0] !== frame.size[0] || placement.size[1] !== frame.size[1];
    if (resized) this.rebuild(frame, placement.size);
    this.followPose(frame, placement, resized);
    if (resized) this.tell('resized', placement.id);
  }

  /** The place part of follow(): hides, shows, puts at once after a new size, or eases to the record's place. */
  followPose(frame, placement, resized) {
    if (placement.state !== 'open') { this.hide(frame, true); return; }
    if (frame.hidden) { this.hide(frame, false); this.putAt(frame, placement); return; }
    if (this.settling === frame || this.stateOf(frame) === 'held') return;
    if (resized) { this.putAt(frame, placement); this.layoutFollow(frame); return; }
    barFromWindow(placement.pos, placement.rot, frame.size, this.back);
    const from = frame.barObj;
    const angles = this.anglesOfBar(from);
    const far = Math.hypot(from.position.x - this.back.position[0], from.position.y - this.back.position[1], from.position.z - this.back.position[2]) > MOVE_EPSILON_M
      || turnBetween(angles.yaw, this.back.yaw) > TURN_EPSILON || Math.abs(angles.pitch - this.back.pitch) > TURN_EPSILON;
    if (far) this.startEase(frame, this.back.position, this.back, false);
  }

  /** Puts a frame's bar at the place the record says, at once. */
  putAt(frame, placement) {
    barFromWindow(placement.pos, placement.rot, frame.size, this.back);
    this.put(frame, this.back);
    frame.ease = null;
  }

  make(placement) {
    const size = [...placement.size];
    const buttons = buttonsOf(placement.what);
    const layout = barLayout(size, buttons);
    const frame = {
      id: placement.id, what: { ...placement.what }, name: '', tile: null, size, layout, hidden: false, ease: null, wasHeld: false,
      shown: '', riseY: barRise(size)[1], buttons: [], resources: [], gripHeld: false,
    };
    // The bar: a plate and the title, grabbed and moved by the SDK.
    const barObj = new Group();
    barObj.rotation.order = 'YXZ';
    const plate = new Mesh(new PlaneGeometry(size[0], BAR_HEIGHT_M), new MeshBasicMaterial({ color: GRAB_BAR_COLOURS.idle, toneMapped: false }));
    plate.name = 'bar';
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(8, Math.ceil(layout.title.width * TITLE_PX_PER_M));
    canvas.height = Math.round(TITLE_HEIGHT_M * TITLE_PX_PER_M);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const title = new Mesh(new PlaneGeometry(layout.title.width, TITLE_HEIGHT_M), new MeshBasicMaterial({ map: texture, transparent: true, toneMapped: false }));
    title.name = 'title';
    title.position.set(layout.title.center[0], layout.title.center[1], layout.title.center[2]);
    barObj.add(plate, title);
    frame.barObj = barObj;
    frame.plate = plate;
    frame.canvas = canvas;
    frame.texture = texture;
    frame.drawn = null;
    frame.titleMesh = title;
    frame.resources.push(plate, title);
    frame.bar = this.world.createTransformEntity(barObj);
    frame.bar.addComponent(RayInteractable);
    frame.bar.addComponent(DistanceGrabbable, GRAB);
    // The buttons: entities of their own.
    for (const spec of layout.buttons) {
      const mesh = new Mesh(new PlaneGeometry(BUTTON_M, BUTTON_M), new MeshBasicMaterial({ map: buttonTexture(spec.name), toneMapped: false }));
      mesh.name = 'button-' + spec.name;
      const entity = this.world.createTransformEntity(mesh);
      entity.addComponent(RayInteractable);
      const stop = onPress(mesh, () => this.barPresses.push(frame.id, spec.name)); // acted on in the next frame, not inside the pointer event
      frame.buttons.push({ name: spec.name, entity, mesh, offset: new Vector3(spec.center[0], spec.center[1], spec.center[2]), stop });
      frame.resources.push(mesh);
    }
    // The grip: an entity of its own on the lower right corner, and the outline that shows what it would make.
    const gripMesh = new Mesh(new PlaneGeometry(GRIP_M, GRIP_M), new MeshBasicMaterial({ map: buttonTexture('grip'), toneMapped: false }));
    gripMesh.name = 'grip';
    gripCenter(size, this.gripAt);
    frame.grip = { mesh: gripMesh, entity: this.world.createTransformEntity(gripMesh), offset: new Vector3(this.gripAt[0], this.gripAt[1], this.gripAt[2]) };
    frame.grip.entity.addComponent(RayInteractable);
    frame.grip.entity.addComponent(DistanceGrabbable, GRIP_GRAB);
    frame.resources.push(gripMesh);
    const corners = new BufferGeometry();
    corners.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, -1, 0, 0, -1, 0], 3));
    frame.outlineMesh = new LineLoop(corners, new LineBasicMaterial({ color: BUTTON_INK, toneMapped: false }));
    frame.outlineMesh.visible = false;
    frame.outlineMesh.frustumCulled = false;
    frame.outline = this.world.createTransformEntity(frame.outlineMesh);
    frame.outlineWidth = null;
    frame.corner = new Vector3();
    frame.turnBack = new Quaternion();
    // The body: content of a later task hangs on it.
    frame.body = this.world.createTransformEntity(new Group());
    this.drawTitle(frame);
    this.layoutFollow(frame);
    return frame;
  }

  /** Builds a frame anew at a new size, at once: the plate, the title, the buttons' places, the grip's place and the way from the bar to the middle. */
  rebuild(frame, size) {
    frame.size[0] = size[0];
    frame.size[1] = size[1];
    frame.layout = barLayout(frame.size, frame.buttons.map((b) => b.name));
    frame.riseY = barRise(frame.size)[1];
    const { layout } = frame;
    frame.plate.geometry.dispose();
    frame.plate.geometry = new PlaneGeometry(frame.size[0], BAR_HEIGHT_M);
    const title = frame.titleMesh;
    title.geometry.dispose();
    title.geometry = new PlaneGeometry(layout.title.width, TITLE_HEIGHT_M);
    title.position.set(layout.title.center[0], layout.title.center[1], layout.title.center[2]);
    frame.texture.dispose();
    frame.canvas.width = Math.max(8, Math.ceil(layout.title.width * TITLE_PX_PER_M));
    frame.texture = new CanvasTexture(frame.canvas);
    frame.texture.colorSpace = SRGBColorSpace;
    title.material.map = frame.texture;
    title.material.needsUpdate = true;
    frame.drawn = null;
    this.drawTitle(frame);
    frame.buttons.forEach((button, i) => button.offset.set(layout.buttons[i].center[0], layout.buttons[i].center[1], layout.buttons[i].center[2]));
    gripCenter(frame.size, this.gripAt);
    frame.grip.offset.set(this.gripAt[0], this.gripAt[1], this.gripAt[2]);
  }

  /** Draws the title again; only when the text changed. */
  drawTitle(frame) {
    const text = fitTitle(titleOf(frame.what, frame.name), frame.layout.title.chars);
    if (text === frame.drawn) return;
    frame.drawn = text;
    const g = frame.canvas.getContext('2d');
    g.clearRect(0, 0, frame.canvas.width, frame.canvas.height);
    g.fillStyle = TITLE_INK;
    g.font = `bold ${Math.round(frame.canvas.height * 0.68)}px sans-serif`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(text, 0, frame.canvas.height / 2 + 1);
    frame.texture.needsUpdate = true;
  }

  /** Shows or hides a frame: its three kinds of entity, and what a ray can hit. */
  hide(frame, hidden) {
    if (frame.hidden === hidden) return;
    frame.hidden = hidden;
    frame.ease = null;
    const touchable = [frame.bar, frame.grip.entity, ...frame.buttons.map((b) => b.entity)];
    for (const entity of [frame.body, ...touchable]) entity.object3D.visible = !hidden;
    if (hidden) { frame.outlineMesh.visible = false; frame.outlineWidth = null; }
    for (const entity of touchable) {
      if (hidden && entity.hasComponent(RayInteractable)) entity.removeComponent(RayInteractable);
      if (!hidden && !entity.hasComponent(RayInteractable)) entity.addComponent(RayInteractable);
    }
  }

  drop(id) {
    const frame = this.frames.get(id);
    if (!frame) return;
    this.frames.delete(id);
    this.list.splice(this.list.indexOf(frame), 1);
    for (const button of frame.buttons) { button.stop(); button.entity.destroy(); }
    frame.body.destroy();
    frame.grip.entity.destroy();
    frame.outline.destroy();
    frame.outlineMesh.geometry.dispose();
    frame.outlineMesh.material.dispose();
    frame.bar.destroy();
    for (const mesh of frame.resources) {
      mesh.geometry.dispose();
      mesh.material.map?.dispose();
      mesh.material.dispose();
    }
    this.tell('removed', id);
  }

  // ---- moving ----

  /** Begins an ease from the bar's pose now to the bar at `position`, turned and tilted as `angles` say. */
  startEase(frame, position, angles, lift) {
    const bar = frame.barObj;
    const to = { position: [position[0], position[1], position[2]], yaw: angles.yaw, pitch: angles.pitch };
    if (lift) {
      windowFromBar(to.position, to.yaw, to.pitch, frame.size, this.made);
      to.position[1] += floorLift(this.made.pos, this.made.rot, frame.size);
    }
    const now = this.anglesOfBar(bar);
    frame.ease = { from: { position: bar.position.toArray(), yaw: now.yaw, pitch: now.pitch }, to, elapsed: 0 };
  }

  /** Puts a frame's bar at a pose. */
  put(frame, pose) {
    frame.barObj.position.set(pose.position[0], pose.position[1], pose.position[2]);
    frame.barObj.rotation.set(pose.pitch, pose.yaw, 0);
  }

  /** The bar's turn and tilt, read from its quaternion (its Euler angles flip when a hand tips it past upright). Scratch: copy before the next call. */
  anglesOfBar(bar) {
    const q = bar.quaternion;
    this.quat[0] = q.x; this.quat[1] = q.y; this.quat[2] = q.z; this.quat[3] = q.w;
    return anglesOf(this.quat, this.read);
  }

  /** The window that hangs from the bar as it is now, with the tilt held at its limit. Fills this.made. */
  windowOf(frame) {
    const bar = frame.barObj;
    const angles = this.anglesOfBar(bar);
    this.at[0] = bar.position.x; this.at[1] = bar.position.y; this.at[2] = bar.position.z;
    windowFromBar(this.at, angles.yaw, clampTilt(angles.pitch), frame.size, this.made);
    return angles;
  }

  /** While a hand holds the bar: the bar is turned and tilted, never rolled, and a tilt past its limit is brought back to the limit. */
  holdTilt(frame) {
    const angles = this.anglesOfBar(frame.barObj);
    frame.barObj.rotation.set(clampTilt(angles.pitch), angles.yaw, 0);
  }

  /** Writes the bar's pose into the model as the window's place and turn. */
  keep(frame) {
    this.windowOf(frame);
    this.model.move(frame.id, this.made.pos, this.made.rot);
  }

  /** A hand let go of the bar: the window is kept where it is, or first lifted off the floor. */
  released(frame) {
    const bar = frame.barObj;
    const angles = this.windowOf(frame);
    const lift = floorLift(this.made.pos, this.made.rot, frame.size);
    if (lift > LIFT_EPSILON_M) {
      this.startEase(frame, bar.position.toArray(), { yaw: angles.yaw, pitch: clampTilt(angles.pitch) }, false);
      frame.ease.to.position[1] += lift;
    } else this.keep(frame);
  }

  /** Brings every window that is behind the person or too close in front of them, once. */
  rescue() {
    headOf(this.world, this.head);
    let brought = 0;
    for (const id of this.model.order()) {
      const frame = this.frames.get(id);
      const placement = this.model.get(id);
      if (!frame || !placement || frame.hidden || this.stateOf(frame) === 'held') continue;
      if (needsRescue(placement.pos, this.head.position, this.head.forward) && this.bringHere(id, brought)) brought++;
    }
    this.rescueDock();
    if (brought === 1 && this.say) this.say('Window moved', 'A window was behind you or too close, so it moved in front of you.');
    else if (brought > 1 && this.say) this.say('Windows moved', 'Some windows were behind you or too close, so they moved in front of you.');
  }

  /** The body and the buttons go where the bar says: the same turn, and the way from the bar turned by it. */
  layoutFollow(frame) {
    const bar = frame.barObj;
    const body = frame.body.object3D;
    body.quaternion.copy(bar.quaternion);
    body.position.set(0, frame.riseY, 0).applyQuaternion(bar.quaternion).add(bar.position);
    for (const button of frame.buttons) {
      button.mesh.quaternion.copy(bar.quaternion);
      button.mesh.position.copy(button.offset).applyQuaternion(bar.quaternion).add(bar.position);
    }
    if (!frame.gripHeld) { // a held grip is the hand's; a free one sits on the corner
      const grip = frame.grip.mesh;
      grip.quaternion.copy(bar.quaternion);
      grip.position.copy(frame.grip.offset).applyQuaternion(bar.quaternion).add(body.position);
    }
  }

  /** A hand took the grip: the body's upper left corner and the window's turn are noted, and the outline appears on it. */
  gripStarted(frame) {
    const body = frame.body.object3D;
    frame.corner.set(-frame.size[0] / 2, frame.size[1] / 2, 0).applyQuaternion(body.quaternion).add(body.position);
    frame.turnBack.copy(body.quaternion).invert();
    frame.outlineMesh.position.copy(frame.corner);
    frame.outlineMesh.quaternion.copy(body.quaternion);
    frame.outlineMesh.visible = true;
  }

  /** While the grip is held: the width its place gives, shown by the outline. The window and the model wait. */
  gripMoved(frame) {
    this.v.copy(frame.grip.mesh.position).sub(frame.corner).applyQuaternion(frame.turnBack);
    this.offset[0] = this.v.x;
    this.offset[1] = this.v.y;
    const width = widthFromGrip(this.offset, frame.size);
    frame.outlineWidth = width;
    frame.outlineMesh.scale.set(width, (width * frame.size[1]) / frame.size[0], 1);
  }

  /** The grip was let go: when the width changed, the window gets it and keeps its upper left corner. */
  gripEnded(frame) {
    const width = frame.outlineWidth;
    frame.outlineMesh.visible = false;
    frame.outlineWidth = null;
    const placement = this.model.get(frame.id);
    if (width === null || !placement || Math.abs(width - frame.size[0]) <= RESIZE_EPSILON_M) return;
    const r = resizeKeepingCorner(placement.pos, placement.rot, placement.size, width);
    this.settling = frame;
    try {
      this.model.resize(frame.id, width);
      this.model.move(frame.id, r.pos, placement.rot);
    } finally {
      this.settling = null;
    }
    const kept = this.model.get(frame.id);
    if (kept) { this.putAt(frame, kept); this.layoutFollow(frame); }
  }

  // ---- the dock ----

  /** Makes the twenty tiles, hidden and not hit by a ray. */
  makeTiles() {
    for (let i = 0; i < MOST_TILES; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(TILE_W_M * TILE_PX_PER_M);
      canvas.height = Math.round(TILE_H_M * TILE_PX_PER_M);
      const texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      const mesh = new Mesh(new PlaneGeometry(TILE_W_M, TILE_H_M), new MeshBasicMaterial({ map: texture, toneMapped: false }));
      mesh.name = 'tile';
      mesh.visible = false;
      const tile = { mesh, canvas, texture, entity: this.world.createTransformEntity(mesh), drawn: null, id: null };
      tile.stop = onPress(mesh, () => { if (tile.id) this.tilePressed = tile.id; }); // acted on in the next frame, not inside the pointer event
      this.tiles.push(tile);
    }
    this.cleanupFuncs.push(() => {
      for (const tile of this.tiles) { tile.stop(); tile.entity.destroy(); tile.mesh.geometry.dispose(); tile.texture.dispose(); tile.mesh.material.dispose(); }
    });
  }

  /** Draws a tile's title again; only when the text changed. */
  drawTile(tile, text) {
    if (text === tile.drawn) return;
    tile.drawn = text;
    const g = tile.canvas.getContext('2d');
    g.fillStyle = BUTTON_FILL;
    g.fillRect(0, 0, tile.canvas.width, tile.canvas.height);
    g.fillStyle = BUTTON_INK;
    g.font = `bold ${Math.round(tile.canvas.height * 0.5)}px sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, tile.canvas.width / 2, tile.canvas.height / 2 + 1);
    tile.texture.needsUpdate = true;
  }

  /** The tiles show the model's dock in its order. Called after every change of the model and after sync(). */
  updateDock() {
    if (!this.model || this.tiles.length === 0) return;
    const list = this.model.dock().slice(0, MOST_TILES);
    const was = this.tiled.length;
    this.tiled = list.map((p) => p.id);
    this.tileSpots = dockLayout(list.length);
    for (let i = 0; i < this.tiles.length; i++) {
      const tile = this.tiles[i];
      const shown = i < list.length;
      tile.id = shown ? list[i].id : null;
      tile.mesh.visible = shown;
      const entity = tile.entity;
      if (shown) {
        const frame = this.frames.get(list[i].id);
        this.drawTile(tile, fitTitle(frame?.tile ?? titleOf(list[i].what, frame?.name), TILE_CHARS));
        if (!entity.hasComponent(RayInteractable)) entity.addComponent(RayInteractable);
      } else if (entity.hasComponent(RayInteractable)) entity.removeComponent(RayInteractable);
    }
    if (list.length === 0) { this.dockEase = null; return; }
    headOf(this.world, this.head);
    if (was === 0) {
      dockPlace(this.head.position, this.head.forward, this.dockPose);
      this.dockEase = null;
    } else if (list.length > was) this.rescueDock();
    this.layoutDock();
  }

  /** Eases the dock in front of the person when its middle is behind them or too close. */
  rescueDock() {
    if (this.tiled.length === 0 || this.dockEase) return;
    headOf(this.world, this.head);
    if (!needsRescue(this.dockPose.position, this.head.position, this.head.forward)) return;
    const pose = this.dockPose;
    this.dockFrom.position[0] = pose.position[0]; this.dockFrom.position[1] = pose.position[1]; this.dockFrom.position[2] = pose.position[2];
    this.dockFrom.yaw = pose.yaw;
    this.dockFrom.pitch = pose.pitch;
    this.dockEase = { elapsed: 0, to: dockPlace(this.head.position, this.head.forward) };
  }

  /** Puts the shown tiles at their places about the dock's pose. */
  layoutDock() {
    const pose = this.dockPose;
    rotOf(pose.yaw, pose.pitch, this.tileQuat);
    for (let i = 0; i < this.tileSpots.length; i++) {
      const mesh = this.tiles[i].mesh;
      turn(this.tileSpots[i], pose.yaw, pose.pitch, this.tileAt);
      mesh.position.set(pose.position[0] + this.tileAt[0], pose.position[1] + this.tileAt[1], pose.position[2] + this.tileAt[2]);
      mesh.quaternion.set(this.tileQuat[0], this.tileQuat[1], this.tileQuat[2], this.tileQuat[3]);
    }
  }

  update(delta) {
    if (!this.model) return;
    this.clock += delta;
    if (this.rescueAt !== null && this.clock >= this.rescueAt) {
      this.rescueAt = null;
      this.rescue();
    }
    if (this.tilePressed !== null) {
      const id = this.tilePressed;
      this.tilePressed = null;
      this.restore(id);
    }
    if (this.barPresses.length > 0) {
      for (let i = 0; i < this.barPresses.length; i += 2) this.press(this.barPresses[i], this.barPresses[i + 1]);
      this.barPresses.length = 0;
    }
    if (this.dockEase) {
      const ease = this.dockEase;
      ease.elapsed += delta;
      const done = ease.elapsed >= EASE_S;
      easePose(this.dockFrom, ease.to, done ? 1 : ease.elapsed / EASE_S, this.dockStep);
      const pose = this.dockPose;
      pose.position[0] = this.dockStep.position[0]; pose.position[1] = this.dockStep.position[1]; pose.position[2] = this.dockStep.position[2];
      pose.yaw = this.dockStep.yaw;
      pose.pitch = this.dockStep.pitch;
      if (done) this.dockEase = null;
      this.layoutDock();
    }
    for (let i = 0; i < this.list.length; i++) {
      const frame = this.list[i];
      if (frame.hidden) continue;
      const gripHeld = frame.grip.entity.hasComponent(Grabbed);
      if (gripHeld) {
        if (!frame.gripHeld) { frame.gripHeld = true; this.gripStarted(frame); }
        this.gripMoved(frame);
      } else if (frame.gripHeld) {
        frame.gripHeld = false;
        this.gripEnded(frame);
      }
      const state = this.stateOf(frame);
      if (state !== frame.shown) {
        frame.shown = state;
        frame.plate.material.color.set(GRAB_BAR_COLOURS[state]);
      }
      const held = state === 'held';
      if (held) { frame.ease = null; this.holdTilt(frame); } // the hand wins
      else if (frame.wasHeld) this.released(frame);
      frame.wasHeld = held;
      const ease = frame.ease;
      if (ease) {
        ease.elapsed += delta;
        if (ease.elapsed >= EASE_S) {
          this.put(frame, ease.to);
          frame.ease = null;
          this.keep(frame);
        } else {
          this.put(frame, easePose(ease.from, ease.to, ease.elapsed / EASE_S, this.step));
        }
      }
      this.layoutFollow(frame);
    }
  }
}
