import { createSystem } from '@iwsdk/core';
import { Orb } from './room-components.js';
import { GLOW_SIZE } from './scene-assets/orb.scene-asset.js';

/**
 * Makes the orbs breathe slowly and grow with sound: 0 = silent, 1 = loud.
 * The sound is the louder of `level`, which anyone may set, and of `source`, a function that is asked in
 * every frame (the mic test is one).
 */
export class OrbSystem extends createSystem({ orbs: { required: [Orb] } }) {
  init() {
    this.level = 0;
    /** @type {null | (() => number)} */
    this.source = null;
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
    const level = Math.min(1, Math.max(0, Number(this.level) || 0, heard));
    const size = 1 + level * 0.8 + Math.sin(time * 2) * 0.03;
    for (const entity of this.queries.orbs.entities) {
      const orb = entity.object3D;
      if (!orb) continue;
      const core = orb.getObjectByName('core');
      const glow = orb.getObjectByName('glow');
      if (core) { core.scale.setScalar(size); core.rotation.y = time * 0.3; }
      if (glow) glow.scale.setScalar(GLOW_SIZE * size);
    }
  }
}
