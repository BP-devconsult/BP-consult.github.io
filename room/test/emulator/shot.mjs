// Saves a picture of the built room: node test/emulator/shot.mjs <file.png> [space] [script] [vr|ar]
// Without the last argument it is the flat page, with it the emulated headset's view.
import { startBridge, openBrowser, loadRoom, finish, sleep } from './harness.mjs';

const [file = '/tmp/room.png', space = '', script = '', xr = ''] = process.argv.slice(2);
await startBridge();
const { browser, page, errors } = await openBrowser();
await loadRoom(page);
if (space) await page.evaluate((s) => window.room.setEnvironment(s), space);
if (xr) {
  await page.waitForFunction(() => !document.getElementById('enterVR').disabled, { timeout: 5000 }).catch(() => {});
  await page.evaluate((id) => document.getElementById(id).click(), xr === 'ar' ? 'enterAR' : 'enterVR');
  await sleep(2500);
}
if (script) await page.evaluate(script);
await sleep(1500);
await page.screenshot({ path: file });
console.log('saved ' + file + (errors.length ? '\nerrors: ' + errors.join(' | ') : ''));
await browser.close();
await finish();
