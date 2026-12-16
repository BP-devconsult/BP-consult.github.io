import { createSystem, Vector3 } from '@iwsdk/core';
import { createChatLog } from './chat-log.js';
import { textWidth } from './panel-font.js';
import { plainText } from './plain-text.js';
import { onPress } from './ui/press.js';

export const ROWS = 8;
/**
 * How wide a row's text may be, in font sizes: the .text column of main-panel.uikitml is 78.2 cm wide
 * and its font 2.8 cm. Change the markup and this number together. Wider texts run on in the next rows.
 */
export const LINE_WIDTH = 27.5;
/**
 * How high a row is, in the panel's centimeters: the min-height of .row in main-panel.uikitml. The chat glides by
 * moving its wrapper down by a part of this. Change the markup and this number together.
 */
export const ROW_HEIGHT = 4.5;
const BAR_ROOM = 44; // characters of typed text the message bar shows
const INVITE = 'Type a message';
const AUTHOR_COLOURS = { You: '#fafaf7', Claude: '#d97757', Room: '#9aa0aa' };
const OTHER_AUTHOR = '#8fb8ff';

/**
 * The chat panel: the conversation in eight rows (and a ninth above them for the glide), a status line and the message bar.
 * The scene places it as the node "main-panel" (public/ui/main-panel.uikitml).
 */
export class PanelSystem extends createSystem({}) {
  init() {
    this.chat = createChatLog({ max: 400, wrap: LINE_WIDTH, measure: textWidth });
    this.actions = {};
    this.hovering = new Set(); // ids of the pointers (rays, mouse) that are on the message bar
    this.panel = this.world.getSceneObject('main-panel') || null;
    if (!this.panel) { console.warn('[panel] The scene has no "main-panel" node.'); return; }
    const el = (id) => this.panel.getElementById(id);
    this.wrapEl = el('wrap');
    this.topEl = { who: el('who-0'), text: el('text-0') }; // the row above the eight, in view only while the chat glides
    this.rowsEl = [];
    for (let i = 1; i <= ROWS; i++) this.rowsEl.push({ who: el('who-' + i), text: el('text-' + i) });
    this.barEl = el('bar');
    this.barTextEl = el('bar-text');
    this.statusEl = el('status');
    this.titleEl = el('title');
    this.titleShown = 'Claude room';

    const enter = (e) => this.hovering.add(e.pointerId);
    const leave = (e) => this.hovering.delete(e.pointerId);
    this.barEl.addEventListener('pointerenter', enter);
    this.barEl.addEventListener('pointerleave', leave);
    this.cleanupFuncs.push(
      onPress(el('open-rooms'), () => this.actions.rooms && this.actions.rooms()),
      onPress(el('face-me'), () => this.actions.faceMe && this.actions.faceMe()),
      onPress(el('open-settings'), () => this.actions.settings && this.actions.settings()),
      () => this.barEl.removeEventListener('pointerenter', enter),
      () => this.barEl.removeEventListener('pointerleave', leave),
      this.chat.onChange((kind) => (kind === 'shift' ? this.move() : this.draw())),
    );
    this.draw();
    this.typing('', false);
    this.status('Not connected');
  }

  /** Says what the panel's own buttons do: { settings(), faceMe(), rooms() }. A call keeps the actions it does not name. */
  bind(actions) { Object.assign(this.actions, actions); }

  /** Adds a line by `author` ("You", "Claude", "Room" or an agent's name). */
  say(author, text) { return this.chat.add(plainText(author), plainText(text)); }

  /** Adds a line by the room itself: "title: body". */
  notice(title, body) { return this.say('Room', body ? title + ': ' + body : title); }

  /** Moves the conversation by a part of a row: a negative number shows older lines, a positive one newer lines. */
  glide(rows) { return this.chat.glide(rows, ROWS); }

  /** Shows the connection status in the panel's header. */
  status(text) { if (this.statusEl) this.statusEl.setProperties({ text: plainText(text) }); }

  /** Sets the text of the panel's title (the frame meter writes its numbers there). */
  title(text) {
    this.titleShown = plainText(text);
    if (this.titleEl) this.titleEl.setProperties({ text: this.titleShown });
  }

