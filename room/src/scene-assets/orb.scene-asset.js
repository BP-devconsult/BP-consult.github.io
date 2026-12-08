import {
  AdditiveBlending, DataTexture, Group, IcosahedronGeometry, LinearFilter, Mesh, MeshStandardMaterial,
  RGBAFormat, Sprite, SpriteMaterial, SRGBColorSpace, UnsignedByteType,
} from '@iwsdk/core';

export const ORB_COLOUR = '#d97757';
/** The glow sprite's size next to a core of scale 1. */
export const GLOW_SIZE = 0.45;

// A soft round glow: white, with the opacity falling from the middle outwards. Made from numbers, no canvas needed.
function glowTexture(size = 128) {
  const stops = [[0, 0.9], [0.3, 0.35], [1, 0]];
  const pixels = new Uint8Array(size * size * 4);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.min(1, Math.hypot(x + 0.5 - half, y + 0.5 - half) / half);
      const [from, to] = d <= stops[1][0] ? [stops[0], stops[1]] : [stops[1], stops[2]];
      const alpha = from[1] + ((to[1] - from[1]) * (d - from[0])) / (to[0] - from[0]);
      const i = (y * size + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
      pixels[i + 3] = Math.round(alpha * 255);
    }
  }
  const texture = new DataTexture(pixels, size, size, RGBAFormat, UnsignedByteType);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The halo is only light: rays pass through it. So only the ball can be pointed at and grabbed, and the halo
 * never covers the panel behind it. (A class, because the scene works with copies of this object, and a copy
 * keeps its class but not a method that was set on the one object.)
 */
class Halo extends Sprite {
  raycast() {}
}

/** An agent's orb: a small glowing ball ("core") inside a soft halo ("glow"). */
export function createOrb() {
  const core = new Mesh(
    new IcosahedronGeometry(0.07, 3),
    new MeshStandardMaterial({ color: ORB_COLOUR, emissive: ORB_COLOUR, emissiveIntensity: 1.2, roughness: 0.3 }),
  );
  core.name = 'core';
  const glow = new Halo(new SpriteMaterial({
    map: glowTexture(), color: ORB_COLOUR, transparent: true, depthWrite: false, blending: AdditiveBlending,
  }));
  glow.name = 'glow';
  glow.scale.setScalar(GLOW_SIZE);
  const orb = new Group();
  orb.add(core, glow);
  return orb;
}
