import { createSystem, DomeGradient } from '@iwsdk/core';
import { FloorDisc } from './room-components.js';
import { paintFloor } from './scene-assets/floor.scene-asset.js';
import { domeFor, spaceNames } from './spaces.js';

/**
 * Applies one of the room's spaces to the sky dome of the level and to the floor.
 * In passthrough (an immersive-ar session) the SDK hides the dome and the floor by itself and brings them back afterwards.
 */
export class SpaceSystem extends createSystem({ floors: { required: [FloorDisc] } }) {
  init() {
    this.space = null;
    this.floor = true;
    this.queries.floors.subscribe('qualify', (entity) => this.dress(entity));
    this.setEnvironment(spaceNames[0]);
  }

  /** Switches to the space called `name`. Returns false for a name the room does not know. */
  setEnvironment(name) {
    const colours = domeFor(name);
    if (!colours) return false;
    const root = this.world.activeLevel.value;
    if (!root.hasComponent(DomeGradient)) root.addComponent(DomeGradient, { dither: true });
    root.getVectorView(DomeGradient, 'sky').set(colours.sky);
    root.getVectorView(DomeGradient, 'equator').set(colours.equator);
    root.getVectorView(DomeGradient, 'ground').set(colours.ground);
    this.space = name;
    for (const entity of this.queries.floors.entities) this.dress(entity);
    return true;
  }

  /** Shows or hides the floor. */
  setFloor(on) {
    this.floor = !!on;
    for (const entity of this.queries.floors.entities) this.dress(entity);
    return this.floor;
  }

  dress(entity) {
    const object = entity.object3D;
    if (!object) return;
    object.visible = this.floor;
    const colours = domeFor(this.space);
    if (colours) paintFloor(object, colours.floor);
  }
}
