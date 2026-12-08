import {
  CircleGeometry, DataTexture, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial,
  RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType,
} from '@iwsdk/core';

export const FLOOR_RADIUS = 20;
const TILE = 128; // pixels for one square metre of floor

/**
 * The room's floor: a 20 m disc with a faint one-metre grid. The scene gives it DomeFade,
 * which melts it into the sky with distance, so it has no edge.
 */
export function createFloor() {
  const tile = new DataTexture(new Uint8Array(TILE * TILE * 4), TILE, TILE, RGBAFormat, UnsignedByteType);
  tile.colorSpace = SRGBColorSpace;
  tile.wrapS = tile.wrapT = RepeatWrapping;
  tile.repeat.set(FLOOR_RADIUS * 2, FLOOR_RADIUS * 2);
  tile.magFilter = LinearFilter;
  tile.minFilter = LinearMipmapLinearFilter;
  tile.generateMipmaps = true;
  tile.anisotropy = 8;
  const disc = new Mesh(new CircleGeometry(FLOOR_RADIUS, 64), new MeshBasicMaterial({ map: tile }));
  disc.name = 'disc';
  disc.rotation.x = -Math.PI / 2;
  const floor = new Group();
  floor.add(disc);
  paintFloor(floor, [0.5, 0.5, 0.5, 1]);
  return floor;
}

/** Repaints the floor under `object` in one colour ([r, g, b] from 0 to 1) with slightly lighter grid lines. */
export function paintFloor(object, rgba) {
  const disc = object.getObjectByName('disc');
  if (!disc) return false;
  const tile = disc.material.map;
  const pixels = tile.image.data;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      // Distance to the nearest grid line, in metres. A line is strongest in its middle and gone 3 cm away.
      const gx = Math.abs((x + 0.5) / TILE - 0.5);
      const gy = Math.abs((y + 0.5) / TILE - 0.5);
      const t = Math.min(1, Math.min(gx, gy) / 0.03);
      const line = 1 - t * t * (3 - 2 * t);
      const i = (y * TILE + x) * 4;
      for (let c = 0; c < 3; c++) pixels[i + c] = Math.round(Math.min(1, rgba[c] + line * 0.08) * 255);
      pixels[i + 3] = 255;
    }
  }
  tile.needsUpdate = true;
  return true;
}
