import { createSystem, Vector3 } from '@iwsdk/core';
import { helpCard } from './controls-list.js';
import { headOf } from './head.js';
import { spaceNames } from './spaces.js';
import { onPress } from './ui/press.js';
import { inFront } from './windows/pose.js';

const SLOTS = 5; // space buttons in the markup
const VOICE_ROWS = 4; // voice rows in the markup
const HELP_LINES = 5; // lines a help group has room for
const AHEAD_M = 0.9; // how far in front of the person the window opens
const DROP_M = 0.1; // and how far under their eyes
const ON = { borderColor: '#d97757', borderWidth: 0.6, fontWeight: 700 }; // the space in use: not by color alone
const OFF = { borderColor: '#4a4c53', borderWidth: 0.2, fontWeight: 400 };

const capital = (name) => name.charAt(0).toUpperCase() + name.slice(1);

/**
 * The Settings window: a second panel, hidden until B, Y or the chat panel's button opens it in front of the person.
 * The scene places it as the node "settings-panel" (public/ui/settings-panel.uikitml). It has no grab bar and its place
 * is not kept: it comes to the person each time.
 */
export class SettingsSystem extends createSystem({}) {
  init() {
    this.actions = {};
    this.head = { position: [0, 0, 0], forward: [0, 0, -1] };
    this.pageName = 'main';
    this.panel = this.world.getSceneObject('settings-panel') || null;
    if (!this.panel) { console.warn('[settings] The scene has no "settings-panel" node.'); return; }
    this.panel.visible = false;
    const el = (id) => this.panel.getElementById(id);
    this.titleEl = el('st-title');
    this.helpTextEl = el('st-help-text');
    this.mainEl = el('st-main');
    this.helpPageEl = el('st-help-page');
    this.slots = [];
    for (let i = 1; i <= SLOTS; i++) {
      const name = spaceNames[i - 1];
      const button = el('st-space-' + i);
      const text = el('st-space-text-' + i);
      if (name) text.setProperties({ text: capital(name) });
      button.setProperties({ display: name ? 'flex' : 'none', ...OFF });
      text.setProperties({ fontWeight: OFF.fontWeight });
      this.slots.push({ name, button, text });
      this.cleanupFuncs.push(onPress(button, () => name && this.actions.space && this.actions.space(name)));
    }
    this.noteEl = el('st-voice-note');
    this.voiceRows = [];
    for (let i = 1; i <= VOICE_ROWS; i++) {
      const row = { id: '', row: el('st-voice-' + i), name: el('st-voice-name-' + i), use: el('st-voice-use-text-' + i) };
      row.row.setProperties({ display: 'none', ...OFF });
      this.voiceRows.push(row);
      this.cleanupFuncs.push(
        onPress(el('st-voice-use-' + i), () => row.id && this.actions.useVoice && this.actions.useVoice(row.id)),
        onPress(el('st-voice-play-' + i), () => row.id && this.actions.playVoice && this.actions.playVoice(row.id)),
      );
    }
    this.noteEl.setProperties({ display: 'none' });
    this.bringEl = el('st-bring');
    this.cleanupFuncs.push(
      onPress(this.bringEl, () => this.actions.bring && this.actions.bring()),
      onPress(el('st-help'), () => this.setPage(this.pageName === 'main' ? 'help' : 'main')),
      onPress(el('st-close'), () => this.close()),
    );
    // The help page is filled once, from the one list of what controllers and hands do.
    const card = helpCard();
    this.helpEl = [1, 2].map((group) => ({
      title: el('help-title-' + group),
      lines: Array.from({ length: HELP_LINES }, (_, k) => el(`help-${group}-${k + 1}`)),
    }));
    this.helpEl.forEach((group, g) => {
      const made = card[g] || { title: '', lines: [] };
      group.title.setProperties({ text: made.title });
      group.lines.forEach((line, k) => line.setProperties(k < made.lines.length ? { text: made.lines[k], display: 'flex' } : { display: 'none' }));
    });
    this.setPage('main');
  }

