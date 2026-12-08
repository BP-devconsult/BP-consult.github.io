import { AudioSystem, PositionalAudio, createSystem } from '@iwsdk/core';
import { Orb } from './room-components.js';

/**
 * Lets the voice come from the orb. Whatever is to be heard as the orb's voice is sent into `bus`; `place`, a sound
 * source that hangs on the orb, plays it from there, so the voice is where the orb is, also after the orb was moved.
 * Until there is an orb, the place is the middle of the floor.
 */
export class VoiceSystem extends createSystem({ orbs: { required: [Orb] } }) {
  init() {
    // The SDK's own listener: the ears, on the person's head. Its audio context is the page's only one.
    this.listener = this.world.getSystem(AudioSystem).listener;
    /** @type {GainNode} Where the voice goes in. */
    this.bus = this.listener.context.createGain();
    /** @type {PositionalAudio} Where the voice comes out. */
    this.place = new PositionalAudio(this.listener);
    this.place.setRefDistance(2); // full strength up to two metres away
    this.place.setRolloffFactor(0.6); // and fading gently beyond
    this.place.setNodeSource(this.bus);
  }

  update() {
    if (this.place.parent) return;
    for (const entity of this.queries.orbs.entities) {
      if (entity.object3D) { entity.object3D.add(this.place); return; }
    }
  }
}
