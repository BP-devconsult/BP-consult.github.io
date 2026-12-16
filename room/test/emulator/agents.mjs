// Emulator tests for the room's agents in the built room. Build first (npm run build), then:
//   node test/emulator/agents.mjs [mode ...]      (no mode: all of them)
// Modes:
//   chats    a chat window per agent on its frame: what the bridge sends shows in it, a press picks it, the trigger on its message line opens the typing to it
//   orbs     every chat window carries a small orb of its own agent at the left end of its title bar, with the six looks of the big orb, within the drawing budget
//   cards    a waiting card stands on its agent's chat window; Allow, Deny, a choice and your own words each send their answer, and nothing else ever does
//   tools    the chat window's Stop, Start fresh, model, level and Folders buttons send their message; No prompts takes two presses and wears red
//   start    New agent in Settings lists the bridge's folders and the models; Start sends the agent's name, folder and model, and its chat window opens in front of you
//   folders  Folders on a chat window opens the page that lists the bridge's folders by name; a press asks the bridge to open one to that agent, and its slot then reads open
//   live-start    New agent in Settings starts a stand-in agent in a folder of the bridge's list; its chat window opens in front of you and the bridge keeps it
//   live-answer   what you type comes back from the bridge once as your line, the answer is written piece by piece, and both orbs show working, then done or idle
//   live-cards    the stand-in asks: the card stands on its window, both orbs say needs you, a press of Allow or a choice answers, and nothing answers by itself
//   live-tools    Stop, Start fresh and the model button act on the real stand-in agent; the window shows its five buttons
//   live-trouble  trouble shows the bridge's plain notice on the window and both orbs, chimes, and the next message is the way out
//   live-voice    allow and stop said aloud answer the card and stop the agent, as the buttons do
//   live-keyboard the room's keyboard recipe types into a chat window: two texts reach the stand-in agent, none reaches the chat panel
//   twenty-chats  twenty chat windows with their small orbs cost at most 160 draw calls more than none
//   trouble  a chat whose agent is in trouble shows the notice in plain words above its message line, and the box goes when the trouble is over
//   scroll   the right stick scrolls the chat window under the ray, and its up and down arrows do with a press; the top asks for the older page; with no ray on a chat window the stick scrolls the panel
//   evening  one evening on the real bridge with the stand-in: the home room, an agent started from the form, its answer drawn as it is written, a folder opened to it, a room switch in the middle of an answer and back, a card that only the person answers, stop, and a reload that brings it all back
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openBrowser, loadRoom, enterVR, controllers, runModes, check, sleep, aim, pair, repoRoot, PAGE, STAND_IN_ENGINE, voiceFile, startBridge, stopBridge, chatText } from './harness.mjs';
import { tempFolder } from './temp.mjs';

const ROOM = 'rm_aaaaaaaaaa';
const ADA = 'ag_aaaaaaaaaa';
const BO = 'ag_bbbbbbbbbb';
const ADA_SESSION = 'ss_aaaaaaaaa2';
const BO_SESSION = 'ss_bbbbbbbbb1';

// ---- The live modes: the room loaded with agent=fake against the real bridge's try-out world, whose agents are the scripted stand-in. ----
const fakeScript = await import(pathToFileURL(path.join(repoRoot, 'bridge', 'agents', 'fake-runtime.js')).href);
const { LONG_ANSWER, APPROVE_FIRST, APPROVE_REQUEST, APPROVE_ALLOWED, QUESTION_REQUEST, FOREVER_TEXT, REMEMBER_NONE, SHORT_ANSWER } = fakeScript;
const { STOPPED_LINE, NOTICES } = await import(pathToFileURL(path.join(repoRoot, 'bridge', 'agents', 'states.js')).href);
const FRESH_ROW = 'Room: A fresh chat starts here. The agent does not remember what came before.';

/** A folder outside the checkout and outside the bridge's data folder, so that the bridge's folder rule lists it. */
export const WORK = tempFolder('vr-agents-work-');
/** The bridge of this suite: the folders its agents may work in are WORK alone. */
export const SUITE_BRIDGE = { config: { speech: { engine: 'none' }, folders: [WORK] } };

/** Calls the async `fn` every 50 ms until it gives a truthy value (answered) or `ms` pass (answers false). */
export async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() >= end) return false;
    await sleep(50);
  }
}

/** Runs code in the page with the room's test handle `t` and the arguments `args`. */
export const handleOf = (page) => (code, ...args) => page.evaluate((code, args) => new Function('t', '...args', code)(window.room._test, ...args), code, args);

/** A press of the right trigger on a point of the room. */
export async function pressAt(page, point) {
  const { set } = controllers(page);
  await aim(page, 'right', point);
  await sleep(300);
  await set('right', 'trigger', 1);
  await sleep(250);
  await set('right', 'trigger', 0);
  await sleep(300);
}

/** Opens a browser on the room with agent=fake, pairs, enters VR and clears away the chat windows that earlier modes left. */
export async function openLive(options = {}) {
  const opened = await openBrowser(options);
  const { page, errors } = opened;
  check('the room reports ready', await loadRoom(page, 'agent=fake'));
  check('the page pairs with the bridge', await pair(page));
  await enterVR(page);
  await sleep(1000);
  const h = handleOf(page);
  await h(`for (const p of t.windows.list()) if (p.what.type === 'chat') t.windows.remove(p.id); t.frames.sync();`);
  return { browser: opened.browser, page, errors, h };
}

/** Takes the chat windows of earlier modes away again after a reload (the bridge still holds them: `windows.remove` tells it nothing), so that none stands over the window `keepId`. */
export const onlyWindow = (page, keepId) => handleOf(page)(`for (const p of t.windows.list()) if (p.what.type === 'chat' && p.id !== args[0]) t.windows.remove(p.id); t.frames.sync();`, keepId);

/** Loads the room again after a reload; answers whether the chat is shown (pairing again when the page asks for it). */
export async function reconnect(page) {
  await loadRoom(page, 'agent=fake');
  await waitFor(() => page.evaluate(() => !document.getElementById('chat').hidden || !document.getElementById('pair').hidden), 5000);
  if (await page.evaluate(() => !document.getElementById('pair').hidden)) await pair(page);
  return page.evaluate(() => !document.getElementById('chat').hidden);
}

/** Starts an agent as the person does, in Settings. Answers { agentId, windowId, sessionId }, or null when it did not come. */
export async function startAgent(page, name, at = null) {
  const h = handleOf(page);
  const noted = await h(`return t.windows.list().filter((p) => p.what.type === 'chat').map((p) => p.what.id)`);
  await h('t.settings.open()');
  await sleep(400);
  await pressAt(page, await h('return t.settings.where(args[0])', 'st-start'));
  await waitFor(async () => JSON.stringify((await h('return t.settings.look().start.folders'))) === JSON.stringify([path.basename(WORK)]), 3000);
  await pressAt(page, await h('return t.settings.where(args[0])', 'st-folder-1'));
  await pressAt(page, await h('return t.settings.where(args[0])', 'st-start-name'));
  await h('return t.agents.typed(args[0])', name);
  await sleep(200);
  await pressAt(page, await h('return t.settings.where(args[0])', 'st-start-go'));
  const found = await waitFor(() => h(`
    const noted = args[0];
    for (const p of t.windows.list()) {
      if (p.what.type !== 'chat' || noted.includes(p.what.id)) continue;
      const rec = t.agents.roster.agentRecord(p.what.id);
      if (rec && rec.name === args[1] && t.agents.roster.newestOf(p.what.id) && !t.frames.moving(p.id)) return { agentId: p.what.id, windowId: p.id, sessionId: t.agents.roster.newestOf(p.what.id) };
    }
    return null;
  `, noted, name), 5000);
  if (!found) return null;
  if (at) await h('t.windows.move(args[0], args[1], [0, 0, 0, 1]); t.frames.sync();', found.windowId, at);
  return found;
}

/** Picks the chat of a window (the room sends focus), then its message line. Answers whether the typing goes to that window. */
export async function talkTo(page, windowId) {
  const h = handleOf(page);
  await pressAt(page, await h('return t.agents.system.point(args[0], "log")', windowId));
  await pressAt(page, await h('return t.agents.system.point(args[0], "input")', windowId));
  return (await h('return t.agents.chats.target')) === windowId;
}

/** The whole chat of an agent as text, every session, oldest first. */
export const rowsOf = (page, agentId) => handleOf(page)(
  `const name = t.agents.roster.agentRecord(args[0])?.name ?? ''; return t.agents.store.rows(t.agents.roster.sessionsOf(args[0]), name).map((r) => r.author + ': ' + r.text)`, agentId);

/** The state of the agent's newest session. */
export const stateOf = (page, agentId) => handleOf(page)(`return t.agents.roster.sessionRecord(t.agents.roster.newestOf(args[0]))?.state ?? null`, agentId);


/** One use of the keyboard as keyboard.mjs's `fixed` model makes it. Answers whether the page's box had the focus. */
export async function typeOnKeyboard(page, text) {
  const focused = await waitFor(() => page.evaluate(() => !!document.activeElement && document.activeElement.tagName === 'INPUT'), 3000);
  if (!focused) return false;
  await page.evaluate(() => __dev.updateVisibilityState('visible-blurred'));
  await sleep(1200);
  await page.keyboard.type(text);
  await sleep(400);
  await page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });
  await sleep(60);
  await page.evaluate(() => __dev.updateVisibilityState('visible'));
  await sleep(2600);
  return true;
}

