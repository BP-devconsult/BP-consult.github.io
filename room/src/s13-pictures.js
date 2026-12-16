// The pictures of the S13 page: one plane with a texture of its own on the body of each window, drawn once.
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from '@iwsdk/core';
import { S13_SIZE } from './windows/s13.js';

const W_PX = 512;
const H_PX = 384;
const GRID_PX = 32;

/** Draws picture `i`: a diagonal gradient, a grid of thin white lines, and the number in the middle. */
function draw(canvas, i) {
  const g = canvas.getContext('2d');
  const gradient = g.createLinearGradient(0, 0, W_PX, H_PX);
  gradient.addColorStop(0, `hsl(${i * 18}, 70%, 45%)`);
  gradient.addColorStop(1, `hsl(${i * 18 + 60}, 70%, 45%)`);
  g.fillStyle = gradient;
  g.fillRect(0, 0, W_PX, H_PX);
  g.strokeStyle = 'rgba(255, 255, 255, 0.8)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 0; x <= W_PX; x += GRID_PX) { g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H_PX); }
  for (let y = 0; y <= H_PX; y += GRID_PX) { g.moveTo(0, y + 0.5); g.lineTo(W_PX, y + 0.5); }
  g.stroke();
  g.fillStyle = '#ffffff';
  g.font = 'bold 200px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(i + 1), W_PX / 2, H_PX / 2);
}

/**
 * Hangs a picture on the body of each window.
 * @param {object} world the world
 * @param {{ body: (id: string) => object|null }} frames the frame system
 * @param {string[]} ids the windows, in order
 */
export function addPictures(world, frames, ids) {
  ids.forEach((id, i) => {
    const body = frames.body(id);
    if (!body) return;
    const canvas = document.createElement('canvas');
    canvas.width = W_PX;
    canvas.height = H_PX;
    draw(canvas, i);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const mesh = new Mesh(new PlaneGeometry(S13_SIZE[0], S13_SIZE[1]), new MeshBasicMaterial({ map: texture, toneMapped: false }));
    mesh.name = 's13-picture';
    world.createTransformEntity(mesh, { parent: body });
  });
}
