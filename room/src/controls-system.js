import { createSystem } from '@iwsdk/core';
import { createControls } from './controls.js';

/**
 * Looks at the controllers in every frame and does what controls.js says:
 * A or X held is the talk button, B or Y the next space, the right thumbstick scrolls the chat.
 */
export class ControlsSystem extends createSystem({}) {
  init() {
    this.controls = null;
  }

  /** Says what the buttons do: { talk(held), nextSpace(), scroll(step) }. */
  bind({ talk, nextSpace, scroll }) {
    this.controls = createControls({ talk, nextSpace, scroll, inSession: () => this.xrManager.isPresenting });
  }

  update() {
    if (this.controls) this.controls.poll(this.input.gamepads);
  }
}
