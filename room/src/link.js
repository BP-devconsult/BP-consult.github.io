// The room's connection to the bridge on your computer: pairing, the chat both ways, and what the bridge asks the
// room to show. On GitHub Pages there is no bridge, so the room stays a demo.
// Nothing of the browser is in here; the page hands in the socket class, the storage, its address and a timer.

/** Where the pairing token is kept (the same place as in phase 1, so a paired headset stays paired). */
export const TOKEN_KEY = 'claudeRoomToken';

const ASK_FIRST = 'Type the pairing code shown by the bridge';
const ASK_WRONG = 'That code did not work. Check the bridge window for the current code.';
const ASK_LOCKED = 'Too many wrong codes. Wait a minute, then use the new code in the bridge window.';
const ASK_RUN_OUT = 'The pairing has run out. Type the new code from the bridge window.';

/**
 * @param WebSocketCtor  the browser's WebSocket
 * @param storage        localStorage (may refuse: the link then works for this visit only)
 * @param loc            { protocol, host, hostname } of the page
 * @param ui             { status(text), log(who, text), askForCode(message), connected(), offline(seconds) }
 * @param room           { say(agent, text), notice(title, body), setEnvironment(name) }
 * @param later          (ms, fn) => void: a timer
 * @returns {{ isDemo: boolean, connect(pairCode?: string): void, sendChat(text: string): boolean }}
 */
export function createLink({ WebSocketCtor, storage, loc, ui, room, later }) {
  const isDemo = loc.hostname.endsWith('github.io') || loc.protocol === 'file:';
  if (isDemo) return { isDemo, connect() {}, sendChat: () => false };

  let ws = null;        // the socket in use; an older one's events are ignored
  let ready = false;    // the bridge has let this socket in
  let wantCode = false; // waiting for the person to type a pairing code: no retries meanwhile
  let retry = 0;        // how many tries in a row have ended without "ready"
  let attempt = 0;      // counts connect() calls, so a retry that was overtaken does nothing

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
    const socket = ws = new WebSocketCtor(`${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`);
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
      let m; try { m = JSON.parse(event.data); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (m.type === 'paired') stored.set(m.token);
      else if (m.type === 'ready') { ready = true; retry = 0; wantCode = false; ui.connected(); }
      else if (m.type === 'auth_failed') { stored.clear(); askForCode(m.locked ? ASK_LOCKED : code ? ASK_WRONG : ASK_RUN_OUT); }
      else if (m.type === 'show_text') room.notice(m.title, m.body);
      else if (m.type === 'say') { ui.log(m.agent || 'Claude', m.text); room.say(m.agent || 'Claude', m.text); }
      else if (m.type === 'set_environment') room.setEnvironment(m.name);
    };

    socket.onclose = () => {
      if (ws !== socket) return;
      ready = false;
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

  return { isDemo, connect, sendChat };
}
