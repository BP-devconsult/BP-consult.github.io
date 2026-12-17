// The drawing of the shelf window (A2-3, A2-4): a plane on every window whose content is the shelf, with the rows of the room's items, a remove
// button on each row and two scroll buttons. A point and a trigger pull on a row open the item as a window; the right stick scrolls the rows.
// The rules (order, rows, scroll, remove, open, default spots) are in shelf.js; where things are on the canvas is in shelf-view.js.
// Nothing is drawn in a frame in which nothing changed.
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, RayInteractable, SRGBColorSpace, Vector3, createSystem } from '@iwsdk/core';
import { onPress } from '../ui/press.js';
import { ROWS_SHOWN } from './shelf.js';
import { createStepper, fitText, regionAt, shelfLayout, shelfNote } from './shelf-view.js';

const GROUND = '#24262b';
const ROW = '#2f323a';
const ROW_HOT = '#3d4350';
const BUTTON = '#3a3f4b';
const REMOVE = '#7a2d31';
const INK = '#fafaf7';
const QUIET = '#9aa0aa';
const ACCENT = '#8fb8ff';
const CANVAS_W = 1024;

/** The small icon of each kind of item (shelf.js ICONS), drawn in a box of `s` pixels at x, y. */
const ICON_DRAW = {
  text(g, x, y, s) { for (let i = 0; i < 4; i++) g.fillRect(x + s * 0.15, y + s * (0.2 + i * 0.18), s * (i === 3 ? 0.4 : 0.7), s * 0.08); },
  code(g, x, y, s) {
    g.lineWidth = s * 0.1; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(x + s * 0.38, y + s * 0.25); g.lineTo(x + s * 0.12, y + s * 0.5); g.lineTo(x + s * 0.38, y + s * 0.75); g.stroke();
    g.beginPath(); g.moveTo(x + s * 0.62, y + s * 0.25); g.lineTo(x + s * 0.88, y + s * 0.5); g.lineTo(x + s * 0.62, y + s * 0.75); g.stroke();
  },
  picture(g, x, y, s) {
    g.lineWidth = s * 0.07; g.strokeRect(x + s * 0.1, y + s * 0.18, s * 0.8, s * 0.64);
    g.beginPath(); g.moveTo(x + s * 0.15, y + s * 0.75); g.lineTo(x + s * 0.4, y + s * 0.45); g.lineTo(x + s * 0.6, y + s * 0.65); g.lineTo(x + s * 0.72, y + s * 0.52); g.lineTo(x + s * 0.88, y + s * 0.75); g.fill();
  },
  table(g, x, y, s) {
    g.lineWidth = s * 0.06; g.strokeRect(x + s * 0.1, y + s * 0.18, s * 0.8, s * 0.64);
    g.beginPath(); g.moveTo(x + s * 0.1, y + s * 0.5); g.lineTo(x + s * 0.9, y + s * 0.5); g.moveTo(x + s * 0.5, y + s * 0.18); g.lineTo(x + s * 0.5, y + s * 0.82); g.stroke();
  },
  diff(g, x, y, s) {
    g.fillRect(x + s * 0.2, y + s * 0.2, s * 0.6, s * 0.08); g.fillRect(x + s * 0.46, y + s * 0.1, s * 0.08, s * 0.28);
    g.fillRect(x + s * 0.2, y + s * 0.68, s * 0.6, s * 0.08);
  },
  pdf(g, x, y, s) {
    g.lineWidth = s * 0.07; g.strokeRect(x + s * 0.2, y + s * 0.1, s * 0.6, s * 0.8);
    g.font = `bold ${Math.round(s * 0.28)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('PDF', x + s * 0.5, y + s * 0.55);
  },
  page(g, x, y, s) { g.lineWidth = s * 0.07; g.strokeRect(x + s * 0.2, y + s * 0.1, s * 0.6, s * 0.8); g.fillRect(x + s * 0.3, y + s * 0.3, s * 0.4, s * 0.07); },
  file(g, x, y, s) { g.lineWidth = s * 0.07; g.strokeRect(x + s * 0.2, y + s * 0.1, s * 0.6, s * 0.8); },
};

/**
 * Gives every shelf window of the frames its rows. The shelf itself (its items, its scroll, what a press does) is handed in.
 */
export class ShelfSystem extends createSystem({}) {
  init() {
    this.frames = null;
    this.windows = null;
    this.shelf = null;
    this.records = new Map();
    this.list = [];
    this.stops = [];
    this.stepper = createStepper();
    this.corner = new Vector3();
    this.asked = false;
  }

  /**
   * @param {{ frames: object, windows: object, shelf: object, notice: (title: string, body: string) => void, now: () => number }} parts
   *   `shelf` is the shelf of shelf.js
   */
  bind({ frames, windows, shelf, notice, now }) {
    this.frames = frames;
    this.windows = windows;
    this.shelf = shelf;
    this.notice = notice;
    this.now = now;
    this.stops.push(shelf.onChange(() => { for (const rec of this.list) rec.dirty = true; }));
    this.stops.push(frames.onFrame((event, id) => {
      if (event === 'added') this.add(id);
      else if (event === 'resized') this.resized(id);
      else if (event === 'removed') this.remove(id);
    }));
    this.cleanupFuncs.push(() => { for (const stop of this.stops) stop(); for (const rec of [...this.list]) this.remove(rec.id); });
    for (const id of frames.ids()) this.add(id);
  }

  add(id) {
    const placement = this.windows.get(id);
    const body = this.frames.body(id);
    if (!placement || placement.what.type !== 'shelf' || !body || this.records.has(id)) return;
    const canvas = document.createElement('canvas');
    canvas.width = CANVAS_W;
    canvas.height = Math.round((CANVAS_W * placement.size[1]) / placement.size[0]);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const mesh = new Mesh(new PlaneGeometry(placement.size[0], placement.size[1]), new MeshBasicMaterial({ map: texture, toneMapped: false }));
    mesh.name = 'shelf-window';
    const rec = {
      id, canvas, ctx: canvas.getContext('2d'), texture, mesh, entity: null, layout: shelfLayout(canvas.width, canvas.height),
      width: placement.size[0], height: placement.size[1], pointers: new Map(), downs: new Map(), stops: [], touchable: true, dirty: true, draws: 0, hot: -1,
    };
    rec.entity = this.world.createTransformEntity(mesh, { parent: body });
    rec.entity.addComponent(RayInteractable);
    const note = (event) => {
      if (event.uv) rec.pointers.set(event.pointerId, { u: event.uv.x, v: 1 - event.uv.y });
      this.hover(rec);
    };
    mesh.addEventListener('pointerenter', note);
    mesh.addEventListener('pointermove', note);
    mesh.addEventListener('pointerleave', (event) => { rec.pointers.delete(event.pointerId); rec.downs.delete(event.pointerId); this.hover(rec); });
    mesh.addEventListener('pointerdown', (event) => {
      note(event);
      const at = rec.pointers.get(event.pointerId);
      rec.downs.set(event.pointerId, at ? regionAt(rec.layout, at.u, at.v) : null);
      this.windows.touch(id);
    });
    rec.stops.push(onPress(mesh, (event) => {
      const at = rec.pointers.get(event.pointerId);
      const region = at ? regionAt(rec.layout, at.u, at.v) : null;
      const began = rec.downs.get(event.pointerId);
      rec.downs.delete(event.pointerId);
      if (region !== null && region === began) this.press(id, region);
    }));
    this.records.set(id, rec);
    this.list.push(rec);
    this.frames.setTitle(id, 'Shelf');
  }

  /** The window was resized (its shape stays): the plane scales with it. */
  resized(id) {
    const rec = this.records.get(id);
    const placement = this.windows.get(id);
    if (!rec || !placement) return;
    const k = placement.size[0] / rec.width;
    rec.mesh.scale.set(k, k, 1);
  }

  remove(id) {
    const rec = this.records.get(id);
    if (!rec) return;
    this.records.delete(id);
    this.list.splice(this.list.indexOf(rec), 1);
    for (const stop of rec.stops) stop();
    rec.entity.destroy();
    rec.mesh.geometry.dispose();
    rec.mesh.material.dispose();
    rec.texture.dispose();
  }

  /** The row a ray is on lights up. */
  hover(rec) {
    let hot = -1;
    for (const at of rec.pointers.values()) {
      const region = regionAt(rec.layout, at.u, at.v);
      if (region !== null && region.startsWith('row:')) hot = Number(region.slice(4));
    }
    if (hot !== rec.hot) { rec.hot = hot; rec.dirty = true; }
  }

  // ---- presses ----

  /** What a press on a region does: opens, removes or scrolls. Also the way the tests press. */
  press(id, region) {
    const rows = this.shelf.rows();
    if (region === 'scroll:up') { this.asked = false; this.shelf.scrollBy(-ROWS_SHOWN + 1); return true; }
    if (region === 'scroll:down') { this.asked = false; this.shelf.scrollBy(ROWS_SHOWN - 1); return true; }
    const m = /^(row|remove):(\d+)$/.exec(String(region));
    if (!m || !rows[Number(m[2])]) return false;
    const row = rows[Number(m[2])];
    this.asked = false;
    const done = m[1] === 'row' ? this.shelf.open(row.id) : this.shelf.remove(row.id);
    Promise.resolve(done).then((answer) => {
      if (answer && answer.status === 'asked') this.asked = true;
      for (const rec of this.list) rec.dirty = true;
    });
    return true;
  }

  /** The right stick: the shelf under a ray scrolls by `rows`. False when no ray is on a shelf window. */
  stick(rows) {
    if (!this.rayWindow()) return false;
    const whole = this.stepper.push(rows);
    if (whole !== 0) this.shelf.scrollBy(whole);
    // At an end the part of a row that cannot be used is dropped, so that the glide sees the end and stops.
    const pos = this.shelf.position();
    if ((!pos.canDown && this.stepper.carry() > 0) || (!pos.canUp && this.stepper.carry() < 0)) this.stepper.reset();
    return true;
  }

  /** How many rows are left below the rows in view of the shelf under a ray, or null when no ray is on one (it falls as the stick moves forward). */
  offset() {
    if (!this.rayWindow()) return null;
    const pos = this.shelf.position();
    // The part of a row the stick has given but the list has not taken yet counts too: the glide expects the offset to move by what it gave, each frame.
    return Math.max(0, pos.total - ROWS_SHOWN - pos.first - this.stepper.carry());
  }

  rayWindow() {
    const pointers = this.world.input?.multiPointers;
    if (!pointers) return null;
    return this.windowUnder(pointers.right?.getPointer('ray')) ?? this.windowUnder(pointers.left?.getPointer('ray'));
  }

  windowUnder(ray) {
    if (!ray) return null;
    for (let i = 0; i < this.list.length; i++) {
      const rec = this.list[i];
      if (rec.touchable && rec.pointers.has(ray.id)) return rec;
    }
    return null;
  }

  /** Where a ray points on a shelf window: { placementId, u, v }, or null. */
  pointer() {
    const pointers = this.world.input?.multiPointers;
    if (!pointers) return null;
    for (const hand of [pointers.right, pointers.left]) {
      const ray = hand?.getPointer('ray');
      const rec = this.windowUnder(ray);
      if (rec) { const at = rec.pointers.get(ray.id); return { placementId: rec.id, u: at.u, v: at.v }; }
    }
    return null;
  }

  // ---- drawing ----

  draw(rec) {
    const { ctx: g, canvas, layout } = rec;
    const rows = this.shelf.rows();
    const pos = this.shelf.position();
    g.fillStyle = GROUND;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.font = 'bold 48px sans-serif';
    g.fillStyle = INK;
    g.fillText('Shelf', layout.header.x, layout.header.y + layout.header.h / 2);
    g.font = '32px sans-serif';
    g.fillStyle = QUIET;
    g.textAlign = 'right';
    g.fillText(pos.total === 1 ? '1 item' : `${pos.total} items`, layout.header.x + layout.header.w, layout.header.y + layout.header.h / 2);
    g.textAlign = 'left';
    rows.forEach((row, i) => {
      const r = layout.rows[i];
      g.fillStyle = rec.hot === i ? ROW_HOT : ROW;
      g.beginPath(); g.roundRect(r.open.x, r.open.y, r.open.w, r.open.h, 14); g.fill();
      g.fillStyle = g.strokeStyle = ACCENT;
      (ICON_DRAW[row.icon] ?? ICON_DRAW.file)(g, r.cols.icon.x, r.open.y + (r.open.h - r.cols.icon.w) / 2, r.cols.icon.w);
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      const measure = (t) => g.measureText(t).width;
      g.font = 'bold 34px sans-serif';
      g.fillStyle = INK;
      g.fillText(fitText(measure, row.name, r.cols.name.w), r.cols.name.x, r.open.y + r.open.h / 2);
      g.font = '28px sans-serif';
      g.fillStyle = QUIET;
      g.fillText(fitText(measure, row.madeBy, r.cols.by.w), r.cols.by.x, r.open.y + r.open.h / 2);
      g.fillText(fitText(measure, row.when, r.cols.when.w), r.cols.when.x, r.open.y + r.open.h / 2);
      g.fillStyle = REMOVE;
      g.beginPath(); g.roundRect(r.remove.x, r.remove.y, r.remove.w, r.remove.h, 14); g.fill();
      g.fillStyle = INK;
      g.font = 'bold 28px sans-serif';
      g.textAlign = 'center';
      g.fillText('Remove', r.remove.x + r.remove.w / 2, r.remove.y + r.remove.h / 2, r.remove.w - 12);
    });
    for (const [box, up, on] of [[layout.up, true, pos.canUp], [layout.down, false, pos.canDown]]) {
      g.fillStyle = on ? BUTTON : ROW;
      g.beginPath(); g.roundRect(box.x, box.y, box.w, box.h, 14); g.fill();
      g.fillStyle = on ? INK : QUIET;
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      const way = up ? -1 : 1;
      g.beginPath(); g.moveTo(cx - 24, cy - way * 14); g.lineTo(cx + 24, cy - way * 14); g.lineTo(cx, cy + way * 16); g.closePath(); g.fill();
    }
    g.font = '28px sans-serif';
    g.textAlign = 'left';
    g.fillStyle = this.shelf.problem() ? '#ff9a9a' : QUIET;
    g.fillText(shelfNote(pos, this.shelf.problem(), this.asked), layout.note.x, layout.note.y + layout.note.h / 2, layout.note.w);
    rec.texture.needsUpdate = true;
    rec.draws++;
    rec.dirty = false;
  }

  /** What a shelf window shows, for the tests: the rows in view and the note. */
  shown(id) {
    const rec = this.records.get(id);
    if (!rec) return null;
    return { rows: this.shelf.rows(), position: this.shelf.position(), note: shelfNote(this.shelf.position(), this.shelf.problem(), this.asked), draws: rec.draws, asked: this.asked };
  }

  ids() { return this.list.map((rec) => rec.id); }

  /** Where in the room the middle of a region ('row:0', 'remove:2', 'scroll:down') is, or null. */
  point(id, region) {
    const rec = this.records.get(id);
    if (!rec) return null;
    const { layout } = rec;
    let box = null;
    const m = /^(row|remove):(\d+)$/.exec(String(region));
    if (m) box = layout.rows[Number(m[2])]?.[m[1] === 'row' ? 'open' : 'remove'] ?? null;
    else if (region === 'scroll:up') box = layout.up;
    else if (region === 'scroll:down') box = layout.down;
    if (!box) return null;
    rec.mesh.updateWorldMatrix(true, false);
    const { width, height } = rec.mesh.geometry.parameters;
    return rec.mesh.localToWorld(this.corner.set(((box.x + box.w / 2) / layout.w - 0.5) * width, (0.5 - (box.y + box.h / 2) / layout.h) * height, 0)).toArray();
  }

  update() {
    for (let i = 0; i < this.list.length; i++) {
      const rec = this.list[i];
      const visible = rec.mesh.parent?.visible !== false;
      if (visible !== rec.touchable) {
        rec.touchable = visible;
        if (visible) rec.entity.addComponent(RayInteractable); else { rec.entity.removeComponent(RayInteractable); rec.pointers.clear(); }
      }
      if (rec.dirty && visible) this.draw(rec);
    }
  }
}
