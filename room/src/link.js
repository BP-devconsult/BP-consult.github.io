// The room's connection to the bridge on your computer: pairing, the chat both ways, what the bridge asks the room
// to show, and sound both ways (what the person says while holding the talk button, and the voice that answers).
// On GitHub Pages there is no bridge, so the room stays a demo.
// Nothing of the browser is in here; the page hands in the socket class, the storage, its address and a timer.
import { frame, readFrame } from './voice/pcm.js';

/** Where the pairing token is kept (the same place as in phase 1, so a paired headset stays paired). */
export const TOKEN_KEY = 'claudeRoomToken';

const ASK_FIRST = 'Type the pairing code shown by the bridge';
const ASK_WRONG = 'That code did not work. Check the bridge window for the current code.';
const ASK_LOCKED = 'Too many wrong codes. Wait a minute, then use the new code in the bridge window.';
const ASK_RUN_OUT = 'The pairing has run out. Type the new code from the bridge window.';

/** What the room knows of the bridge's voice while nothing is connected. */
const NO_VOICE = Object.freeze({ hear: false, speak: false, problem: '' });
const text = (value) => (typeof value === 'string' ? value : '');

/**
 * @param WebSocketCtor  the browser's WebSocket
 * @param storage        localStorage (may refuse: the link then works for this visit only)
 * @param loc            { protocol, host, hostname } of the page
 * @param ui             { status(text), log(who, text), askForCode(message), connected(), offline(seconds),
 *                         voice?({ hear, speak, problem }), ready?(features) }  features is what `ready` carried, as it came
 * @param room           { say(agent, text), notice(title, body), setEnvironment(name),
 *                         heard?(id, text, problem), voiceStart?(id, rate, agent), voiceAudio?(id, pcm: Int16Array),
 *                         voiceEnd?(id, problem), voices?(list, voiceId) }  a problem is '' when there is none
 * @param later          (ms, fn) => void: a timer
 * @returns {{
 *   isDemo: boolean, connect(pairCode?: string): void, sendChat(text: string): boolean,
 *   voice: { hear: boolean, speak: boolean, problem: string },   // what the bridge can do; all false while not connected
 *   talkStart(id: number, rate: number): boolean,                // false: not connected, nothing was sent
 *   talkAudio(id: number, pcm: Int16Array): void, talkEnd(id: number): void, talkCancel(id: number): void,
 *   voiceStop(): void,
 *   voicesList(): boolean, voiceSet(id: string): boolean, voiceSample(id: string): boolean,   // false: not sent
 * }}
 */