const modes = {
  async chats() {
    const opened = await openBrowser();
    const { page, errors } = opened;
    const { set } = controllers(page);
    check('the room reports ready', await loadRoom(page));
    check('the page pairs with the bridge', await pair(page));
    await enterVR(page);

    const agents = (code, ...args) => page.evaluate((code, args) => new Function('t', '...args', code)(window.room._test, ...args), code, args);
    const feed = (messages) => agents(`for (const m of args[0]) t.agents.receive(m);`, messages);
    const sent = () => agents('return t.agents.sent.slice()');
    const shown = (id) => agents('return t.agents.system.shown(args[0])', id);
    const pointOf = (id, region) => agents('return t.agents.system.point(args[0], args[1])', id, region);
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const at = '2026-12-16T02:00:00.000Z';
    const msg = (sessionId, id, role, text) => ({ type: 'chat_message', sessionId, message: { id, role, text, at } });
    const delta = (sessionId, text) => ({ type: 'chat_delta', sessionId, messageId: 2, text });
    const pull = async () => { await sleep(300); await set('right', 'trigger', 1); await sleep(250); await set('right', 'trigger', 0); };

    const C = await agents(`
      t.windows.load(args[0], []);
      t.agents.receive({
        type: 'room_state', room: { id: args[0] },
        agents: [{ id: args[1], name: 'Ada', permission: 'ask' }, { id: args[2], name: 'Bo', permission: 'ask' }],
        sessions: [
          { id: args[3], agentId: args[1], roomId: args[0], state: 'idle', createdAt: '2026-12-16T01:00:00.000Z' },
          { id: args[4], agentId: args[2], roomId: args[0], state: 'working', createdAt: '2026-12-16T01:00:00.000Z' },
        ],
      });
      return t.windows.open({ what: { type: 'chat', id: args[1] }, pos: [0, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id;
    `, ROOM, ADA, BO, ADA_SESSION, BO_SESSION);
    await sleep(500);
    check('a chat window opens on its frame', same(await agents('return t.agents.chats.ids()'), [C]) && (await shown(C))?.input === 'Pull the trigger here to type.', JSON.stringify([await agents('return t.agents.chats.ids()'), await shown(C)]));
    check('it asks for the newest page of its agent', (await sent()).some((m) => same(m, { type: 'chat_more', sessionId: ADA_SESSION, before: null })), JSON.stringify(await sent()));

    await feed([msg(ADA_SESSION, 1, 'you', 'Hi'), delta(ADA_SESSION, 'Wor'), delta(ADA_SESSION, 'king '), delta(ADA_SESSION, 'on it.')]);
    await sleep(300);
    const lines = (await shown(C)).lines;
    check('what the bridge sends shows in the window', same(lines.slice(-2), ['You: Hi', 'Ada: Working on it.']), JSON.stringify(lines));
    const drawn = (await shown(C)).draws;
    await sleep(1000);
    check('a window that changes nothing draws nothing', (await shown(C)).draws === drawn, drawn + ' then ' + (await shown(C)).draws);

    await aim(page, 'right', await pointOf(C, 'log'));
    await pull();
    const look = await page.evaluate(() => window.room._test.orb.agentLookNow());
    check('a press on the window picks it',
      same((await sent()).at(-1), { type: 'focus', placementId: C }) && look && look.shown === true && look.words === '' && (await agents('return t.agents.feed.current()')) === ADA_SESSION,
      JSON.stringify([(await sent()).at(-1), look, await agents('return t.agents.feed.current()')]));

    await feed([{ type: 'session', session: { id: BO_SESSION, agentId: BO, roomId: ROOM, state: 'done', createdAt: '2026-12-16T01:00:00.000Z' } }]);
    await sleep(300);
    const chimed = await page.evaluate(() => window.room._test.orb.chimed.slice());
    const still = await page.evaluate(() => window.room._test.orb.agentLookNow());
    check('the chime sounds for an agent the person is not with', chimed.at(-1) === 'done' && (await agents('return t.agents.feed.current()')) === ADA_SESSION && still && still.words === '', JSON.stringify([chimed, still]));

    await aim(page, 'right', await pointOf(C, 'input'));
    await pull();
    check('the trigger on the message line gives the typing to this window', (await agents('return t.agents.chats.target')) === C, String(await agents('return t.agents.chats.target')));
    await agents(`t.agents.chats.typing('Hello', true)`);
    await sleep(300);
    check('typing shows in the message line', (await shown(C)).input === 'Hello|', (await shown(C)).input);
    const delivered = await agents(`return t.agents.chats.typed('Fix the test.')`);
    check('what is typed goes to the agent in its newest session', delivered === true && same((await sent()).at(-1), { type: 'chat', sessionId: ADA_SESSION, text: 'Fix the test.' }), JSON.stringify([delivered, (await sent()).at(-1)]));
    await agents(`t.agents.chats.typing('', false)`);

    // The window stands in front of the panel; moved aside, the ray reaches the panel's bar.
    await agents('t.windows.move(args[0], [1.2, 1.4, -1.2], [0, 0, 0, 1])', C);
    await sleep(800);
    const bar = await agents('return t.panel.barHovered("right")');
    await aim(page, 'right', await agents('return t.panel.barWorld()'));
    await sleep(300);
    const onBar = await agents('return t.panel.barHovered("right")');
    if (onBar) await pull();
    check("the trigger on the chat panel's bar takes the typing back", onBar === true && (await agents('return t.agents.chats.target')) === null, JSON.stringify([bar, onBar, await agents('return t.agents.chats.target')]));

    await agents('t.windows.resize(args[0], 1.2); t.frames.sync();', C);
    await sleep(300);
    const big = await shown(C);
    check('a bigger window draws the same, larger', Math.abs(big.scale - 2) <= 0.001, String(big.scale));

    const before = (await shown(C)).lines;
    const visible = () => agents(`let o = t.frames.body(args[0]).object3D.children[0]; while (o) { if (!o.visible) return false; o = o.parent; } return true;`, C);
    await agents('t.windows.minimize(args[0])', C);
    await sleep(300);
    const hidden = !(await visible());
    await agents('t.windows.restore(args[0])', C);
    await sleep(300);
    check('a minimized chat is hidden with its frame and comes back', hidden && (await visible()) && same((await shown(C)).lines, before), JSON.stringify([hidden, await visible()]));

    await agents('t.windows.remove(args[0]); t.frames.sync();', C);
    await sleep(300);
    check('a window that goes takes its chat with it', same(await agents('return t.agents.chats.ids()'), []) && (await shown(C)) === null, JSON.stringify(await agents('return t.agents.chats.ids()')));
    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return opened.browser;
  },
};

modes.orbs = async function orbs() {
  const opened = await openBrowser();
  const { page, errors } = opened;
  check('the room reports ready', await loadRoom(page));
  check('the page pairs with the bridge', await pair(page));
  const agents = (code, ...args) => page.evaluate((code, args) => new Function('t', '...args', code)(window.room._test, ...args), code, args);
  const orbOf = (id) => agents('return t.agents.system.smallOrb(args[0])', id);
  const near = (got, want) => got.every((v, i) => Math.abs(v - want[i]) <= 0.001);
  const LOOK = {
    idle: ['#9aa0aa', ''], working: ['#8fb8ff', 'dots'], blocked: ['#f2a33a', 'hand'],
    done: ['#5fd38d', 'check'], trouble: ['#e5484d', 'exclamation'], stopped: ['#6b6f78', 'square'],
  };
  const setAda = (state) => agents(`t.agents.receive({ type: 'session', session: { id: args[1], agentId: args[2], roomId: args[0], state: args[3], createdAt: '2026-12-16T01:00:00.000Z' } })`, ROOM, ADA_SESSION, ADA, state);
  const calls = () => agents('return t.world.renderer.info.render.calls');
  const [A, B] = await agents(`
    t.windows.load(args[0], []);
    t.agents.receive({
      type: 'room_state', room: { id: args[0] },
      agents: [{ id: args[1], name: 'Ada', permission: 'ask' }, { id: args[2], name: 'Bo', permission: 'ask' }],
      sessions: [
        { id: args[3], agentId: args[1], roomId: args[0], state: 'idle', createdAt: '2026-12-16T01:00:00.000Z' },
        { id: args[4], agentId: args[2], roomId: args[0], state: 'working', createdAt: '2026-12-16T01:00:00.000Z' },
      ],
    });
    const open = (agent, x) => t.windows.open({ what: { type: 'chat', id: agent }, pos: [x, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id;
    return [open(args[1], -0.4), open(args[2], 0.4)];
  `, ROOM, ADA, BO, ADA_SESSION, BO_SESSION);
  await sleep(500);

  const a = await orbOf(A);
  const b = await orbOf(B);
  check('each chat window has its own small orb',
    a?.shown === true && a.state === 'idle' && a.ring === '#9aa0aa' && a.icon === '' && b?.state === 'working' && b.ring === '#8fb8ff' && b.icon === 'dots' && near(a.place, [-0.33, 0.24, 0.002]),
    JSON.stringify([a, b]));

  let fine = true;
  let why = '';
  for (const state of Object.keys(LOOK)) {
    await setAda(state);
    await sleep(200);
    const o = await orbOf(A);
    const ob = await orbOf(B);
    if (o.ring !== LOOK[state][0] || o.icon !== LOOK[state][1] || ob.state !== 'working') { fine = false; why += JSON.stringify([state, o, ob]); }
  }
  check('the six states each show their ring and icon', fine, why);

  await setAda('working');
  await sleep(200);
  const t1 = (await orbOf(A)).turn;
  await sleep(300);
  const t2 = (await orbOf(A)).turn;
  await setAda('blocked');
  await sleep(200);
  const scales = [];
  for (let i = 0; i < 6; i++) { scales.push((await orbOf(A)).scale); await sleep(100); }
  check('a working ring turns and a blocked one pulses', t1 !== t2 && Math.max(...scales) - Math.min(...scales) > 0.03, JSON.stringify([t1, t2, scales]));

  await agents('t.agents.feed.pick(args[0])', BO);
  await sleep(200);
  const big = await page.evaluate(() => window.room._test.orb.agentLookNow());
  check('the big orb stays with the session the person is with', big?.words === 'working' && (await orbOf(A)).state === 'blocked', JSON.stringify([big, await orbOf(A)]));

  await agents('t.windows.resize(args[0], 1.2); t.frames.sync();', A);
  await sleep(300);
  const wide = await orbOf(A);
  check("a bigger window keeps its orb at the bar's left end", near(wide.place, [-0.63, 0.44, 0.002]), JSON.stringify(wide));

  await setAda('working');
  await sleep(500);
  const withA = await calls();
  await agents('t.windows.minimize(args[0])', A);
  await sleep(500);
  const without = await calls();
  await agents('t.windows.restore(args[0])', A);
  await setAda('idle');
  await sleep(500);
  const idle = await calls();
  check('a chat window with its small orb stays within 8 draw calls', withA - without <= 8 && idle === withA - 1, JSON.stringify([withA, without, idle]));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return opened.browser;
};

