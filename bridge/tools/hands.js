// Hands off and hands on (A2-16): "hands off" stops every agent from changing the room until "hands on". The switch is kept in
// the preferences (handsOff), so it survives a restart. The guard reads it for every room tool; `show` reads `isOff` and then
// only adds to the shelf. Agents can still talk. Only the person's message `hands` turns it on or off: no agent tool does.

/** The one sentence a tool answers while hands off is on. */
export const HANDS_OFF = 'Hands off is on. Wait for hands on.';

/**
 * @param {{ prefs: { get(): { handsOff: boolean }, setHandsOff(on: boolean): Promise<boolean> } }} parts
 * @returns {{ isOff(): boolean, set(off: boolean): Promise<boolean> }} isOff is true while hands off is on
 */
export function createHands({ prefs }) {
  return {
    isOff: () => prefs.get().handsOff === true,
    set: (off) => prefs.setHandsOff(off === true),
  };
}
