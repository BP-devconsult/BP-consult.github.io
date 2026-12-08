// Files the room carries along unchanged from phase 1 (the last phase 1 commit of the repo was 57d47ff).
//   - kb.html is the Quest keyboard's helper frame and kbtest3.html the headset test that found the recipe. Both were
//     proven on the headset as they are: after any change to them, typing must be checked on the headset again.
//   - phase1/ is the old room, kept as the plain three.js link check.
// A deliberate change to one of them comes with its new fingerprint here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';

const KEPT = {
  'kb.html': 'a7a2e5ee3068d031432901ebb049848247cc763dea869c632af2444b0a68301e',
  'kbtest3.html': 'b4d18d1e06128b8d88f81cbf00729f72d5245a6227742b6517274c3c31ab40ac',
  'phase1/index.html': 'd3f015ac45562a53588d1b96d08fd0f1b0f718fdf5c03720799a61b9d713c122',
  'phase1/room.js': '9c53cd7d0c3fe6f1cfc32d3d2c4339e69aab0df3bc0a98909da7d884bfaf0f1b',
  'phase1/link.js': 'f69a4e62d6018e49e8ba0ffeb1849269f2f62cc828d1fd20e0383c2a43530d2a',
};

/** SHA-256 of a file of public/. A Windows checkout may have turned the line ends into CR LF; the originals have none. */
function fingerprint(name) {
  const text = fs.readFileSync(new URL('../public/' + name, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

for (const [name, wanted] of Object.entries(KEPT)) {
  test(`public/${name} is still the file phase 1 ended with`, () => {
    assert.equal(fingerprint(name), wanted);
  });
}
