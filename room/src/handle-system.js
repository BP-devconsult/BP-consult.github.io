import { createSystem, Grabbed, Hovered, Quaternion, Vector3 } from '@iwsdk/core';
import { PanelHandle } from './room-components.js';
import { headOf } from './head.js';
import { GRAB_BAR_COLOURS } from './scene-assets/grab-bar.scene-asset.js';
import { loadPose, savePose } from './windows/store.js';
import { EASE_S, easePose, faceMeAngles, holdInRoom, inFront, needsRescue, turn } from './windows/pose.js';

const BRING_DISTANCE_M = 1.2; // how far in front of the person "Bring the chat here" puts the bar
const BRING_DROP_M = 0.49; // and how far under their eyes: the window's middle then hangs 0.15 m under them
const RESCUE_DELAY_S = 0.2; // how long after a session began the rescue looks

/**
 * The chat panel hangs above its grab bar and goes wherever the bar is dragged.
 * The SDK does the dragging (the scene file gives the bar DistanceGrabbable: point, hold the trigger or pinch,
 * move). The bar turns and tilts with the hand, up to TILT_LIMIT either way, and never rolls. This system keeps
 * the panel with the bar, shows whether the bar is pointed at or held, keeps the bar's place in the browser,
 * and eases the window when the room moves it: "Face me", "Bring the chat here" and the rescue of a chat
 * that is out of reach. The hand wins over every ease.
 * The panel itself cannot be grabbed, so a trigger pull on its message bar only ever opens the keyboard.
 */
export class HandleSystem extends createSystem({ handles: { required: [PanelHandle] } }) {
  init() {
    this.entity = null; // the grab bar
    this.bar = null; // its object in the scene
    this.panel = this.world.getSceneObject('main-panel') || null;
    this.rise = new Vector3(); // the way from the bar to the panel, in the bar's own directions
    this.shown = '';
    this.storage = null; // where the place is kept
    this.say = null; // the chat's notice
    this.keptApplied = false;
    this.wasHeld = false;
    this.clock = 0; // seconds of the frame clock
    this.rescueAt = null; // when the rescue looks at the window, after a session began
    this.ease = null; // { from, to, elapsed } while the room moves the window
    this.head = { position: [0, 0, 0], forward: [0, 0, -1] };
    this.step = { position: [0, 0, 0], yaw: 0, pitch: 0 };
    this.lifted = [0, 0, 0];
    this.inBox = [0, 0, 0]; // a place held in the room box
    this.cleanupFuncs.push(this.queries.handles.subscribe('qualify', (entity) => this.adopt(entity)));
    for (const entity of this.queries.handles.entities) this.adopt(entity);
  }

  adopt(entity) {
    if (this.entity || !entity.object3D) return;
    this.entity = entity;
    this.bar = entity.object3D;
    // Turn first, then tilt and roll: read in this order, rotation.y is the turn and rotation.x the tilt.
    this.bar.rotation.order = 'YXZ';
    if (this.panel) {
      this.rise.copy(this.panel.position).sub(this.bar.position).applyQuaternion(new Quaternion().copy(this.bar.quaternion).invert());
    }
    this.applyKept();
  }

  /**
   * Says where the place is kept and how to tell the person: { storage, notice(title, body) }.
   * The place kept for the window "main" goes on the bar at once, without an ease: the page has only just loaded.
   */
  bind({ storage, notice }) {
    this.storage = storage || null;
    this.say = notice || null;
    this.applyKept();
  }

  applyKept() {
    if (this.keptApplied || !this.bar || !this.storage) return;
    this.keptApplied = true;
    const kept = loadPose(this.storage, 'main');
    if (kept) { this.put(kept); this.follow(); }
  }

  /** The bar's place and turn: { position: [x, y, z], yaw, pitch }. A positive pitch leans the window's top towards the person. */
  pose() {
    const bar = this.bar;
    return { position: bar.position.toArray(), yaw: bar.rotation.y, pitch: bar.rotation.x };
  }