  /** The text the title shows now. */
  titleText() { return this.titleShown; }

  /** Draws the message bar: the typed text with a caret while `active`, the invitation otherwise. */
  typing(text, active) {
    if (!this.barEl) return;
    const typed = plainText(text).replace(/\n/g, ' ');
    const shown = typed.length > BAR_ROOM ? '...' + typed.slice(3 - BAR_ROOM) : typed;
    this.barTextEl.setProperties({ text: active ? shown + '|' : INVITE, color: active ? '#fafaf7' : '#9aa0aa' });
    this.barEl.setProperties({ borderColor: active ? '#d97757' : '#4a4c53' });
  }

  /**
   * True while a ray is on the message bar. With `hand` ('left' or 'right') only that hand's ray counts,
   * without it any pointer does (the mouse on the flat page too).
   */
  barHovered(hand) {
    if (hand !== 'left' && hand !== 'right') return this.hovering.size > 0;
    const pointers = this.world.input.multiPointers;
    const ray = pointers && pointers[hand] && pointers[hand].getPointer('ray');
    return !!ray && this.hovering.has(ray.id);
  }

  /** Draws the nine rows with the lines of the chat's window, and moves the wrapper. */
  draw() {
    if (!this.panel) return;
    const { lines } = this.chat.window(ROWS);
    const all = [this.topEl, ...this.rowsEl];
    const empty = all.length - lines.length; // the newest line is always in the bottom row
    for (let i = 0; i < all.length; i++) {
      const line = i >= empty ? lines[i - empty] : null;
      all[i].who.setProperties({
        text: line && !line.cont ? line.author : '',
        color: line ? AUTHOR_COLOURS[line.author] || OTHER_AUTHOR : '#fafaf7',
      });
      all[i].text.setProperties({ text: line ? line.text : '' });
    }
    this.move();
  }

  /** Moves the wrapper down by the part of a row the chat is between two rows. */
  move() {
    if (!this.wrapEl) return;
    this.wrapEl.setProperties({ transformTranslateY: this.chat.window(ROWS).shift * ROW_HEIGHT });
  }

  // ---- what the panel shows right now, read back from its elements (for the page and the tests) ----
  rows() { return (this.rowsEl || []).map((row) => ({ who: textOf(row.who), text: textOf(row.text) })); }
  /** The row above the eight. */
  topRow() { return this.topEl ? { who: textOf(this.topEl.who), text: textOf(this.topEl.text) } : { who: '', text: '' }; }
  /** How far the chat is moved down, as a part of a row (0 when it never was). */
  shift() {
    const y = this.wrapEl && this.wrapEl.properties.peek().transformTranslateY;
    return Number.isFinite(y) ? y / ROW_HEIGHT : 0;
  }
  barText() { return textOf(this.barTextEl); }
  statusText() { return textOf(this.statusEl); }

  /** Where the middle of one of the panel's elements is in the room: [x, y, z] in metres. */
  where(id) {
    const element = this.panel && this.panel.getElementById(id);
    return element ? element.localToWorld(new Vector3(0, 0, 0)).toArray() : null;
  }

  /** Where the middle of the message bar is in the room: [x, y, z] in metres. */
  barWorld() { return this.where('bar'); }

  /** Where the middle of the message bar is in the window, in CSS pixels (flat page only). */
  barOnScreen() {
    const box = this.onScreen('bar');
    return box && { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  }

  /** The box an element of the panel covers in the window, in CSS pixels (flat page only). */
  onScreen(id) {
    const element = this.panel && this.panel.getElementById(id);
    if (!element) return null;
    // An element is a unit square that its own matrix stretches to its size.
    const corner = (x, y) => {
      const p = element.localToWorld(new Vector3(x, y, 0)).project(this.camera);
      return { x: ((p.x + 1) / 2) * window.innerWidth, y: ((1 - p.y) / 2) * window.innerHeight };
    };
    const a = corner(-0.5, 0.5);
    const b = corner(0.5, -0.5);
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }
}

function textOf(element) {
  if (!element) return '';
  const text = element.properties.peek().text;
  return text == null ? '' : String(text);
}
