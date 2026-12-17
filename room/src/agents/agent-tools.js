// The tools row of an agent's chat window: Stop, Start fresh, the model, the permission level and Folders. This file says what each button
// reads and what a press sends. It has no timer: only a press, or `disarm`, ever changes what it holds. The clock is read only to tell
// whether the press that confirms "Automatic" came late enough after the arming. No import here.

/** The three models the room offers, by their ids. */
export const MODELS = Object.freeze([
  Object.freeze({ id: 'claude-opus-5-5', name: 'Opus' }),
  Object.freeze({ id: 'claude-sonnet-5-5', name: 'Sonnet' }),
  Object.freeze({ id: 'claude-haiku-5-5', name: 'Haiku' }),
]);

/** How long after an arming the level button of that agent counts as the confirming press, in milliseconds: a press that bounces sets nothing. */
export const ARM_LIVE_MS = 600;

/** The words of the tools row. */
export const TOOL_WORDS = Object.freeze({
  stop: 'Stop',
  fresh: 'Start fresh',
  model: (name) => 'Model: ' + name,
  otherModel: 'Other',
  levels: Object.freeze({ ask: 'Ask first', edits: 'Edits OK', none: 'Automatic' }),
  confirmNone: 'Press again',
  armTitle: 'Automatic?',
  armBody: (name) => 'Automatic: ' + name + ' never asks you first. Press the red button again to switch it on. Press anything else to keep it as it is.',
  folders: 'Folders',
  noChatTitle: 'Nothing to stop',
  noChatBody: 'This agent has no chat in this room yet.',
});

/**
 * @param {{send: (message: object) => boolean, roster: object, notice: (title: string, body: string) => void, folders?: (agentId: string) => void,
 *   now?: () => number}} env `now` gives milliseconds; the page's own clock by default.
 */
export function createAgentTools({ send, roster, notice, folders = () => {}, now = () => performance.now() }) {
  const armed = new Map(); // agent id -> the time of its arming
  let armedNow = null; // the agent the press that is ending armed, until pressedElsewhere has seen that press end
  const listeners = new Set();
  const told = (agentId) => { for (const fn of [...listeners]) fn(agentId); };
  const recordOf = (agentId) => roster.agentRecord(agentId);
  const modelOf = (agentId) => recordOf(agentId)?.model ?? MODELS[0].id;
  const levelOf = (agentId) => recordOf(agentId)?.permission ?? 'ask';

  const tools = {
    /** The five buttons, in order. */
    buttons(agentId) {
      const model = MODELS.find((m) => m.id === modelOf(agentId));
      const level = levelOf(agentId);
      const warn = level === 'none' || armed.has(agentId);
      return [
        { tool: 'stop', text: TOOL_WORDS.stop, warn: false },
        { tool: 'fresh', text: TOOL_WORDS.fresh, warn: false },
        { tool: 'model', text: TOOL_WORDS.model(model ? model.name : TOOL_WORDS.otherModel), warn: false },
        { tool: 'level', text: armed.has(agentId) ? TOOL_WORDS.confirmNone : TOOL_WORDS.levels[level] ?? TOOL_WORDS.levels.ask, warn },
        { tool: 'folders', text: TOOL_WORDS.folders, warn: false },
      ];
    },

    /** A press. Returns the message it sent, or null when it sent none. */
    press(agentId, tool) {
      const wasArmed = armed.has(agentId);
      const armedAt = armed.get(agentId);
      if (tool === 'level' && wasArmed && now() - armedAt < ARM_LIVE_MS) {
        armedNow = agentId; // too soon after the arming: nothing at all happens, and the arming keeps its time
        return null;
      }
      if (tool !== 'level') armed.delete(agentId);
      let message = null;
      let arm = false;
      if (tool === 'stop' || tool === 'fresh') {
        const sessionId = roster.newestOf(agentId);
        if (sessionId === null) {
          notice(TOOL_WORDS.noChatTitle, TOOL_WORDS.noChatBody);
          if (wasArmed) told(agentId);
          return null;
        }
        message = { type: tool === 'stop' ? 'agent_stop' : 'agent_fresh', sessionId };
      } else if (tool === 'model') {
        const at = MODELS.findIndex((m) => m.id === modelOf(agentId));
        message = { type: 'agent_set', agentId, model: MODELS[(at + 1) % MODELS.length].id };
      } else if (tool === 'level') {
        const level = levelOf(agentId);
        if (wasArmed) message = { type: 'agent_set', agentId, permission: 'none' };
        else if (level === 'ask') message = { type: 'agent_set', agentId, permission: 'edits' };
        else if (level === 'edits') arm = true;
        else message = { type: 'agent_set', agentId, permission: 'ask' };
      } else if (tool === 'folders') {
        if (wasArmed) told(agentId);
        folders(agentId);
        return null;
      } else {
        return null;
      }
      if (message && !send(message)) {
        if (wasArmed) armed.set(agentId, armedAt); // a press that was not made changes nothing
        return null;
      }
      if (tool === 'level') {
        if (arm) {
          armed.set(agentId, now());
          armedNow = agentId;
          notice(TOOL_WORDS.armTitle, TOOL_WORDS.armBody(recordOf(agentId)?.name ?? 'the agent'));
        } else {
          armed.delete(agentId);
        }
      }
      told(agentId);
      return message;
    },

    armed(agentId) { return armed.has(agentId); },

    /** Takes the arming back, of one agent or of all. */
    disarm(agentId) {
      const ids = agentId === undefined ? [...armed.keys()] : armed.has(agentId) ? [agentId] : [];
      for (const id of ids) armed.delete(id);
      for (const id of ids) told(id);
    },

    /**
     * Any press in the room has ended (afterAnyPress): an arming that this press did not make is taken back, and the listeners are told,
     * so the level button reads its level again. The arming press itself keeps its arming.
     */
    pressedElsewhere() {
      const keep = armedNow;
      armedNow = null;
      const ids = [...armed.keys()].filter((id) => id !== keep);
      for (const id of ids) armed.delete(id);
      for (const id of ids) told(id);
    },

    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return tools;
}
