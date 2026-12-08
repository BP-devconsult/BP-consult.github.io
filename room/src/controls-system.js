import { createSystem } from '@iwsdk/core';
import { createControls } from './controls.js';

/**
 * Looks at the controllers in every frame and does what controls.js says:
 * A or X the mic test, B or Y the next space, the right thumbstick scrolls the chat.
 */
export class ControlsSystem extends createSystem({}) {
  init() {
    this.controls = null;
  }

  /** Says what the buttons do: { toggleMic(), nextSpace(), scroll(step) }. */
  bind({ toggleMic, nextSpace, scroll }) {
    this.controls = createControls({ toggleMic, nextSpace, scroll, inSession: () => this.xrManager.isPresenting });
  }

  update() {
    if (this.controls) this.controls.poll(this.input.gamepads);
  }
}
