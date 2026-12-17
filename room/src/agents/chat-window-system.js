// The drawing of an agent's chat window: one plane on the window's frame that shows a canvas, drawn anew only when what it shows
// changed. The rules (where things sit, what is shown, what is sent) are in chat-windows.js; this is the wiring to the scene.
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, RayInteractable, SRGBColorSpace, Vector3, createSystem } from '@iwsdk/core';
import { createChatLog } from '../chat-log.js';
import { onPress } from '../ui/press.js';
import { agentLook } from '../orb-look.js';
import { CARD_LOOK, cardLayout, cardRegions, pressOf } from './card-view.js';
import { pressCounts } from './card-press.js';
import { cardMarks, rosterMarks } from './window-marks.js';
import { NAME_FONT, chatLayout, regionAt, scrollStep } from './chat-windows.js';
import { TROUBLE_LOOK, troubleLayout, troubleText } from './trouble.js';
import { SMALL_ICON_M, SMALL_ORB_M, smallOrbPlace, smallOrbState } from './small-orb.js';

const GROUND = '#24262b';
const INK = '#fafaf7';
const QUIET = '#9aa0aa';
const AGENT_INK = '#8fb8ff';
const BORDER_TYPING = '#d97757';
const BORDER_IDLE = '#4a4c53';
const TOOL_GROUND = '#3a3f4b';
const TOOL_WARN = '#e5484d';
const ARROW_GROUND = '#3a3f4b';
const MAX_ENTRIES = 400;
/** The text-size button goes round these (1 = the usual letters). */
const TEXT_SIZES = [1, 1.25, 1.5, 0.8];

// The five small icons of the state looks, drawn once in white on 64 by 64 canvases (the same drawings as the big orb's).
const ICONS = {
  dots(g) { for (const x of [16, 32, 48]) { g.beginPath(); g.arc(x, 32, 6, 0, Math.PI * 2); g.fill(); } },
  hand(g) {
    g.beginPath(); g.roundRect(16, 30, 32, 26, 8); g.fill();
    for (const x of [16, 25, 34, 43]) { g.beginPath(); g.roundRect(x, 8, 6, 30, 3); g.fill(); }
  },
  check(g) { g.lineWidth = 8; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(12, 34); g.lineTo(26, 48); g.lineTo(52, 16); g.stroke(); },
  exclamation(g) { g.beginPath(); g.roundRect(27, 6, 10, 34, 4); g.fill(); g.beginPath(); g.arc(32, 52, 6, 0, Math.PI * 2); g.fill(); },
  square(g) { g.fillRect(14, 14, 36, 36); },
};

/** A white ring with three gaps, so that its turning can be seen. */
function ringCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  g.strokeStyle = '#ffffff';
  g.lineWidth = 9;
  g.lineCap = 'butt';
  const third = (Math.PI * 2) / 3;
  const gap = 0.35;
  for (let i = 0; i < 3; i++) {
    g.beginPath();
    g.arc(64, 64, 56, i * third + gap / 2, (i + 1) * third - gap / 2);
    g.stroke();
  }
  return canvas;
}

