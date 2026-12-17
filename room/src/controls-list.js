// The one list of what controllers and hands do: the buttons and the help card are both made from it.
// No SDK import here, so this file can be unit-tested with plain Node.

/**
 * What a person can do. `controller` and `hand` say how with a controller and with a hand (`hand` is empty when
 * hands do not do it); `buttons` are the controller buttons that do it, when there are any.
 */
export const CONTROLS = [
  { action: 'talk', buttons: ['a-button', 'x-button'], controller: 'A or X: hold and talk.', hand: 'Thumb and middle finger: pinch and hold to talk.' },
  { action: 'settings', buttons: ['b-button', 'y-button'], controller: 'B or Y: Settings.', hand: 'Bubble at your wrist: tap it for Settings.' },
  { action: 'scroll', controller: 'Right stick: scroll the chat.', hand: '' },
  { action: 'select', controller: 'Trigger: press what you point at.', hand: 'Thumb and index finger: pinch to press what you point at.' },
  { action: 'move', controller: 'Trigger held on a grey bar: move, and turn to tilt.', hand: 'Pinch held on a grey bar: move, and turn to tilt.' },
];

/** The voice commands of the bridge and where their buttons are (the Room page of Settings): the third group of the help card. */
export const VOICE_LINES = Object.freeze([
  'Hands: say "hands off" or "hands on".',
  'Undo: say "undo that". Shelf: say "open the shelf".',
  'For a while: say "you can close windows for the next hour".',
]);

/** The entry of CONTROLS for `action`, or undefined. */
function find(action) {
  return CONTROLS.find((control) => control.action === action);
}

/**
 * @param {string} action
 * @returns {string[]} a new list of the controller buttons of `action`; empty when it has none or is unknown
 */
export function buttonsFor(action) {
  return [...(find(action)?.buttons ?? [])];
}

/**
 * The help card: one group for the controllers and one for the hands, each line taken from CONTROLS in order.
 * @returns {{ title: string, lines: string[] }[]}
 */
export function helpCard() {
  return [
    { title: 'With controllers', lines: CONTROLS.map((control) => control.controller).filter(Boolean) },
    { title: 'With hands', lines: CONTROLS.map((control) => control.hand).filter(Boolean) },
    { title: 'By voice (buttons: Settings, Room)', lines: [...VOICE_LINES] },
  ];
}

/** The four lines of the first words in the headset. Lines 3 and 4 are made from CONTROLS, so they cannot fall behind it. */
export const HOW_TO = [
  'To type: point at the message box below and pull the trigger, or pinch.',
  'To move this panel: point at the grey bar under it and hold the trigger or a pinch. Turn your hand to tilt it. The orb moves the same way.',
  [find('talk').controller, find('settings').controller, find('scroll').controller].join(' '),
  ['With hands.', find('talk').hand, find('settings').hand].join(' '),
];
