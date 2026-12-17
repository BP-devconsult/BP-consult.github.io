// Time-limited grants (A2-14): "you can close windows for the next hour" gives one agent one right until the time is up.
// They are kept in preferences.json through the preferences store, so they survive a restart; a grant that has ended is
// never allowed, whatever the file still holds. The clock is injected. Answers are plain text.

/** The rights of the shared description. */
export const RIGHTS = Object.freeze(['close_windows', 'page_input', 'change_space', 'open_many', 'start_helpers']);
/** The shortest and longest grant, in minutes. */
export const MIN_MINUTES = 1;
export const MAX_MINUTES = 1440;
const MINUTE_MS = 60_000;

export const REASONS = Object.freeze({
  minutes: 'A grant lasts from 1 minute to 24 hours (1,440 minutes). Pick a time in that range.',
  right: 'That is not a right the room knows. Pick one of: close windows, page input, change space, open many windows, start helpers.',
  agent: 'Pick the agent that gets the right.',
});

/**
 * @param {{ prefs: { get(): { grants: object[] }, addGrant: Function, removeGrant: Function }, now?: () => number }} parts
 * @returns {{ addGrant(agentId: string, right: string, minutes: number): Promise<{ ok: boolean, grant?: object, reason?: string }>,
 *   listGrants(): object[], endGrant(grantId: string): Promise<boolean>, isAllowed(agentId: string, right: string, at?: number): boolean }}
 */
export function createGrants({ prefs, now = Date.now }) {
  const live = (grant, at) => Date.parse(grant.until) > at;
  return {
    async addGrant(agentId, right, minutes) {
      if (!RIGHTS.includes(right)) return { ok: false, reason: REASONS.right };
      if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) return { ok: false, reason: REASONS.minutes };
      let grant;
      try {
        grant = await prefs.addGrant({ agentId, right, until: new Date(now() + minutes * MINUTE_MS).toISOString() });
      } catch {
        return { ok: false, reason: REASONS.agent };
      }
      return { ok: true, grant };
    },
    /** The grants that have not ended, for the list in Settings. */
    listGrants() {
      const at = now();
      return prefs.get().grants.filter((grant) => live(grant, at));
    },
    endGrant: (grantId) => prefs.removeGrant(grantId),
    /** Whether the agent holds the right at time `at` (default: now). */
    isAllowed(agentId, right, at = now()) {
      return prefs.get().grants.some((grant) => grant.agentId === agentId && grant.right === right && live(grant, at));
    },
  };
}
