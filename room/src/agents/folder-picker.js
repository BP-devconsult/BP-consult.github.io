// The rules of the Folders page: which folders of the bridge's own list can be opened to one agent, and what the page says.
// The page offers only what the bridge lists and shows names, never paths; there is no way to type or say a path (A1-17).
import { folderName } from './setup-view.js';
import { SETUP_ASK_MS } from '../link.js';

/** How many folders the page shows. */
export const OPEN_SLOTS = 4;

/** Every text of the page. */
export const FOLDER_WORDS = Object.freeze({
  button: 'Folders',
  title: (agent) => `Folders for ${agent}`,
  own: (folder) => `${folder}, its own folder`,
  open: (folder) => `${folder}, open`,
  someAgent: 'the agent',
  asking: 'Asking the bridge for the folders. One moment.',
  pick: (agent) => `Pick a folder to open to ${agent}. It then works there as it does in its own folder.`,
  noFolders: 'No other folder is set up for agents. Add one to the folders list in the bridge config file on your computer, then open this page again.',
  moreFolders: (n) => `Only the first four folders are shown. ${n} ${n === 1 ? 'more is' : 'more are'} in the config file.`,
  opening: 'Opening the folder. One moment.',
  opened: (folder, agent) => `The folder ${folder} is open to ${agent} now. It works there from your next message.`,
  failed: (reason) => `${reason} Press the folder to try again.`,
  loadFailed: (reason) => `${String(reason).replace(/ Try again\.$/, '')} Close this page and press "Folders" in the agent's chat window again.`,
});

/**
 * The state of the Folders page for one agent.
 * @param {{ ask: (message: object) => Promise<{ ok: boolean, message?: object, reason?: string }>, roster: { agentRecord(id: string): object | null, onChange(fn: Function): () => void } }} deps
 * @returns {{ agentId: string | null, load(agentId: string): Promise<void>, open(i: number): Promise<boolean>, view(): object, onChange(fn: () => void): () => void }}
 */
export function createFolderPicker({ ask, roster }) {
  let agentId = null;
  let folders = [];
  let opened = new Set(); // paths this page opened, before the bridge's own record says so
  let note = '';
  let busy = false;
  let loadNo = 0;
  const listeners = new Set();
  const changed = () => { for (const fn of [...listeners]) fn(); };

  const record = () => (agentId === null ? null : roster.agentRecord(agentId));
  const agentName = () => record()?.name || FOLDER_WORDS.someAgent;
  const nameOf = (folder) => (folder.name ? folder.name : folderName(folder.path));
  const stateOf = (folder) => {
    const rec = record();
    if (rec && folder.path === rec.cwd) return 'own';
    if ((Array.isArray(rec?.folders) && rec.folders.includes(folder.path)) || opened.has(folder.path)) return 'open';
    return 'closed';
  };

  roster.onChange((kind, id) => { if (kind === 'agent' && id === agentId) changed(); });

  return {
    get agentId() { return agentId; },
    async load(id) {
      agentId = id;
      folders = [];
      opened = new Set();
      busy = true;
      note = FOLDER_WORDS.asking;
      loadNo += 1;
      const mine = loadNo;
      changed();
      const answer = await ask({ type: 'setup_get' }, { timeoutMs: SETUP_ASK_MS });
      if (mine !== loadNo) return;
      busy = false;
      if (answer.ok) {
        const list = answer.message?.result?.folders;
        folders = Array.isArray(list) ? list.map((f) => ({ path: String(f.path), name: typeof f.name === 'string' ? f.name : '' })) : [];
        if (!folders.some((f) => stateOf(f) === 'closed')) note = FOLDER_WORDS.noFolders;
        else if (folders.length > OPEN_SLOTS) note = FOLDER_WORDS.moreFolders(folders.length - OPEN_SLOTS);
        else note = FOLDER_WORDS.pick(agentName());
      } else {
        note = FOLDER_WORDS.loadFailed(answer.reason);
      }
      changed();
    },
    async open(i) {
      if (!Number.isInteger(i) || i < 0 || i >= Math.min(OPEN_SLOTS, folders.length) || busy) return false;
      const folder = folders[i];
      if (stateOf(folder) !== 'closed') return false;
      busy = true;
      note = FOLDER_WORDS.opening;
      changed();
      const answer = await ask({ type: 'agent_folder_open', agentId, path: folder.path });
      busy = false;
      let done = false;
      if (answer.ok) {
        opened.add(folder.path);
        note = FOLDER_WORDS.opened(nameOf(folder), agentName());
        done = true;
      } else {
        note = FOLDER_WORDS.failed(answer.reason);
      }
      changed();
      return done;
    },
    view() {
      return {
        title: FOLDER_WORDS.title(agentName()),
        folders: folders.slice(0, OPEN_SLOTS).map((folder) => {
          const state = stateOf(folder);
          const name = nameOf(folder);
          return { text: state === 'own' ? FOLDER_WORDS.own(name) : state === 'open' ? FOLDER_WORDS.open(name) : name, state };
        }),
        busy,
        note,
      };
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