function texturesOf(canvas) {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

const AUTHOR_INK = { You: INK, Room: QUIET };

/**
 * Gives every chat window of the frames its plane. Nothing is drawn in a frame that changes nothing, and nothing is allocated in `update`.
 */
export class ChatWindowSystem extends createSystem({}) {
  init() {
    this.frames = null;
    this.windows = null;
    this.chats = null;
    this.keyboard = null;
    this.panel = null;
    this.records = new Map(); // placement id -> record
    this.list = [];           // the same records in a plain array, for the loop of every frame
    this.made = null;         // the record whose log is being made
    this.seen = null;         // the XR session the select listener was added to
    this.stopListening = null;
    this.onSelect = (event) => this.selected(event);
    this.corner = new Vector3();
    this.roster = null;
    this.cards = null;
    this.tools = null;
    this.stopTools = null;
    this.setOwn = null;
    this.orb = null;        // the shared parts of the small orbs, made in bind
    this.orbLook = {};      // filled anew in every frame by agentLook
    this.stopRoster = null;
    this.stopCards = null;
    this.place = [0, 0, 0]; // scratch for smallOrbPlace
  }

  /**
   * Once: the parts this system works with. Windows that already have a frame are taken as added.
   * @param {{frames: object, windows: object, chats: object, keyboard: object, panel: object, roster: object,
   *   cards: object, tools: object, selectName: () => void, leaveName: () => void, settings: object, setOwn: (requestId: string | null) => void}} parts
   */
  bind({ frames, windows, chats, keyboard, panel, roster, cards, tools, setOwn, selectName, leaveName, settings }) {
    this.frames = frames;
    this.windows = windows;
    this.chats = chats;
    this.keyboard = keyboard;
    this.panel = panel;
    this.roster = roster;
    this.cards = cards;
    this.tools = tools;
    this.setOwn = setOwn;
    this.selectName = selectName;
    this.leaveName = leaveName;
    this.settings = settings;
    const icons = {};
    for (const [name, draw] of Object.entries(ICONS)) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const g = canvas.getContext('2d');
      g.fillStyle = g.strokeStyle = '#ffffff';
      draw(g);
      icons[name] = texturesOf(canvas);
    }
    this.orb = {
      ringGeometry: new PlaneGeometry(SMALL_ORB_M, SMALL_ORB_M),
      iconGeometry: new PlaneGeometry(SMALL_ICON_M, SMALL_ICON_M),
      ringTexture: texturesOf(ringCanvas()),
      icons,
    };
    this.stopRoster = roster.onChange((kind, agentId) => this.orbsChanged(kind, agentId));
    this.stopCards = cards.onChange(() => this.cardsChanged());
    this.stopTools = tools.onChange((agentId) => this.markAgent(agentId));
    this.stopListening = frames.onFrame((event, id) => {
      if (event === 'added') this.add(id);
      else if (event === 'resized') this.resized(id);
      else if (event === 'removed') this.remove(id);
    });
    this.cleanupFuncs.push(() => {
      if (this.stopListening) this.stopListening();
      if (this.stopRoster) this.stopRoster();
      if (this.stopCards) this.stopCards();
      if (this.stopTools) this.stopTools();
      this.orb.ringGeometry.dispose();
      this.orb.iconGeometry.dispose();
      this.orb.ringTexture.dispose();
      for (const texture of Object.values(this.orb.icons)) texture.dispose();
      if (this.seen) this.seen.removeEventListener('select', this.onSelect);
    });
    for (const id of frames.ids()) this.add(id);
  }

  /** The hook of the chat windows: the log of a window, wrapped to what its canvas can hold. */
  makeLog(id) {
    const rec = this.made?.id === id ? this.made : this.records.get(id);
    const { layout } = rec;
    const ctx = rec.ctx;
    const log = createChatLog({
      max: MAX_ENTRIES,
      wrap: layout.textW,
      measure: (line) => { ctx.font = `${rec.layout.fontPx}px sans-serif`; return ctx.measureText(line).width; },
    });
    log.onChange(() => { rec.dirty = true; });
    rec.log = log;
    return log;
  }

  /** The hook of the chat windows: the message line changed, so the canvas is drawn anew. */
  drawInput(id) {
    const rec = this.records.get(id);
    if (rec) rec.dirty = true;
  }

  /** Makes the plane of a chat window and opens its chat. */
  add(id) {
    const placement = this.windows.get(id);
    const body = this.frames.body(id);
    if (!placement || placement.what.type !== 'chat' || !body || this.records.has(id)) return;
    const layout = chatLayout(placement.size);
    const canvas = document.createElement('canvas');
    canvas.width = layout.w;
    canvas.height = layout.h;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const mesh = new Mesh(new PlaneGeometry(placement.size[0], placement.size[1]), new MeshBasicMaterial({ map: texture, toneMapped: false }));
    mesh.name = 'chat-window';
    const rec = {
      id, layout, canvas, ctx: canvas.getContext('2d'), texture, mesh, entity: null, log: null, width: placement.size[0], height: placement.size[1],
      textSize: 1, dirty: true, draws: 0, pointers: new Map(), touchable: true, stops: [], card: null, trouble: null, toolRow: [], hit: layout,
      measure: null, shownRows: layout.rows,
      downs: new Map(),  // pointer id -> { region, cardId }: what was under it at pointerdown
      cardSince: null,   // { requestId, since }: the card shown now and when it was first drawn (performance.now() ms)
      cardGate: { requestId: '', sent: false, since: 0 }, // reused for pressCounts, so a press allocates no card object
    };
    rec.entity = this.world.createTransformEntity(mesh, { parent: body });
    rec.entity.addComponent(RayInteractable);
    rec.measure = (text, bold) => { rec.ctx.font = `${bold ? 'bold ' : ''}${CARD_LOOK.fontPx}px sans-serif`; return rec.ctx.measureText(text).width; };
    const note = (event) => {
      if (event.uv) rec.pointers.set(event.pointerId, regionAt(rec.hit, event.uv.x, event.uv.y));
    };
    mesh.addEventListener('pointerenter', note);
    mesh.addEventListener('pointermove', note);
    mesh.addEventListener('pointerleave', (event) => { rec.pointers.delete(event.pointerId); rec.downs.delete(event.pointerId); });
    mesh.addEventListener('pointerdown', (event) => {
      const region = event.uv ? regionAt(rec.hit, event.uv.x, event.uv.y) : rec.pointers.get(event.pointerId);
      if (event.uv) rec.pointers.set(event.pointerId, region);
      rec.downs.set(event.pointerId, { region, cardId: rec.card ? rec.card.card.requestId : null });
    });
    rec.stops.push(onPress(mesh, (event) => {
      this.chats.pick(id);
      const region = rec.pointers.get(event.pointerId);
      if (!this.counts(rec, event.pointerId, region)) return;
      if (region === 'tool:text') { this.setTextSize(id, TEXT_SIZES[(TEXT_SIZES.indexOf(rec.textSize) + 1) % TEXT_SIZES.length] ?? 1); return; }
      if (typeof region === 'string' && region.startsWith('tool:')) { this.tools.press(rec.agentId, region.slice(5)); return; }
      if (region === 'scroll:up' || region === 'scroll:down') { this.chats.scroll(id, (region === 'scroll:up' ? -1 : 1) * scrollStep(rec.shownRows)); return; }
      const press = pressOf(region);
      if (press !== null && press !== 'own' && rec.card) this.cards.press(rec.card.card.requestId, press);
    }));
    this.addOrb(rec, body, placement);
    this.records.set(id, rec);
    this.list.push(rec);
    this.made = rec;
    this.chats.open(id, placement.what.id, layout.rows);
    this.made = null;
  }

  /**
   * Whether a press of a pointer that ends on `region` counts: it began on the same region and, on a card's button, on the same card,
   * which has been up for a moment and whose answer was not sent (card-press.js).
   */
  counts(rec, pointerId, region) {
    let card = null;
    if (rec.card && rec.cardSince) {
      card = rec.cardGate;
      card.requestId = rec.card.card.requestId;
      card.sent = rec.card.card.sent === true;
      card.since = rec.cardSince.since;
    }
    return pressCounts(rec.downs.get(pointerId), region, card, performance.now());
  }

  /** Makes the small orb of a window: a ring and an icon on the body, just outside the bar's left end. */
  addOrb(rec, body, placement) {
    const { ringGeometry, iconGeometry, ringTexture } = this.orb;
    rec.agentId = placement.what.id;
    rec.orbState = smallOrbState(this.roster, rec.agentId);
    rec.orbRing = '';
    rec.orbIcon = '';
    rec.orbRingMesh = new Mesh(ringGeometry, new MeshBasicMaterial({ map: ringTexture, transparent: true, toneMapped: false }));
    rec.orbIconMesh = new Mesh(iconGeometry, new MeshBasicMaterial({ map: this.orb.icons.dots, transparent: true, toneMapped: false }));
    rec.orbRingMesh.name = 'small-orb-ring';
    rec.orbIconMesh.name = 'small-orb-icon';
    rec.orbIconMesh.visible = false;
    body.object3D.add(rec.orbRingMesh, rec.orbIconMesh);
    this.placeOrb(rec, placement.size);
  }

  /** Puts the ring and the icon at the bar's left end for a window of this size. */
  placeOrb(rec, size) {
    smallOrbPlace(size, this.place);
    rec.orbRingMesh.position.set(this.place[0], this.place[1], this.place[2]);
    rec.orbIconMesh.position.set(this.place[0], this.place[1], this.place[2] + 0.001);
  }

  /** The roster changed: the orbs of that agent (of every agent for a new room) look up their state again. */
  orbsChanged(kind, agentId) {
    for (let i = 0; i < this.list.length; i++) {
      const rec = this.list[i];
      if (!rosterMarks(kind, agentId, rec.agentId)) continue;
      rec.orbState = smallOrbState(this.roster, rec.agentId);
      rec.dirty = true;
    }
  }

  /** The tools of an agent changed: only its windows are drawn again. */
  markAgent(agentId) {
    for (let i = 0; i < this.list.length; i++) if (this.list[i].agentId === agentId) this.list[i].dirty = true;
  }

  /** The cards changed: only the windows whose shown card, its sent mark or its "more" changed are drawn again. */
  cardsChanged() {
    for (let i = 0; i < this.list.length; i++) {
      const rec = this.list[i];
      const drawn = rec.card ? { requestId: rec.card.card.requestId, sent: rec.card.card.sent === true, more: rec.card.more } : null;
      if (cardMarks(drawn, this.cardFor(rec))) rec.dirty = true;
    }
  }

  /** The look of one small orb at a time: turn, size and glow of the ring, the color and the icon only when they changed. */
  lookOrb(rec, time) {
    const look = agentLook(rec.orbState, 'ask', time, this.orbLook);
    const ring = rec.orbRingMesh;
    ring.rotation.z = look.turn;
    ring.scale.set(look.scale, look.scale, 1);
    ring.material.opacity = 0.85 * look.glow;
    if (look.ring !== rec.orbRing) {
      rec.orbRing = look.ring;
      ring.material.color.set(look.ring);
      rec.orbIconMesh.material.color.set(look.ring);
    }
    if (look.icon !== rec.orbIcon) {
      rec.orbIcon = look.icon;
      const icon = rec.orbIconMesh;
      icon.visible = look.icon !== 'none';
      if (icon.visible) {
        icon.material.map = this.orb.icons[look.icon];
        icon.material.needsUpdate = true;
      }
    }
  }

  /** What a small orb shows, for the tests, or null for a window that is not a chat window. */
  smallOrb(id) {
    const rec = this.records.get(id);
    if (!rec) return null;
    return {
      shown: rec.orbRingMesh.visible,
      state: rec.orbState,
      ring: '#' + rec.orbRingMesh.material.color.getHexString(),
      icon: rec.orbIconMesh.visible ? rec.orbIcon : '',
      turn: rec.orbRingMesh.rotation.z,
      scale: rec.orbRingMesh.scale.x,
      place: rec.orbRingMesh.position.toArray(),
    };
  }

  /** The window was resized: the plane scales with it and the canvas gets more (or fewer) pixels, so the letters keep their size and the lines reflow. */
  resized(id) {
    const rec = this.records.get(id);
    const placement = this.windows.get(id);
    if (!rec || !placement) return;
    const k = placement.size[0] / rec.width;
    rec.mesh.scale.set(k, k, 1);
    const layout = chatLayout(placement.size, rec.textSize);
    if (layout.w !== rec.layout.w || layout.h !== rec.layout.h) this.relayout(rec, layout);
    this.placeOrb(rec, placement.size);
  }

  /** The canvas gets a new shape: a new texture of it, the lines wrapped anew, the rows counted anew. */
  relayout(rec, layout) {
    rec.layout = layout;
    rec.canvas.width = layout.w;
    rec.canvas.height = layout.h;
    const texture = new CanvasTexture(rec.canvas);
    texture.colorSpace = SRGBColorSpace;
    rec.mesh.material.map = texture;
    rec.mesh.material.needsUpdate = true;
    rec.texture.dispose();
    rec.texture = texture;
    rec.hit = layout;
    rec.shownRows = layout.rows;
    if (rec.log) rec.log.rewrap(layout.textW);
    this.chats.resized(rec.id, layout.rows);
    rec.dirty = true;
  }

  /** The text-size control: 1 = usual letters. Held between 0.7 and 1.6. */
  setTextSize(id, size) {
    const rec = this.records.get(id);
    const placement = this.windows.get(id);
    if (!rec || !placement || !Number.isFinite(size)) return;
    rec.textSize = Math.min(1.6, Math.max(0.7, size));
    this.relayout(rec, chatLayout(placement.size, rec.textSize));
    rec.log?.rewrap(rec.layout.textW);
  }

  /** The window is gone: its chat closes and everything of its plane is let go. */
  remove(id) {
    const rec = this.records.get(id);
    if (!rec) return;
    this.records.delete(id);
    this.list.splice(this.list.indexOf(rec), 1);
    this.chats.close(id);
    for (const stop of rec.stops) stop();
    rec.entity.destroy();
    rec.mesh.geometry.dispose();
    rec.mesh.material.dispose();
    rec.texture.dispose();
    rec.orbRingMesh.removeFromParent();
    rec.orbIconMesh.removeFromParent();
    rec.orbRingMesh.material.dispose();
    rec.orbIconMesh.material.dispose();
  }

  /**
   * The chat window the right controller's ray is on, else the one the left ray is on, else null. A minimized window counts for neither.
   * Called in every frame by the stick: it allocates nothing.
   */
  rayWindow() {
    const pointers = this.world.input?.multiPointers;
    if (!pointers) return null;
    return this.windowUnder(pointers.right?.getPointer('ray')) ?? this.windowUnder(pointers.left?.getPointer('ray'));
  }

  /** The record of the chat window a ray pointer is on, or null. */
  windowUnder(ray) {
    if (!ray) return null;
    for (let i = 0; i < this.list.length; i++) {
      const rec = this.list[i];
      if (rec.touchable && rec.log && rec.pointers.has(ray.id)) return rec;
    }
    return null;
  }

  /** A select of a hand in the session: the typing goes to the chat window whose message line the ray is on. */
  selected(event) {
    const hand = event.inputSource?.handedness;
    if (this.panel.barHovered(hand)) { this.leaveName(); this.chats.select(null); return; }
    const ray = this.world.input?.multiPointers?.[hand]?.getPointer('ray');
    if (!ray || this.keyboard.typing) return;
    if (this.settings.shown && this.settings.page === 'start' && this.settings.nameHovered(hand)) {
      this.selectName();
      this.chats.select(null);
      this.keyboard.select(true);
      return;
    }
    for (let i = 0; i < this.list.length; i++) {
      const rec = this.list[i];
      const region = rec.pointers.get(ray.id);
      if ((region === 'card:own' || region === 'input') && !this.counts(rec, ray.id, region)) continue;
      if (region === 'card:own' && rec.card) {
        this.setOwn(rec.card.card.requestId);
      } else if (region === 'input') {
        this.setOwn(null);
      } else {
        continue;
      }
      this.leaveName();
      this.chats.select(rec.id);
      this.keyboard.select(true);
      return;
    }
  }

  /** Draws the canvas of a window: the log, then the message line. */
  draw(rec) {
    const { ctx, layout } = rec;
    const card = this.cardFor(rec);
    const placed = card ? cardLayout(layout, card.card, card.more, rec.measure) : null;
    rec.card = placed ? { card: card.card, more: card.more, placed } : null;
    if (!placed) rec.cardSince = null;
    else if (rec.cardSince?.requestId !== card.card.requestId) rec.cardSince = { requestId: card.card.requestId, since: performance.now() };
    rec.toolRow = this.toolRow(rec);
    const toolRegions = rec.toolRow.map((b) => ({ name: 'tool:' + b.tool, x: b.x, y: b.y, w: b.w, h: b.h }));
    const sick = placed ? null : troubleLayout(layout, troubleText(this.roster.sessionRecord(this.roster.newestOf(rec.agentId))), (text) => rec.measure(text, false));
    rec.trouble = sick;
    const bottom = placed ? placed.top : sick ? sick.top : layout.logBottom;
    const rows = Math.max(1, Math.floor((bottom - layout.logTop) / layout.rowPx));
    rec.shownRows = rows;
    // A scroll button that a card or a trouble notice covers, even in part, is neither drawn in view nor pressed: the box wins.
    const arrows = layout.regions.filter((r) => r.name.startsWith('scroll:') && r.y + r.h <= bottom);
    rec.hit = { w: layout.w, h: layout.h, regions: [...toolRegions, ...(placed ? cardRegions(placed) : []), layout.regions[0], ...arrows] };
    const { lines, shift } = rec.log.window(rows);
    ctx.fillStyle = GROUND;
    ctx.fillRect(0, 0, layout.w, layout.h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, layout.logTop, layout.w, bottom - layout.logTop);
    ctx.clip();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (let j = 0; j < lines.length; j++) {
      const line = lines[lines.length - 1 - j];
      const middle = bottom + shift * layout.rowPx - j * layout.rowPx - layout.rowPx / 2;
      const top = middle - layout.rowPx / 2;
      if (!line.cont) {
        ctx.font = `bold ${Math.round(NAME_FONT * layout.rowPx / 46)}px sans-serif`;
        ctx.fillStyle = AUTHOR_INK[line.author] || AGENT_INK;
        ctx.fillText(line.author, layout.pad, top + NAME_FONT * layout.rowPx / 92, layout.authorW);
      }
      ctx.font = `${layout.fontPx}px sans-serif`;
      ctx.fillStyle = INK;
      ctx.fillText(line.text, layout.textX, top + layout.rowPx - layout.fontPx / 2 - layout.rowPx / 23, layout.textW);
    }
    ctx.restore();
    this.drawArrows(rec, arrows);
    this.drawTools(rec);
    if (placed) this.drawCard(rec, placed);
    else if (sick) this.drawTrouble(rec, sick);
    const box = layout.regions[0];
    const text = this.chats.inputLine(rec.id);
    const typing = text.endsWith('|');
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, box.w, box.h, 20);
    ctx.lineWidth = 3;
    ctx.strokeStyle = typing ? BORDER_TYPING : BORDER_IDLE;
    ctx.stroke();
    ctx.font = `${layout.fontPx}px sans-serif`;
    ctx.fillStyle = typing ? INK : QUIET;
    ctx.fillText(text, box.x + 24, box.y + box.h / 2, box.w - 48);
    rec.texture.needsUpdate = true;
    rec.draws++;
    rec.dirty = false;
  }

  /** The card a window shows: the oldest waiting card of its agent in this room, and whether another waits after it. */
  cardFor(rec) {
    const sessions = this.roster.sessionsOf(rec.agentId);
    let first = null;
    for (const card of this.cards.list()) {
      if (!sessions.includes(card.sessionId)) continue;
      if (first) return { card: first, more: true };
      first = card;
    }
    return first ? { card: first, more: false } : null;
  }

  /** Where the five tool buttons stand: left to right from the row's left end; squeezed, with smaller text, when they do not fit. */
  toolRow(rec) {
    const { tools: row } = rec.layout;
    const buttons = [...this.tools.buttons(rec.agentId), { tool: 'text', text: 'Text size', warn: false }];
    const widths = buttons.map((b) => rec.measure(b.text, true) + 48);
    const total = widths.reduce((sum, w) => sum + w, 0) + 16 * (buttons.length - 1);
    const squeeze = total > row.w;
    const each = (row.w - 16 * (buttons.length - 1)) / buttons.length;
    let x = row.x;
    return buttons.map((b, i) => {
      const w = squeeze ? each : widths[i];
      const out = { tool: b.tool, text: b.text, warn: b.warn, x, y: row.y, w, h: row.h, px: CARD_LOOK.fontPx };
      x += w + 16;
      if (squeeze) {
        while (out.px > 12 && rec.measure(b.text, true) * (out.px / CARD_LOOK.fontPx) > w - 24) out.px -= 2;
      }
      return out;
    });
  }

  /** Draws the tools row of a window. */
  drawTools(rec) {
    const { ctx } = rec;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    for (const b of rec.toolRow) {
      ctx.fillStyle = b.warn ? TOOL_WARN : TOOL_GROUND;
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, 12);
      ctx.fill();
      ctx.font = `bold ${b.px}px sans-serif`;
      ctx.fillStyle = INK;
      ctx.fillText(b.text, b.x + b.w / 2, b.y + b.h / 2, b.w - 8);
    }
    ctx.textAlign = 'left';
  }

  /** Draws the scroll buttons: a triangle that points up (older) or down (newer) on a rounded ground. */
  drawArrows(rec, arrows) {
    const { ctx } = rec;
    for (const r of arrows) {
      ctx.fillStyle = ARROW_GROUND;
      ctx.beginPath();
      ctx.roundRect(r.x, r.y, r.w, r.h, 12);
      ctx.fill();
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const half = Math.min(r.w, r.h) * 0.3;
      const way = r.name === 'scroll:up' ? -1 : 1;
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.moveTo(cx - half, cy - way * half * 0.6);
      ctx.lineTo(cx + half, cy - way * half * 0.6);
      ctx.lineTo(cx, cy + way * half * 0.6);
      ctx.closePath();
      ctx.fill();
    }
  }

  /** Draws the trouble notice in its red box. */
  drawTrouble(rec, placed) {
    const { ctx, layout } = rec;
    const x = layout.pad;
    const w = layout.w - 2 * layout.pad;
    ctx.fillStyle = TROUBLE_LOOK.ground;
    ctx.fillRect(x, placed.top, w, placed.height);
    ctx.lineWidth = 3;
    ctx.strokeStyle = TROUBLE_LOOK.border;
    ctx.strokeRect(x, placed.top, w, placed.height);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = `${CARD_LOOK.fontPx}px sans-serif`;
    ctx.fillStyle = TROUBLE_LOOK.text;
    for (const line of placed.lines) ctx.fillText(line.text, x + CARD_LOOK.pad, line.y + CARD_LOOK.linePx / 2, w - 2 * CARD_LOOK.pad);
  }

  /** Draws a laid-out card over the lower part of the log. */
  drawCard(rec, placed) {
    const { ctx, layout } = rec;
    const x = layout.pad;
    const w = layout.w - 2 * layout.pad;
    ctx.fillStyle = CARD_LOOK.ground;
    ctx.fillRect(x, placed.top, w, placed.height);
    ctx.lineWidth = 3;
    ctx.strokeStyle = CARD_LOOK.border;
    ctx.strokeRect(x, placed.top, w, placed.height);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (const line of placed.lines) {
      ctx.font = `${line.bold ? 'bold ' : ''}${CARD_LOOK.fontPx}px sans-serif`;
      ctx.fillStyle = line.color;
      ctx.fillText(line.text, x + CARD_LOOK.pad, line.y + CARD_LOOK.linePx / 2, w - 2 * CARD_LOOK.pad);
    }
    ctx.textAlign = 'center';
    ctx.font = `bold ${CARD_LOOK.fontPx}px sans-serif`;
    for (const b of placed.buttons) {
      ctx.fillStyle = b.highlighted ? CARD_LOOK.buttonHigh : CARD_LOOK.button;
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, 12);
      ctx.fill();
      ctx.fillStyle = CARD_LOOK.text;
      ctx.fillText(b.text, b.x + b.w / 2, b.y + b.h / 2, b.w - 16);
    }
    ctx.textAlign = 'left';
  }

  /** What a window shows, for the tests: { lines, input, scale, draws }, or null for an unknown window. */
  shown(id) {
    const rec = this.records.get(id);
    if (!rec) return null;
    const lines = rec.log.window(rec.layout.rows).lines.slice(-rec.layout.rows);
    return {
      lines: lines.map((line) => (line.cont ? line.text : line.author + ': ' + line.text)),
      input: this.chats.inputLine(id),
      scale: rec.mesh.scale.x,
      draws: rec.draws,
      tools: rec.toolRow.map((b) => b.text),
      trouble: rec.trouble ? rec.trouble.lines.map((l) => l.text) : [],
      card: rec.card && {
        requestId: rec.card.card.requestId,
        lines: rec.card.placed.lines.map((l) => l.text),
        buttons: rec.card.placed.buttons.map((b) => b.text),
      },
    };
  }

  /** Where in the room the middle of a region of the window is ('input', else the middle of the log), or null for an unknown window. */
  point(id, region) {
    const rec = this.records.get(id);
    if (!rec) return null;
    const { layout } = rec;
    const box = rec.hit.regions.find((r) => r.name === region) ?? { x: 0, y: layout.logTop, w: layout.w, h: layout.logBottom - layout.logTop };
    const u = (box.x + box.w / 2) / layout.w;
    const v = (box.y + box.h / 2) / layout.h;
    rec.mesh.updateWorldMatrix(true, false);
    return rec.mesh.localToWorld(this.corner.set((u - 0.5) * rec.width, (0.5 - v) * rec.height, 0)).toArray();
  }

  update(delta, time) {
    const session = this.world.session ?? null;
    if (session !== this.seen) {
      if (this.seen) this.seen.removeEventListener('select', this.onSelect);
      this.seen = session;
      if (session) session.addEventListener('select', this.onSelect);
    }
    for (let i = 0; i < this.list.length; i++) {
      const rec = this.list[i];
      const visible = rec.mesh.parent?.visible !== false; // a minimized window's body is hidden by its frame, and a hidden plane is not to be hit
      if (visible !== rec.touchable) {
        rec.touchable = visible;
        if (visible) rec.entity.addComponent(RayInteractable);
        else { rec.entity.removeComponent(RayInteractable); rec.pointers.clear(); }
      }
      this.lookOrb(rec, time);
      if (rec.dirty && rec.log) this.draw(rec);
    }
  }
}
