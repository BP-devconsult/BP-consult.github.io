// Emulator tests for presses on windows in the built room. Build first (npm run build), then:
//   node test/emulator/presses.mjs [mode ...]      (no mode: all of them)
// Modes:
//   restored   a window that was minimized and restored takes a press with the controller, on its content and on its bar,
//              and the page logs no error
import { openBrowser, loadRoom, enterVR, controllers, runModes, check, sleep, aim } from './harness.mjs';

const modes = {
  async restored() {
    const opened = await openBrowser();
    const { browser, page, errors } = opened;
    check('the room reports ready', await loadRoom(page));
    await enterVR(page);
    const { set } = controllers(page);
    await page.evaluate(() => {
      const t = window.room._test;
      t.windows.load('rm_home000000', []);
      window.__asked = [];
      const rooms = [
        { id: 'rm_home000000', name: 'Home', home: true, state: 'open', lastUsedAt: new Date(Date.now() - 3600000).toISOString(), agents: 0, waiting: 0 },
        { id: 'rm_aaaaaaaaaa', name: 'Launch', home: false, state: 'open', lastUsedAt: new Date(Date.now() - 1800000).toISOString(), agents: 0, waiting: 0 },
      ];
      t.roomsWindow.standIns({
        ask: (message) => {
          window.__asked.push(JSON.parse(JSON.stringify(message)));
          if (message.type === 'rooms_list') return Promise.resolve({ ok: true, message: { type: 'rooms', rid: 'r9', rooms } });
          return Promise.resolve({ ok: true, message: { type: 'ok', rid: 'r9' } });
        },
        askText: () => Promise.resolve('Launch two'),
      });
    });
    const rw = (fn, ...args) => page.evaluate((fn, args) => window.room._test.roomsWindow[fn](...args), fn, args);
    const asked = () => page.evaluate(() => window.__asked);
    const stateOf = (id) => page.evaluate((id) => window.room._test.windows.get(id)?.state ?? null, id);
    const until = async (test, ms = 1000) => { for (let t = 0; t < ms; t += 50) { if (await test()) return true; await sleep(50); } return false; };
    // A press as a person makes it: aim, trigger down, trigger up.
    const pressAt = async (point) => {
      await aim(page, 'right', point);
      await sleep(300);
      await set('right', 'trigger', 1);
      await sleep(250);
      await set('right', 'trigger', 0);
      await sleep(200);
    };
    // Minimized and restored by the model, with frames in between, so that every system sees the window hidden and shown again.
    const minimizeAndRestore = async (id) => {
      await page.evaluate((id) => window.room._test.windows.minimize(id), id);
      await sleep(300);
      await page.evaluate((id) => window.room._test.windows.restore(id), id);
      await sleep(300);
    };

    // The room list: a press on one of its buttons.
    const list = await rw('open');
    await until(async () => (await rw('buttons', list)).some((b) => b.action === 'rename'));
    await minimizeAndRestore(list);
    const rename = (await rw('buttons', list)).find((b) => b.action === 'rename' && b.roomId === 'rm_aaaaaaaaaa');
    check('the room list shows the button to press', !!rename);
    if (rename) await pressAt(rename.point);
    check('a press on the room list after minimize and restore does its work',
      !!rename && await until(async () => (await asked()).some((m) => m.type === 'room_rename' && m.roomId === 'rm_aaaaaaaaaa' && m.name === 'Launch two')),
      JSON.stringify(await asked()));
    await page.evaluate((id) => window.room._test.windows.close(id), list);
    await sleep(200);

    // A plain window: a press on the Minimize button of its bar.
    const item = await page.evaluate(() => window.room._test.windows.open({ what: { type: 'item', id: null }, pos: [0, 1.4, -1.2], rot: [0, 0, 0, 1], size: [0.6, 0.4] }).placement.id);
    await sleep(300);
    await minimizeAndRestore(item);
    const minimize = await page.evaluate((id) => window.room._test.frames.point(id, 'minimize'), item);
    check('the window shows its Minimize button', !!minimize);
    if (minimize) await pressAt(minimize);
    check('a press on a window\'s bar button after minimize and restore does its work',
      !!minimize && await until(async () => (await stateOf(item)) === 'minimized'), JSON.stringify([minimize, await stateOf(item)]));

    check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
    return browser;
  },
};

await runModes('presses', modes, { config: { speech: { engine: 'none' } } });
