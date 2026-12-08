// Connection from the room to the bridge on your computer.
// On GitHub Pages there is no bridge, so the room stays in demo mode.
const $ = (id) => document.getElementById(id);
const bar = $('link');
const isDemo = location.hostname.endsWith('github.io') || location.protocol === 'file:';
const TOKEN_KEY = 'claudeRoomToken';
let ws = null, wantCode = false, retry = 0;

function room() { return window.room; }
function status(t) { $('status').textContent = t; }
function log(who, text) {
  const li = document.createElement('div');
  li.textContent = `${who}: ${text}`;
  $('log').append(li); $('log').scrollTop = 1e9;
}

function connect(pairCode) {
  if (ws && ws.readyState <= 1) ws.close();
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  status('Connecting to bridge…');
  ws.onopen = () => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (pairCode) ws.send(JSON.stringify({ type: 'pair', code: pairCode }));
    else if (token) ws.send(JSON.stringify({ type: 'hello', token }));
    else { askForCode(); ws.close(); }
  };
  ws.onmessage = (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === 'paired') localStorage.setItem(TOKEN_KEY, m.token);
    else if (m.type === 'ready') { retry = 0; wantCode = false; $('pair').hidden = true; $('chat').hidden = false; status('Connected to bridge'); }
    else if (m.type === 'auth_failed') { localStorage.removeItem(TOKEN_KEY); askForCode(m.locked ? 'Too many wrong codes. Wait a minute, then use the new code in the bridge window.' : 'That code did not work. Check the bridge window for the current code.'); }
    else if (m.type === 'show_text') room()?.showText(m.title, m.body);
    else if (m.type === 'say') { log(m.agent || 'Claude', m.text); room()?.showText(m.agent || 'Claude', m.text); }
    else if (m.type === 'set_environment') room()?.setEnvironment(m.name);
  };
  ws.onclose = () => {
    $('chat').hidden = true;
    if (wantCode) return;
    const wait = Math.min(15000, 1000 * 2 ** retry++);
    status(`Bridge offline, retrying in ${Math.round(wait / 1000)}s`);
    setTimeout(() => connect(), wait);
  };
}

function askForCode(msg) {
  wantCode = true;
  $('pair').hidden = false; $('chat').hidden = true;
  status(msg || 'Type the pairing code shown by the bridge');
  if (!room()?.mode) $('code').focus(); // not during a VR session: it would pull the Quest keyboard away from the room
}

function sendChat(t) {
  if (!ws || ws.readyState !== 1) {
    room()?.showText('Not connected', 'You typed: ' + t + '\n\nThe bridge is not connected, so it was not sent. To connect, pair on the page outside VR.');
    return;
  }
  ws.send(JSON.stringify({ type: 'chat', text: t })); log('You', t);
}

if (isDemo) {
  bar.hidden = true;
} else {
  // The VR keyboard sends through the same path as the page's text box.
  const hook = () => { if (room()) room().onSend = sendChat; else setTimeout(hook, 200); };
  hook();
  $('pair').onsubmit = (e) => { e.preventDefault(); const c = $('code').value.trim(); if (c) { wantCode = false; connect(c); $('code').value = ''; } };
  $('chat').onsubmit = (e) => {
    e.preventDefault(); const t = $('msg').value.trim();
    if (!t) return;
    sendChat(t); $('msg').value = '';
  };
  connect();
}
