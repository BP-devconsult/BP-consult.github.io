# Headset check: the room with voice (phase 2B)

The things only a real Quest 3 can show. It takes about twenty minutes. When a step fails, note its number and what you saw.

## Re-check after fix round 2B.1 (about ten minutes)

The first check passed on 2026-12-09 with five things to fix. These five parts try only what changed. Before you start: in the repo folder on the computer, `git pull`, then restart the bridge (files in the `bridge` folder changed), and pair again with the new code. If the computer is a laptop, plug it in.

- **The microphone question.** It only comes while the room's address has no answer for the microphone yet. To see it, reset the room's permissions in Quest Browser first: tap the icon left of the address and reset this site's permissions. If you cannot find that, go on with the next part. Then press Enter VR. The page asks for the microphone before VR opens and says "Allow the microphone, then the room opens." Allow it. If VR does not open by itself, the page says "The microphone is set. Press Enter VR again." Press it once more. In VR, type one message first: point at the message box, pull the trigger, type a few words and press the check mark. Typing right after the question was never tried. If nothing arrives, the panel says how to get typing back: do that and type again. Then hold A or X and talk: no question comes up.
- **Sharp text.** In VR, read the panel. Is it sharper than at the first check? Then leave VR, put `?sharp=0` at the end of the address, reload and enter VR: that is the old look. Which one is sharper, and does the room stutter in either? If the sharp one stutters, try `?scale=1.3` in place of `?sharp=0`.
- **Typing twice.** Type a message and press the check mark. Do it twice in a row.
- **Typing after the headset's own passthrough.** Switch to the headset's own passthrough and back into VR, as when you found the bug, then type. If your text arrives, good. If it does not, the panel should say "If you typed and nothing arrived" and tell you to leave VR and enter again. Do that, then type once more.
- **Answers, timed.** Hold A or X, say one short sentence, let go, and count the seconds until the orb starts to answer. Then talk for about 40 seconds and count again. At the first check it was under 5 seconds and 25 to 30 seconds, with the computer on battery.

Send back: which parts worked; from "The microphone question", whether VR opened by itself and whether your first message arrived; from "Sharp text", which look is sharper and whether either stutters; from "Answers, timed", the two times and whether the computer was plugged in. The room logs every keyboard use in `bridge/kbtest.log`, which tells what the passthrough did to typing, and how sharp each session really drew.

## Before you start

- On the computer, in the repo folder: `git pull`.
- Set voice up, once per computer. Two of the three commands download something. In the `bridge` folder: `npm install` (it fetches the two speech packages, about 45 MB on Windows and 55 MB on Linux), then `npm run voice-setup` (it fetches the speech models, five files, 224 MB), then `npm run voice-check` (it downloads nothing; it speaks and hears a long text, so give it a minute or two). A good check ends with "Voice works on this computer". Keep the lines it printed. The "Voice" part of [bridge/README.md](../bridge/README.md) has the details.
- Restart the bridge (its `server.js` changed). A restarted bridge has forgotten all pairings, so the bridge window shows a new pairing code.
- On the Quest: open the room's address in Quest Browser as before, reload the page once, and pair with the new code.

## What changed since the first room

- You no longer walk with the thumbstick. The room stays where it is (see "Comfort" in DESIGN.md); the right stick scrolls the conversation.
- You grab by pointing and holding the trigger, or by pointing and pinching. The grip button no longer grabs.
- A or X is the talk button now: hold it while you talk.
- The first room is still there: put `phase1/` at the end of the room's address.

## The steps

1. **Enter VR.** Press Enter VR. The dusk space, the orb and the panel show. Three lines by "Room" say how to type, how to move things and what the buttons do; the third starts with "A or X: hold and talk." Is the text sharp? Look down at the floor and at the lower edge of the panel: the floor must never flash over the panel.
2. **Type.** Point at "Type a message" under the panel and pull the trigger. The Quest keyboard opens. Type a few words and press the check mark. Your message appears as "You", the bridge answers "I heard: ..." in writing, and the orb says it aloud. Do it twice in a row.
   - If the keyboard opens but your text does not arrive: leave VR, put `?layers=0` at the end of the room's address, reload, Enter VR and try again. Say which of the two ways worked.
   - If both ways fail, open `kbtest3.html` at the room's address and run it through once.
   - If typing failed anywhere, send the file `bridge/kbtest.log` from the computer. It holds counts and timings, never what you typed.
