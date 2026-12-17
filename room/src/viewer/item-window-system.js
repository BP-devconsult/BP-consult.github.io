// The drawing of item windows (A2-6, A2-7, A2-9, A2-10): a placement whose content is an item gets a plane on its frame that shows the page,
// drawn from picture tiles the PC made, and a strip of controls under it. The rules are in item-view.js, tile-window.js, controls.js and
// selection.js; this is the wiring to the scene. The title bar, the buttons of the frame and the moving belong to the frame system.
//
// How a page gets on the window: the bridge is asked for the picture tiles of the item at the window's text size (`item_render`); the answer
// lists them. The window's tile window (tile-window.js) says which of them to hold for the part in view, the fetcher (tile-fetch.js) brings
// them with the pairing token, and the plane's canvas is drawn from the bitmaps that are held. Scrolling asks only for tiles not held.
// Nothing is drawn in a frame in which nothing changed, and `update` allocates nothing but the (rare) re-draw.
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, RayInteractable, SRGBColorSpace, Vector3, createSystem } from '@iwsdk/core';
import { onPress } from '../ui/press.js';
import { PAGE_PX, actionFor, controlAt, fontPxOf, labelOf, rowLayout, stepOfFactor } from './controls.js';
import {
  cardLines, drawPlan, lineStepPx, marksOf, maxScroll, offsetOf, scrollOf, selectionFrom, selectionWords, showsAs, viewHeightPx,
} from './item-view.js';
import { createTileWindow } from './tile-window.js';

const GROUND = '#24262b';
const PAGE = '#ffffff';
const INK = '#fafaf7';
const QUIET = '#9aa0aa';
const ORANGE = '#d97757';
const BUTTON = '#3a3f4b';
const BUTTON_ON = '#d97757';
const MARK_FILL = 'rgba(217, 119, 87, 0.30)';
const POINT_FILL = 'rgba(70, 130, 255, 0.35)';
/** The strip of controls: its height in meters, and what it leaves free at the right for the window's resize grip. */
export const STRIP_M = 0.07;
const STRIP_GAP_M = 0.012;
const GRIP_ROOM_M = 0.07;
const STRIP_FONT = 0.44;
const POLL_S = 0.25;
const TICK_S = 0.2;
const FAR_M = 3;
const RENDER_WAIT_MS = 60000;
const CROP_MAX_PX = 1024;
const SCROLL_PAGE = 0.8; // a press of a scroll button moves this part of the view

/** What the window says in place of a page. */
export const WORDS = Object.freeze({
  drawing: 'Drawing the page on the PC. This takes a moment.',
  gone: 'This item is not on the shelf any more. Close this window.',
  noViewer: 'There is no viewer yet for this kind of file.',
  pinned: 'This window is pinned. Press Unpin first.',
  armed: 'Point at the part you mean, or drag a box. Then pull the trigger.',
});

