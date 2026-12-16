// Permission levels and the "always allow in this folder" rules. The preferences store and the folder rule are handed in;
// the rules themselves live only in the preferences, whatever agent program runs. Imports only ./runtime.js.
import { PERMISSIONS } from './runtime.js';

/** The reasons for a level that cannot be set, as a person reads them. */
export const LEVEL_REASONS = Object.freeze({
  unknown: 'That permission level is not known. Pick Ask, Edits OK or No prompts.',
  headsetOnly: 'Only the headset can switch on No prompts. Put on the headset and switch it on there.',
});

/**
 * What stops a level from being set.
 * @param {unknown} level
 * @param {unknown} deviceKind the kind of the connection that asks
 * @returns {string | null} a sentence, or null when the level may be set
 */
export function levelProblem(level, deviceKind) {
  if (!PERMISSIONS.includes(level)) return LEVEL_REASONS.unknown;
  if (level === 'none' && deviceKind !== 'headset') return LEVEL_REASONS.headsetOnly;
  return null;
}

/**
 * The rules of "always allow in this folder".
 * @param {{ preferences: { rules(): object[], addRule(rule: object): Promise<object> }, folderRule: { check(p: unknown): { ok: boolean, path?: string } } }} where
 * @returns {{ covers(a: object): boolean, remember(a: object): Promise<object | null>, forAgent(agentId: string): object[] }}
 */
export function createPermissions({ preferences, folderRule }) {
  const placeOf = (folder) => {
    const found = folderRule.check(folder);
    return found.ok ? found.path : null;
  };
  const sameRule = (rule, agentId, tool, place) => rule.agentId === agentId && rule.tool === tool && placeOf(rule.folder) === place;

  return {
    covers({ agentId, cwd, request } = {}) {
      try {
        if (request === null || typeof request !== 'object') return false;
        if (request.kind !== 'approval' || request.risky !== false || typeof request.tool !== 'string') return false;
        const place = placeOf(cwd);
        if (place === null) return false;
        return preferences.rules().some((rule) => sameRule(rule, agentId, request.tool, place));
      } catch {
        return false;
      }
    },
    async remember({ agentId, cwd, request } = {}) {
      if (request === null || typeof request !== 'object' || request.kind !== 'approval') return null;
      const place = placeOf(cwd);
      if (place === null) return null;
      const held = preferences.rules().find((rule) => sameRule(rule, agentId, request.tool, place));
      if (held) return { ...held };
      return preferences.addRule({ agentId, tool: request.tool, folder: place });
    },
    forAgent(agentId) {
      return preferences.rules().filter((rule) => rule.agentId === agentId).map((rule) => ({ ...rule }));
    },
  };
}