3. **Move things.** Point at the grey bar under the panel, hold the trigger and move your hand: the panel follows and keeps facing you. Do the same with the orb, pointing at its ball. Then type once more, as in step 2.
4. **Talk.** Hold A or X, wait until the line at the top of the panel says "Listening", say a sentence, and let go. While you hold, the orb swells with your voice. After you let go the line says "Thinking". Then your words appear as "You", and the orb answers aloud with "I heard: ..." and your words.
   - The first time, the browser asks for the microphone. Does that question show inside VR? If the panel says "Mic waiting" after six seconds, leave VR, hold the "Hold to talk" button on the page once, allow the microphone, and go back in.
   - The microphone needs a moment to start: the first time, and again when you have not talked for two minutes. Until it is there the line says "Mic starting" and the orb turns faster. How long does that take, roughly? If you let go before the microphone was there, the panel says "Mic ready" and asks you to say it again.
   - Now talk at the same moment you press, without waiting for "Listening". Did your first word come through?
   - Does the voice come from the orb? Move the orb to your other side, as in step 3, and talk again. The voice should come from there now.
   - Does the orb's voice sound as it did in step 2, when the microphone was not on yet? Note it if the voice is quieter or thinner now, like a phone call.
   - Do you like the orb's voice? There are others to choose from.
   - Talk again, and press A or X while the orb speaks: it stops at once and listens to you.
   - Give A or X a short tap: the panel tells you to hold the button, and no message is sent.
   - Hold A or X for two seconds and say nothing: the panel says "Did not catch that". If words appear as "You" all the same, note them.
   - Talk for about 40 seconds in one go, for example by reading something aloud. Do your words arrive, to the end?
   - How long is it from letting go to the first sound of the answer? Count the seconds, roughly.
   - Were your words understood? Note what came out wrong.
   - If the panel says "Voice is not set up", the bridge has no voice yet: see "Before you start".
5. **Buttons.** B or Y switches to the next space; there are five. Push the right stick up or down: the conversation moves one row at once, and keeps scrolling while you hold the stick, faster the further you push it.
6. **Hands.** Put the controllers down. Point with a hand at the message box and pinch: the keyboard opens. Pinch and hold on the grey bar or on the orb: it moves with your hand. Talking needs a controller for now.
7. **After a pause.** After two minutes without talking the room closes the microphone. Steps 5 and 6 took a while; if it has been less than two minutes since you last talked, wait until it has. Then pick up a controller, press A or X and talk at the same moment. The line says "Mic starting" first. Did your first word come through this time?
   - Take the headset off for half a minute, put it on again, and talk. Does it work? If the panel shows "Mic problem: The microphone stopped by itself", note it: the room asks for the microphone again at your next press, so talking must work all the same. If the panel says "Did not catch that" although you spoke, note that too.
8. **Passthrough.** Leave VR and press Enter passthrough. The panel and the orb sit in your real room, with no sky and no floor. Talk once here too.
9. **Leave and come back.** Leave, then Enter VR again. The conversation is still there, and the three lines of step 1 are not said a second time.

## What to send back

- The numbers of the steps that failed, with a sentence each.
- From step 4: whether the microphone question showed inside VR, how long "Mic starting" showed, whether your first word came through when you talked at once, whether the voice came from the orb, whether it sounded different from step 2, whether the 40 seconds arrived to the end, and the seconds from letting go to the first sound.
- From step 7: whether your first word came through after the pause, and what the panel said after the headset was off.
- The lines that `npm run voice-check` printed.
- If typing failed anywhere, also `bridge/kbtest.log`.

## Switches at the end of the address

- `?layers=0`: the room asks the browser for a session without the "layers" feature. Meta's SDK always offers that feature, and the first room, where typing was proven, never did. This switch is the way back if the two do not get along.
- `?sharp=0`: the room is drawn as in the first headset check: three.js's own render scale (1) and foveation (1, its maximum). Without it the room draws with no foveation at a render scale of 1.5, for sharper text.
- `?scale=1.3`: another render scale, from 1 to 2, with no foveation. For trying a scale on the headset without a new build; if the room stutters at 1.5, try a lower one.
- `?kb=<address>`: only for a page opened from localhost, which is how the emulator tests run. It takes the keyboard's helper frame from that address instead of GitHub Pages.
