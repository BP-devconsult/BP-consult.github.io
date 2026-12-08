import { createSystem, Grabbed, Hovered, Quaternion, Vector3 } from '@iwsdk/core';
import { PanelHandle } from './room-components.js';
import { GRAB_BAR_COLOURS } from './scene-assets/grab-bar.scene-asset.js';

/**
 * The chat panel hangs above its grab bar and goes wherever the bar is dragged.
 * The SDK does the dragging (the scene file gives the bar DistanceGrabbable: point, hold the trigger or pinch,
 * move). This system keeps the panel with the bar and shows whether the bar is pointed at or held.
 * The panel itself cannot be grabbed, so a trigger pull on its message bar only ever opens the keyboard.
 */
export class HandleSystem extends createSystem({ handles: { required: [PanelHandle] } }) {
  init() {
    this.entity = null; // the grab bar
    this.bar = null; // its object in the scene
    this.panel = this.world.getSceneObject('main-panel') || null;
    this.rise = new Vector3(); // the way from the bar to the panel, in the bar's own directions
    this.shown = '';
    this.cleanupFuncs.push(this.queries.handles.subscribe('qualify', (entity) => this.adopt(entity)));
    for (const entity of this.queries.handles.entities) this.adopt(entity);
  }

  adopt(entity) {
    if (this.entity || !entity.object3D) return;
    this.entity = entity;
    this.bar = entity.object3D;
    // Turn first, then tilt and roll: read in this order, the limits in the scene file (no tilt, no roll)
    // leave the bar free to turn all the way round and never tip it.
    this.bar.rotation.order = 'YXZ';
    if (this.panel) {
      this.rise.copy(this.panel.position).sub(this.bar.position).applyQuaternion(new Quaternion().copy(this.bar.quaternion).invert());
    }
  }

  /** 'held' while the bar is being dragged, 'hover' while a ray points at it, 'idle' otherwise. */
  state() {
    if (!this.entity) return 'idle';
    if (this.entity.hasComponent(Grabbed)) return 'held';
    return this.entity.hasComponent(Hovered) ? 'hover' : 'idle';
  }

  update() {
    if (!this.bar) return;
    const state = this.state();
    if (state !== this.shown) {
      this.shown = state;
      const mark = this.bar.getObjectByName('bar');
      if (mark) mark.material.color.set(GRAB_BAR_COLOURS[state]);
    }
    if (!this.panel) return;
    this.panel.quaternion.copy(this.bar.quaternion);
    this.panel.position.copy(this.rise).applyQuaternion(this.bar.quaternion).add(this.bar.position);
  }
}
