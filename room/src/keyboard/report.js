// Each use of the Quest keyboard leaves one line in the bridge's kbtest.log (what happened, never the text itself),
// so nobody has to read it off the panel in the headset.

const LOCAL = ['localhost', '127.0.0.1'];

/** Only a page that a bridge serves reports: over https, or on the computer itself. GitHub Pages has no bridge. */
export function reportAllowed(loc) {
  if (loc.hostname.endsWith('github.io')) return false;
  return loc.protocol === 'https:' || (loc.protocol === 'http:' && LOCAL.includes(loc.hostname));
}

export const reportLine = (line, when = new Date()) => '[room ' + when.toISOString() + '] ' + line + '\n';

/** Returns report(line), which posts the line to the bridge the page came from. */
export function createReporter(loc) {
  return (line) => {
    if (!reportAllowed(loc)) return;
    fetch('kblog', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: reportLine(line) }).catch(() => {});
  };
}
