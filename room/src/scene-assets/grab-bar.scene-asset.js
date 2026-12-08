import { BoxGeometry, CapsuleGeometry, Group, Mesh, MeshBasicMaterial } from '@iwsdk/core';

/** The bar's colour while nothing points at it, while a ray is on it, and while it is held. */
export const GRAB_BAR_COLOURS = { idle: '#9aa0aa', hover: '#fafaf7', held: '#d97757' };

/**
 * The grab bar under the chat panel: point at it and hold the trigger (or pinch) to drag the panel.
 * "bar" is what you see, a rounded stick 26 cm long. "zone" is a box around it that draws nothing:
 * it makes the bar easier to hit from across the room.
 */
export function createGrabBar() {
  const bar = new Mesh(
    new CapsuleGeometry(0.011, 0.24, 6, 16),
    new MeshBasicMaterial({ color: GRAB_BAR_COLOURS.idle, toneMapped: false }),
  );
  bar.name = 'bar';
  bar.rotation.z = Math.PI / 2; // lying down
  const zone = new Mesh(
    new BoxGeometry(0.4, 0.06, 0.03),
    new MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
  );
  zone.name = 'zone';
  const group = new Group();
  group.add(bar, zone);
  return group;
}
