import { createSystem } from '@iwsdk/core';
import { createControls } from './controls.js';

/**
 * Looks at the controllers in every frame and does what controls.js says:
 * A or X held is the talk button, B or Y Settings, the right thumbstick glides the chat.
 */
export class ControlsSystem extends createSystem({}) {
  init() {
    this.controls = null;
  }

  /** Says what the buttons do: { talk(held), settings(), scroll(rows), offset() }. */
  bind({ talk, settings, scroll, offset }) {
    this.controls = createControls({ talk, settings, scroll, offset, inSession: () => this.xrManager.isPresenting });
  }

  update(delta, time) {
    if (this.controls) this.controls.poll(this.input.gamepads, time);
  }
}