modes.cards = async function cards() {
  const opened = await openBrowser();
  const { page, errors } = opened;
  const { set } = controllers(page);
  check('the room reports ready', await loadRoom(page));
  check('the page pairs with the bridge', await pair(page));
  await enterVR(page);
  const agents = (code, ...args) => page.evaluate((code, args) => new Function('t', '...args', code)(window.room._test, ...args), code, args);
  const receive = (m) => agents('t.agents.receive(args[0])', m);
  const sent = () => agents('return t.agents.sent.slice()');
  const shown = (id) => agents('return t.agents.system.shown(args[0])', id);
  const pointOf = (id, region) => agents('return t.agents.system.point(args[0], args[1])', id, region);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const answers = async () => (await sent()).filter((m) => m.type === 'answer');
  const pull = async () => { await sleep(300); await set('right', 'trigger', 1); await sleep(250); await set('right', 'trigger', 0); await sleep(300); };
  const request = (id, sessionId, extra) => ({ type: 'request', request: { id, sessionId, kind: 'approval', state: 'waiting', tool: 'Edit', summary: 'Edit notes.md', detail: 'In C:\\Users\\you\\projects\\notes', risky: false, t: '2026-12-16T02:00:01.000Z', ...extra } });
  const state = (requests) => ({
    type: 'room_state', room: { id: ROOM },
    agents: [{ id: ADA, name: 'Ada', permission: 'ask' }, { id: BO, name: 'Bo', permission: 'ask' }],
    sessions: [
      { id: ADA_SESSION, agentId: ADA, roomId: ROOM, state: 'blocked', createdAt: '2026-12-16T01:00:00.000Z' },
      { id: BO_SESSION, agentId: BO, roomId: ROOM, state: 'working', createdAt: '2026-12-16T01:00:00.000Z' },
    ],
    requests,
  });
  const first = request('rq_aaaaaaaaaa', ADA_SESSION).request;
  await agents('t.windows.load(args[0], [])', ROOM);
  await receive(state([first]));
  const C = await agents(`return t.windows.open({ what: { type: 'chat', id: args[0] }, pos: [0, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id`, ADA);
  await sleep(600);

  const card = (await shown(C))?.card;
  check("the card stands on its agent's window", card?.lines[0] === 'Ada asks for your OK.' && same(card.buttons, ['Allow', 'Deny', 'Always allow in this folder', 'Answer in your own words']), JSON.stringify(card));
  await sleep(2000);
  await receive(state([first]));
  await sleep(300);
  check('nothing answers by itself', (await answers()).length === 0, JSON.stringify(await answers()));

  await aim(page, 'right', await pointOf(C, 'card:allow'));
  await pull();
  const afterAllow = await shown(C);
  check('Allow sends allow, and the card stays until the bridge closes it',
    same((await answers()).at(-1), { type: 'answer', requestId: 'rq_aaaaaaaaaa', choice: 'allow' }) && afterAllow.card?.lines.join(' ').includes('Your answer was sent. The card closes when the agent has it.'),
    JSON.stringify([await answers(), afterAllow.card]));
  await receive({ type: 'request_closed', requestId: 'rq_aaaaaaaaaa', state: 'allowed' });
  await sleep(300);
  check('the bridge closes the card', (await shown(C)).card === null);

  await receive(request('rq_bbbbbbbbbb', ADA_SESSION, { kind: 'question', tool: 'ask', summary: 'Which color?', detail: '', choices: ['Red', 'Blue'] }));
  await sleep(300);
  await aim(page, 'right', await pointOf(C, 'card:1'));
  await pull();
  check('a choice sends its number', same((await answers()).at(-1), { type: 'answer', requestId: 'rq_bbbbbbbbbb', choice: 1 }), JSON.stringify(await answers()));
  await receive({ type: 'request_closed', requestId: 'rq_bbbbbbbbbb', state: 'answered' });

  await receive(request('rq_cccccccccc', ADA_SESSION, { kind: 'question', tool: 'ask', summary: 'Which name?', detail: '', choices: [] }));
  await sleep(300);
  await aim(page, 'right', await pointOf(C, 'card:own'));
  await pull();
  const own = await agents('return t.agents.ownFor');
  const typed = await agents(`return t.agents.typed('Purple')`);
  check('your own words answer the card',
    own === 'rq_cccccccccc' && typed === true && same((await answers()).at(-1), { type: 'answer', requestId: 'rq_cccccccccc', choice: -1, text: 'Purple' }) && (await agents('return t.agents.ownFor')) === null,
    JSON.stringify([own, typed, await answers()]));
  await receive({ type: 'request_closed', requestId: 'rq_cccccccccc', state: 'answered' });

  await receive(request('rq_dddddddddd', ADA_SESSION, { risky: true, summary: 'Run rm -rf build' }));
  await sleep(300);
  const risky = (await shown(C)).card;
  check('a risky card says so', risky?.lines.some((line) => line.startsWith('Take a careful look: this can delete things or')), JSON.stringify(risky));
  await page.evaluate(() => { window.__dev.primaryInputMode = 'hand'; });
  await sleep(600);
  await aim(page, 'right', await pointOf(C, 'card:deny'), { hands: true });
  await sleep(300);
  await page.evaluate(() => window.__dev.hands.right.updatePinchValue(1));
  await sleep(250);
  await page.evaluate(() => window.__dev.hands.right.updatePinchValue(0));
  await sleep(300);
  check('a hand denies a card', same((await answers()).at(-1), { type: 'answer', requestId: 'rq_dddddddddd', choice: 'deny' }), JSON.stringify(await answers()));
  await page.evaluate(() => { window.__dev.primaryInputMode = 'controller'; });
  await sleep(600);

  await receive(request('rq_eeeeeeeeee', BO_SESSION));
  await sleep(300);
  const stays = (await shown(C)).card;
  check('a card of another agent stays off this window', stays === null || stays.requestId === 'rq_dddddddddd', JSON.stringify(stays));

  await receive({ type: 'request_closed', requestId: 'rq_dddddddddd', state: 'denied' });
  await receive(request('rq_ffffffffff', ADA_SESSION, { t: '2026-12-16T02:00:02.000Z' }));
  await receive(request('rq_gggggggggg', ADA_SESSION, { t: '2026-12-16T02:00:00.000Z' }));
  await sleep(300);
  check('the oldest card comes first', (await shown(C)).card?.requestId === 'rq_gggggggggg', JSON.stringify((await shown(C)).card));

  // Ada's window minimized: a card of Ada shows on its tile in the dock.
  await receive(state([]));
  await sleep(300);
  await agents('t.windows.minimize(args[0])', C);
  await sleep(600);
  const tile = () => agents('return t.frames.tiles.find((x) => x.id === args[0])?.drawn ?? null', C);
  const plain = await tile();
  await receive(request('rq_iiiiiiiiii', ADA_SESSION));
  await sleep(400);
  const needs = await tile();
  const title = await agents('return t.frames.frames.get(args[0])?.name ?? null', C);
  await receive({ type: 'request_closed', requestId: 'rq_iiiiiiiiii', state: 'allowed' });
  await sleep(400);
  const after = await tile();
  // The title bar reads "Ada needs you"; the tile has words of its own that fit it whole.
  check("a minimized window's tile says that the agent needs you",
    plain === 'Ada' && title === 'Ada needs you' && needs === 'Needs you' && after === 'Ada',
    JSON.stringify([plain, title, needs, after]));
  await agents('t.frames.restore(args[0])', C);
  await sleep(1000);

  // The trigger goes down on the log; a card comes up while it is held; the release is on Allow.
  await receive(state([]));
  await sleep(400);
  await aim(page, 'right', await pointOf(C, 'log'));
  await sleep(300);
  await set('right', 'trigger', 1);
  await sleep(250);
  await receive(request('rq_hhhhhhhhhh', ADA_SESSION));
  await sleep(1000);
  await aim(page, 'right', await pointOf(C, 'card:allow'));
  await sleep(300);
  await set('right', 'trigger', 0);
  await sleep(400);
  const early = (await answers()).filter((m) => m.requestId === 'rq_hhhhhhhhhh');
  check('a press that began before the card does not answer it', (await shown(C)).card?.requestId === 'rq_hhhhhhhhhh' && early.length === 0, JSON.stringify([early, (await shown(C)).card]));
  await sleep(700);
  await pull();
  const late = (await answers()).filter((m) => m.requestId === 'rq_hhhhhhhhhh');
  check('a whole press on Allow after that answers it once', same(late, [{ type: 'answer', requestId: 'rq_hhhhhhhhhh', choice: 'allow' }]), JSON.stringify(late));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return opened.browser;
};

modes.tools = async function tools() {
  const opened = await openBrowser();
  const { page, errors } = opened;
  const { set } = controllers(page);
  check('the room reports ready', await loadRoom(page));
  check('the page pairs with the bridge', await pair(page));
  await enterVR(page);
  const agents = (code, ...args) => page.evaluate((code, args) => new Function('t', '...args', code)(window.room._test, ...args), code, args);
  const receive = (m) => agents('t.agents.receive(args[0])', m);
  const sent = () => agents('return t.agents.sent.slice()');
  const shown = (id) => agents('return t.agents.system.shown(args[0])', id);
  const pointOf = (id, region) => agents('return t.agents.system.point(args[0], args[1])', id, region);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const pull = async () => { await sleep(300); await set('right', 'trigger', 1); await sleep(250); await set('right', 'trigger', 0); await sleep(300); };
  const agentRecord = (extra) => ({ type: 'agent', agent: { id: ADA, name: 'Ada', permission: 'ask', model: 'claude-opus-5-5', ...extra } });
  const at = '2026-12-16T02:00:00.000Z';
  await agents(`
    t.windows.load(args[0], []);
    t.agents.receive({
      type: 'room_state', room: { id: args[0] }, requests: [],
      agents: [{ id: args[1], name: 'Ada', permission: 'ask', model: 'claude-opus-5-5' }],
      sessions: [{ id: args[2], agentId: args[1], roomId: args[0], state: 'idle', createdAt: '2026-12-16T01:00:00.000Z' }],
    });
  `, ROOM, ADA, ADA_SESSION);
  const C = await agents(`return t.windows.open({ what: { type: 'chat', id: args[0] }, pos: [0, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id`, ADA);
  await sleep(600);
  await receive({ type: 'chat_message', sessionId: ADA_SESSION, message: { id: 1, role: 'you', text: 'Hi', at } });
  await sleep(300);
  const pressTool = async (tool) => { await aim(page, 'right', await pointOf(C, 'tool:' + tool)); await pull(); };

  check('the window shows its five buttons', same((await shown(C)).tools, ['Stop', 'Start fresh', 'Model: Opus', 'Ask first', 'Folders']), JSON.stringify((await shown(C)).tools));

  await pressTool('stop');
  check('Stop sends a stop for the newest chat', same((await sent()).at(-1), { type: 'agent_stop', sessionId: ADA_SESSION }), JSON.stringify((await sent()).at(-1)));

  await pressTool('fresh');
  const freshSent = same((await sent()).at(-1), { type: 'agent_fresh', sessionId: ADA_SESSION });
  await receive({ type: 'session', session: { id: 'ss_aaaaaaaaa3', agentId: ADA, roomId: ROOM, state: 'idle', createdAt: '2026-12-16T03:00:00.000Z' } });
  await receive({ type: 'chat_message', sessionId: 'ss_aaaaaaaaa3', message: { id: 1, role: 'agent', text: 'Hello again.', at } });
  await sleep(400);
  const lines = (await shown(C)).lines;
  const text = lines.join(' ');
  const row = text.indexOf('Room: A fresh chat starts here. The agent does not remember what came before.');
  check('Start fresh sends a fresh start, and the new chat follows', freshSent && row >= 0 && text.indexOf('Ada: Hello again.') > row, JSON.stringify([freshSent, lines]));

  await pressTool('model');
  const modelSent = same((await sent()).at(-1), { type: 'agent_set', agentId: ADA, model: 'claude-sonnet-5-5' });
  await receive(agentRecord({ model: 'claude-sonnet-5-5' }));
  await sleep(300);
  check('Model goes to Sonnet', modelSent && (await shown(C)).tools[2] === 'Model: Sonnet', JSON.stringify([modelSent, (await shown(C)).tools]));

  await receive(agentRecord({ model: 'claude-sonnet-5-5', permission: 'edits' }));
  await sleep(300);
  const changes = async () => (await sent()).filter((m) => m.type === 'agent_set').length;
  const count = await changes();
  await pressTool('level');
  const armed = (await shown(C)).tools[3];
  const quiet = (await changes()) === count;
  await pressTool('level');
  const second = same((await sent()).at(-1), { type: 'agent_set', agentId: ADA, permission: 'none' });
  await receive(agentRecord({ model: 'claude-sonnet-5-5', permission: 'none' }));
  await aim(page, 'right', await pointOf(C, 'log'));
  await pull();
  await sleep(300);
  const look = await page.evaluate(() => window.room._test.orb.agentLookNow());
  check('one press cannot reach No prompts, two can, and the orb wears the red label', armed === 'Press again' && quiet && second && look?.label === 'No prompts', JSON.stringify([armed, quiet, second, look]));

  // Armed, then a press on the chat's text: the arming is taken back, and the next press on the level button only arms again.
  await receive(agentRecord({ model: 'claude-sonnet-5-5', permission: 'edits' }));
  await sleep(300);
  const before = await changes();
  await pressTool('level');
  const armedAgain = (await shown(C)).tools[3];
  await aim(page, 'right', await pointOf(C, 'log'));
  await pull();
  const back = (await shown(C)).tools[3];
  await pressTool('level');
  const onlyArmed = (await shown(C)).tools[3];
  check('a press on the chat takes an armed No prompts back, and the level button then only arms',
    armedAgain === 'Press again' && back === 'Edits OK' && onlyArmed === 'Press again' && (await changes()) === before,
    JSON.stringify([armedAgain, back, onlyArmed, before, await changes()]));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return opened.browser;
};

