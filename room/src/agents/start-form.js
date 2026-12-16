// The form that starts an agent: a name, one folder of the bridge's list and a model. It says what the page of Settings shows and what
// the Start button asks of the bridge. A path can only be picked from the list the bridge gave; nothing here takes one from anywhere else.
import { MODELS } from './agent-tools.js';
import { folderName } from './setup-view.js';
import { SETUP_ASK_MS } from '../link.js';

/** How many folders the page has room for. */
export const FOLDER_SLOTS = 4;

const NAME_MAX = 40;
const DEFAULT_MODEL = 'claude-opus-5-5';

export const START_WORDS = Object.freeze({
  button: 'New agent',
  title: 'Start an agent',
  nameInvite: 'Pull the trigger here to type a name.',
  folderTitle: 'Folder',
  modelTitle: 'Model',
  start: 'Start',
  asking: 'Asking the bridge for the folders. One moment.',
  noFolders: 'No folder is set up for agents yet. Add one to the folders list in the bridge config file on your computer, then open this page again.',
  moreFolders: (n) => 'Only the first four folders are shown. ' + n + (n === 1 ? ' more is' : ' more are') + ' in the config file.',
  pickFolder: 'Pick a folder first.',
  starting: 'Starting the agent. One moment.',
  started: (name) => name + ' has started. Its chat window is in front of you.',
  noWindow: (name) => name + ' has started, but the bridge did not say which agent it is. Open the room again from the room list to see its chat window.',
  noSpace: (name) => name + ' has started, but its chat window could not open. Close a window you do not need, then open the room again from the room list to see its chat window.',
  failed: (reason) => reason + ' Press Start to try again.',
  loadFailed: (reason) => String(reason).replace(/ Try again\.$/, '') + ' Close this page and press "New agent" again.',
});

/**
 * @param {{ask: (message: object) => Promise<{ok: boolean, message?: object, reason?: string}>, roomId: () => string | null,
 *   opened: (agentId: string, name: string) => boolean}} env  `opened` answers true when the chat window is there, false when the room could not open it
 */
export function createStartForm({ ask, roomId, opened }) {
  const listeners = new Set();
  let name = '';
  let folders = [];
  let models = MODELS;
  let folder = -1;
  let model = 0;
  let note = '';
  let loading = false;
  let starting = false;
  let loads = 0; // counts the loads, so that only the newest answer counts
  const told = () => { for (const fn of [...listeners]) fn(); };
  const shownFolders = () => Math.min(FOLDER_SLOTS, folders.length);

  const form = {
    /** Asks the bridge for the folders and models; forgets the name and the picks. */
    async load() {
      name = '';
      folders = [];
      models = MODELS;
      folder = -1;
      model = 0;
      loading = true;
      note = START_WORDS.asking;
      const mine = ++loads;
      told();
      const answer = await ask({ type: 'setup_get' }, { timeoutMs: SETUP_ASK_MS });
      if (mine !== loads) return;
      loading = false;
      if (answer.ok) {
        const result = answer.message?.result ?? {};
        folders = Array.isArray(result.folders) ? result.folders : [];
        models = Array.isArray(result.models) && result.models.length ? result.models : MODELS;
        const opus = models.findIndex((m) => m.id === DEFAULT_MODEL);
        model = opus >= 0 ? opus : 0;
        folder = folders.length === 1 ? 0 : -1;
        if (folders.length === 0) note = START_WORDS.noFolders;
        else if (folders.length > FOLDER_SLOTS) note = START_WORDS.moreFolders(folders.length - FOLDER_SLOTS);
        else note = '';
      } else {
        note = START_WORDS.loadFailed(answer.reason);
      }
      told();
    },

    setName(text) {
      name = String(text).trim().slice(0, NAME_MAX);
      told();
    },

    pickFolder(i) {
      if (!Number.isInteger(i) || i < 0 || i >= shownFolders()) return false;
      folder = i;
      told();
      return true;
    },

    pickModel(i) {
      if (!Number.isInteger(i) || i < 0 || i >= models.length) return false;
      model = i;
      told();
      return true;
    },

    /** Asks the bridge to start the agent. */
    async start() {
      if (loading || starting) return false;
      if (folder < 0) {
        note = START_WORDS.pickFolder;
        told();
        return false;
      }
      const chosen = folders[folder];
      const agentName = name || folderName(chosen.path);
      starting = true;
      note = START_WORDS.starting;
      told();
      const answer = await ask({ type: 'agent_start', name: agentName, cwd: chosen.path, model: models[model].id, permission: 'ask', roomId: roomId() });
      starting = false;
      if (!answer.ok) {
        note = START_WORDS.failed(answer.reason);
        told();
        return false;
      }
      const agentId = answer.message?.result?.agentId;
      if (typeof agentId === 'string') {
        note = opened(agentId, agentName) !== false ? START_WORDS.started(agentName) : START_WORDS.noSpace(agentName);
      } else {
        note = START_WORDS.noWindow(agentName);
      }
      told();
      return true;
    },

    view() {
      return {
        name: name || START_WORDS.nameInvite,
        folders: folders.slice(0, FOLDER_SLOTS).map((f, i) => ({ text: f.name || folderName(f.path), chosen: i === folder })),
        models: models.map((m, i) => ({ text: m.name, chosen: i === model })),
        canStart: folder >= 0 && !loading && !starting,
        busy: loading || starting,
        note,
      };
    },

    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return form;
}
