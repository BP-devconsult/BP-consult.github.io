// Whether the bridge on the PC knows the item viewer. A bridge from before 3A.2 does not name the 'viewer' feature in
// `ready`: it would drop every item message, so the person is told once to restart it (X-5).
import { RESTART_BRIDGE } from '../voice/voice-choice.js';

/** What the person reads: the same sentence the voice check uses for an older bridge. */
export const VIEWER_RESTART = RESTART_BRIDGE;

/**
 * @returns {{ supported: boolean | null, ready(features: unknown): boolean }}
 *   supported: null until a bridge answered; ready: true the first time a bridge without 'viewer' answers
 */
export function createViewerCheck() {
  let supported = null;
  let said = false;
  return {
    get supported() { return supported; },
    ready(features) {
      supported = Array.isArray(features) && features.includes('viewer');
      if (supported || said) return false;
      said = true;
      return true;
    },
  };
}
