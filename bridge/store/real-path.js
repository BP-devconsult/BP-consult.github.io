// The real place of a path, and whether one real place lies inside another. The path module and the realpath call are
// arguments, so that tests can run Windows paths on any system.
import fs from 'node:fs';
import nodePath from 'node:path';

/**
 * The real path of `p` (links resolved). A folder that does not exist yet is answered as the real path of its nearest
 * existing folder plus the parts that do not exist. A part that is there but whose real place is not (a link that points
 * nowhere) cannot be resolved: the answer is null, never the link's own place.
 * @param {string} p
 * @param {{ path?: typeof nodePath, realpath?: (p: string) => string, lstat?: (p: string) => unknown }} [opts]
 * @returns {string | null} null for a path that is not absolute or cannot be reached
 */
export function realPathOf(p, opts = {}) {
  const path = opts.path ?? nodePath;
  const realpath = opts.realpath ?? fs.realpathSync.native;
  const lstat = opts.lstat ?? fs.lstatSync;
  if (typeof p !== 'string' || p === '' || !path.isAbsolute(p)) return null;
  const missing = [];
  let current = p;
  for (;;) {
    try {
      return path.join(realpath(current), ...missing);
    } catch (e) {
      if (e?.code !== 'ENOENT') return null;
      try {
        lstat(current);
        return null; // the entry is there but its target is not: a link that points nowhere
      } catch (e2) {
        if (e2?.code !== 'ENOENT') return null;
      }
      const parent = path.dirname(current);
      if (parent === current) return null;
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

/**
 * True when `child` is `parent` or lies anywhere below it. Both must already be real paths.
 * @param {string} child
 * @param {string} parent
 * @param {typeof nodePath} [path]
 * @returns {boolean}
 */
export function isInside(child, parent, path = nodePath) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}
