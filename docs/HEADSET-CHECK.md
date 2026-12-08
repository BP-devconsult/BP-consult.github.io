# Headset check: the room (phase 2A)

The things only a real Quest 3 can show. It takes about ten minutes. When a step fails, note its number and what you saw.

## Before you start

- On the computer, in the repo folder: `git pull`, then restart the bridge (its `server.js` changed). A restarted bridge has forgotten all pairings, so the bridge window shows a new pairing code.
- On the Quest: open the room's address in Quest Browser as before, reload the page once, and pair with the new code.

## What changed since the first room

- You no longer walk with the thumbstick. The room stays where it is (see "Comfort" in DESIGN.md); the right stick scrolls the conversation.
- You grab by pointing and holding the trigger, or by pointing and pinching. The grip button no longer grabs.
- The first room is still there: put `phase1/` at the end of the room's address.

## The steps

1. **Enter VR.** Press Enter VR. The dusk space, the orb and the panel show. Three lines by "Room" say how to type, how to move things and what the buttons do. Is the text sharp? Look down at the floor and at the lower edge of the panel: the floor must never flash over the panel.
2. **Type.** Point at "Type a message" under the panel and pull the trigger. The Quest keyboard opens. Type a few words and press the check mark. Your message appears as "You" and the bridge answers "I heard: ...". Do it twice in a row.
   - If the keyboard opens but your text does not arrive: leave VR, put `?layers=0` at the end of the room's address, reload, Enter VR and try again. Say which of the two ways worked.
   - If both ways fail, open `kbtest3.html` at the room's address and run it through once.
   - If typing failed anywhere, send the file `bridge/kbtest.log` from the computer. It holds counts and timings, never what you typed.
3. **Move things.** Point at the grey bar under the panel, hold the trigger and move your hand: the panel follows and keeps facing you. Do the same with the orb, pointing at its ball. Then type once more, as in step 2.
4. **Buttons.** B or Y switches to the next space; there are five. A or X starts the mic test. The browser may ask for the microphone: does that question show inside VR? If the panel says "Mic waiting" after six seconds, leave VR, press Test mic on the page once, allow the microphone and go back in. Talk: the orb pulses. A or X again stops it. Push the right stick up or down: the conversation scrolls one row per push.
5. **Hands.** Put the controllers down. Point with a hand at the message box and pinch: the keyboard opens. Pinch and hold on the grey bar or on the orb: it moves with your hand.
6. **Passthrough.** Leave VR and press Enter passthrough. The panel and the orb sit in your real room, with no sky and no floor.
7. **Leave and come back.** Leave, then Enter VR again. The conversation is still there, and the three lines of step 1 are not said a second time.

## What to send back

The numbers of the steps that failed, with a sentence each. If typing failed anywhere, also `bridge/kbtest.log`.

## Switches at the end of the address

- `?layers=0`: the room asks the browser for a session without the "layers" feature. Meta's SDK always offers that feature, and the first room, where typing was proven, never did. This switch is the way back if the two do not get along.
- `?kb=<address>`: only for a page opened from localhost, which is how the emulator tests run. It takes the keyboard's helper frame from that address instead of GitHub Pages.
