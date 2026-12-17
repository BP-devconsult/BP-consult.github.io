import fs from 'node:fs';

/** A folder link for a test. Windows only lets a normal user make a "junction", not a symbolic link (that gives EPERM). */
export function linkDir(target, at) {
  fs.symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');
}