modes.start = async function start() {
  /** The four models of check S3b, as the bridge names them. */
  const FOUR_MODELS = [
    { id: 'claude-opus-5-5', name: 'Opus 5.5' }, { id: 'claude-fable-5-2', name: 'Fable 5.2' },
    { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' }, { id: 'claude-haiku-5-5', name: 'Haiku 5.5' },
  ];
  const opened = await openBrowser();
  const { page, errors } = opened;
  const { set } = controllers(page);
  check('the room reports ready', await loadRoom(page));
  check('the page pairs with the bridge', await pair(page));
  await enterVR(page);
  const agents = (code, ...args) => page.evaluate((code, args) => new Function('t', '...args', code)(window.room._test, ...args), code, args);
  const sent = () => agents('return t.agents.sent.slice()');
  const look = () => agents('return t.settings.look()');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const where = (id) => agents('return t.settings.where(args[0])', id);
  const press = async (id) => { await aim(page, 'right', await where(id)); await sleep(300); await set('right', 'trigger', 1); await sleep(250); await set('right', 'trigger', 0); await sleep(300); };
  await agents(`t.windows.load(args[0], []); t.agents.receive({ type: 'room_state', room: { id: args[0] }, requests: [], agents: [], sessions: [] });`, ROOM);
  await page.evaluate(() => window.room.settings.open());
  await sleep(400);

  await press('st-start');
  const now = await look();
  check('the New agent button opens the form', now.page === 'start' && (await sent()).some((m) => m.type === 'setup_get'), JSON.stringify([now.page, await sent()]));

  // The test stands in for the bridge: it answers with folders, and later with a started agent.
  const asks = await agents(`
    window.__asks = [];
    window.__limits = [];
    t.agents.setAsk((m, o) => { window.__asks.push(m); window.__limits.push([m.type, o]); return Promise.resolve(window.__answer(m)); });
    window.__answer = (m) => (m.type === 'setup_get'
      ? { ok: true, message: { result: { folders: [{ path: 'C:\\\\Users\\\\you\\\\projects\\\\notes', name: 'notes' }, { path: 'C:\\\\Users\\\\you\\\\projects\\\\site', name: '' }], account: { kind: 'plan', label: '' }, models: [{ id: 'claude-opus-5-5', name: 'Opus' }, { id: 'claude-sonnet-5-5', name: 'Sonnet' }, { id: 'claude-haiku-5-5', name: 'Haiku' }] } } }
      : { ok: true, message: { result: { agentId: 'ag_cccccccccc', sessionId: 'ss_cccccccccc' } } });
    return t.agents.startForm.load().then(() => true);
  `);
  await sleep(300);
  const filled = await look();
  check('the form shows the folders it is given', asks && same(filled.start.folders, ['notes', 'site']) && same(filled.start.models, ['Opus', 'Sonnet', 'Haiku']), JSON.stringify(filled.start));
  const startLimits = await agents('return window.__limits.filter(([type]) => type === "setup_get")');
  check('the start page asks the bridge with the 30 second limit', startLimits.length === 1 && same(startLimits[0][1], { timeoutMs: 30000 }), JSON.stringify(startLimits));

  // The worst case: four folders with long names, four models and a note of two lines.
  await agents(`
    window.__answer = (m) => ({ ok: true, message: { result: { folders: ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => ({ path: 'C:\\\\Users\\\\you\\\\' + x, name: x.repeat(14) })), models: FOUR } } });
    return t.agents.startForm.load();
  `.replace('FOUR', JSON.stringify(FOUR_MODELS)));
  await sleep(300);
  // A refusal with a long reason makes the note run to two lines, the worst case for the page.
  await agents(`
    window.__answer = (m) => ({ ok: false, reason: 'The bridge could not start the agent in that folder because Claude Code is not signed in on your computer yet.' });
    t.agents.startForm.pickFolder(3);
    return t.agents.startForm.start();
  `);
  await sleep(300);
  // Every element of the start page: its four edges, in the panel's own frame, must lie inside the panel's box.
  const boxes = await agents(`
    const panel = t.settings.panel;
    const nodes = []; panel.traverse((n) => { if (n.size && n.geometry) nodes.push(n); });
    const root = nodes[0];
    const V = root.position.constructor;
    const edges = (el) => {
      el.geometry.computeBoundingBox();
      root.updateWorldMatrix(true, false);
      const bb = el.geometry.boundingBox;
      const xs = [], ys = [];
      for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) {
        const p = root.worldToLocal(el.localToWorld(new V(x, y, 0)));
        xs.push(p.x); ys.push(p.y);
      }
      return { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) };
    };
    const ids = []; for (const n of nodes) { const id = n.properties.peek().id; if (typeof id === 'string' && id.startsWith('st-')) ids.push([id, n]); }
    const seen = ids.filter(([, n]) => { let on = true; for (let o = n; o && o !== panel; o = o.parent) if (o.properties && o.properties.peek().display === 'none') on = false; return on; });
    return { panel: edges(root), items: seen.map(([id, n]) => ({ id, ...edges(n) })) };
  `);
  const eps = 0.002;
  const outside = boxes.items.filter((b) => b.left < boxes.panel.left - eps || b.right > boxes.panel.right + eps || b.bottom < boxes.panel.bottom - eps || b.top > boxes.panel.top + eps);
  const counted = boxes.items.map((b) => b.id);
  check("every element of the start page lies inside the panel's box, with a note of two lines", counted.includes('st-start-note') && counted.includes('st-folder-4') && counted.includes('st-model-3') && counted.includes('st-start-go') && (await look()).start.note.length > 100 && outside.length === 0,
    JSON.stringify([boxes.panel, outside, counted.length]));
  await agents(`
    window.__asks = [];
    window.__answer = (m) => (m.type === 'setup_get'
      ? { ok: true, message: { result: { folders: [{ path: 'C:\\\\Users\\\\you\\\\projects\\\\notes', name: 'notes' }, { path: 'C:\\\\Users\\\\you\\\\projects\\\\site', name: '' }], models: [{ id: 'claude-opus-5-5', name: 'Opus' }, { id: 'claude-sonnet-5-5', name: 'Sonnet' }, { id: 'claude-haiku-5-5', name: 'Haiku' }] } } }
      : { ok: true, message: { result: { agentId: 'ag_cccccccccc', sessionId: 'ss_cccccccccc' } } });
    return t.agents.startForm.load();
  `);
  await sleep(300);

  // The four models of check S3b: four places show them, and the fourth can be picked.
  await agents(`
    window.__answer = (m) => (m.type === 'setup_get'
      ? { ok: true, message: { result: { folders: [{ path: 'C:\\\\Users\\\\you\\\\projects\\\\notes', name: 'notes' }, { path: 'C:\\\\Users\\\\you\\\\projects\\\\site', name: '' }], models: FOUR } } }
      : { ok: true, message: { result: { agentId: 'ag_cccccccccc', sessionId: 'ss_cccccccccc' } } });
    return t.agents.startForm.load();
  `.replace('FOUR', JSON.stringify(FOUR_MODELS)));
  await sleep(300);
  const four = (await look()).start;
  const fourth = four.models.length === 4 ? await where('st-model-4') : null;
  if (fourth) await press('st-model-4');
  const picked = (await look()).start.chosenModel;

  await aim(page, 'right', await where('st-start-name'));
  await sleep(400);
  await set('right', 'trigger', 1); await sleep(250); await set('right', 'trigger', 0); await sleep(300);
  const target = await agents('return t.agents.target');
  const typed = await agents(`return t.agents.typed('Ada')`);
  await sleep(200);
  check('the trigger on the name box gives the typing to the name', target === 'name' && typed === true && (await look()).start.name === 'Ada', JSON.stringify([target, typed, (await look()).start]));

  await press('st-folder-2');
  await press('st-start-go');
  await sleep(1000);
  const asked = await agents('return window.__asks.filter((m) => m.type === "agent_start")');
  const list = await agents('return t.windows.list().filter((p) => p.what.type === "chat" && p.what.id === "ag_cccccccccc")');
  const near = list.length === 1 && (await agents(`
    const id = args[0];
    if (t.frames.moving(id)) return true;
    const head = t.world.input.xr.xrOrigin.head; head.updateWorldMatrix(true, false);
    const e = head.matrixWorld.elements;
    const p = t.windows.get(id).pos;
    return Math.hypot(p[0] - e[12], p[1] - e[13], p[2] - e[14]) <= 1.5;
  `, list[0].id));
  check('Start opens the chat window in front of you',
    asked.length === 1 && asked[0].name === 'Ada' && asked[0].cwd.endsWith('site') && asked[0].permission === 'ask' && list.length === 1 && near && (await agents('return t.settings.shown')) === false,
    JSON.stringify([asked, list, near, await agents('return t.settings.shown')]));
  const fourthBox = boxes.items.find((b) => b.id === 'st-model-4');
  check('four models are offered and the fourth can be picked',
    same(four.models, FOUR_MODELS.map((x) => x.name)) && four.chosenModel === 0 && fourth !== null && picked === 3 && asked.length === 1 && asked[0].model === 'claude-haiku-5-5'
      && !!fourthBox && !outside.some((b) => b.id === 'st-model-4'),
    JSON.stringify([four, picked, asked, fourthBox ?? null]));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return opened.browser;
};

modes.folders = async function folders() {
  const opened = await openBrowser();
  const { page, errors } = opened;
  const { set } = controllers(page);
  check('the room reports ready', await loadRoom(page));
  check('the page pairs with the bridge', await pair(page));
  await enterVR(page);
  const agents = (code, ...args) => page.evaluate((code, args) => new Function('t', '...args', code)(window.room._test, ...args), code, args);
  const receive = (m) => agents('t.agents.receive(args[0])', m);
  const shown = (id) => agents('return t.agents.system.shown(args[0])', id);
  const pointOf = (id, region) => agents('return t.agents.system.point(args[0], args[1])', id, region);
  const look = () => agents('return t.settings.look()');
  const where = (id) => agents('return t.settings.where(args[0])', id);
  const asks = () => agents('return window.__asks.slice()');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const pull = async () => { await sleep(300); await set('right', 'trigger', 1); await sleep(250); await set('right', 'trigger', 0); await sleep(300); };
  const press = async (id) => { await aim(page, 'right', await where(id)); await sleep(300); await set('right', 'trigger', 1); await sleep(250); await set('right', 'trigger', 0); await sleep(300); };
  const ada = (extra) => ({ id: ADA, name: 'Ada', permission: 'ask', model: 'claude-opus-5-5', cwd: 'C:\\Users\\you\\projects\\site', folders: [], ...extra });
  await agents(`
    t.windows.load(args[0], []);
    t.agents.receive({
      type: 'room_state', room: { id: args[0] }, requests: [],
      agents: [args[3]],
      sessions: [{ id: args[2], agentId: args[1], roomId: args[0], state: 'idle', createdAt: '2026-12-16T01:00:00.000Z' }],
    });
  `, ROOM, ADA, ADA_SESSION, ada());
  const C = await agents(`return t.windows.open({ what: { type: 'chat', id: args[0] }, pos: [0, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id`, ADA);
  await sleep(600);
  // The test stands in for the bridge.
  await agents(`
    window.__asks = [];
    window.__folderAnswer = { ok: true, message: { type: 'ok' } };
    window.__answer = (m) => (m.type === 'setup_get'
      ? { ok: true, message: { type: 'ok', result: { folders: [{ path: 'C:\\\\Users\\\\you\\\\projects\\\\site', name: '' }, { path: 'C:\\\\Users\\\\you\\\\notes', name: 'notes' }], account: { kind: 'none', label: '' }, models: [] } } }
      : window.__folderAnswer);
    window.__limits = [];
    t.agents.setAsk((m, o) => { window.__asks.push(m); window.__limits.push([m.type, o]); return Promise.resolve(window.__answer(m)); });
  `);
  const BUSY = 'The agent is busy right now. Wait until it is done, or stop it, then open the folder again.';
  const NOTES = 'C:\\Users\\you\\notes';

  check('the window shows the Folders button', (await shown(C)).tools.at(-1) === 'Folders' && (await pointOf(C, 'tool:folders')) !== null, JSON.stringify((await shown(C)).tools));

  await aim(page, 'right', await pointOf(C, 'tool:folders'));
  await pull();
  await sleep(300);
  let now = await look();
  check('Folders opens the page for that agent',
    now.shown === true && now.page === 'folders' && now.helpButton === 'Back' && same((await asks()).at(-1), { type: 'setup_get' })
      && same(now.folders, { title: 'Folders for Ada', slots: ['site, its own folder', 'notes'], states: ['own', 'closed'], dimmed: [true, false], note: 'Pick a folder to open to Ada. It then works there as it does in its own folder.' }),
    JSON.stringify([now.shown, now.page, now.helpButton, now.folders, (await asks()).at(-1)]));
  const folderLimits = await agents('return window.__limits.filter(([type]) => type === "setup_get")');
  check('the Folders page asks the bridge with the 30 second limit', folderLimits.length === 1 && same(folderLimits[0][1], { timeoutMs: 30000 }), JSON.stringify(folderLimits));

  const before = (await asks()).length;
  await press('st-open-1');
  check('its own folder asks nothing', (await asks()).length === before, JSON.stringify(await asks()));

  await agents('window.__folderAnswer = { ok: false, reason: args[0] }', BUSY);
  await press('st-open-2');
  now = await look();
  check("a refusal shows the bridge's own words",
    same((await asks()).at(-1), { type: 'agent_folder_open', agentId: ADA, path: NOTES })
      && now.folders.note === BUSY + ' Press the folder to try again.' && now.folders.slots[1] === 'notes' && now.folders.states[1] === 'closed',
    JSON.stringify([(await asks()).at(-1), now.folders]));

  await agents('window.__folderAnswer = { ok: true, message: { type: "ok" } }');
  await press('st-open-2');
  now = await look();
  const open = { type: 'agent_folder_open', agentId: ADA, path: NOTES };
  check('pressing a folder asks the bridge to open it to that agent',
    same((await asks()).at(-1), open) && same(await agents('return t.agents.sent.at(-1)'), open)
      && now.folders.note === 'The folder notes is open to Ada now. It works there from your next message.'
      && now.folders.slots[1] === 'notes, open' && now.folders.states[1] === 'open' && now.folders.dimmed[1] === true,
    JSON.stringify([(await asks()).at(-1), now.folders]));

  await receive({ type: 'agent', agent: ada({ folders: [NOTES] }) });
  await agents('return t.agents.folderPicker.load(args[0])', ADA);
  await sleep(300);
  now = await look();
  const count = (await asks()).length;
  await press('st-open-2');
  check('the record from the bridge keeps it open',
    same(now.folders.slots, ['site, its own folder', 'notes, open']) && same(now.folders.states, ['own', 'open']) && (await asks()).length === count,
    JSON.stringify([now.folders, count, (await asks()).length]));

  const bare = (text) => !text.includes('\\') && !text.includes('C:');
  check('the page shows names, never a path', bare(now.folders.title) && now.folders.slots.every(bare) && bare(now.folders.note), JSON.stringify(now.folders));

  await agents(`
    window.__answer = (m) => (m.type === 'setup_get'
      ? { ok: true, message: { type: 'ok', result: { folders: ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => ({ path: 'C:\\\\Users\\\\you\\\\' + x, name: x.repeat(14) })), account: { kind: 'none', label: '' }, models: [] } } }
      : window.__folderAnswer);
    return t.agents.folderPicker.load(args[0]);
  `, ADA);
  await sleep(300);
  now = await look();
  check('more than four folders are told', now.folders.slots.length === 4 && now.folders.note === 'Only the first four folders are shown. 2 more are in the config file.', JSON.stringify(now.folders));
  await agents('window.__folderAnswer = { ok: false, reason: args[0] }', BUSY);
  await press('st-open-1');
  const title = await where('st-title');
  const ids = ['st-open-title', 'st-open-1', 'st-open-2', 'st-open-3', 'st-open-4', 'st-open-note'];
  const downs = [];
  for (const id of ids) downs.push([id, title[1] - (await where(id))[1]]);
  const outside = downs.filter(([, down]) => !(down > 0 && down < 0.57));
  check("the fullest Folders page fits the panel's 60 cm", outside.length === 0, JSON.stringify(outside.length ? outside : downs));

  await press('st-help');
  now = await look();
  check('Back returns to the main page', now.page === 'main' && now.helpButton === 'Help', JSON.stringify([now.page, now.helpButton]));

  await agents('t.agents.tools.press(args[0], "folders")', ADA);
  await sleep(300);
  const onPage = (await look()).page;
  await receive({ type: 'room_state', room: { id: 'rm_bbbbbbbbbb' }, requests: [], agents: [], sessions: [] });
  await sleep(300);
  now = await look();
  check('another room puts the page away', onPage === 'folders' && now.page === 'main' && now.shown === true, JSON.stringify([onPage, now.page, now.shown]));

  await agents('t.agents.setAsk(null)');
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return opened.browser;
};

modes.trouble = async function trouble() {
  const opened = await openBrowser();
  const { page, errors } = opened;
  const { set } = controllers(page);
  check('the room reports ready', await loadRoom(page));
  check('the page pairs with the bridge', await pair(page));
  await enterVR(page);
  const agents = (code, ...args) => page.evaluate((code, args) => new Function('t', '...args', code)(window.room._test, ...args), code, args);
  const receive = (m) => agents('t.agents.receive(args[0])', m);
  const shown = (id) => agents('return t.agents.system.shown(args[0])', id);
  const pointOf = (id, region) => agents('return t.agents.system.point(args[0], args[1])', id, region);
  const session = (state, lastLine) => ({ type: 'session', session: { id: ADA_SESSION, agentId: ADA, roomId: ROOM, state, createdAt: '2026-12-16T01:00:00.000Z', ...(lastLine ? { lastLine } : {}) } });
  const NOTICE = 'Your Claude plan has reached its usage limit. It resets at 4:00 PM. Send your message again after that.';
  await agents(`
    t.windows.load(args[0], []);
    t.agents.receive({
      type: 'room_state', room: { id: args[0] }, requests: [],
      agents: [{ id: args[1], name: 'Ada', permission: 'ask', model: 'claude-opus-5-5' }],
      sessions: [{ id: args[2], agentId: args[1], roomId: args[0], state: 'idle', createdAt: '2026-12-16T01:00:00.000Z' }],
    });
  `, ROOM, ADA, ADA_SESSION);
  const C = await agents(`return t.windows.open({ what: { type: 'chat', id: args[0] }, pos: [0, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id`, ADA);
  await sleep(600);

  await aim(page, 'right', await pointOf(C, 'log'));
  await sleep(300);
  await set('right', 'trigger', 1); await sleep(250); await set('right', 'trigger', 0); await sleep(300);
  await receive(session('trouble', NOTICE));
  await sleep(400);
  const lines = (await shown(C)).trouble;
  const look = await page.evaluate(() => window.room._test.orb.agentLookNow());
  check('trouble shows the notice above the message line', lines.length > 0 && lines.join(' ') === NOTICE && look?.ring === '#e5484d', JSON.stringify([lines, look]));

  await receive(session('idle'));
  await sleep(300);
  check('the box goes when the trouble is over', (await shown(C)).trouble.length === 0, JSON.stringify((await shown(C)).trouble));

  await receive({ type: 'request', request: { id: 'rq_aaaaaaaaaa', sessionId: ADA_SESSION, kind: 'approval', state: 'waiting', tool: 'Edit', summary: 'Edit notes.md', detail: '', risky: false, t: '2026-12-16T02:00:01.000Z' } });
  await sleep(300);
  const now = await shown(C);
  check('the buttons of the voice commands are all there',
    now.tools.includes('Stop') && now.tools.includes('Start fresh') && now.tools.some((x) => x.startsWith('Model: ')) && now.card?.buttons.includes('Allow') && now.card.buttons.includes('Deny'),
    JSON.stringify([now.tools, now.card]));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return opened.browser;
};

const lastOf = async (page, agentId) => (await rowsOf(page, agentId)).at(-1);

modes['live-start'] = async function liveStart() {
  const { browser, page, errors, h } = await openLive();
  await h('t.settings.open()');
  await sleep(400);
  await pressAt(page, await h('return t.settings.where(args[0])', 'st-start'));
  const listed = await waitFor(async () => JSON.stringify((await h('return t.settings.look().start')).folders) === JSON.stringify([path.basename(WORK)]), 3000);
  const form = await h('return t.settings.look().start');
  check('the form lists the folders and the models of the bridge',
    listed && JSON.stringify(form.models) === JSON.stringify(['Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5']) && form.chosenModel === 0 && form.note === '', JSON.stringify(form));
  await h('t.settings.close()');
  await sleep(300);

  const got = await startAgent(page, 'Ada');
  const { agentId, windowId } = got ?? {};
  const record = got ? await h('return t.agents.roster.agentRecord(args[0])', agentId) : null;
  const near = got ? await h(`
    const head = t.world.input.xr.xrOrigin.head; head.updateWorldMatrix(true, false);
    const e = head.matrixWorld.elements;
    const p = t.windows.get(args[0]).pos;
    return Math.hypot(p[0] - e[12], p[1] - e[13], p[2] - e[14]) <= 1.5;
  `, windowId) : false;
  const orb = got ? await h('return t.agents.system.smallOrb(args[0])?.state', windowId) : null;
  check("Start opens the new agent's chat window in front of you",
    got !== null && near && (await h('return t.settings.shown')) === false && record?.name === 'Ada' && record.permission === 'ask' && record.model === 'claude-opus-5-5'
      && (await stateOf(page, agentId)) === 'idle' && orb === 'idle',
    JSON.stringify([got, near, record, orb]));

  const before = got ? await h('return t.windows.get(args[0]).pos', windowId) : null;
  await sleep(1500);
  const back = await reconnect(page);
  const kept = got ? await waitFor(async () => {
    const w = await h('return t.windows.get(args[0])', windowId);
    return w && w.what.type === 'chat' && w.what.id === agentId && w.pos.every((v, i) => Math.abs(v - before[i]) <= 0.01) && (await h('return t.agents.chats.ids()')).includes(windowId);
  }, 5000) : false;
  check('the bridge keeps the window', back && kept, JSON.stringify([back, before, got ? await h('return t.windows.get(args[0])', windowId) : null]));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return browser;
};

modes['live-answer'] = async function liveAnswer() {
  const { browser, page, errors, h } = await openLive();
  const A = await startAgent(page, 'Ada');
  check('Ada started', A !== null);
  const { agentId, windowId } = A;
  const talking = await talkTo(page, windowId);
  const typed = talking && (await h('return t.agents.typed(args[0])', 'long'));
  const once = await waitFor(async () => (await rowsOf(page, agentId)).filter((r) => r === 'You: long').length === 1, 3000);
  await sleep(300);
  check('your line comes back from the bridge once', typed === true && once && (await rowsOf(page, agentId)).filter((r) => r === 'You: long').length === 1, JSON.stringify(await rowsOf(page, agentId)));

  let last = -1;
  let grew = 0;
  let sawWorking = false;
  let both = null;
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    const length = (await rowsOf(page, agentId)).join(' ').length;
    if (last >= 0 && length > last) grew += 1;
    last = length;
    const state = await stateOf(page, agentId);
    if (state === 'working') {
      sawWorking = true;
      const icon = await h('return t.agents.system.smallOrb(args[0])?.icon', windowId);
      const words = await h('return t.orb.agentLookNow()?.words', null);
      if (icon === 'dots' && words === 'working') both = [state, icon, words];
    } else if (sawWorking) break;
    await sleep(100);
  }
  const finished = await waitFor(async () => (await lastOf(page, agentId)) === 'Ada: ' + LONG_ANSWER, 2000);
  check('the answer is written piece by piece', grew >= 5 && finished, JSON.stringify([grew, finished, (await lastOf(page, agentId))?.slice(-80)]));
  check('both orbs show working while it writes', both !== null, JSON.stringify(both));
  await waitFor(async () => (await stateOf(page, agentId)) === 'idle', 2000);
  const orb = await h('return t.agents.system.smallOrb(args[0])?.state', windowId);
  const words = await h('return t.orb.agentLookNow()?.words', null);
  check('with the person beside it, the answer ends in idle', (await stateOf(page, agentId)) === 'idle' && orb === 'idle' && words === '', JSON.stringify([await stateOf(page, agentId), orb, words]));

  const B = await startAgent(page, 'Bo', [0.75, 1.4, -1.2]);
  check('Bo started', B !== null);
  await talkTo(page, windowId);
  await h('return t.agents.typed(args[0])', 'long');
  await pressAt(page, await h('return t.agents.system.point(args[0], "log")', B.windowId));
  const done = await waitFor(async () => (await stateOf(page, agentId)) === 'done', 8000);
  const icon = await h('return t.agents.system.smallOrb(args[0])?.icon', windowId);
  const chimed = await h('return t.orb.chimed.slice()', null);
  const bigWords = await h('return t.orb.agentLookNow()?.words', null);
  check('an agent the person is not with comes to done and chimes', done && icon === 'check' && chimed.includes('done') && bigWords === '', JSON.stringify([done, icon, chimed, bigWords]));
  await pressAt(page, await h('return t.agents.system.point(args[0], "log")', windowId));
  const idle = await waitFor(async () => (await stateOf(page, agentId)) === 'idle', 1000);
  check('picking that window turns done into idle', idle, await stateOf(page, agentId));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return browser;
};