export function createLink({ WebSocketCtor, storage, loc, ui, room, later }) {
  const isDemo = loc.hostname.endsWith('github.io') || loc.protocol === 'file:';
  if (isDemo) return { isDemo, connect() {}, sendChat: () => false, voice: NO_VOICE, talkStart: () => false, talkAudio() {}, talkEnd() {}, talkCancel() {}, voiceStop() {}, voicesList: () => false, voiceSet: () => false, voiceSample: () => false };

  let ws = null;        // the socket in use; an older one's events are ignored
  let ready = false;    // the bridge has let this socket in
  let wantCode = false; // waiting for the person to type a pairing code: no retries meanwhile
  let retry = 0;        // how many tries in a row have ended without "ready"
  let attempt = 0;      // counts connect() calls, so a retry that was overtaken does nothing
  let voice = NO_VOICE; // what the bridge said it can do

  function setVoice(next) {
    if (next.hear === voice.hear && next.speak === voice.speak && next.problem === voice.problem) return;
    voice = next;
    ui.voice?.({ ...voice });
  }

  const stored = {
    get() { try { return storage.getItem(TOKEN_KEY); } catch { return null; } },
    set(token) { try { storage.setItem(TOKEN_KEY, token); } catch { /* this visit only */ } },
    clear() { try { storage.removeItem(TOKEN_KEY); } catch { /* nothing kept anyway */ } },
  };

  function askForCode(message) {
    wantCode = true;
    ui.askForCode(message);
  }

  /** Connects to the bridge: with `pairCode` it pairs, otherwise it shows the stored token. */
  function connect(pairCode) {
    const code = String(pairCode ?? '').trim();
    if (code) wantCode = false;
    const mine = ++attempt;
    if (ws && ws.readyState <= 1) ws.close();
    ready = false;
    setVoice(NO_VOICE);
    const socket = ws = new WebSocketCtor(`${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`);
    socket.binaryType = 'arraybuffer'; // sound comes as bytes at once, not as a Blob that has to be read first
    ui.status('Connecting to bridge…');

    socket.onopen = () => {
      if (ws !== socket) return;
      const token = stored.get();
      if (code) socket.send(JSON.stringify({ type: 'pair', code }));
      else if (token) socket.send(JSON.stringify({ type: 'hello', token }));
      else { askForCode(ASK_FIRST); socket.close(); }
    };

    socket.onmessage = (event) => {
      if (ws !== socket) return;
      if (typeof event.data !== 'string') { // sound: a frame of the voice
        const sound = readFrame(event.data);
        if (sound) room.voiceAudio?.(sound.id, sound.pcm);
        return;
      }
      let m; try { m = JSON.parse(event.data); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (m.type === 'paired') stored.set(m.token);
      else if (m.type === 'ready') { ready = true; retry = 0; wantCode = false; ui.connected(); ui.ready?.(m.features); }
      else if (m.type === 'auth_failed') { stored.clear(); askForCode(m.locked ? ASK_LOCKED : code ? ASK_WRONG : ASK_RUN_OUT); }
      else if (m.type === 'show_text') room.notice(m.title, m.body);
      else if (m.type === 'say') { ui.log(m.agent || 'Claude', m.text); room.say(m.agent || 'Claude', m.text); }
      else if (m.type === 'set_environment') room.setEnvironment(m.name);
      else if (m.type === 'voice') setVoice({ hear: !!m.hear, speak: !!m.speak, problem: m.problem ? String(m.problem) : '' });
      else if (m.type === 'voices') room.voices?.(Array.isArray(m.voices) ? m.voices : [], text(m.voiceId));
      else if (m.type === 'heard') room.heard?.(m.id, text(m.text), text(m.problem));
      // 8000 to 96000 samples a second is what every browser can play.
      else if (m.type === 'voice_start') { if (typeof m.rate === 'number' && m.rate >= 8000 && m.rate <= 96000) room.voiceStart?.(m.id, m.rate, m.agent || 'Claude'); }
      else if (m.type === 'voice_end') room.voiceEnd?.(m.id, text(m.problem));
    };

    socket.onclose = () => {
      if (ws !== socket) return;
      ready = false;
      setVoice(NO_VOICE);
      if (wantCode) return;
      const wait = Math.min(15000, 1000 * 2 ** retry++);
      ui.offline(Math.round(wait / 1000));
      later(wait, () => { if (attempt === mine) connect(); });
    };
  }

  /** Sends a typed message to the bridge. False when there is no connection: the caller then shows the text as not sent. */
  function sendChat(text) {
    if (!ws || ws.readyState !== 1 || !ready) return false;
    ws.send(JSON.stringify({ type: 'chat', text }));
    ui.log('You', text);
    return true;
  }

  /** Sends `message` (an object) or sound (an ArrayBuffer) if the bridge has let this room in. */
  function sendIfReady(message) {
    if (!ws || ws.readyState !== 1 || !ready) return false;
    ws.send(message instanceof ArrayBuffer ? message : JSON.stringify(message));
    return true;
  }

  return {
    isDemo, connect, sendChat,
    get voice() { return { ...voice }; },
    /** Opens a talk: what the person says from now on, at `rate` samples a second. */
    talkStart: (id, rate) => sendIfReady({ type: 'talk_start', id, rate }),
    talkAudio(id, pcm) { sendIfReady(frame(id, pcm)); },
    /** The person let go: the bridge answers with `heard`. */
    talkEnd(id) { sendIfReady({ type: 'talk_end', id }); },
    /** A slip: the bridge forgets the talk and does not answer. */
    talkCancel(id) { sendIfReady({ type: 'talk_cancel', id }); },
    /** The bridge stops speaking to this room. */
    voiceStop() { sendIfReady({ type: 'voice_stop' }); },
    /** Asks the bridge for its voices. */
    voicesList: () => sendIfReady({ type: 'voices_list' }),
    /** Tells the bridge which voice to speak with. */
    voiceSet: (id) => sendIfReady({ type: 'voice_set', voiceId: id }),
    /** Has the bridge say a short sample in a voice, without choosing it. */
    voiceSample: (id) => sendIfReady({ type: 'voice_sample', voiceId: id }),
  };
}
