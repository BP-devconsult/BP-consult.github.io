// The five spaces of the room: their colours and their names in the page's picker (all as in the phase 1 room).
// No SDK import here, so this file can be unit-tested with plain Node.
export const SPACES = {
  dusk: { label: 'Dusk gradient', top: '#1b1f4b', mid: '#7a4b8f', bottom: '#f0a27a', floor: '#2a2350' },
  dawn: { label: 'Dawn gradient', top: '#8fb8ff', mid: '#ffd9c2', bottom: '#fff4e6', floor: '#d9c9c0' },
  ocean: { label: 'Ocean gradient', top: '#04203a', mid: '#0f6e8c', bottom: '#5fd3c6', floor: '#0b3046' },
  white: { label: 'White', top: '#ffffff', mid: '#f2f2f5', bottom: '#e6e6ec', floor: '#d8d8e0' },
  night: { label: 'Night', top: '#000004', mid: '#0a0a1a', bottom: '#151530', floor: '#0c0c1c' },
};

export const spaceNames = Object.keys(SPACES);

const known = (name) => Object.prototype.hasOwnProperty.call(SPACES, name);

/** The space after `name`, wrapping at the end. An unknown name gives the first space. */
export function nextSpace(name) {
  if (!known(name)) return spaceNames[0];
  return spaceNames[(spaceNames.indexOf(name) + 1) % spaceNames.length];
}

/** '#1b1f4b' -> [0.1059, 0.1216, 0.2941, 1] (four decimals, alpha 1). */
export function hexToRgba(hex) {
  const n = parseInt(hex.slice(1), 16);
  const part = (shift) => Math.round((((n >> shift) & 255) / 255) * 10000) / 10000;
  return [part(16), part(8), part(0), 1];
}

/** The dome and floor colours of a space as RGBA arrays, or null for an unknown name. */
export function domeFor(name) {
  if (!known(name)) return null;
  const s = SPACES[name];
  return { sky: hexToRgba(s.top), equator: hexToRgba(s.mid), ground: hexToRgba(s.bottom), floor: hexToRgba(s.floor) };
}
