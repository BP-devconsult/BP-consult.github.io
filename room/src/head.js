// Where the person's head is in the room and which way it looks. No SDK import here: the argument is the world.

/**
 * In a session the head is the headset's origin head, on the flat page it is the camera.
 * @param {{ session?: any, camera: any, input: { xr: { xrOrigin: { head: any } } } }} world
 * @param {{ position: number[], forward: number[] }} [out] where the answer goes
 * @returns {{ position: number[], forward: number[] }} out: the place [x, y, z] in metres and the way it looks, one long
 */
export function headOf(world, out = { position: [0, 0, 0], forward: [0, 0, -1] }) {
  const head = world.session != null ? world.input.xr.xrOrigin.head : world.camera;
  head.updateWorldMatrix(true, false);
  const e = head.matrixWorld.elements;
  out.position[0] = e[12]; out.position[1] = e[13]; out.position[2] = e[14];
  // The head looks along its own -Z.
  const length = Math.hypot(e[8], e[9], e[10]) || 1;
  out.forward[0] = -e[8] / length; out.forward[1] = -e[9] / length; out.forward[2] = -e[10] / length;
  return out;
}
