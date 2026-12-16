// "Forget all devices" on the PC: `npm run forget-devices`. Finds the data folder the way the bridge does and empties the
// list of paired devices. It works while the bridge runs; a room that is connected stays connected until it connects again.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { findDataFolder, prepareDataFolder, setAsideLine } from './store/data-folder.js';
import { createDevices } from './store/devices.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfgPath = process.env.BRIDGE_CONFIG || path.join(here, 'config.json');
const { config, problems } = loadConfig(cfgPath);
for (const line of problems) console.log(line);
if (config === null) process.exit(1);

const found = findDataFolder({ dataDir: config.dataDir, home: os.homedir(), checkout: path.resolve(here, '..') });
if (found.refused) { console.log(found.refused); process.exit(1); }
for (const file of (await prepareDataFolder(found.dir)).setAside) console.log(setAsideLine(found.dir, file));

const devices = createDevices({ dir: found.dir, tokenDays: config.tokenDays, log: (line) => console.log(line) });
const n = await devices.forgetAll();
console.log(`The bridge forgot every paired device (${n} in all). Each headset and phone must pair again with a new code.`);