modes['live-cards'] = async function liveCards() {
  const { browser, page, errors, h } = await openLive();
  const A = await startAgent(page, 'Ada');
  check('Ada started', A !== null);
  const { agentId, windowId: W } = A;
  const cardOf = () => h('return t.agents.system.shown(args[0])?.card ?? null', W);
  await talkTo(page, W);
  await h('return t.agents.typed(args[0])', 'approve');
  const stood = await waitFor(async () => (await cardOf())?.lines.join(' ').includes(APPROVE_REQUEST.summary), 3000);
  const orbIcon = await h('return t.agents.system.smallOrb(args[0])?.icon', W);
  const words = await h('return t.orb.agentLookNow()?.words', null);
  check("a card stands on its agent's window",
    stood && (await rowsOf(page, agentId)).includes('Ada: ' + APPROVE_FIRST) && (await stateOf(page, agentId)) === 'blocked' && orbIcon === 'hand' && words === 'needs you',
    JSON.stringify([stood, await rowsOf(page, agentId), await stateOf(page, agentId), orbIcon, words]));

  const first = (await cardOf())?.requestId;
  await sleep(3000);
  const still = await cardOf();
  const answered = (await h('return t.agents.sent.filter((m) => m.type === "answer").length')) === 0;
  const quiet = still?.requestId === first && (await stateOf(page, agentId)) === 'blocked' && answered;
  const back = await reconnect(page);
  await enterVR(page);
  const again = await waitFor(async () => (await cardOf())?.requestId === first, 5000);
  await onlyWindow(page, W);
  await sleep(300);
  check('nothing answers the card by itself',
    quiet && back && again && (await stateOf(page, agentId)) === 'blocked' && !(await rowsOf(page, agentId)).includes('Ada: ' + APPROVE_ALLOWED),
    JSON.stringify([quiet, back, again, await stateOf(page, agentId)]));

  await pressAt(page, await h('return t.agents.system.point(args[0], "card:allow")', W));
  const went = await waitFor(async () => (await cardOf()) === null && (await lastOf(page, agentId)) === 'Ada: ' + APPROVE_ALLOWED && (await stateOf(page, agentId)) === 'idle', 3000);
  check('Allow by hand lets it go on', went, JSON.stringify([await cardOf(), await lastOf(page, agentId), await stateOf(page, agentId)]));

  await talkTo(page, W);
  await h('return t.agents.typed(args[0])', 'question');
  const asked = await waitFor(async () => { const c = await cardOf(); return c && QUESTION_REQUEST.choices.every((x) => c.buttons.includes(x)); }, 3000);
  if (asked) await pressAt(page, await h('return t.agents.system.point(args[0], "card:1")', W));
  const chose = await waitFor(async () => (await lastOf(page, agentId)) === 'Ada: You chose: Green.', 3000);
  check('a choice answers a question', asked && chose, JSON.stringify([asked, await lastOf(page, agentId)]));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return browser;
};