  /** Eases the window so that its middle looks at the head; the bar stays where it is. False, and nothing, while the bar is held. */
  faceMe() {
    if (!this.bar || this.state() === 'held') return false;
    const head = headOf(this.world, this.head);
    this.start(this.bar.position.toArray(), head);
    return true;
  }

  /** Eases the bar to 1.2 m in front of the person, the window's middle 0.15 m under their eyes, turned to face them. False, and nothing, while the bar is held. */
  bringHere() {
    if (!this.bar || this.state() === 'held') return false;
    const head = headOf(this.world, this.head);
    this.start(inFront(head.position, head.forward, BRING_DISTANCE_M, BRING_DROP_M), head);
    return true;
  }

  /** Begins an ease from the pose now to a bar at `wanted` (held in the room box) turned and tilted to look at the head. */
  start(wanted, head) {
    const from = this.pose();
    const position = holdInRoom(wanted, [0, 0, 0]);
    const rise = [this.rise.x, this.rise.y, this.rise.z];
    const angles = faceMeAngles(position, rise, head.position);
    this.ease = { from, to: { position, yaw: angles.yaw, pitch: angles.pitch }, elapsed: 0 };
  }

  /** The caller tells that a session began: once, a little later, the chat is brought back if it is out of reach. */
  sessionStarted() { this.rescueAt = this.clock + RESCUE_DELAY_S; }

  /** True while an ease is under way. */
  get moving() { return this.ease !== null; }

  /** 'held' while the bar is being dragged, 'hover' while a ray points at it, 'idle' otherwise. */
  state() {
    if (!this.entity) return 'idle';
    if (this.entity.hasComponent(Grabbed)) return 'held';
    return this.entity.hasComponent(Hovered) ? 'hover' : 'idle';
  }

  /** Puts the bar at a pose; the place is held in the room box, so nothing the room does leaves the bar under the floor. */
  put(pose) {
    const at = holdInRoom(pose.position, this.inBox);
    this.bar.position.set(at[0], at[1], at[2]);
    this.bar.rotation.set(pose.pitch, pose.yaw, 0);
  }

  /** The panel copies the bar. */
  follow() {
    if (!this.panel) return;
    this.panel.quaternion.copy(this.bar.quaternion);
    this.panel.position.copy(this.rise).applyQuaternion(this.bar.quaternion).add(this.bar.position);
  }

  keep() { if (this.storage) savePose(this.storage, 'main', this.pose()); }

  /** Looks once whether the window is behind the person or too close, and brings it back if so. */
  rescue() {
    const head = headOf(this.world, this.head);
    const pose = this.pose();
    const middle = turn([this.rise.x, this.rise.y, this.rise.z], pose.yaw, pose.pitch, this.lifted);
    for (let i = 0; i < 3; i++) middle[i] += pose.position[i];
    if (!needsRescue(middle, head.position, head.forward)) return;
    if (this.bringHere() && this.say) this.say('Chat moved', 'The chat was behind you or too close, so it moved in front of you.');
  }

  update(delta) {
    if (!this.bar) return;
    this.clock += delta;
    const state = this.state();
    if (state !== this.shown) {
      this.shown = state;
      const mark = this.bar.getObjectByName('bar');
      if (mark) mark.material.color.set(GRAB_BAR_COLOURS[state]);
    }
    const held = state === 'held';
    if (held) this.ease = null; // the hand wins
    else if (this.wasHeld) this.keep();
    this.wasHeld = held;
    if (!held && this.rescueAt !== null && this.clock >= this.rescueAt) {
      this.rescueAt = null;
      this.rescue();
    }
    if (this.ease) {
      const ease = this.ease;
      ease.elapsed += delta;
      if (ease.elapsed >= EASE_S) {
        this.put(ease.to);
        this.ease = null;
        this.keep();
      } else {
        this.put(easePose(ease.from, ease.to, ease.elapsed / EASE_S, this.step));
      }
    }
    this.follow();
  }
}
