// The six states of an agent's session, moved by what the runtime and the person do, and trouble notices in
// plain words that say what to do next. No import here, so this file can be unit-tested with plain Node.

export const SESSION_STATES = Object.freeze(['idle', 'working', 'blocked', 'done', 'trouble', 'stopped']);
export const STOPPED_LINE = 'Stopped. Send a message to go on.';
export const LINE_LIMIT = 120;

export const NOTICES = Object.freeze({
  signed_out: 'Claude Code is not signed in on the PC. On the PC, run claude auth login in a terminal, then send your message again.',
  offline: 'The PC cannot reach the internet, so the agent cannot answer. Check the connection of the PC, then send your message again.',
  limitNoTime: 'Your Claude plan has reached its usage limit. Wait a while, then send your message again.',
  crashedOnce: 'The agent program stopped by itself and was started again. Send your message again to go on.',
  crashedAgain: 'The agent program stopped by itself again. Send a message when you want it started again, or press Start fresh to begin a new chat.',
  unknown: 'The agent ran into a problem and stopped. Send your message again, or press Start fresh to begin a new chat.',
});

/**
 * The words for a trouble of the runtime.
 * @param {unknown} trouble `{ kind, resetsAt }`
 * @param {{now?: Date, timeZone?: string, restarted?: boolean}} [options] `restarted`: the bridge started the program again
 * @returns {string}
 */
export function troubleNotice(trouble, { now = new Date(), timeZone, restarted = false } = {}) {
  const kind = trouble && typeof trouble === 'object' ? trouble.kind : null;
  if (kind === 'signed_out') return NOTICES.signed_out;
  if (kind === 'offline') return NOTICES.offline;
  if (kind === 'crashed') return restarted ? NOTICES.crashedOnce : NOTICES.crashedAgain;
  if (kind === 'limit') {
    const reset = typeof trouble.resetsAt === 'string' ? new Date(trouble.resetsAt) : null;
    if (!reset || Number.isNaN(reset.getTime())) return NOTICES.limitNoTime;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone });
    const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone })
      .format(reset).replace(/\s/g, ' ');
    const when = day.format(reset) === day.format(now)
      ? `at ${time}`
      : `on ${new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(reset)} at ${time}`;
    return `Your Claude plan has reached its usage limit. It resets ${when}. Send your message again after that.`;
  }
  return NOTICES.unknown;
}

/**
 * The last line of an answer, as a short plain line: no marks, at most LINE_LIMIT characters.
 * @param {unknown} text
 * @returns {string}
 */
export function lineOf(text) {
  if (typeof text !== 'string') return '';
  const lines = text.split(/\r\n?|\n/)
    .map((line) => line.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+)/, '').replace(/[`*#]/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const last = lines.length ? lines[lines.length - 1] : '';
  if (last.length <= LINE_LIMIT) return last;
  const start = last.slice(0, LINE_LIMIT - 3);
  const space = start.lastIndexOf(' ');
  return (space > 0 ? start.slice(0, space) : start) + '...';
}

/**
 * Moves a session by one event. Gives a new record when `state` or `lastLine` changes, else the same object.
 * @param {object} session a Session record
 * @param {{type: string}} event send, request, settled, message, trouble, stop, turnEnd or seen
 * @param {{now: string, watched?: boolean, timeZone?: string, restarted?: boolean}} context `now` is a time text
 * @returns {object}
 */
export function applyEvent(session, event, { now, watched = false, timeZone, restarted = false } = {}) {
  let state = session.state;
  let lastLine = session.lastLine;
  switch (event?.type) {
    case 'send': state = 'working'; break;
    case 'request': state = 'blocked'; break;
    case 'settled':
      if (state === 'blocked' && !(event.waiting > 0)) state = 'working';
      break;
    case 'message': {
      const line = lineOf(event.text);
      if (line) lastLine = line;
      break;
    }
    case 'trouble':
      state = 'trouble';
      lastLine = troubleNotice(event.trouble, { now: new Date(now), timeZone, restarted });
      break;
    case 'stop':
      state = 'stopped';
      lastLine = STOPPED_LINE;
      break;
    case 'turnEnd':
      if (event.stopped) { state = 'stopped'; lastLine = STOPPED_LINE; }
      else if (event.ok) state = watched ? 'idle' : 'done';
      else if (state !== 'trouble') { state = 'trouble'; lastLine = NOTICES.unknown; }
      break;
    case 'seen':
      if (state === 'done') state = 'idle';
      break;
    default:
      break;
  }
  if (state === session.state && lastLine === session.lastLine) return session;
  return { ...session, state, stateSince: state === session.state ? session.stateSince : now, lastLine };
}
