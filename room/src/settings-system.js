import { createSystem, Vector3 } from '@iwsdk/core';
import { helpCard } from './controls-list.js';
import { headOf } from './head.js';
import { FOLDER_SLOTS, START_WORDS } from './agents/start-form.js';
import { FOLDER_WORDS, OPEN_SLOTS } from './agents/folder-picker.js';
import { GRANT_ROWS } from './viewer/settings-view.js';
import { createForget, ruleRows, setupLines, RULE_ROWS, SETUP_WORDS } from './agents/setup-view.js';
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
const MODEL_SLOTS = 4; // model places on the start page, two rows of two; a longer list shows its first four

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
    this.agentsPageEl = el('st-agents-page');
    this.agentsButtonEl = el('st-agents');
    this.startPageEl = el('st-start-page');
    this.startButtonEl = el('st-start');
    this.openPageEl = el('st-open-page');
    this.roomPageEl = el('st-room-page');
    this.roomButtonEl = el('st-room');
    this.form = null;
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
      onPress(this.agentsButtonEl, () => this.openAgents()),
      onPress(this.startButtonEl, () => this.openStart()),
      onPress(this.roomButtonEl, () => this.openRoom()),
      onPress(el('st-close'), () => this.close()),
    );
    // The Agents page: sign-in, models, the always-allowed rules and the two steps that forget all devices.
    this.signInEl = el('st-signin');
    this.modelsEl = el('st-models');
    this.rulesNoteEl = el('st-rules-note');
    this.forgetNoteEl = el('st-forget-note');
    this.forget = createForget();
    this.shownRules = [];
    this.ruleEls = Array.from({ length: RULE_ROWS }, (_, k) => {
      const rule = { id: '', row: el('st-rule-' + (k + 1)), text: el('st-rule-text-' + (k + 1)) };
      rule.row.setProperties({ display: 'none' });
      this.cleanupFuncs.push(onPress(el('st-rule-remove-' + (k + 1)), () => rule.id && this.actions.removeRule && this.actions.removeRule(rule.id)));
      return rule;
    });
    this.forgetEls = {
      forget: el('st-forget'),
      yes: el('st-forget-yes'),
      keep: el('st-forget-keep'),
      texts: [el('st-forget-text'), el('st-forget-yes-text'), el('st-forget-keep-text')],
    };
    this.cleanupFuncs.push(
      onPress(el('st-refresh'), () => this.actions.setup && this.actions.setup()),
      onPress(this.forgetEls.forget, () => { this.forget.press(); this.drawForget(); }),
      onPress(this.forgetEls.yes, () => { const go = this.forget.yes(); this.drawForget(); if (go && this.actions.forgetDevices) this.actions.forgetDevices(); }),
      onPress(this.forgetEls.keep, () => { this.forget.keep(); this.drawForget(); }),
    );
    // The help page is filled once, from the one list of what controllers and hands do.
    const card = helpCard();
    this.helpEl = [1, 2, 3].map((group) => ({
      title: el('help-title-' + group),
      lines: Array.from({ length: HELP_LINES }, (_, k) => el(`help-${group}-${k + 1}`)),
    }));
    this.helpEl.forEach((group, g) => {
      const made = card[g] || { title: '', lines: [] };
      group.title.setProperties({ text: made.title });
      group.lines.forEach((line, k) => line.setProperties(k < made.lines.length ? { text: made.lines[k], display: 'flex' } : { display: 'none' }));
    });
    this.showRules([], () => null);
    this.drawForget();
    this.initRoom(el);
    this.initStart(el);
    this.initFolders(el);
    this.setPage('main');
  }

  // The room controls page: hands off, undo, the shelf, default spots and the time-limited rights.
  initRoom(el) {
    const press = (id, name, ...args) => onPress(el(id), () => this.actions[name] && this.actions[name](...args));
    this.roomEls = {
      hands: [el('st-hands'), el('st-hands-text')],
      undo: [el('st-undo'), el('st-undo-text')],
      shelf: [el('st-shelf'), el('st-shelf-text')],
      where: [el('st-where'), el('st-where-text')],
      spot: [el('st-spot'), el('st-spot-text')],
      right: [el('st-right'), el('st-right-text')],
      give15: [el('st-give-15'), el('st-give-15-text')],
      give60: [el('st-give-60'), el('st-give-60-text')],
    };
    this.spotNoteEl = el('st-spot-note');
    this.grantsNoteEl = el('st-grants-note');
    this.grantEls = Array.from({ length: GRANT_ROWS }, (_, k) => {
      const grant = { id: '', row: el('st-grant-' + (k + 1)), text: el('st-grant-text-' + (k + 1)) };
      grant.row.setProperties({ display: 'none' });
      this.cleanupFuncs.push(onPress(el('st-grant-end-' + (k + 1)), () => grant.id && this.actions.endGrant && this.actions.endGrant(grant.id)));
      return grant;
    });
    this.cleanupFuncs.push(
      press('st-hands', 'hands'), press('st-undo', 'undo'), press('st-shelf', 'openShelf'), press('st-where', 'toggleWhere'),
      press('st-spot', 'saveSpot'), press('st-right', 'nextRight'), press('st-give-15', 'giveGrant', 15), press('st-give-60', 'giveGrant', 60),
    );
  }

  /** Shows the room controls page and asks for it to be drawn. */
  openRoom() {
    this.setPage('room');
    if (this.actions.controls) this.actions.controls();
  }

  /**
   * Draws the room controls page: { hands, undo, shelf, where, spot, right?, grants: { rows, note }, give, defaults } as the view of viewer/settings-view.js.
   * A button that cannot be used is dimmed, and one that is on is marked by its border and weight, not by color alone.
   */
  showControls(view) {
    if (!this.roomEls) return;
    const set = ([button, text], label, on, usable = true) => {
      text.setProperties({ text: label, fontWeight: on ? ON.fontWeight : OFF.fontWeight });
      button.setProperties({ ...(on ? ON : OFF), opacity: usable ? 1 : 0.4 });
    };
    set(this.roomEls.hands, view.hands.text, view.hands.on);
    set(this.roomEls.undo, view.undo.text, false);
    set(this.roomEls.shelf, view.shelf.text, false);
    set(this.roomEls.where, view.where.text, view.where.on);
    set(this.roomEls.spot, view.spot.text, false, view.spot.canSave);
    set(this.roomEls.right, view.give.right, false);
    set(this.roomEls.give15, view.give.fifteen, false, view.give.canGive);
    set(this.roomEls.give60, view.give.hour, false, view.give.canGive);
    const spotNote = view.spot.note || view.defaults;
    this.spotNoteEl.setProperties(spotNote ? { text: spotNote, display: 'flex' } : { display: 'none' });
    this.grantEls.forEach((grant, i) => {
      const made = view.grants.rows[i];
      grant.id = made ? made.id : '';
      if (made) grant.text.setProperties({ text: made.text });
      grant.row.setProperties({ display: made ? 'flex' : 'none' });
    });
    this.grantsNoteEl.setProperties(view.grants.note ? { text: view.grants.note, display: 'flex' } : { display: 'none' });
  }

  // The start page: the name box, four folder slots, four model slots, Start and the note.
  initStart(el) {
    this.nameEl = el('st-start-name');
    this.nameTextEl = el('st-start-name-text');
    this.startNoteEl = el('st-start-note');
    this.goEl = el('st-start-go');
    this.folderEls = Array.from({ length: FOLDER_SLOTS }, (_, k) => ({ button: el('st-folder-' + (k + 1)), text: el('st-folder-text-' + (k + 1)) }));
    this.modelEls = Array.from({ length: MODEL_SLOTS }, (_, k) => ({ button: el('st-model-' + (k + 1)), text: el('st-model-text-' + (k + 1)) }));
    this.nameHover = new Set(); // ids of the pointers that are on the name box
    const enter = (e) => this.nameHover.add(e.pointerId);
    const leave = (e) => this.nameHover.delete(e.pointerId);
    this.nameEl.addEventListener('pointerenter', enter);
    this.nameEl.addEventListener('pointerleave', leave);
    this.cleanupFuncs.push(
      () => this.nameEl.removeEventListener('pointerenter', enter),
      () => this.nameEl.removeEventListener('pointerleave', leave),
      onPress(this.goEl, () => this.form && this.form.start()),
    );
    this.folderEls.forEach((slot, i) => this.cleanupFuncs.push(onPress(slot.button, () => this.form && this.form.pickFolder(i))));
    this.modelEls.forEach((slot, i) => this.cleanupFuncs.push(onPress(slot.button, () => this.form && this.form.pickModel(i))));
    this.typedName = null; // the text with its caret while the name is being typed, else null
    this.drawStart();
  }

  // The Folders page: a title, four slots and a note.
  initFolders(el) {
    this.picker = null;
    this.openEls = Array.from({ length: OPEN_SLOTS }, (_, k) => ({ button: el('st-open-' + (k + 1)), text: el('st-open-text-' + (k + 1)) }));
    this.openTitleEl = el('st-open-title');
    this.openNoteEl = el('st-open-note');
    this.openEls.forEach((slot, i) => this.cleanupFuncs.push(onPress(slot.button, () => this.picker && this.picker.open(i))));
    this.drawFolders();
  }

  /** Hands the Folders page the picker whose view it draws and whose slots a press calls. */
  bindFolders(picker) {
    this.picker = picker;
    this.cleanupFuncs.push(picker.onChange(() => this.drawFolders()));
    this.drawFolders();
  }

  /** Draws the Folders page from the picker's view. */
  drawFolders() {
    if (!this.openEls) return;
    const view = this.picker ? this.picker.view() : { title: FOLDER_WORDS.title(FOLDER_WORDS.someAgent), folders: [], note: '' };
    this.openTitleEl.setProperties({ text: view.title });
    this.openEls.forEach((slot, i) => {
      const item = view.folders[i];
      slot.button.setProperties(item ? { display: 'flex', opacity: item.state === 'closed' ? 1 : 0.4 } : { display: 'none' });
      if (item) slot.text.setProperties({ text: item.text });
    });
    this.openNoteEl.setProperties(view.note ? { text: view.note, display: 'flex' } : { display: 'none' });
  }

  /** Hands the page the form that starts an agent: the page draws its view and the slots call it. */
  bindStart(form) {
    this.form = form;
    this.cleanupFuncs.push(form.onChange(() => this.drawStart()));
    this.drawStart();
  }

  /** Shows the start page and asks the form for the folders. */
  openStart() {
    this.setPage('start');
    if (this.form) this.form.load();
  }

  /** True while that hand's ray is on the name box (any pointer without a hand). */
  nameHovered(hand) {
    if (!this.nameHover) return false;
    if (hand !== 'left' && hand !== 'right') return this.nameHover.size > 0;
    const pointers = this.world.input.multiPointers;
    const ray = pointers && pointers[hand] && pointers[hand].getPointer('ray');
    return !!ray && this.nameHover.has(ray.id);
  }

  /** Shows what is being typed in the name box, with a caret, or the form's own text when not active. */
  typingName(text, active) {
    this.typedName = active ? String(text).replace(/\n/g, ' ') + '|' : null;
    this.drawStart();
  }

  /** Draws the start page from the form's view. */
  drawStart() {
    if (!this.nameEl) return;
    const view = this.form ? this.form.view() : { name: START_WORDS.nameInvite, folders: [], models: [], canStart: false, note: '' };
    const typing = this.typedName !== null;
    const named = typing || view.name !== START_WORDS.nameInvite;
    this.nameTextEl.setProperties({ text: typing ? this.typedName : view.name, color: named ? '#fafaf7' : '#9aa0aa' });
    this.nameEl.setProperties({ borderColor: typing ? '#d97757' : '#4a4c53' });
    const slots = (els, items) => els.forEach((slot, i) => {
      const item = items[i];
      slot.button.setProperties(item ? { display: 'flex', ...(item.chosen ? ON : OFF) } : { display: 'none' });
      if (item) slot.text.setProperties({ text: item.text, fontWeight: item.chosen ? ON.fontWeight : OFF.fontWeight });
    });
    slots(this.folderEls, view.folders);
    slots(this.modelEls, view.models);
    this.goEl.setProperties({ opacity: view.canStart ? 1 : 0.4 });
    this.startNoteEl.setProperties(view.note ? { text: view.note, display: 'flex' } : { display: 'none' });
  }

  /** Says what the window's buttons do: { space(name), bring(), useVoice(id), playVoice(id), setup(), removeRule(ruleId), forgetDevices(), and of the room controls page controls(), hands(), undo(), openShelf(), toggleWhere(), saveSpot(), nextRight(), giveGrant(minutes), endGrant(id) }. A call keeps the actions it does not name. */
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

  /** Shows the Agents page, asks the bridge for the setup and starts the forget steps over. */
  openAgents() {
    this.forget.reset();
    this.setPage('agents');
    this.showSetup({ status: 'asking' });
    this.showRules([], () => null);
    this.drawForget();
    if (this.actions.setup) this.actions.setup();
  }

  /** Fills the sign-in and models parts from a state: { status: 'asking' | 'offline' | 'refused' | 'ready', reason?, result? }. */
  showSetup(state) {
    if (!this.panel) return;
    const lines = setupLines(state);
    this.signInEl.setProperties({ text: lines.signIn });
    this.modelsEl.setProperties(lines.models ? { text: lines.models, display: 'flex' } : { display: 'none' });
  }

  /** Fills the rule rows from the rules (`{ id, agentId, tool, folder }`) and `agentName(agentId)`, which gives a name or null. */
  showRules(rules, agentName) {
    if (!this.panel) return;
    const shown = ruleRows(rules, agentName);
    this.ruleEls.forEach((rule, i) => {
      const made = shown.rows[i];
      rule.id = made ? made.id : '';
      if (made) rule.text.setProperties({ text: made.text });
      rule.row.setProperties({ display: made ? 'flex' : 'none' });
    });
    this.rulesNoteEl.setProperties(shown.note ? { text: shown.note, display: 'flex' } : { display: 'none' });
  }

  /** Hands the bridge's answer to forgetting all devices to the steps. */
  forgetAnswer(ok, reason) {
    if (!this.panel) return;
    this.forget.answer(ok, reason);
    this.drawForget();
  }

  drawForget() {
    const view = this.forget.view();
    this.forgetNoteEl.setProperties(view.note ? { text: view.note, display: 'flex' } : { display: 'none' });
    const state = this.forget.state;
    this.forgetEls.forget.setProperties({ display: state !== 'confirm' && view.buttons.length > 0 ? 'flex' : 'none' });
    this.forgetEls.yes.setProperties({ display: state === 'confirm' ? 'flex' : 'none' });
    this.forgetEls.keep.setProperties({ display: state === 'confirm' ? 'flex' : 'none' });
    // The shown words come from the view, so that the window never says more than the steps do.
    const [first, second] = view.buttons;
    this.forgetEls.texts[0].setProperties({ text: state === 'confirm' ? SETUP_WORDS.forget : first || SETUP_WORDS.forget });
    this.forgetEls.texts[1].setProperties({ text: state === 'confirm' ? first : SETUP_WORDS.forgetYes });
    this.forgetEls.texts[2].setProperties({ text: state === 'confirm' ? second : SETUP_WORDS.forgetKeep });
  }

  setPage(name) {
    this.pageName = name;
    this.mainEl.setProperties({ display: name === 'main' ? 'flex' : 'none' });
    this.helpPageEl.setProperties({ display: name === 'help' ? 'flex' : 'none' });
    this.agentsPageEl.setProperties({ display: name === 'agents' ? 'flex' : 'none' });
    this.startPageEl.setProperties({ display: name === 'start' ? 'flex' : 'none' });
    this.openPageEl.setProperties({ display: name === 'folders' ? 'flex' : 'none' });
    this.roomPageEl.setProperties({ display: name === 'room' ? 'flex' : 'none' });
    this.roomButtonEl.setProperties({ display: name === 'main' ? 'flex' : 'none' });
    this.startButtonEl.setProperties({ display: name === 'main' ? 'flex' : 'none' });
    this.agentsButtonEl.setProperties({ display: name === 'main' ? 'flex' : 'none' });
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
    if (!this.panel) return { shown: false, page: 'main', start: { name: '', folders: [], chosenFolder: -1, models: [], chosenModel: -1, canStart: false, note: '' }, folders: { title: '', slots: [], states: [], dimmed: [], note: '' }, title: '', helpButton: '', bring: false, spaces: [], help: [], note: '', voices: [], agents: { signIn: '', models: '', rules: [], rulesNote: '', forgetNote: '', forgetButtons: [] } };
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
      start: {
        name: this.form ? this.form.view().name === START_WORDS.nameInvite ? '' : this.form.view().name : '',
        folders: this.folderEls.filter((slot) => !hidden(slot.button)).map((slot) => text(slot.text)),
        chosenFolder: this.folderEls.findIndex((slot) => !hidden(slot.button) && slot.button.properties.peek().borderTopWidth === ON.borderWidth),
        models: this.modelEls.filter((slot) => !hidden(slot.button)).map((slot) => text(slot.text)),
        chosenModel: this.modelEls.findIndex((slot) => !hidden(slot.button) && slot.button.properties.peek().borderTopWidth === ON.borderWidth),
        canStart: this.goEl.properties.peek().opacity === 1,
        note: hidden(this.startNoteEl) ? '' : text(this.startNoteEl),
      },
      folders: {
        title: text(this.openTitleEl),
        slots: this.openEls.filter((slot) => !hidden(slot.button)).map((slot) => text(slot.text)),
        states: this.picker ? this.picker.view().folders.map((f) => f.state) : [],
        dimmed: this.openEls.filter((slot) => !hidden(slot.button)).map((slot) => slot.button.properties.peek().opacity !== 1),
        note: hidden(this.openNoteEl) ? '' : text(this.openNoteEl),
      },
      agents: {
        signIn: text(this.signInEl),
        models: hidden(this.modelsEl) ? '' : text(this.modelsEl),
        rules: this.ruleEls.filter((rule) => !hidden(rule.row)).map((rule) => text(rule.text)),
        rulesNote: hidden(this.rulesNoteEl) ? '' : text(this.rulesNoteEl),
        forgetNote: hidden(this.forgetNoteEl) ? '' : text(this.forgetNoteEl),
        forgetButtons: [this.forgetEls.forget, this.forgetEls.yes, this.forgetEls.keep].map((button, i) => [button, this.forgetEls.texts[i]]).filter(([button]) => !hidden(button)).map(([, label]) => text(label)),
      },
      help: this.helpEl.map((group) => ({ title: text(group.title), lines: group.lines.filter((line) => !hidden(line)).map(text) })),
    };
  }
}
