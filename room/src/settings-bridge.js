// The Settings window's link to the bridge: what the Agents page asks (the setup, taking a rule back, forgetting every
// device) and what it gets. It needs nothing from outside, so plain Node can test this file.

/** How long the setup ask waits: SETUP_ASK_MS of link.js, written here because this file imports nothing (a test holds the two equal). */
export const SETUP_WAIT_MS = 30000;

/**
 * @param settings        the Settings window: showSetup(state), showRules(rules, agentName), forgetAnswer(ok, reason)
 * @param ask             link.ask: sends a message with a rid and resolves with { ok, reason?, message? }, never rejects
 * @param send            link.send: sends a message that is no ask, answers false when it was not sent
 * @param notice          panel.notice(title, body)
 * @param agentName       (agentId) => the agent's name or null
 * @param offlineReason   the text of an ask that ended because the bridge was not connected
 * @param unsureReasons   texts of an ask that left the room and got no answer back (a lost link, no answer in time)
 * @returns { actions, prefs(preferences), preferences }
 */
export function createSettingsBridge({ settings, ask, send, notice, agentName, offlineReason, unsureReasons }) {
  let held = null; // the last preferences the bridge sent

  const actions = {
    /** Shows the rules held so far, then asks the bridge for its folders, account and models. */
    async setup() {
      settings.showRules(held && Array.isArray(held.rules) ? held.rules : [], agentName);
      const answer = await ask({ type: 'setup_get' }, { timeoutMs: SETUP_WAIT_MS });
      if (answer.ok) settings.showSetup({ status: 'ready', result: answer.message.result });
      else if (answer.reason === offlineReason) settings.showSetup({ status: 'offline' });
      else settings.showSetup({ status: 'refused', reason: answer.reason });
    },
    /** Asks the bridge to forget every device, once. A lost link or a late bridge says nothing: the room cannot know the outcome. */
    async forgetDevices() {
      const answer = await ask({ type: 'devices_forget' });
      if (answer.ok) settings.forgetAnswer(true);
      else if (!unsureReasons.includes(answer.reason)) settings.forgetAnswer(false, answer.reason);
    },
    /** Takes a rule back by sending the rules that stay. The rows change only when the bridge's `prefs` comes back. */
    removeRule(ruleId) {
      if (!held || !Array.isArray(held.rules) || !held.rules.some((rule) => rule.id === ruleId)) return;
      const sent = send({ type: 'prefs', preferences: { ...held, rules: held.rules.filter((rule) => rule.id !== ruleId) } });
      if (!sent) notice('Rule not removed', 'The bridge is not connected, so the rule stays. Pair on the page outside VR, then press Remove again.');
    },
  };

  return {
    actions,
    /** Keeps what the bridge sent and shows its rules. Anything that is not a plain object is ignored. */
    prefs(preferences) {
      if (preferences === null || typeof preferences !== 'object' || Array.isArray(preferences)) return;
      held = preferences;
      settings.showRules(Array.isArray(preferences.rules) ? preferences.rules : [], agentName);
    },
    get preferences() { return held; },
  };
}