modes['live-tools'] = async function liveTools() {
  const { browser, page, errors, h } = await openLive();
  const A = await startAgent(page, 'Ada');
  check('Ada started', A !== null);
  const { agentId, windowId: W } = A;
  const toolsNow = () => h('return t.agents.system.shown(args[0])?.tools', W);
  check('the window shows its five buttons', JSON.stringify(await toolsNow()) === JSON.stringify(['Stop', 'Start fresh', 'Model: Opus', 'Ask first', 'Folders']), JSON.stringify(await toolsNow()));

  await talkTo(page, W);
  await h('return t.agents.typed(args[0])', 'forever');
  const working = await waitFor(async () => (await stateOf(page, agentId)) === 'working', 3000);
  await sleep(1000);
  await pressAt(page, await h('return t.agents.system.point(args[0], "tool:stop")', W));
  const stopped = await waitFor(async () => (await stateOf(page, agentId)) === 'stopped', 2000);
  const lastLine = await h('return t.agents.roster.sessionRecord(t.agents.roster.newestOf(args[0]))?.lastLine', agentId);
  const kept = (await rowsOf(page, agentId)).some((r) => r.startsWith('Ada: ' + FOREVER_TEXT.trim()));
  const icon = await h('return t.agents.system.smallOrb(args[0])?.icon', W);
  const words = await h('return t.orb.agentLookNow()?.words', null);
  check('Stop stops the answer and keeps what was written', working && stopped && lastLine === STOPPED_LINE && kept && icon === 'square' && words === 'stopped',
    JSON.stringify([working, stopped, lastLine, kept, icon, words]));

  await talkTo(page, W);
  await h('return t.agents.typed(args[0])', 'hi');
  const went = await waitFor(async () => (await lastOf(page, agentId)) === 'Ada: ' + SHORT_ANSWER, 3000);
  const rows = await rowsOf(page, agentId);
  check('a message after a stop goes on', went && rows.findIndex((r) => r.startsWith('Ada: ' + FOREVER_TEXT.trim())) >= 0 && rows.findIndex((r) => r.startsWith('Ada: ' + FOREVER_TEXT.trim())) < rows.length - 1, JSON.stringify(rows.map((r) => r.slice(0, 60))));

  const old = await h('return t.agents.roster.newestOf(args[0])', agentId);
  await pressAt(page, await h('return t.agents.system.point(args[0], "tool:fresh")', W));
  const fresh = await waitFor(async () => { const n = await h('return t.agents.roster.newestOf(args[0])', agentId); return n && n !== old; }, 2000);
  await talkTo(page, W);
  await h('return t.agents.typed(args[0])', 'remember');
  const none = await waitFor(async () => (await lastOf(page, agentId)) === 'Ada: ' + REMEMBER_NONE, 3000);
  const all = await rowsOf(page, agentId);
  const freshAt = all.indexOf(FRESH_ROW);
  check('Start fresh begins a chat that remembers nothing',
    fresh && none && freshAt > all.lastIndexOf('Ada: ' + SHORT_ANSWER) && all.indexOf('Ada: ' + SHORT_ANSWER) >= 0 && freshAt < all.indexOf('You: remember'),
    JSON.stringify([fresh, none, all.map((r) => r.slice(0, 60))]));

  await pressAt(page, await h('return t.agents.system.point(args[0], "tool:model")', W));
  const model = await waitFor(async () => (await h('return t.agents.roster.agentRecord(args[0])?.model', agentId)) === 'claude-sonnet-5-5', 2000);
  await sleep(300);
  check("the model button changes the agent's model", model && (await toolsNow())?.[2] === 'Model: Sonnet', JSON.stringify([model, await toolsNow()]));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return browser;
};

modes['live-trouble'] = async function liveTrouble() {
  const { browser, page, errors, h } = await openLive();
  const A = await startAgent(page, 'Ada');
  check('Ada started', A !== null);
  const { agentId, windowId: W } = A;
  await talkTo(page, W);
  await h('return t.agents.typed(args[0])', 'signed out');
  const trouble = await waitFor(async () => (await stateOf(page, agentId)) === 'trouble', 3000);
  await sleep(300);
  const lines = await h('return t.agents.system.shown(args[0])?.trouble ?? []', W);
  const icon = await h('return t.agents.system.smallOrb(args[0])?.icon', W);
  const words = await h('return t.orb.agentLookNow()?.words', null);
  const chimed = await h('return t.orb.chimed.slice()', null);
  check("trouble shows the bridge's notice", trouble && lines.join(' ').replace(/\s+/g, ' ').trim() === NOTICES.signed_out && icon === 'exclamation' && words === 'trouble' && chimed.includes('trouble'),
    JSON.stringify([trouble, lines, icon, words, chimed]));
  check('the words are plain', lines.length > 0 && lines.every((l) => !/—|→|->|undefined|null/.test(l)), JSON.stringify(lines));

  await h('return t.agents.typed(args[0])', 'hi');
  const out = await waitFor(async () => (await stateOf(page, agentId)) !== 'trouble' && (await lastOf(page, agentId)) === 'Ada: ' + SHORT_ANSWER, 3000);
  const after = await h('return t.agents.system.shown(args[0])?.trouble ?? null', W);
  check('the next message is the way out', out && Array.isArray(after) && after.length === 0, JSON.stringify([out, after, await stateOf(page, agentId), await lastOf(page, agentId)]));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return browser;
};

