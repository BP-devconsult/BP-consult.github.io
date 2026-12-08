import { createSystem } from '@iwsdk/core';
import { orbLook } from './orb-look.js';
import { Orb } from './room-components.js';
import { GLOW_SIZE } from './scene-assets/orb.scene-asset.js';

/**
 * Makes the orbs breathe, grow with sound and show what the agent is doing (orb-look.js says how each state looks).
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
    for (const entity of this.queries.orbs.entities) {
      const orb = entity.object3D;
      if (!orb) continue;
      const core = orb.getObjectByName('core');
      const glow = orb.getObjectByName('glow');
      if (core) { core.scale.setScalar(look.size); core.rotation.y = this.turned; }
      if (glow) glow.scale.setScalar(GLOW_SIZE * look.glow);
    }
  }
}
