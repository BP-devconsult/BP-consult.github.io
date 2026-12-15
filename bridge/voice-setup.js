// npm run voice-setup: fetches the speech models into bridge/models/ (224 MB, from huggingface.co) and checks each
// against its fingerprint. Run it again any time: files that are there and right are kept.
// With voice names (npm run voice-setup -- ryan lessac) it also fetches those voices, about 63 MB each.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from './speech/models.js';
import { setupList } from './speech/voices.js';

const here = path.dirname(fileURLToPath(import.meta.url));

let list;
try {
  list = setupList(process.argv.slice(2));
} catch (e) {
  console.log(e.message);
  process.exit(1);
}
process.exit(await setup({ dir: path.join(here, 'models'), list }));
