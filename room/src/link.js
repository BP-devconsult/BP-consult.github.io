// The room's connection to the bridge on your computer: pairing, the chat both ways, what the bridge asks the room
// to show, and sound both ways (what the person says while holding the talk button, and the voice that answers).
// On GitHub Pages there is no bridge, so the room stays a demo.
// It speaks protocol 2: every message from the bridge is checked against the shared description, asks get their answer,
// and the other messages go to listeners (the inbox). A bridge that does not speak protocol 2 is known by its `ready`
// and handled as before. Nothing of the browser is in here; the page hands in the socket class, the storage, its address and a timer.
import { PROTOCOL, checkMessage, typesFrom } from '../../shared/protocol.js';
import { frame, readFrame } from './voice/pcm.js';

/** Where the pairing token is kept (the same place as in phase 1, so a paired headset stays paired). */
export const TOKEN_KEY = 'claudeRoomToken';

const ASK_FIRST = 'Type the pairing code shown by the bridge';
const ASK_WRONG = 'That code did not work. Check the bridge window for the current code.';
const ASK_LOCKED = 'Too many wrong codes. Wait a minute, then use the new code in the bridge window.';
const ASK_RUN_OUT = 'The pairing has run out. Type the new code from the bridge window.';

/** How long an ask waits for its answer (milliseconds). */
export const ASK_TIMEOUT_MS = 10000;
/** How long a `setup_get` ask waits (milliseconds): the bridge answers it after one probe of Claude Code, which may take 20 seconds. */
export const SETUP_ASK_MS = 30000;
/** Why an ask ended without an answer, in words for the person. */
export const REASONS = Object.freeze({
  offline: 'The bridge is not connected. Try again when it is connected.',
  timeout: 'The bridge did not answer in time. Try again.',
  lost: 'The connection to the bridge was lost. Try again when it is back.',
  older: 'The bridge on the PC is older than this room. Restart the bridge on the PC to finish the update.',
  unsendable: 'The room could not send that. Reload the page and try again.',
});
/** Shown once when the bridge on the PC is older than the room. */
export const NOTICE_OLDER = Object.freeze({ title: 'Update the bridge', body: 'The bridge on the PC is older than this room. Restart the bridge on the PC to finish the update. Until then the chat and the voice still work, but rooms are not saved.' });
/** Shown once when the room and the bridge are from different updates. */
export const NOTICE_UPGRADE = Object.freeze({ title: 'Update needed', body: 'The room and the bridge on the PC are from different updates. Restart the bridge on the PC to finish the update, then reload this page.' });

/** What the room knows of the bridge's voice while nothing is connected. */
const NO_VOICE = Object.freeze({ hear: false, speak: false, problem: '' });
const text = (value) => (typeof value === 'string' ? value : '');

/**
 * @param WebSocketCtor  the browser's WebSocket
 * @param storage        localStorage (may refuse: the link then works for this visit only)
 * @param loc            { protocol, host, hostname, search? } of the page; `?agent=fake` asks for the try-out world
 * @param ui             { status(text), log(who, text), askForCode(message), connected(), offline(seconds),
 *                         voice?({ hear, speak, problem }), ready?(features), problem?(sentence) }  features is what `ready`
 *                         carried, as it came; a problem is why a message of the bridge did not fit
 * @param room           { say(agent, text, sessionId?), notice(title, body), setEnvironment(name),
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
 *   ask(message, { timeoutMs }?): Promise<{ ok: true, message } | { ok: false, reason, message? }>,   // never rejects; gives the message its `rid`
 *   send(message): boolean,                   // a protocol 2 message that is no ask; false: not sent
 *   setChatContext({ get, sent }): void,      // the viewer's hook: a chat message carries the selection the person marked, once
 *   on(type, fn): () => void,                 // the inbox: fn gets each fitting message of that type; the answer takes the listener off
 *   protocol: number, homeRoomId: string | null, dropped: number, agent: 'fake' | null,
 * }}
 */