function texturesOf(canvas) {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Wraps `text` to lines no wider than `width` pixels in the context's current font. */
function wrap(ctx, text, width) {
  const lines = [];
  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const next = line === '' ? word : `${line} ${word}`;
      if (line !== '' && ctx.measureText(next).width > width) { lines.push(line); line = word; } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

/**
 * Gives every item window of the frames its page and its controls.
 */
export class ItemWindowSystem extends createSystem({}) {
  init() {
    this.frames = null;
    this.windows = null;
    this.items = null;
    this.askBridge = null;
    this.fetcher = null;
    this.budget = null;
    this.askAbout = null;
    this.notice = null;
    this.head = null;
    this.onTick = null;
    this.records = new Map(); // placement id -> record
    this.list = [];           // the same records in a plain array, for the loop of every frame
    this.corner = new Vector3();
    this.pollAt = 0;
    this.tickAt = 0;
    this.time = 0; // the clock of `update`, in seconds
    this.stops = [];
    this.presses = []; // [window id, control name, ...]: a press on the strip is acted on in the next frame, not inside the pointer event
  }

  /**
   * Once: the parts this system works with. Windows that already have a frame are taken as added.
   * @param {{ frames: object, windows: object, items: object, ask: Function, fetcher: object, budget: object, askAbout: object,
   *   notice: (title: string, body: string) => void, headOf: () => { position: number[], forward: number[] }, tick?: (time: number) => void }} parts
   */
  bind({ frames, windows, items, ask, fetcher, budget, askAbout, notice, headOf, tick }) {
    this.frames = frames;
    this.windows = windows;
    this.items = items;
    this.askBridge = ask;
    this.fetcher = fetcher;
    this.budget = budget;
    this.askAbout = askAbout;
    this.notice = notice;
    this.head = headOf;
    this.onTick = tick ?? null;
    this.stops.push(frames.onFrame((event, id) => {
      if (event === 'added') this.add(id);
      else if (event === 'resized') this.resized(id);
      else if (event === 'removed') this.remove(id);
    }));
    this.stops.push(windows.onChange((kind, what) => { if (kind === 'place') this.follow(what.id); }));
    this.stops.push(items.onChange((kind, what) => this.itemChanged(kind, what)));
    this.stops.push(askAbout.onChange(() => { for (const rec of this.list) { rec.dirty = true; rec.stripDirty = true; } }));
    this.cleanupFuncs.push(() => { for (const stop of this.stops) stop(); for (const rec of [...this.list]) this.remove(rec.id); });
    for (const id of frames.ids()) this.add(id);
  }

  // ---- making and dropping windows ----

  /** Makes the page and the strip of an item window and starts drawing its item. */
  add(id) {
    const placement = this.windows.get(id);
    const body = this.frames.body(id);
    // An item window with no item (the twenty picture windows of check S13) draws its own picture: no page, no strip.
    if (!placement || placement.what.type !== 'item' || typeof placement.what.id !== 'string' || !body || this.records.has(id)) return;
    const viewH = viewHeightPx(placement.size);
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_PX;
    canvas.height = viewH;
    const mesh = new Mesh(new PlaneGeometry(placement.size[0], placement.size[1]), new MeshBasicMaterial({ map: texturesOf(canvas), toneMapped: false }));
    mesh.name = 'item-window';
    const rec = {
      id, itemId: placement.what.id, canvas, ctx: canvas.getContext('2d'), mesh, texture: mesh.material.map, entity: null,
      width: placement.size[0], height: placement.size[1], viewH,
      strip: null, row: null, stripCanvas: null, stripCtx: null, stripTexture: null, stripEntity: null, stripSize: 0,
      pointers: new Map(), downs: new Map(), stripPointers: new Map(), stops: [], touchable: true,
      placement, step: stepOfFactor(placement.textSize), fontPx: fontPxOf(stepOfFactor(placement.textSize)),
      version: null, render: null, tileHeight: 1024, tw: null, handles: new Map(), bitmaps: new Map(), status: '', seq: 0,
      offset: 0, minimized: placement.state === 'minimized', gone: false, marks: [], dirty: true, stripDirty: true, draws: 0, notified: '',
    };
    rec.entity = this.world.createTransformEntity(mesh, { parent: body });
    rec.entity.addComponent(RayInteractable);
    const note = (event) => { if (event.uv) rec.pointers.set(event.pointerId, { u: event.uv.x, v: 1 - event.uv.y }); };
    mesh.addEventListener('pointerenter', note);
    mesh.addEventListener('pointermove', note);
    mesh.addEventListener('pointerleave', (event) => { rec.pointers.delete(event.pointerId); rec.downs.delete(event.pointerId); });
    mesh.addEventListener('pointerdown', (event) => {
      note(event);
      const at = rec.pointers.get(event.pointerId);
      if (at) rec.downs.set(event.pointerId, { ...at });
      this.windows.touch(id);
    });
    rec.stops.push(onPress(mesh, (event) => this.pressedPage(rec, event)));
    this.makeStrip(rec, body, placement.size);
    this.records.set(id, rec);
    this.list.push(rec);
    this.title(rec);
    this.follow(id);
    this.render(rec);
  }

  /** Makes the plane of the control strip under the page. */
  makeStrip(rec, body, size) {
    rec.strip = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ transparent: true, toneMapped: false }));
    rec.strip.name = 'item-controls';
    rec.stripEntity = this.world.createTransformEntity(rec.strip, { parent: body });
    rec.stripEntity.addComponent(RayInteractable);
    const note = (event) => { if (event.uv) rec.stripPointers.set(event.pointerId, { u: event.uv.x, v: 1 - event.uv.y }); };
    rec.strip.addEventListener('pointerenter', note);
    rec.strip.addEventListener('pointermove', note);
    rec.strip.addEventListener('pointerdown', note);
    rec.strip.addEventListener('pointerleave', (event) => rec.stripPointers.delete(event.pointerId));
    rec.stops.push(onPress(rec.strip, (event) => {
      note(event);
      const at = rec.stripPointers.get(event.pointerId);
      const name = at ? controlAt(rec.row, at.u, at.v) : null;
      // Not inside the pointer event: Close takes the window, and the strip's own listeners with it, while the pointer code still walks them.
      if (name !== null) this.presses.push(rec.id, name);
    }));
    this.layoutStrip(rec, size);
  }

  /** (Re)builds the strip for a window of this size: as wide as the window less the room for the grip, STRIP_M high, under the page. */
  layoutStrip(rec, size) {
    const w = Math.max(0.2, size[0] - GRIP_ROOM_M);
    const canvasW = 1024;
    const canvasH = Math.max(32, Math.round((canvasW * STRIP_M) / w));
    rec.strip.geometry.dispose();
    rec.strip.geometry = new PlaneGeometry(w, STRIP_M);
    rec.strip.position.set(-size[0] / 2 + w / 2, -(size[1] / 2 + STRIP_GAP_M + STRIP_M / 2), 0.002);
    if (!rec.stripCanvas) rec.stripCanvas = document.createElement('canvas');
    rec.stripCanvas.width = canvasW;
    rec.stripCanvas.height = canvasH;
    rec.stripCtx = rec.stripCanvas.getContext('2d');
    rec.stripTexture?.dispose();
    rec.stripTexture = texturesOf(rec.stripCanvas);
    rec.strip.material.map = rec.stripTexture;
    rec.strip.material.needsUpdate = true;
    rec.row = rowLayout(canvasW, canvasH);
    rec.stripDirty = true;
  }

  /** The window was resized (its shape stays): the page scales with it, the strip is built anew. */
  resized(id) {
    const rec = this.records.get(id);
    const placement = this.windows.get(id);
    if (!rec || !placement) return;
    const k = placement.size[0] / rec.width;
    rec.mesh.scale.set(k, k, 1);
    this.layoutStrip(rec, placement.size);
    rec.placement = placement;
    rec.dirty = true;
  }

  /** The window is gone: its tiles, its asks and everything of its planes are let go. */
  remove(id) {
    const rec = this.records.get(id);
    if (!rec) return;
    rec.gone = true;
    this.records.delete(id);
    this.list.splice(this.list.indexOf(rec), 1);
    this.freeTiles(rec);
    this.budget.dropWindow(id);
    this.askAbout.windowGone(id);
    for (const stop of rec.stops) stop();
    rec.entity.destroy();
    rec.stripEntity.destroy();
    for (const m of [rec.mesh, rec.strip]) { m.geometry.dispose(); m.material.map?.dispose(); m.material.dispose(); }
  }

  // ---- the item ----

  /** The window's title is the item's own, drawn by the frame's text. */
  title(rec) {
    const item = this.items.get(rec.itemId);
    this.frames.setTitle(rec.id, item ? item.title : 'Item');
  }

  /** An item came, changed or went: windows of it are drawn anew when its version or its title changed. */
  itemChanged(kind, what) {
    for (const rec of [...this.list]) {
      if (kind === 'all' || what.id === rec.itemId) {
        this.title(rec);
        const item = this.items.get(rec.itemId);
        if (!item || item.current !== rec.version) this.render(rec);
        else rec.dirty = true;
      }
    }
  }

  /** Asks the PC to draw the item at the window's text size, and takes the answer. */
  render(rec) {
    const item = this.items.get(rec.itemId);
    rec.seq += 1;
    const seq = rec.seq;
    this.freeTiles(rec);
    rec.render = null;
    rec.tw = null;
    rec.version = item ? item.current : null;
    if (!item) { rec.status = WORDS.gone; rec.dirty = true; return; }
    if (showsAs(item) === 'card') { rec.status = ''; rec.dirty = true; return; }
    rec.status = WORDS.drawing;
    rec.dirty = true;
    const message = { type: 'item_render', itemId: item.id, version: item.current, textSize: rec.fontPx, width: PAGE_PX };
    Promise.resolve(this.askBridge(message, { timeoutMs: RENDER_WAIT_MS })).then((answer) => {
      if (rec.gone || seq !== rec.seq) return;
      if (!answer || !answer.ok || answer.message?.type !== 'render') {
        rec.status = (answer && answer.reason) || WORDS.drawing;
        rec.dirty = true;
        return;
      }
      const { pageHeight, tiles, layout } = answer.message;
      rec.render = { pageHeight, tiles: [...tiles].sort((a, b) => a.n - b.n), layout: layout ?? null };
      rec.tileHeight = Math.max(1, ...tiles.map((t) => t.h));
      rec.tw = createTileWindow({
        tileHeight: rec.tileHeight, budget: this.budget, id: rec.id,
        onRelease: (list) => { for (const n of list) this.letGo(rec, n); rec.dirty = true; },
      });
      rec.tw.setTileCount(tiles.length === 0 ? 0 : Math.max(...tiles.map((t) => t.n)) + 1);
      rec.status = tiles.length === 0 ? 'The PC drew nothing for this item.' : '';
      this.refresh(rec);
    });
  }

  /** The tiles in view are asked for, those out of the plan are let go. */
  refresh(rec) {
    const offset = offsetOf(rec.placement.scroll, { lineStep: lineStepPx(rec.fontPx), pageHeight: rec.render?.pageHeight, viewH: rec.viewH });
    const moved = offset !== rec.offset;
    rec.offset = offset;
    if (moved) rec.dirty = true;
    if (!rec.tw || rec.minimized) return;
    const plan = rec.tw.scroll(rec.offset, rec.viewH);
    for (const n of plan.release) this.letGo(rec, n);
    for (const n of plan.ask) this.fetchTile(rec, n);
    if (plan.release.length > 0 || plan.ask.length > 0) rec.dirty = true;
  }

  fetchTile(rec, n) {
    const tile = rec.render?.tiles.find((t) => t.n === n);
    if (!tile) return;
    const handle = this.fetcher.get(tile.url);
    rec.handles.set(n, handle);
    handle.promise.then((answer) => {
      if (rec.gone || rec.handles.get(n) !== handle) return;
      if (answer.ok) rec.bitmaps.set(n, answer.bitmap);
      else if (!answer.released) { rec.status = answer.reason; rec.handles.delete(n); }
      rec.dirty = true;
    });
  }

  letGo(rec, n) {
    rec.handles.get(n)?.release();
    rec.handles.delete(n);
    rec.bitmaps.delete(n);
  }

  /** Lets go of every tile of a window (a new render, a minimize, the end). */
  freeTiles(rec) {
    for (const n of [...rec.handles.keys()]) this.letGo(rec, n);
    rec.bitmaps.clear();
    this.budget.dropWindow(rec.id);
  }

  // ---- what the placement says ----

  /** The placement changed (the person, the bridge or an agent): state, text size, scroll and pin are taken over. */
  follow(id) {
    const rec = this.records.get(id);
    const placement = this.windows.get(id);
    if (!rec || !placement) return;
    const was = rec.placement;
    rec.placement = placement;
    const step = stepOfFactor(placement.textSize);
    if (step !== rec.step) {
      rec.step = step;
      rec.fontPx = fontPxOf(step);
      this.render(rec);
    }
    if (placement.pinned !== was.pinned) rec.stripDirty = true;
    const minimized = placement.state === 'minimized';
    if (minimized !== rec.minimized) {
      rec.minimized = minimized;
      if (minimized) {
        if (rec.tw) { const { release } = rec.tw.minimize(); for (const n of release) this.letGo(rec, n); }
        this.askAbout.windowGone(id);
      } else if (rec.tw) {
        for (const n of rec.tw.restore().ask) this.fetchTile(rec, n);
        this.refresh(rec);
      }
      rec.dirty = true;
    }
    if (placement.scroll !== was.scroll) this.refresh(rec);
  }

  // ---- presses ----

  /** What a control does. Also the way the tests press one. */
  press(id, name) {
    const rec = this.records.get(id);
    if (!rec) return false;
    const action = actionFor(name, rec.placement);
    if (action === null) return false;
    if (action.kind === 'frame') {
      if (rec.placement.pinned && (action.name === 'close' || action.name === 'minimize')) { this.notice('Pinned', WORDS.pinned); return false; }
      return this.frames.press(id, action.name);
    }
    if (action.kind === 'pin') return this.windows.pin(id, action.pinned) !== null;
    if (action.kind === 'text') return this.windows.setTextSize(id, action.factor) !== null;
    if (action.kind === 'ask') { this.askAbout.toggle(id); return true; }
    if (action.kind === 'scroll') return this.scrollBy(id, action.way * rec.viewH * SCROLL_PAGE);
    return false;
  }

  /** The press on the page ended: when "ask about this" is armed for this window, what was pointed at becomes the selection. */
  pressedPage(rec, event) {
    const down = rec.downs.get(event.pointerId);
    const up = rec.pointers.get(event.pointerId) ?? down;
    rec.downs.delete(event.pointerId);
    if (this.askAbout.armedFor() !== rec.id || !down || !up) return;
    const item = this.items.get(rec.itemId);
    if (!item) return;
    const made = selectionFrom(this.contextOf(rec, item), down, up);
    if (made.problem) { this.notice('Ask about this', made.problem); return; }
    const selection = made.selection;
    if (selection.kind === 'box') {
      const picture = this.crop(rec, selection.box);
      if (picture) selection.picture = picture;
    }
    this.askAbout.set(selection, rec.id);
    this.notice('Ask about this', selectionWords(selection));
  }

  /** The item as it is drawn now, for item-view's rules. */
  contextOf(rec, item) {
    return { kind: item.kind, itemId: item.id, version: rec.version ?? item.current, fontPx: rec.fontPx, pageHeight: rec.render?.pageHeight ?? 0, viewH: rec.viewH, offset: rec.offset, layout: rec.render?.layout ?? null };
  }

  /** The part of the canvas under a box (page pixels) as a PNG in base64, at most CROP_MAX_PX on its longer side; '' when it cannot be made. */
  crop(rec, box) {
    try {
      const sx = box.x;
      const sy = box.y - rec.offset;
      const k = Math.min(1, CROP_MAX_PX / Math.max(box.w, box.h));
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(box.w * k));
      out.height = Math.max(1, Math.round(box.h * k));
      out.getContext('2d').drawImage(rec.canvas, sx, sy, box.w, box.h, 0, 0, out.width, out.height);
      return out.toDataURL('image/png').split(',')[1] ?? '';
    } catch { return ''; }
  }

  // ---- scrolling ----

  /** Moves the page by `px` picture pixels (down is positive). False when it cannot move. */
  scrollBy(id, px) {
    const rec = this.records.get(id);
    if (!rec || !rec.render || rec.minimized) return false;
    const max = maxScroll(rec.render.pageHeight, rec.viewH);
    const to = Math.min(max, Math.max(0, rec.offset + px));
    if (to === rec.offset) return false;
    this.windows.scroll(id, scrollOf(to, lineStepPx(rec.fontPx)));
    return true;
  }

  /** The right stick: the item window under a ray scrolls by `rows` lines. False when no ray is on an item window. */
  stick(rows) {
    const rec = this.rayWindow();
    if (!rec) return false;
    this.scrollBy(rec.id, rows * lineStepPx(rec.fontPx));
    return true;
  }

  /**
   * How many lines are left below the part in view of the item window under a ray, or null when no ray is on one. Like the chat's offset
   * (rows back from the newest), it falls when the stick moves the page forward, which is what the stick's glide expects.
   */
  offset() {
    const rec = this.rayWindow();
    if (!rec) return null;
    return scrollOf(maxScroll(rec.render ? rec.render.pageHeight : 0, rec.viewH) - rec.offset, lineStepPx(rec.fontPx));
  }

  /** The record of the item window the right ray is on, else the left, else null. Called every frame by the stick: allocates nothing. */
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

  /** Where a ray points on an item window: { placementId, u, v } (v from the top), or null. */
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

  // ---- an agent points ----

  /**
   * An agent points at a line (a number), a cell ({ row, col }, only where the cell grid is known) or a spot ({ x, y } in page pixels) for a few seconds.
   * @returns {boolean} whether there is a window to point at
   */
  pointAt(windowId, at, seconds) {
    const rec = this.records.get(windowId);
    if (!rec) return false;
    const item = this.items.get(rec.itemId);
    const until = this.time + Math.min(30, Math.max(1, Number.isFinite(seconds) ? seconds : 3));
    let rects = [];
    if (typeof at === 'number' && item) rects = marksOf({ kind: 'lines', lines: { from: Math.max(1, Math.floor(at)), to: Math.max(1, Math.floor(at)) } }, { kind: item.kind, fontPx: rec.fontPx, layout: rec.render?.layout ?? null, pageHeight: rec.render?.pageHeight ?? 0 });
    else if (at && typeof at.x === 'number' && typeof at.y === 'number') rects = [{ x: at.x - 30, y: at.y - 30, w: 60, h: 60 }];
    if (rects.length === 0) return true; // the window is there, the spot cannot be placed: nothing is shown, and that is not an error
    rec.marks = rects.map((r) => ({ ...r, until }));
    // Bring a pointed line into view.
    const top = rects[0].y;
    if (top < rec.offset || top > rec.offset + rec.viewH - 60) this.scrollBy(rec.id, top - 60 - rec.offset);
    rec.dirty = true;
    return true;
  }

  // ---- drawing ----

  drawPage(rec) {
    const { ctx, canvas } = rec;
    const item = this.items.get(rec.itemId);
    const asking = this.askAbout;
    const tiled = rec.render !== null && rec.bitmaps.size > 0;
    ctx.fillStyle = tiled ? PAGE : GROUND;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (tiled) {
      const held = rec.render.tiles.filter((t) => rec.bitmaps.has(t.n));
      for (const t of drawPlan({ offset: rec.offset, viewH: rec.viewH, tiles: held, tileHeight: rec.tileHeight })) ctx.drawImage(rec.bitmaps.get(t.n), 0, t.dy, t.w, t.h);
      const selection = asking.windowOf() === rec.id ? asking.selection() : null;
      const rects = [
        ...marksOf(selection, { kind: item?.kind, fontPx: rec.fontPx, layout: rec.render?.layout ?? null, pageHeight: rec.render?.pageHeight ?? 0 }).map((r) => ({ r, fill: MARK_FILL })),
        ...rec.marks.map((m) => ({ r: m, fill: POINT_FILL })),
      ];
      for (const { r, fill } of rects) { ctx.fillStyle = fill; ctx.fillRect(r.x, r.y - rec.offset, r.w, r.h); }
    } else {
      this.drawWords(rec, item);
    }
    if (asking.armedFor() === rec.id) {
      ctx.fillStyle = ORANGE;
      ctx.fillRect(0, 0, canvas.width, 12);
      ctx.fillRect(0, canvas.height - 12, canvas.width, 12);
      ctx.font = 'bold 36px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const w = Math.min(canvas.width - 40, ctx.measureText(WORDS.armed).width + 40);
      ctx.fillStyle = 'rgba(29, 31, 36, 0.88)';
      ctx.fillRect((canvas.width - w) / 2, canvas.height - 100, w, 64);
      ctx.fillStyle = INK;
      ctx.fillText(WORDS.armed, canvas.width / 2, canvas.height - 68, canvas.width - 60);
      ctx.textAlign = 'left';
    }
    rec.texture.needsUpdate = true;
    rec.draws++;
    rec.dirty = false;
  }

  /** The page's place holds words: the card of an item with no viewer, the state of the drawing, or why it did not come. */
  drawWords(rec, item) {
    const { ctx, canvas } = rec;
    const card = item && showsAs(item) === 'card';
    const lines = card ? cardLines(item) : [rec.status || WORDS.drawing];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let y = canvas.height * 0.3;
    lines.forEach((text, i) => {
      const big = card && i === 0;
      ctx.font = `${big ? 'bold 56' : '40'}px sans-serif`;
      ctx.fillStyle = i === 0 || !card ? INK : QUIET;
      for (const piece of wrap(ctx, text, canvas.width - 120)) { ctx.fillText(piece, canvas.width / 2, y); y += big ? 76 : 54; }
      y += 10;
    });
    ctx.textAlign = 'left';
  }

  drawStrip(rec) {
    const { stripCtx: g, row, stripCanvas } = rec;
    g.clearRect(0, 0, stripCanvas.width, stripCanvas.height);
    const state = { pinned: rec.placement.pinned, step: rec.step, armed: this.askAbout.armedFor() === rec.id };
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const r of row.regions) {
      const on = (r.name === 'pin' && state.pinned) || (r.name === 'ask' && state.armed);
      g.fillStyle = on ? BUTTON_ON : BUTTON;
      g.beginPath();
      g.roundRect(r.x, r.y, r.w, r.h, r.h * 0.2);
      g.fill();
      g.fillStyle = INK;
      const label = r.name === 'up' ? '\u25B2' : r.name === 'down' ? '\u25BC' : labelOf(r.name, state);
      g.font = `bold ${Math.round(r.h * STRIP_FONT)}px sans-serif`;
      g.fillText(label, r.x + r.w / 2, r.y + r.h / 2 + 1, r.w - 8);
    }
    rec.stripTexture.needsUpdate = true;
    rec.stripDirty = false;
  }

  // ---- looking in (the tests, the emulator) ----

  /** What a window shows now, or null for an unknown window. */
  shown(id) {
    const rec = this.records.get(id);
    if (!rec) return null;
    const item = this.items.get(rec.itemId);
    return {
      itemId: rec.itemId, version: rec.version, title: item ? item.title : '', status: rec.status, card: item && showsAs(item) === 'card' ? cardLines(item) : null,
      held: rec.tw ? rec.tw.held() : [], loaded: [...rec.bitmaps.keys()].sort((a, b) => a - b), tiles: rec.render ? rec.render.tiles.length : 0,
      pageHeight: rec.render ? rec.render.pageHeight : 0, offset: rec.offset, scroll: rec.placement.scroll, minimized: rec.minimized,
      pinned: rec.placement.pinned, step: rec.step, fontPx: rec.fontPx, armed: this.askAbout.armedFor() === rec.id, marked: this.askAbout.windowOf() === rec.id,
      draws: rec.draws, controls: rec.row.regions.map((r) => r.name),
    };
  }

  /** The ids of the item windows, in the order they were made. */
  ids() { return this.list.map((rec) => rec.id); }

  /**
   * Where in the room the middle of a control (by its name), or of a spot on the page ({ u, v }, v from the top; default the middle), is.
   * Null for an unknown window or control.
   */
  point(id, where = { u: 0.5, v: 0.5 }) {
    const rec = this.records.get(id);
    if (!rec) return null;
    let mesh = rec.mesh;
    let u = typeof where === 'string' ? 0.5 : where.u;
    let v = typeof where === 'string' ? 0.5 : where.v;
    if (typeof where === 'string') {
      const r = rec.row.regions.find((x) => x.name === where);
      if (!r) return null;
      mesh = rec.strip;
      u = (r.x + r.w / 2) / rec.row.w;
      v = (r.y + r.h / 2) / rec.row.h;
    }
    mesh.updateWorldMatrix(true, false);
    const { width, height } = mesh.geometry.parameters;
    return mesh.localToWorld(this.corner.set((u - 0.5) * width, (0.5 - v) * height, 0)).toArray();
  }

  update(delta, time) {
    this.time = time;
    if (this.presses.length > 0) {
      const asked = this.presses.splice(0);
      for (let i = 0; i < asked.length; i += 2) this.press(asked[i], asked[i + 1]);
    }
    this.pollAt += delta;
    this.tickAt += delta;
    const poll = this.pollAt >= POLL_S;
    if (poll) this.pollAt = 0;
    for (let i = 0; i < this.list.length; i++) {
      const rec = this.list[i];
      const visible = rec.mesh.parent?.visible !== false; // a minimized window's body is hidden by its frame, and a hidden plane is not to be hit
      if (visible !== rec.touchable) {
        rec.touchable = visible;
        for (const entity of [rec.entity, rec.stripEntity]) {
          if (visible) entity.addComponent(RayInteractable); else entity.removeComponent(RayInteractable);
        }
        if (!visible) { rec.pointers.clear(); rec.stripPointers.clear(); }
      }
      if (poll) this.far(rec);
      if (poll) this.follow(rec.id);
      if (rec.marks.length > 0 && rec.marks[0].until <= time) { rec.marks = []; rec.dirty = true; }
      if (rec.dirty && !rec.minimized) this.drawPage(rec);
      if (rec.stripDirty && !rec.minimized) this.drawStrip(rec);
    }
    if (this.tickAt >= TICK_S) { this.tickAt = 0; if (this.onTick) this.onTick(time); }
  }

  /** Tells the tile budget whether a window is far from the head (or behind it), so that its tiles go first when the cap is reached. */
  far(rec) {
    if (rec.placement.pinned) { this.budget.setFar(rec.id, false); return; }
    const head = this.head();
    const p = rec.placement.pos;
    const dx = p[0] - head.position[0];
    const dy = p[1] - head.position[1];
    const dz = p[2] - head.position[2];
    const d = Math.hypot(dx, dy, dz);
    const ahead = d > 0 ? (dx * head.forward[0] + dy * head.forward[1] + dz * head.forward[2]) / d : 1;
    this.budget.setFar(rec.id, d > FAR_M || ahead < 0);
  }
}
