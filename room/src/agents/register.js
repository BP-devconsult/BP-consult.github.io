// Where the room's agent parts are made and wired: the store, the roster, the orb's feed, the chat windows and the system that draws them.
// Every later task of the agents' part wires its system here. `room/src/index.js` calls this once and nothing else of the agents.
import { afterAnyPress } from '../ui/press.js';
import { createAgentTools } from './agent-tools.js';
import { createCards } from './cards.js';
import { createChatStore } from './chat-store.js';
import { ChatWindowSystem } from './chat-window-system.js';
import { CHAT_WORDS, createChatWindows } from './chat-windows.js';
import { createOrbFeed } from './orb-feed.js';
import { createFolderPicker } from './folder-picker.js';
import { createStartForm } from './start-form.js';
import { createRoster } from './roster.js';
import { createInbox, tileNote, waitingAgents, waitingChanged, windowTitle } from './window-marks.js';

const KEPT_SENT = 50;

/**
 * @param {object} world the IWSDK world
 * @param {{link: object, frames: object, windows: object, panel: object, orb: object, settings: object, handle: object, keyboard: object, page: object}} parts
 * @returns {{scroll: (rows: number) => boolean, offset: () => number | null, cards: object, tools: object, ownFor: string | null, target: string | null, typed: (text: string) => boolean, typing: (text: string, active: boolean) => void, store: object, roster: object, feed: object, chats: object, system: object, receive: (message: object) => void, sent: object[]}}
 */
export function registerAgents(world, parts) {
  const { link, frames, windows, panel, orb, keyboard, settings } = parts;
  world.registerSystem(ChatWindowSystem);
  const system = world.getSystem(ChatWindowSystem);
  const store = createChatStore();
  const roster = createRoster();
  const feed = createOrbFeed({ show: (id, state, permission) => orb.showAgent(id, state, permission), chime: (name) => orb.chime(name) });
  const sent = [];
  const note = (message) => { sent.push({ ...message }); if (sent.length > KEPT_SENT) sent.shift(); };
  const chats = createChatWindows({
    store, roster,
    send: (message) => { note(message); return link.send(message); },
    ask: (message) => { note(message); return link.ask(message); },
    makeLog: (id) => system.makeLog(id),
    drawInput: (id) => system.drawInput(id),
    notice: (title, body) => panel.notice(title, body),
    picked: (agentId) => feed.pick(agentId),
    title: (id, name) => titleWindow(id, name),
  });
  const cards = createCards({
    send: (message) => { note(message); return link.send(message); },
    agentName: (sessionId) => roster.agentRecord(roster.agentOf(sessionId))?.name ?? 'Agent',
  });
  // Every titling of a chat window goes through here: "<name> needs you" while a card of its agent waits, and "Needs you" on its dock tile.
  let waiting = new Set();
  function titleWindow(id, name) {
    const waits = waiting.has(chats.agentOf(id));
    frames.setTitle(id, windowTitle(name, waits), tileNote(waits));
  }
  function waitingNow() {
    const now = waitingAgents(cards.list(), (sessionId) => roster.agentOf(sessionId));
    const changed = waitingChanged(waiting, now);
    waiting = now;
    for (const agentId of changed) {
      const record = roster.agentRecord(agentId);
      if (!record) continue;
      for (const id of chats.ids()) if (chats.agentOf(id) === agentId) titleWindow(id, record.name);
    }
  }
  cards.onChange(waitingNow);
  roster.onChange(waitingNow);
  // The form and the Folders page ask through `ask`, which only the tests replace (setAsk), to stand in for a bridge that does not serve setup_get.
  let ask = (message, options) => link.ask(message, options);
  const folderPicker = createFolderPicker({ ask: (message, options) => { note(message); return ask(message, options); }, roster });
  settings.bindFolders(folderPicker);
  const tools = createAgentTools({
    send: (message) => { note(message); return link.send(message); },
    roster,
    notice: (title, body) => panel.notice(title, body),
    folders: (agentId) => { settings.open(); settings.setPage('folders'); folderPicker.load(agentId); },
  });
  // An armed "No prompts" is taken back by the next press of anything else in the room (the notice says so); no timer does it.
  afterAnyPress(() => tools.pressedElsewhere());
  const startForm = createStartForm({
    ask: (message, options) => { note(message); return ask(message, options); },
    roomId: () => roster.roomId,
    opened: (agentId) => {
      // The room makes the new agent's chat window itself; opening it in the model is what tells the bridge (design decision 40).
      let id = windows.list().find((p) => p.what.type === 'chat' && p.what.id === agentId)?.id;
      if (!id) {
        const made = windows.open({ what: { type: 'chat', id: agentId }, pos: [0, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] });
        if (made.refused || !made.placement) return false; // no room open or no space: the page stays and says so
        id = made.placement.id;
      }
      frames.bringHere(id, 0);
      settings.close();
      return true;
    },
  });
  settings.bindStart(startForm);
  let nameTarget = false; // the typing goes to the new agent's name in Settings
  let ownFor = null; // the request the next typed text answers
  system.bind({ frames, windows, chats, keyboard, panel, roster, cards, tools, setOwn: (requestId) => { ownFor = requestId; }, selectName: () => { nameTarget = true; }, leaveName: () => { nameTarget = false; }, settings });

  /** What the inbox does for a message: the chats and the roster read it first, then the cards, and the orb's feed last (window-marks.js). */
  const receive = createInbox({
    chats, cards, feed,
    roomState: (message) => { cards.reload(message.requests ?? []); tools.disarm(); if (settings.page === 'folders') settings.setPage('main'); },
  });
  for (const type of ['room_state', 'session', 'agent', 'agent_removed', 'chat_delta', 'chat_message', 'request', 'request_closed']) link.on(type, receive);

  /** What the keyboard recipe sends: a card waiting for the person's own words takes it, else the target chat does. */
  function typed(text) {
    if (nameTarget) { startForm.setName(text); return true; }
    if (ownFor !== null) {
      const id = ownFor;
      ownFor = null;
      const answered = cards.list().some((c) => c.requestId === id) && cards.press(id, 'own', text);
      if (!answered) panel.notice(CHAT_WORDS.notSentTitle, CHAT_WORDS.notSentBody(text));
      return answered;
    }
    return chats.typed(text);
  }

  /** The right stick: the chat window under a ray scrolls by `rows` (a negative part of a row is back); false when no ray is on a chat window. */
  function scroll(rows) {
    const rec = system.rayWindow();
    if (!rec) return false;
    chats.scroll(rec.id, rows);
    return true;
  }

  /** The offset of the chat window under a ray (rows back from the newest, with parts of a row), or null when no ray is on a chat window. */
  function offset() {
    const rec = system.rayWindow();
    return rec ? rec.log.offset : null;
  }

  return {
    store, roster, feed, chats, system, cards, tools, receive, sent, typed, scroll, offset,
    typing: (text, active) => { if (nameTarget) settings.typingName(text, active); else chats.typing(text, active); },
    startForm,
    folderPicker,
    setAsk: (fn) => { ask = fn ?? ((message, options) => link.ask(message, options)); }, // for the tests only
    get ownFor() { return ownFor; },
    get target() { return nameTarget ? 'name' : chats.target; },
  };
}
