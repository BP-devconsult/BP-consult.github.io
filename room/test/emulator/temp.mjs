// The temporary folders of the emulator tests: made under the system's temp folder, remembered, and removed at the end.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const made = [];

/** Makes a folder under the system's temp folder, its name starting with `prefix`, and remembers it. */
export function tempFolder(prefix) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(folder);
  return folder;
}

/** Removes every folder tempFolder made, with all that is in it, forgets them, and answers how many it removed. */
export function removeTempFolders() {
  const count = made.length;
  for (const folder of made.splice(0)) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  return count;
}