modes['live-voice'] = async function liveVoice() {
  const gone = async () => !(await fetch(PAGE + '/health').then((r) => r.ok, () => false));
  const bridgeWith = async (hears) => {
    stopBridge();
    await waitFor(gone, 5000);
    await startBridge({ config: { ...SUITE_BRIDGE.config, speech: { engine: STAND_IN_ENGINE, settings: { hears } } } });
  };
  const hold = async (page) => {
    const { set } = controllers(page);
    await set('right', 'a-button', 1);
    await sleep(1500);
    await set('right', 'a-button', 0);
  };
  let first = null;
  let second = null;
  try {
    await bridgeWith('allow');
    first = await openLive({ media: voiceFile() });
    {
      const { page, errors, h } = first;
      const A = await startAgent(page, 'Ada');
      check('Ada started', A !== null);
      const { agentId, windowId: W } = A;
      const cardOf = () => h('return t.agents.system.shown(args[0])?.card ?? null', W);
      await talkTo(page, W);
      await h('return t.agents.typed(args[0])', 'approve');
      const stood = await waitFor(async () => (await cardOf()) !== null, 3000);
      await sleep(2000);
      const still = (await cardOf()) !== null;
      await hold(page);
      const went = await waitFor(async () => (await cardOf()) === null && (await lastOf(page, agentId)) === 'Ada: ' + APPROVE_ALLOWED, 5000);
      check('allow said aloud answers the card', stood && still && went, JSON.stringify([stood, still, went, await lastOf(page, agentId)]));
      check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    }
    await first.browser.close().catch(() => {});
    first = null;

    await bridgeWith('stop');
    second = await openLive({ media: voiceFile() });
    {
      const { page, errors, h } = second;
      const A = await startAgent(page, 'Ada');
      check('Ada started', A !== null);
      const { agentId, windowId: W } = A;
      await talkTo(page, W);
      await h('return t.agents.typed(args[0])', 'forever');
      const working = await waitFor(async () => (await stateOf(page, agentId)) === 'working', 3000);
      await hold(page);
      const stopped = await waitFor(async () => (await stateOf(page, agentId)) === 'stopped', 3000);
      const kept = (await rowsOf(page, agentId)).some((r) => r.startsWith('Ada: ' + FOREVER_TEXT.trim()));
      const icon = await h('return t.agents.system.smallOrb(args[0])?.icon', W);
      check('stop said aloud stops the agent', working && stopped && kept && icon === 'square', JSON.stringify([working, stopped, kept, icon]));
      check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    }
  } finally {
    if (first) await first.browser.close().catch(() => {});
    stopBridge();
    await waitFor(gone, 5000);
    await startBridge(SUITE_BRIDGE);
  }
  return second ? second.browser : null;
};

modes['live-keyboard'] = async function liveKeyboard() {
  const { browser, page, errors, h } = await openLive();
  const A = await startAgent(page, 'Ada');
  check('Ada started', A !== null);
  const { agentId, windowId: W } = A;
  await talkTo(page, W);
  const typing = await waitFor(() => h('return t.keyboard.typing'), 1000);
  check("the keyboard opens on the chat window's message line", typing && (await typeOnKeyboard(page, 'hello agent')) === true, String(typing));
  const reached = await waitFor(async () => { const r = await rowsOf(page, agentId); const i = r.indexOf('You: hello agent'); return i >= 0 && r[i + 1] === 'Ada: ' + SHORT_ANSWER; }, 3000);
  const once = (await rowsOf(page, agentId)).filter((r) => r === 'You: hello agent').length === 1;
  check('a typed text reaches the agent once', reached && once, JSON.stringify(await rowsOf(page, agentId)));

  await pressAt(page, await h('return t.agents.system.point(args[0], "input")', W));
  const again = await typeOnKeyboard(page, 'second');
  const second = await waitFor(async () => (await rowsOf(page, agentId)).filter((r) => r === 'You: second').length === 1 && (await lastOf(page, agentId)) === 'Ada: ' + SHORT_ANSWER, 3000);
  check('a second use types again', again === true && second, JSON.stringify([again, await rowsOf(page, agentId)]));

  const panel = await chatText(page);
  check('the chat panel got neither text', !panel.includes('You: hello agent') && !panel.includes('You: second'), panel.slice(-200));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return browser;
};

modes['twenty-chats'] = async function twentyChats() {
  const opened = await openBrowser();
  const { page, errors } = opened;
  check('the room reports ready', await loadRoom(page));
  check('the page pairs with the bridge', await pair(page));
  const agents = (code, ...args) => page.evaluate((code, args) => new Function('t', '...args', code)(window.room._test, ...args), code, args);
  const calls = () => agents('return t.world.renderer.info.render.calls');
  const letters = 'abcdefghijklmnopqrst';
  const ids = Array.from({ length: 20 }, (_, i) => 'ag_' + letters[i].repeat(10));
  await agents(`
    t.windows.load(args[0], []);
    t.frames.sync();
    t.agents.receive({
      type: 'room_state', room: { id: args[0] }, requests: [],
      agents: args[1].map((id, i) => ({ id, name: 'Agent ' + (i + 1), permission: 'ask' })),
      sessions: args[1].map((id, i) => ({ id: 'ss_' + args[2][i].repeat(10), agentId: id, roomId: args[0], state: 'working', createdAt: '2026-12-16T01:00:00.000Z' })),
    });
  `, ROOM, ids, letters);
  await sleep(500);
  const base = await calls();
  const opens = await agents(`
    const out = [];
    args[0].forEach((id, i) => {
      const pos = [-1.6 + 0.8 * (i % 5), 0.9 + 0.5 * Math.floor(i / 5), -3];
      out.push(t.windows.open({ what: { type: 'chat', id }, pos, rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement ?? null);
    });
    t.frames.sync();
    return out.map((p) => p && p.id);
  `, ids);
  await sleep(1000);
  const twenty = await calls();
  const orbs = await agents(`return args[0].map((id) => t.agents.system.smallOrb(id))`, opens.filter(Boolean));
  const chats = await agents('return t.agents.chats.ids().length');
  check('twenty chat windows open, each with its small orb', opens.every(Boolean) && chats === 20 && orbs.length === 20 && orbs.every((o) => o && o.shown === true && o.state === 'working'),
    JSON.stringify([opens.filter(Boolean).length, chats, orbs.filter((o) => !(o && o.shown && o.state === 'working')).length]));
  check('twenty chat windows add at most 160 draw calls', twenty - base <= 160 && twenty - base >= 20, `before ${base}, with twenty chat windows ${twenty}, so ${twenty - base} more`);

  // A session message of the first agent (its last line changed, as with every whole message it writes).
  const draws = () => agents('return args[0].map((id) => t.agents.system.shown(id)?.draws ?? -1)', opens);
  const was = await draws();
  await agents(`t.agents.receive({ type: 'session', session: { id: 'ss_' + 'a'.repeat(10), agentId: args[0], roomId: args[1], state: 'working', createdAt: '2026-12-16T01:00:00.000Z', lastLine: 'A new line.' } })`, ids[0], ROOM);
  await sleep(800);
  const now = await draws();
  check("a message of one agent draws only its own window again", now[0] > was[0] && now.slice(1).every((n, i) => n === was[i + 1]),
    JSON.stringify({ was, now }));
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return opened.browser;
};

