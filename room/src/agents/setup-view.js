// What the Agents page of Settings says: how Claude Code is signed in, the models, the always-allowed rules, and the two
// steps that forget all devices. The words are here, so the window only draws them.
// No import here, so plain Node can test this file.

/** How many rules the Agents page has rows for. */
export const RULE_ROWS = 3;

export const SETUP_WORDS = Object.freeze({
  agents: 'Agents',
  signInTitle: 'Sign-in',
  modelsTitle: 'Models',
  rulesTitle: 'Always allowed',
  refresh: 'Refresh',
  remove: 'Remove',
  forget: 'Forget all devices',
  forgetYes: 'Yes, forget them',
  forgetKeep: 'Keep them',
  forgetStop: 'Stop waiting',
  forgetUnsure: 'The bridge did not answer, so it is not known whether the devices were forgotten. If the bridge window shows a new pairing code, they were.',
  asking: 'Asking the bridge. One moment.',
  offline: 'The bridge is not connected, so this cannot be shown. Pair on the page outside VR, then press Refresh.',
  plan: (label) => (label ? 'Claude Code on your computer is signed in with your Claude plan: ' + label + '.' : 'Claude Code on your computer is signed in with your Claude plan.'),
  key: 'Claude Code on your computer uses an API key. The key stays on your computer.',
  none: 'Claude Code on your computer is not signed in. Sign in to Claude Code on your computer, then press Refresh.',
  unknown: 'The bridge could not tell how Claude Code is signed in. Press Refresh to ask again.',
  models: (names) => 'Agents can use these models: ' + names.join(', ') + '.',
  noModels: 'The bridge named no models. Press Refresh to ask again.',
  rule: (agent, tool, folder) => agent + ' may use ' + tool + ' in ' + folder + ' without asking.',
  someAgent: 'An agent',
  noRules: 'No tool is always allowed. A card offers this when an agent asks for your OK.',
  moreRules: (n) => (n === 1 ? 'There is 1 more. Remove one to see it.' : 'There are ' + n + ' more. Remove one to see the next.'),
  forgetAsk: 'This unpairs this headset and every other device. Each one then needs a new pairing code. Forget them all?',
  forgetDone: 'All devices are forgotten. To pair again, type the new code from the bridge window.',
  forgetRefused: (reason) => reason + ' Nothing was forgotten.',
  tryAgain: (reason) => reason + ' Press Refresh to try again.',
});

/** The last part of a folder path, Windows or POSIX. A bare drive gives itself. */
export function folderName(path) {
  const text = String(path);
  const trimmed = text.replace(/[\\/]+$/, '');
  if (trimmed === '' || /^[A-Za-z]:$/.test(trimmed)) return text;
  const cut = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  return trimmed.slice(cut + 1);
}

/**
 * The two texts of the sign-in and models parts for a state: `{ status: 'asking' | 'offline' }`, `{ status: 'refused', reason }`
 * or `{ status: 'ready', result }`. Only the account label and the model names are ever shown.
 */
export function setupLines(state) {
  if (state.status === 'asking') return { signIn: SETUP_WORDS.asking, models: '' };
  if (state.status === 'offline') return { signIn: SETUP_WORDS.offline, models: '' };
  if (state.status === 'refused') return { signIn: SETUP_WORDS.tryAgain(state.reason), models: '' };
  const result = state.result || {};
  const account = result.account || {};
  let signIn = SETUP_WORDS.unknown;
  if (account.kind === 'plan') signIn = SETUP_WORDS.plan(typeof account.label === 'string' ? account.label : '');
  else if (account.kind === 'key') signIn = SETUP_WORDS.key;
  else if (account.kind === 'none') signIn = SETUP_WORDS.none;
  const names = (Array.isArray(result.models) ? result.models : []).map((model) => model.name);
  return { signIn, models: names.length ? SETUP_WORDS.models(names) : SETUP_WORDS.noModels };
}

/** The rule rows to show (the first RULE_ROWS) and a note: none at all, how many more, or ''. `agentName(id)` gives a name or null. */
export function ruleRows(rules, agentName) {
  const rows = rules.slice(0, RULE_ROWS).map((rule) => ({
    id: rule.id,
    text: SETUP_WORDS.rule(agentName(rule.agentId) ?? SETUP_WORDS.someAgent, rule.tool, folderName(rule.folder)),
  }));
  const left = rules.length - rows.length;
  const note = rules.length === 0 ? SETUP_WORDS.noRules : left > 0 ? SETUP_WORDS.moreRules(left) : '';
  return { rows, note };
}

/**
 * The two steps of forgetting all devices. Nothing waits on a clock: the second step waits for the person, and so does the way out of
 * a bridge that never answers (Stop waiting leads to the state 'unsure', where a late answer still counts).
 */
export function createForget() {
  let reason = '';
  const forget = {
    state: 'idle',
    /** The first press: asks for a second step, or, while the room waits, gives up waiting. Returns false: nothing is to be sent. */
    press() {
      if (forget.state === 'asking') forget.state = 'unsure';
      else if (forget.state !== 'confirm') forget.state = 'confirm';
      return false;
    },
    /** The second step. Returns true at the one moment the devices are to be forgotten. */
    yes() { if (forget.state !== 'confirm') return false; forget.state = 'asking'; return true; },
    keep() { if (forget.state !== 'asking') forget.state = 'idle'; },
    /** The bridge's answer, also one that comes late. */
    answer(ok, why) { if (forget.state !== 'asking' && forget.state !== 'unsure') return; reason = why || ''; forget.state = ok ? 'done' : 'refused'; },
    reset() { if (forget.state !== 'asking') forget.state = 'idle'; },
    view() {
      switch (forget.state) {
        case 'confirm': return { note: SETUP_WORDS.forgetAsk, buttons: [SETUP_WORDS.forgetYes, SETUP_WORDS.forgetKeep] };
        case 'asking': return { note: SETUP_WORDS.asking, buttons: [SETUP_WORDS.forgetStop] };
        case 'unsure': return { note: SETUP_WORDS.forgetUnsure, buttons: [SETUP_WORDS.forget] };
        case 'done': return { note: SETUP_WORDS.forgetDone, buttons: [SETUP_WORDS.forget] };
        case 'refused': return { note: SETUP_WORDS.forgetRefused(reason), buttons: [SETUP_WORDS.forget] };
        default: return { note: '', buttons: [SETUP_WORDS.forget] };
      }
    },
  };
  return forget;
}
