// `npm run shortcut`: puts "Claude room bridge" on the Windows desktop. Double-clicking it starts the bridge minimized.
// Nothing goes into the start-up folder: after a restart the bridge stays off until the shortcut is used (A1-19).
// It never prints a path (the user folder is private, rule X-1).
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** The name of the shortcut on the desktop. */
export const SHORTCUT_NAME = 'Claude room bridge';

/** What the program says. */
export const SAY = Object.freeze({
  done: `The shortcut "${SHORTCUT_NAME}" is on your desktop. Double-click it to start the bridge. It starts minimized.`,
  failed: 'The shortcut could not be made. Start the bridge with npm start in the bridge folder instead.',
  notWindows: 'The desktop shortcut can be made on Windows only. Start the bridge with npm start in the bridge folder instead.',
});

const quoted = (text) => `'${String(text).replaceAll("'", "''")}'`;

/**
 * The PowerShell text that makes the shortcut on the desktop (also a desktop that was moved into OneDrive).
 * @param {{ nodePath: string, bridgeDir: string }} where
 * @returns {string}
 */
export function shortcutScript({ nodePath, bridgeDir }) {
  return [
    "$desktop = [Environment]::GetFolderPath('Desktop')",
    '$shell = New-Object -ComObject WScript.Shell',
    `$link = $shell.CreateShortcut((Join-Path $desktop '${SHORTCUT_NAME}.lnk'))`,
    `$link.TargetPath = ${quoted(nodePath)}`,
    `$link.Arguments = ${quoted('"server.js"')}`,
    `$link.WorkingDirectory = ${quoted(bridgeDir)}`,
    '$link.WindowStyle = 7',
    "$link.Description = 'Starts the Claude room bridge.'",
    '$link.Save()',
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.platform !== 'win32') {
    console.log(SAY.notWindows);
    process.exit(1);
  }
  const script = shortcutScript({ nodePath: process.execPath, bridgeDir: path.dirname(fileURLToPath(import.meta.url)) });
  const ran = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'ignore' });
  if (ran.status === 0) {
    console.log(SAY.done);
    process.exit(0);
  }
  console.log(SAY.failed);
  process.exit(1);
}