  /** Says what the window's buttons do: { space(name), bring(), useVoice(id), playVoice(id) }. A call keeps the actions it does not name. */
  bind(actions) { Object.assign(this.actions, actions); }

  get shown() { return !!this.panel && this.panel.visible; }
  get page() { return this.pageName; }

  /** Puts the window in front of the person while it is still hidden, then shows it on its main page. Does nothing while it is shown. */
  open() {
    if (!this.panel || this.panel.visible) return;
    const head = headOf(this.world, this.head);
    const at = inFront(head.position, head.forward, AHEAD_M, DROP_M);
    this.panel.position.set(at[0], at[1], at[2]);
    // Upright, turned about the up axis so that its face looks at the head.
    const yaw = Math.atan2(head.position[0] - at[0], head.position[2] - at[2]);
    this.panel.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
    this.setPage('main');
    this.panel.visible = true;
  }

  close() { if (this.panel) this.panel.visible = false; }

  toggle() { if (this.shown) this.close(); else this.open(); }

  /** Marks the button of the space in use. */
  showSpace(name) {
    for (const slot of this.slots || []) {
      const on = slot.name === name;
      slot.button.setProperties(on ? ON : OFF);
      slot.text.setProperties({ fontWeight: on ? ON.fontWeight : OFF.fontWeight });
    }
  }

  /**
   * Fills the Voice part: the voices (at most four are shown) as { id, name }, the id of the one in use or '', and one
   * line of note or '' for none.
   */
  showVoices(voices, chosen, note) {
    if (!this.panel) return;
    this.voiceRows.forEach((row, i) => {
      const voice = voices[i];
      row.id = voice ? voice.id : '';
      if (!voice) { row.row.setProperties({ display: 'none' }); return; }
      const on = voice.id === chosen;
      row.row.setProperties({ display: 'flex', ...(on ? ON : OFF) });
      row.name.setProperties({ text: voice.name, fontWeight: on ? ON.fontWeight : OFF.fontWeight });
      row.use.setProperties({ text: on ? 'In use' : 'Use', fontWeight: on ? ON.fontWeight : OFF.fontWeight });
    });
    this.noteEl.setProperties(note ? { text: note, display: 'flex' } : { display: 'none' });
  }

  setPage(name) {
    this.pageName = name;
    this.mainEl.setProperties({ display: name === 'main' ? 'flex' : 'none' });
    this.helpPageEl.setProperties({ display: name === 'help' ? 'flex' : 'none' });
    this.helpTextEl.setProperties({ text: name === 'main' ? 'Help' : 'Back' });
  }

  // ---- for the tests ----
  /** The middle of one of the window's elements in the room: [x, y, z] in metres. */
  where(id) {
    const element = this.panel && this.panel.getElementById(id);
    return element ? element.localToWorld(new Vector3(0, 0, 0)).toArray() : null;
  }

  /** The window read back from its elements. */
  look() {
    const hidden = (element) => element.properties.peek().display === 'none';
    const text = (element) => { const t = element.properties.peek().text; return t == null ? '' : String(t); };
    if (!this.panel) return { shown: false, page: 'main', title: '', helpButton: '', bring: false, spaces: [], help: [], note: '', voices: [] };
    return {
      shown: this.shown,
      page: this.pageName,
      title: text(this.titleEl),
      helpButton: text(this.helpTextEl),
      bring: !!this.bringEl,
      spaces: this.slots.filter((slot) => !hidden(slot.button)).map((slot) => ({
        name: slot.name,
        text: text(slot.text),
        on: slot.button.properties.peek().borderTopWidth === ON.borderWidth,
      })),
      note: hidden(this.noteEl) ? '' : text(this.noteEl),
      voices: this.voiceRows.filter((row) => !hidden(row.row)).map((row) => ({
        name: text(row.name),
        use: text(row.use),
        on: row.row.properties.peek().borderTopWidth === ON.borderWidth,
      })),
      help: this.helpEl.map((group) => ({ title: text(group.title), lines: group.lines.filter((line) => !hidden(line)).map(text) })),
    };
  }
}