export function createLink({ WebSocketCtor, storage, loc, ui, room, later }) {
  const isDemo = loc.hostname.endsWith('github.io') || loc.protocol === 'file:';
  if (isDemo) return { isDemo, connect() {}, sendChat: () => false, voice: NO_VOICE, talkStart: () => false, talkAudio() {}, talkEnd() {}, talkCancel() {}, voiceStop() {}, voicesList: () => false, voiceSet: () => false, voiceSample: () => false,
    ask: () => Promise.resolve({ ok: false, reason: REASONS.offline }), send: () => false, setChatContext() {}, on: () => () => {}, protocol: 0, homeRoomId: null, dropped: 0, agent: null };

  let ws = null;        // the socket in use; an older one's events are ignored
  let ready = false;    // the bridge has let this socket in
  let wantCode = false; // waiting for the person to type a pairing code: no retries meanwhile
  let retry = 0;        // how many tries in a row have ended without "ready"
  let attempt = 0;      // counts connect() calls, so a retry that was overtaken does nothing
  let voice = NO_VOICE; // what the bridge said it can do
  let older = false;    // the bridge on this socket does not speak protocol 2: its messages are not checked
  let protocol = 0;     // 2 while this socket has had a fitting protocol 2 `ready`
  let homeRoomId = null; // the room that `ready` named, the last time
  let dropped = 0;      // messages of the bridge that did not fit, over the life of the link
  let noticed = false;  // one of the two update notices was shown
  let nextRid = 0;      // counts asks, over reconnects
  const pending = new Map(); // rid -> finish(result), for the asks that wait
  const listeners = new Map(); // type -> [fn]
  const carried = new WeakSet(); // the chat messages that got the viewer's context from here
  let chatContext = null; // { get(): { focus, selection } | null, sent(): void }: what the viewer adds to a chat message (the selection the person marked)
  const agent = new URLSearchParams(loc.search ?? '').get('agent') === 'fake' ? 'fake' : null;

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

  /** Shows one of the two update notices, if none was shown in the life of this link. */
  function notifyOnce(notice) {
    if (noticed) return;
    noticed = true;
    room.notice(notice.title, notice.body);
  }

  /** A message that did not fit: counted, and the reason goes to the page. Nothing else sees it. */
  function drop(reason) {
    dropped++;
    ui.problem?.(reason);
  }

  /** Ends every ask that still waits. */
  function endAsks(reason) {
    for (const finish of [...pending.values()]) finish({ ok: false, reason });
  }

  /** What the room does with the messages of the bridge that it has always handled. True when the type is one of them. */
  function today(m) {
    if (m.type === 'show_text') room.notice(m.title, m.body);
    else if (m.type === 'say') { ui.log(m.agent || 'Claude', m.text); room.say(m.agent || 'Claude', m.text, m.sessionId); }
    else if (m.type === 'set_environment') room.setEnvironment(m.name);
    else if (m.type === 'voice') setVoice({ hear: !!m.hear, speak: !!m.speak, problem: m.problem ? String(m.problem) : '' });
    else if (m.type === 'voices') room.voices?.(Array.isArray(m.voices) ? m.voices : [], text(m.voiceId));
    else if (m.type === 'heard') room.heard?.(m.id, text(m.text), text(m.problem));
    // 8000 to 96000 samples a second is what every browser can play.
    else if (m.type === 'voice_start') { if (typeof m.rate === 'number' && m.rate >= 8000 && m.rate <= 96000) room.voiceStart?.(m.id, m.rate, m.agent || 'Claude'); }
    else if (m.type === 'voice_end') room.voiceEnd?.(m.id, text(m.problem));
    else return false;
    return true;
  }

  /** A fitting message of the bridge on a protocol 2 socket. */
  function handle(m) {
    if (m.type === 'upgrade') { notifyOnce(NOTICE_UPGRADE); return; }
    if (m.type === 'ping') { sendNow({ type: 'pong', t: m.t }); return; }
    if (today(m)) return;
    if (typeof m.rid === 'string' && pending.has(m.rid)) pending.get(m.rid)(m.type === 'refused' ? { ok: false, reason: m.reason, message: m } : { ok: true, message: m });
    for (const fn of [...(listeners.get(m.type) ?? [])]) {
      try { fn(m); } catch { console.error(`A listener of "${m.type}" failed.`); }
    }
  }

  function sendNow(message) {
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify(message));
    return true;
  }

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
    older = false;
    protocol = 0;
    endAsks(REASONS.lost);
    setVoice(NO_VOICE);
    const socket = ws = new WebSocketCtor(`${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`);
    socket.binaryType = 'arraybuffer'; // sound comes as bytes at once, not as a Blob that has to be read first
    ui.status('Connecting to bridge…');

    socket.onopen = () => {
      if (ws !== socket) return;
      const token = stored.get();
      const fake = agent ? { agent } : {};
      if (code) socket.send(JSON.stringify({ type: 'pair', protocol: PROTOCOL, code, device: { kind: 'headset', name: 'Headset' }, ...fake }));
      else if (token) socket.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL, token, ...fake }));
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
      if (m.type === 'paired') { stored.set(m.token); return; }
      if (m.type === 'auth_failed') { stored.clear(); askForCode(m.locked ? ASK_LOCKED : code ? ASK_WRONG : ASK_RUN_OUT); return; }
      if (m.type === 'ready') { onReady(m); return; }
      if (older) { today(m); return; }
      const reason = checkMessage(m, 'bridge');
      if (reason) drop(reason);
      else handle(m);
    };

    /** The bridge let this socket in: connected as before; protocol 2 when `ready` says so and fits, else an older bridge. */
    function onReady(m) {
      ready = true; retry = 0; wantCode = false;
      ui.connected();
      ui.ready?.(m.features);
      const number = typeof m.protocol === 'number' ? m.protocol : 0;
      if (number === PROTOCOL) {
        const reason = checkMessage(m, 'bridge');
        if (!reason) {
          protocol = PROTOCOL;
          homeRoomId = m.roomId;
          ask({ type: 'room_open', roomId: m.roomId });
          return;
        }
        drop(reason);
      }
      older = true;
      notifyOnce(number > PROTOCOL ? NOTICE_UPGRADE : NOTICE_OLDER);
    }

    socket.onclose = () => {
      if (ws !== socket) return;
      ready = false;
      older = false;
      protocol = 0;
      endAsks(REASONS.lost);
      setVoice(NO_VOICE);
      if (wantCode) return;
      const wait = Math.min(15000, 1000 * 2 ** retry++);
      ui.offline(Math.round(wait / 1000));
      later(wait, () => { if (attempt === mine) connect(); });
    };
  }

  /** A chat message with the viewer's context (what the person marked) when there is one; only on a protocol 2 socket, which checks it. */
  function withContext(message) {
    if (protocol !== PROTOCOL || message.type !== 'chat' || message.context !== undefined) return message;
    let context = null;
    try { context = chatContext ? chatContext.get() : null; } catch { context = null; }
    if (!context) return message;
    const full = { ...message, context };
    carried.add(full);
    return full;
  }

  /** Tells the viewer that a chat message went out, so a marked selection is spent. */
  function chatSent(message) {
    if (carried.has(message)) { try { chatContext?.sent(); } catch { /* the message was sent anyway */ } }
  }

  /** Sends a typed message to the bridge. False when there is no connection: the caller then shows the text as not sent. */
  function sendChat(text) {
    if (!ws || ws.readyState !== 1 || !ready) return false;
    const message = withContext({ type: 'chat', text });
    ws.send(JSON.stringify(message));
    chatSent(message);
    ui.log('You', text);
    return true;
  }

  /** Sends `message` (an object) or sound (an ArrayBuffer) if the bridge has let this room in. */
  function sendIfReady(message) {
    if (!ws || ws.readyState !== 1 || !ready) return false;
    ws.send(message instanceof ArrayBuffer ? message : JSON.stringify(message));
    return true;
  }

  /** Sends a message of protocol 2 with a `rid` of its own and waits for its answer. Never rejects. */
  function ask(message, { timeoutMs = ASK_TIMEOUT_MS } = {}) {
    return new Promise((resolve) => {
      if (older) return resolve({ ok: false, reason: REASONS.older });
      if (!ws || ws.readyState !== 1 || !ready) return resolve({ ok: false, reason: REASONS.offline });
      const rid = 'r' + (nextRid + 1);
      const full = message !== null && typeof message === 'object' && !Array.isArray(message) ? { ...message, rid } : message;
      if (checkMessage(full, 'room')) return resolve({ ok: false, reason: REASONS.unsendable });
      nextRid++;
      const finish = (result) => {
        if (!pending.delete(rid)) return;
        resolve(result);
      };
      pending.set(rid, finish);
      ws.send(JSON.stringify(full));
      later(timeoutMs, () => finish({ ok: false, reason: REASONS.timeout }));
    });
  }

  return {
    isDemo, connect, sendChat, ask,
    /** Sends a protocol 2 message that is no ask. False, and nothing sent, when the bridge does not speak protocol 2 or the message does not fit. */
    send(message) {
      if (protocol !== PROTOCOL || !ready) return false;
      const full = withContext(message);
      if (checkMessage(full, 'room') !== null || !sendNow(full)) return false;
      chatSent(full);
      return true;
    },
    /** The viewer's hook: `get()` gives the context a chat message carries (or null), `sent()` is called once the message went out. */
    setChatContext(hook) { chatContext = hook; },
    /** The inbox: `fn` gets each fitting message of `type` that the bridge sends. Returns the function that takes it off. */
    on(type, fn) {
      if (!typesFrom('bridge').includes(type)) throw new TypeError('The bridge sends no message of that type.');
      const list = listeners.get(type) ?? [];
      listeners.set(type, [...list, fn]);
      return () => { listeners.set(type, (listeners.get(type) ?? []).filter((x) => x !== fn)); };
    },
    get protocol() { return protocol; },
    get homeRoomId() { return homeRoomId; },
    get dropped() { return dropped; },
    agent,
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