modes.evening = async function evening() {
  const OTHER = tempFolder('vr-evening-');
  const ownName = path.basename(WORK);
  const otherName = path.basename(OTHER);
  const gone = async () => !(await fetch(PAGE + '/health').then((r) => r.ok, () => false));
  stopBridge();
  await waitFor(gone, 5000);
  await startBridge({ config: { ...SUITE_BRIDGE.config, folders: [WORK, OTHER] } });
  let opened = null;
  try {
    opened = await openBrowser();
    const { page, errors } = opened;
    const h = handleOf(page);
    check('the room reports ready', await loadRoom(page, 'agent=fake'));
    check('the page pairs with the bridge', await pair(page));
    await enterVR(page);
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const where = (id) => h('return t.settings.where(args[0])', id);
    const look = () => h('return t.settings.look()');
    const text = (W) => h('return (t.agents.system.shown(args[0])?.lines ?? []).join(" ")', W);
    const words = () => h('return t.orb.agentLookNow()?.words', null);
    const cardOf = (W) => h('return t.agents.system.shown(args[0])?.card ?? null', W);
    const lastRow = async (A) => (await rowsOf(page, A)).at(-1);
    const samePose = (a, b) => !!a && !!b && a.pos.every((v, i) => Math.abs(v - b.pos[i]) <= 0.01)
      && 2 * Math.acos(Math.min(1, Math.abs(a.rot.reduce((sum, v, i) => sum + v * b.rot[i], 0)))) <= Math.PI / 180;
    const reload = async () => {
      await loadRoom(page, 'agent=fake');
      const back = await reconnect(page);
      await enterVR(page);
      return back;
    };
    const startHere = async (name) => {
      const noted = await h(`return t.windows.list().filter((p) => p.what.type === 'chat').map((p) => p.what.id)`);
      await h('t.settings.open()');
      await sleep(400);
      await pressAt(page, await where('st-start'));
      await waitFor(async () => { const f = (await look()).start.folders; return f.length === 2 && f.includes(ownName) && f.includes(otherName); }, 3000);
      const own = (await look()).start.folders.indexOf(ownName);
      await pressAt(page, await where('st-folder-' + (1 + own)));
      await pressAt(page, await where('st-start-name'));
      await h('return t.agents.typed(args[0])', name);
      await sleep(200);
      await pressAt(page, await where('st-start-go'));
      return waitFor(() => h(`
        for (const p of t.windows.list()) {
          if (p.what.type !== 'chat' || args[0].includes(p.what.id)) continue;
          const rec = t.agents.roster.agentRecord(p.what.id);
          if (rec && rec.name === args[1] && t.agents.roster.newestOf(p.what.id) && !t.frames.moving(p.id)) return { agentId: p.what.id, windowId: p.id };
        }
        return null;
      `, noted, name), 5000);
    };

    // 1. The home room first.
    const home = await waitFor(async () => { const t = await h('return [t.windows.roomId, t.link.homeRoomId, t.link.agent, t.windows.list().filter((p) => p.what.type === "chat").length]'); return t[0] && t[0] === t[1] ? t : false; }, 8000);
    check('the room opens the home room first', !!home && /^rm_[a-z0-9]{10}$/.test(home[1]) && home[2] === 'fake' && home[3] === 0, JSON.stringify(home));
    const HOME = home ? home[1] : null;

    // 2. An agent starts from the form.
    const ada = await startHere('Ada');
    const A = ada?.agentId;
    const C = ada?.windowId;
    check('an agent starts from the form and its window opens', !!ada && (await look()).shown === false && (await stateOf(page, A)) === 'idle' && same(await h('return t.agents.chats.ids()'), [C]),
      JSON.stringify([ada, (await look()).shown, ada ? await stateOf(page, A) : null, await h('return t.agents.chats.ids()')]));
    if (!ada) return opened.browser;

    // 3 and 4. The answer is drawn as it is written; the orb shows working, then idle.
    const talking = await talkTo(page, C);
    const typed = await h('return t.agents.typed(args[0])', 'hello');
    let partial = false;
    let working = false;
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      const shown = await text(C);
      const at = shown.indexOf('You: hello');
      if (at >= 0) {
        const after = shown.slice(at + 'You: hello'.length).trim();
        if (after.startsWith('Ada: ') && after.length > 5 && after !== 'Ada: ' + SHORT_ANSWER && ('Ada: ' + SHORT_ANSWER).startsWith(after)) partial = true;
      }
      if ((await stateOf(page, A)) === 'working' && (await words()) === 'working') working = true;
      if ((await lastRow(A)) === 'Ada: ' + SHORT_ANSWER && (await stateOf(page, A)) === 'idle') break;
      await sleep(50);
    }
    const rows3 = await rowsOf(page, A);
    check('the answer is drawn as it is written', talking && typed === true && rows3.filter((r) => r === 'You: hello').length === 1 && rows3.at(-1) === 'Ada: ' + SHORT_ANSWER && partial,
      JSON.stringify([talking, typed, rows3, partial]));
    check('the orb shows the agent working, then idle', working && (await waitFor(async () => (await words()) === '', 2000)), JSON.stringify([working, await words()]));

    // 5. A folder of the list opens to Ada.
    await pressAt(page, await h('return t.agents.system.point(args[0], "tool:folders")', C));
    const page5 = await waitFor(async () => { const l = await look(); return l.page === 'folders' && l.folders.title === 'Folders for Ada' && same(l.folders.slots, [ownName + ', its own folder', otherName]) && same(l.folders.states, ['own', 'closed']); }, 2000);
    check('the Folders page lists the folders of the list', page5, JSON.stringify((await look()).folders));
    await pressAt(page, await where('st-open-2'));
    const opened5 = await waitFor(async () => {
      const l = await look();
      const rec = await h('return t.agents.roster.agentRecord(args[0])', A);
      return l.folders.note === 'The folder ' + otherName + ' is open to Ada now. It works there from your next message.' && l.folders.slots[1] === otherName + ', open'
        && Array.isArray(rec?.folders) && rec.folders.length === 1 && path.basename(rec.folders[0]) === otherName;
    }, 3000);
    await h('t.settings.close()');
    await talkTo(page, C);
    await h('return t.agents.typed(args[0])', 'remember');
    const memory = await waitFor(async () => (await lastRow(A)) === 'Ada: Before this you said: "hello".', 3000);
    check('a folder of the list opens to Ada, and Ada keeps its memory', opened5 && memory, JSON.stringify([opened5, await lastRow(A), (await look()).folders]));

    // 6. A room switch in the middle of an answer, and back.
    const noted = await (async () => {
      await talkTo(page, C);
      await h('return t.agents.typed(args[0])', 'long');
      const going = await waitFor(async () => (await stateOf(page, A)) === 'working' && (await lastRow(A))?.startsWith('Ada: Sentence 1 of the long answer') && (await lastRow(A)) !== 'Ada: ' + LONG_ANSWER, 3000);
      return going ? h('return t.windows.get(args[0])', C) : null;
    })();
    const made = noted ? await h('return t.link.ask({ type: "room_create", name: "Evening test", context: null }).then((a) => a.ok ? a.message?.result?.room?.id ?? null : null)') : null;
    const switched = made ? await waitFor(async () => (await h('return t.switcher.open(args[0])', made)) === true, 5000) : false;
    const inR = switched ? await waitFor(async () => (await h('return [t.windows.roomId, t.agents.chats.ids().length]'))[0] === made && (await h('return t.agents.chats.ids().length')) === 0, 2000) : false;
    const bo = inR ? await startHere('Bo') : null;
    let boDone = false;
    if (bo) {
      await talkTo(page, bo.windowId);
      await h('return t.agents.typed(args[0])', 'long');
      boDone = await waitFor(async () => (await lastRow(bo.agentId)) === 'Bo: ' + LONG_ANSWER && (await stateOf(page, bo.agentId)) !== 'working', 8000);
    }
    const listed = bo ? await h('return t.link.ask({ type: "rooms_list" }).then((a) => a.ok ? a.message.rooms.map((r) => [r.id, r.agents]) : null)') : null;
    const counts = listed && listed.find((r) => r[0] === HOME)?.[1] === 1 && listed.find((r) => r[0] === made)?.[1] === 1;
    const back = bo ? await waitFor(async () => (await h('return t.switcher.home()')) === true, 5000) : false;
    const returned = back ? await waitFor(async () => {
      if ((await h('return t.windows.roomId')) !== HOME) return false;
      const w = await h('return t.windows.get(args[0])', C);
      const state = await stateOf(page, A);
      const rows = await rowsOf(page, A);
      const last = LONG_ANSWER.split('. ').at(-1);
      return samePose(w, noted) && (state === 'done' || state === 'idle') && rows.at(-1) === 'Ada: ' + LONG_ANSWER && rows.filter((r) => r === 'Ada: ' + LONG_ANSWER).length === 1
        && (await text(C)).endsWith(last);
    }, 3000) : false;
    const boWindows = bo ? await h('return t.windows.list().filter((p) => p.what.type === "chat" && p.what.id === args[0]).length', bo.agentId) : -1;
    check('a room switch in the middle of an answer, and back', !!noted && !!made && switched && inR && !!bo && boDone && counts && back && returned && boWindows === 0,
      JSON.stringify([!!noted, made, switched, inR, bo, boDone, listed, back, returned, boWindows, (await rowsOf(page, A)).at(-1)?.slice(-60), await stateOf(page, A)]));

    // 7. A card waits through a reload and only the person answers it.
    await talkTo(page, C);
    await h('return t.agents.typed(args[0])', 'approve');
    const stood = await waitFor(async () => { const c = await cardOf(C); return c && c.lines[0] === 'Ada asks for your OK.' && c.lines.join(' ').includes(APPROVE_REQUEST.summary) && (await stateOf(page, A)) === 'blocked' && (await words()) === 'needs you'; }, 5000);
    const Q = (await cardOf(C))?.requestId;
    const reloaded = await reload();
    const again = await waitFor(async () => {
      if ((await h('return t.windows.roomId')) !== HOME) return false;
      return samePose(await h('return t.windows.get(args[0])', C), noted) && (await cardOf(C))?.requestId === Q && (await stateOf(page, A)) === 'blocked';
    }, 8000);
    const unanswered = (await h('return t.agents.sent.filter((m) => m.type === "answer").length')) === 0 && !(await rowsOf(page, A)).includes('Ada: ' + APPROVE_ALLOWED);
    await pressAt(page, await h('return t.agents.system.point(args[0], "card:allow")', C));
    const answers = await h('return t.agents.sent.filter((m) => m.type === "answer")');
    const went = await waitFor(async () => (await cardOf(C)) === null && (await lastRow(A)) === 'Ada: ' + APPROVE_ALLOWED && (await stateOf(page, A)) === 'idle', 5000);
    check('a card waits through a reload and only the person answers it',
      !!stood && !!Q && reloaded && again && unanswered && same(answers, [{ type: 'answer', requestId: Q, choice: 'allow' }]) && went,
      JSON.stringify([!!stood, Q, reloaded, again, unanswered, answers, went]));

    // 8. The Stop button.
    await talkTo(page, C);
    await h('return t.agents.typed(args[0])', 'forever');
    const forever = await waitFor(async () => (await stateOf(page, A)) === 'working' && (await text(C)).includes(FOREVER_TEXT.trim()), 3000);
    const pressed = Date.now();
    await pressAt(page, await h('return t.agents.system.point(args[0], "tool:stop")', C));
    const stopped = await waitFor(async () => (await lastRow(A)) === 'Room: ' + STOPPED_LINE && (await stateOf(page, A)) === 'stopped', 2000);
    const rows8 = await rowsOf(page, A);
    check('the Stop button ends the answer within 2 seconds and keeps what was written',
      forever && !!stopped && rows8.at(-2)?.startsWith('Ada: ' + FOREVER_TEXT.trim()) && (await words()) === 'stopped',
      JSON.stringify([forever, stopped, Date.now() - pressed, rows8.slice(-2).map((r) => r.slice(0, 60)), await words()]));

    // 9. A reload brings the evening back.
    const reloaded9 = await reload();
    const back9 = await waitFor(async () => (await h('return t.windows.roomId')) === HOME && samePose(await h('return t.windows.get(args[0])', C), noted)
      && (await text(C)).endsWith('Room: ' + STOPPED_LINE) && (await stateOf(page, A)) === 'stopped', 8000);
    await pressAt(page, await h('return t.agents.system.point(args[0], "tool:folders")', C));
    const open9 = await waitFor(async () => same((await look()).folders.states, ['own', 'open']), 2000);
    check('a reload brings the evening back as it was', reloaded9 && !!back9 && open9, JSON.stringify([reloaded9, back9, (await look()).folders, await stateOf(page, A)]));

    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  } finally {
    if (opened) await opened.browser.close().catch(() => {});
    stopBridge();
    await waitFor(gone, 5000);
    await startBridge(SUITE_BRIDGE);
  }
  return null;
};

modes.scroll = async function scroll() {
  const { browser, page, errors, h } = await openLive();
  const { stick } = controllers(page);
  const A = await startAgent(page, 'Ada');
  check('Ada started', A !== null);
  const { agentId, windowId: W } = A;
  await talkTo(page, W);
  await h('return t.agents.typed(args[0])', 'long');
  const answered = await waitFor(async () => (await rowsOf(page, agentId)).at(-1) === 'Ada: ' + LONG_ANSWER && (await stateOf(page, agentId)) !== 'working', 10000);
  check('the stand-in writes its long answer', !!answered, JSON.stringify((await rowsOf(page, agentId)).at(-1)?.slice(0, 80)));
  // A fresh start: the new chat's page is not known yet, so scrolling to the top must ask for it.
  const before = A.sessionId;
  await pressAt(page, await h('return t.agents.system.point(args[0], "tool:fresh")', W));
  const fresh = await waitFor(async () => { const s = await h('return t.agents.roster.newestOf(args[0])', agentId); return s !== before && s; }, 5000);
  check('Start fresh makes a new chat', !!fresh, String(fresh));
  const offset = () => h('return t.agents.chats.log(args[0]).offset', W);
  const lines = async () => (await h('return t.agents.system.shown(args[0]).lines', W)) ?? [];
  const firstInView = async () => (await lines()).some((l) => l.startsWith('Ada: Sentence 1 of the long answer'));
  const asks = () => h('return t.agents.sent.filter((m) => m.type === "chat_more" && m.sessionId === args[0]).length', fresh);
  const asked = await asks();
  check('at the newest row the first line is out of view', (await offset()) === 0 && !(await firstInView()), JSON.stringify(await lines()));

  // The right ray on the window's log, the stick pushed away and held.
  await aim(page, 'right', await h('return t.agents.system.point(args[0], "log")', W));
  await sleep(300);
  // Held until the first line is in view (how many rows a second depends on the emulator's frame rate), at most 30 s.
  await stick('right', 0, -1);
  await waitFor(firstInView, 30000);
  await sleep(500);
  await stick('right', 0, 0); await sleep(800);
  const top = await offset();
  check('the stick brings the first line of a long answer into view', top > 5 && (await firstInView()), JSON.stringify([top, await lines()]));
  check('scrolling to the top asks for the older page', (await asks()) > asked, JSON.stringify([asked, await asks(), (await h('return t.agents.sent.slice(-5)'))]));

  // Back to the newest row, then the up arrow, press by press.
  await h('t.agents.chats.scroll(args[0], 1000)', W);
  await sleep(300);
  const rows = (await h('return t.agents.system.shown(args[0]).lines', W)).length;
  await pressAt(page, await h('return t.agents.system.point(args[0], "scroll:up")', W));
  const one = await offset();
  let presses = 1;
  while (!(await firstInView()) && presses < 30) {
    await pressAt(page, await h('return t.agents.system.point(args[0], "scroll:up")', W));
    presses += 1;
  }
  check('the up arrow does the same with a press', one === rows - 1 && (await firstInView()), JSON.stringify([rows, one, presses, await offset(), await lines()]));
  const up = await offset();
  await pressAt(page, await h('return t.agents.system.point(args[0], "scroll:down")', W));
  const down = await offset();
  const last = (await h('return t.agents.sent.at(-1)'));
  check('the down arrow goes forward by the same rows, and a press sends nothing but the pick',
    down === Math.max(0, up - (rows - 1)) && last?.type === 'focus' && last.placementId === W, JSON.stringify([up, down, last]));

  // Both rays away from every window: the stick scrolls the chat panel as before.
  await page.evaluate(() => { for (let i = 1; i <= 40; i++) window.room.say('Claude', 'message ' + i); });
  await aim(page, 'right', [0, 1.6, 4]);
  await aim(page, 'left', [0, 1.6, 4]);
  await sleep(400);
  const windowWas = await offset();
  await stick('right', 0, -1); await sleep(120); await stick('right', 0, 0); await sleep(800);
  const panelBack = await page.evaluate(() => window.room.chat.offset);
  check('with the ray on no chat window the stick scrolls the panel as before', panelBack === 1 && (await offset()) === windowWas, JSON.stringify([panelBack, windowWas, await offset()]));

  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  return browser;
};

await runModes('agents', modes, SUITE_BRIDGE);
