// npm run voice-setup: fetches the speech models into bridge/models/ (224 MB, from huggingface.co) and checks each
// against its fingerprint. Run it again any time: files that are there and right are kept.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from './speech/models.js';

const here = path.dirname(fileURLToPath(import.meta.url));
process.exit(await setup({ dir: path.join(here, 'models') }));
