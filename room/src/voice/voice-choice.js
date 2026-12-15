// Which voice speaks: the list of voices the bridge has, the voice the person picks from it, and the line the Settings window shows about them.
// No SDK import here, so this file can be unit-tested with plain Node.

/** The browser key that keeps the voice the person picked. */
export const VOICE_KEY = 'claudeRoomVoice';
/** The Settings window lists at most this many voices. */
export const MOST_VOICES = 4;
/** The line for a bridge that is older than the room. */
export const RESTART_BRIDGE = 'Restart the bridge on the PC to finish the update.';

/** What Settings says when Play is pressed while the voice cannot speak, and the bridge gave no reason. */
export const NOT_READY = 'The voice is not ready yet. Try again in a moment.';

const NOT_CONNECTED = 'Voices show here once the bridge is connected.';
const NOT_SET_UP = 'Voice is not set up on the PC. On the PC, in the bridge folder, run: npm run voice-setup';
const ADD_MORE = 'To add voices, run on the PC, in the bridge folder: npm run voice-setup -- ryan lessac';

/**
 * A voice as the bridge sent it, read with its id and name trimmed; null when either is not a text.
 * @param {unknown} entry
 * @returns {{ id: string, name: string } | null}
 */
function readVoice(entry) {
  if (entry === null || typeof entry !== 'object') return null;
  const id = typeof entry.id === 'string' ? entry.id.trim() : '';
  const name = typeof entry.name === 'string' ? entry.name.trim() : '';
  return id && name ? { id, name } : null;
}

/**
 * What Settings says about a press on Play: nothing when the voice can speak, otherwise why it cannot.
 * @param {{ hear: boolean, speak: boolean, problem: string }} voice the link's voice state
 * @returns {string} '' when the voice can speak
 */
export function playNote(voice) {
  if (voice.speak) return '';
  const problem = typeof voice.problem === 'string' ? voice.problem.trim() : '';
  return problem || NOT_READY;
}

/**
 * The voice choice of the room.
 * @param {{ storage: { getItem(key: string): string | null, setItem(key: string, value: string): void },
 *   link: { voicesList(): void, voiceSet(id: string): void, voiceSample(id: string): void },
 *   onChange?: () => void }} options the browser's storage, the link to the bridge, and a call when something changed
 * @returns {{
 *   readonly voices: { id: string, name: string }[],
 *   readonly chosen: string,
 *   readonly supported: boolean | null,
 *   ready(features: unknown): boolean,
 *   list(voices: unknown, voiceId: unknown): void,
 *   choose(id: string): boolean,
 *   sample(id: string): boolean,
 *   offline(): void,
 *   note(problem?: string): string,
 * }}
 */
export function createVoiceChoice({ storage, link, onChange = () => {} }) {
  let voices = [];          // the bridge's voices, at most MOST_VOICES
  let chosen = '';          // the voice in use
  let supported = null;     // null while not connected, false for a bridge older than the room, true otherwise
  let told = false;         // whether the bridge has sent its list since the bridge let the room in
  let restartSaid = false;  // whether the older bridge was already told to the person

  /** The voice the person picked on an earlier visit, or '' when none is kept. */
  function keptId() {
    try {
      const id = storage.getItem(VOICE_KEY);
      return typeof id === 'string' ? id.trim() : '';
    } catch {
      return '';
    }
  }

  /** Whether the bridge has a voice with this id. */
  function known(id) {
    return voices.some((voice) => voice.id === id);
  }

  return {
    /** The bridge's voices, as copies; [] until the bridge has told. */
    get voices() {
      return voices.map((voice) => ({ ...voice }));
    },
    /** The id of the voice in use; '' until known. */
    get chosen() {
      return chosen;
    },
    /** null while not connected, false when the bridge is older than the room, true otherwise. */
    get supported() {
      return supported;
    },

    /**
     * The bridge let the room in. A bridge with the 'voices' feature is asked for its voices, or told the voice kept earlier.
     * @param {unknown} features the features the bridge names
     * @returns {boolean} for a bridge older than the room: true the first time only, so the person is told once
     */
    ready(features) {
      supported = Array.isArray(features) && features.includes('voices');
      told = false;
      onChange();
      if (!supported) {
        const first = !restartSaid;
        restartSaid = true;
        return first;
      }
      const id = keptId();
      if (id) link.voiceSet(id);
      else link.voicesList();
      return false;
    },

    /**
     * The bridge's list of voices, and the voice it uses.
     * @param {unknown} entries the voices, each with an id and a name
     * @param {unknown} voiceId the id of the voice in use
     */
    list(entries, voiceId) {
      voices = (Array.isArray(entries) ? entries : []).map(readVoice).filter(Boolean).slice(0, MOST_VOICES);
      chosen = typeof voiceId === 'string' && known(voiceId.trim()) ? voiceId.trim() : '';
      told = true;
      onChange();
    },

    /**
     * The person picks a voice: it is kept, the bridge is told, and it shows at once.
     * @param {string} id
     * @returns {boolean} false for an id that is not in the list
     */
    choose(id) {
      if (!known(id)) return false;
      try {
        storage.setItem(VOICE_KEY, id);
      } catch {
        // the browser keeps nothing: the choice holds for this visit
      }
      chosen = id;
      link.voiceSet(id);
      onChange();
      return true;
    },

    /**
     * Plays a sample of a voice without choosing it.
     * @param {string} id
     * @returns {boolean} false for an id that is not in the list
     */
    sample(id) {
      if (!known(id)) return false;
      link.voiceSample(id);
      return true;
    },

    /** The connection to the bridge is gone: no voices are shown, and the choice stays. */
    offline() {
      voices = [];
      supported = null;
      told = false;
      onChange();
    },

    /**
     * The line for the Settings window about the voice.
     * @param {string} [problem] a reason the bridge gave for having no voice
     * @returns {string} '' when there is nothing to say
     */
    note(problem = '') {
      if (supported === null) return NOT_CONNECTED;
      if (!supported) return RESTART_BRIDGE;
      if (!told) return '';
      if (voices.length === 0) {
        const reason = typeof problem === 'string' ? problem.trim() : '';
        return reason || NOT_SET_UP;
      }
      if (voices.length === 1) return ADD_MORE;
      return '';
    },
  };
}
