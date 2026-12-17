// The room controls page of Settings: what its buttons do and what it shows from the preferences the bridge sent. It sends the person's own
// messages (hands, undo, grant, grant_end, prefs) and changes nothing by itself: the rows change when the bridge's `prefs` comes back.
import {
  SETTINGS_WORDS, askWhereMessage, askWhereView, defaultsLine, grantEndMessage, grantMessage, grantRows, grantView, handsMessage, handsView,
  nextRight, saveSpotMessage, shelfView, spotView, undoView,
} from './settings-view.js';

const NOT_SENT = 'The bridge is not connected, so nothing was changed. Pair on the page outside VR, then try again.';

/**
 * @param {{ settings: { showControls(view: object): void }, send: (message: object) => boolean, notice: (title: string, body: string) => void,
 *   agentName: (agentId: string) => string | null, focusedItem: () => { kind: string, pos: number[], rot: number[], size: number[] } | null,
 *   grantAgent: () => { id: string, name: string } | null, openShelf: () => string | null }} parts
 * @returns {{ actions: object, prefs(preferences: object): void }}
 */
export function createSettingsControls({ settings, send, notice, agentName, focusedItem, grantAgent, openShelf }) {
  let held = null; // the last preferences the bridge sent
  let right = 'close_windows'; // the right the give buttons give

  function draw() {
    const agent = grantAgent();
    settings.showControls({
      hands: handsView(held), undo: undoView(), shelf: shelfView(),
      grants: grantRows(held?.grants, agentName), give: grantView(agent, right),
      where: askWhereView(held), spot: spotView(focusedItem()), defaults: defaultsLine(held),
    });
  }
  const sent = (message, title) => {
    if (send(message) !== true) notice(title, NOT_SENT);
  };

  const actions = {
    /** The page was opened, or something it shows (the focused window, the agent) may have changed. */
    controls: draw,
    hands: () => sent(handsMessage(held), 'Hands not changed'),
    undo: () => sent({ type: 'undo' }, 'Nothing was undone'),
    openShelf() {
      if (openShelf() === null) notice('The shelf did not open', 'Close a window, or wait until the room is connected, then try again.');
    },
    giveGrant(minutes) {
      const agent = grantAgent();
      if (!agent) return notice('No grant was given', SETTINGS_WORDS.noAgent);
      return sent(grantMessage(agent.id, right, minutes), 'No grant was given');
    },
    endGrant(grantId) {
      if (typeof grantId === 'string' && grantId) sent(grantEndMessage(grantId), 'The grant was not ended');
    },
    nextRight() { right = nextRight(right); draw(); },
    toggleWhere: () => sent(askWhereMessage(!askWhereView(held).on), 'Spot setting not changed'),
    saveSpot() {
      const message = saveSpotMessage(focusedItem());
      if (message === null) return notice('No spot was saved', SETTINGS_WORDS.noWindow);
      return sent(message, 'No spot was saved');
    },
  };

  return {
    actions,
    /** Keeps what the bridge sent and draws the page. Anything that is not a plain object is ignored. */
    prefs(preferences) {
      if (preferences === null || typeof preferences !== 'object' || Array.isArray(preferences)) return;
      held = preferences;
      draw();
    },
  };
}
