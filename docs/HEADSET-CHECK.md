# Headset check: stage 2C (talking with hands, tilting windows, voices, Settings)

The things only a real Quest 3 can show. It takes about twenty minutes. When a step fails, note its number and what you saw.

## Before you start

- On the computer, in the repo folder: `git pull`. If the computer is a laptop, plug it in.
- Restart the bridge (files in the `bridge` folder changed). A restarted bridge has forgotten all pairings, so the bridge window shows a new pairing code. With a bridge that was not restarted, the room says "Restart the bridge on the PC to finish the update." and lists no voices.
- More voices, if you want them: in the `bridge` folder, `npm run voice-setup -- ryan lessac` fetches the voices Ryan and Lessac (63 MB each). Amy is there already. Then run `npm run voice-check` (it downloads nothing): it also tries every extra voice. A good check ends with "Voice works on this computer". Keep the lines it printed.
- Voice itself is set up once per computer. If it is not set up yet, in the `bridge` folder: `npm install` (it fetches the two speech packages, about 45 MB on Windows and 55 MB on Linux), then `npm run voice-setup` (it fetches the speech models, five files, 224 MB), then `npm run voice-check`. The "Voice" part of [bridge/README.md](../bridge/README.md) has the details.
- On the Quest: open the room's address in Quest Browser as before, reload the page once, and pair with the new code.

## What is new since the last check

- B or Y opens the Settings window. It no longer steps through the spaces: you pick a space in Settings.
- You can talk with your hands: pinch thumb and middle finger and hold. Thumb and index finger still press what you point at.
- A small ball floats at each wrist while you use your hands. It shows what the talk is doing, and a tap on it opens Settings.
- Windows turn and tilt with your hand and stay the way you leave them, also after a reload. "Face me" turns the chat back to you.
- You can pick the orb's voice in Settings.
- The chat glides when you scroll, and comes to rest on a whole row.

## The steps

1. **Enter VR.** Press Enter VR. If the page asks for the microphone first, it says "Allow the microphone, then the room opens." Allow it; if VR does not open by itself after that, press Enter VR once more. The dusk space, the orb and the panel show. Four lines by "Room" say how to type, how to move things and what the buttons and your hands do; the third starts with "A or X: hold and talk." Is the text sharp? Look down at the floor and at the lower edge of the panel: the floor must never flash over the panel.
2. **Type.** Point at "Type a message" under the panel and pull the trigger. The Quest keyboard opens. Type a few words and press the check mark. Your message appears as "You", the bridge answers "I heard: ..." in writing, and the orb says it aloud. Do it twice in a row.
   - If the keyboard opens but your text does not arrive: leave VR, put `?layers=0` at the end of the room's address, reload, Enter VR and try again. Say which of the two ways worked.
   - If both ways fail, open `kbtest3.html` at the room's address and run it through once.
   - If typing failed anywhere, send the file `bridge/kbtest.log` from the computer. It holds counts and timings, never what you typed.
3. **Move and tilt.** Point at the grey bar under the panel, hold the trigger and move your hand: the panel follows. Now turn your wrist while you hold: the panel turns and tilts with your hand, and it stays that way when you let go. Lean it back like a drawing board. Then press "Face me" at the top of the panel: it glides back and turns its face to you. The orb still moves the same way: point at its ball and hold.
   - Leave the panel tilted, leave VR, reload the page and Enter VR again. Is the panel where you left it, at the same angle?
   - Move the panel far off to one side. Press B or Y, then "Bring the chat here": the chat glides in front of you.
   - Drag the panel behind you, leave VR, and Enter VR again while you look ahead. The chat comes back in front of you by itself, and the panel says "Chat moved". Did anything jump, or land closer than 0.6 m (about two feet)?
   - Then type once more, as in step 2.
4. **Talk with a controller.** Hold A or X, wait until the line at the top of the panel says "Listening", say a sentence, and let go. The line says "Thinking", then your words appear as "You", and the orb answers aloud. If the microphone has to start first, the line says "Mic starting" for a moment.
   - Give A or X a short tap: the panel says "Hold to talk" and how to do it, and no message is sent.
   - Hold A or X for two seconds and say nothing: the panel says "Did not catch that".
   - If the panel says "Voice is not ready", it also says why. If voice is not set up on the computer yet, see "Before you start".
   - If the Quest lets you turn its microphone off (in its quick settings), turn it off, hold A or X and say a sentence. The panel should say that the microphone was muted or is off. Note what it says, then turn the microphone back on.
5. **Talk with your hands.** Put the controllers down. Pinch thumb and middle finger together and hold: the line says "Listening". Say a sentence and open your fingers: your words appear as "You", and the orb answers. Try it with the other hand too.
   - Send ten short messages this way. How many were heard right at the first try?
   - A quick pinch, shorter than a blink, does nothing.
   - Now use your hands for other things for a minute: point, press with thumb and index finger, move the panel by its bar, make a fist, let your hands rest. The room must never start to listen by itself. Note it if the line says "Listening" when you did not ask for it.
   - While you talk by hand, put that hand behind your back. After about two seconds the message ends by itself and is sent.
6. **The wrist bubble.** With your hands in view, a small ball floats just above each wrist. It is grey at rest. Pinch to talk with one hand and watch the ball of the other: it is orange and swells with your voice while the room listens, white while your words are on their way, light blue while the answer is coming, and grey again when the orb speaks.
   - Tap a ball with the index finger of your other hand: the Settings window opens. Tap again: it closes. Did it ever open when you did not mean to tap it?
7. **Settings.** Pick up a controller and press B or Y: the Settings window opens in front of you. Press B or Y again: it closes. The "Settings" button at the top of the chat panel does the same.
   - Space: pick each of the five spaces. The one in use is marked.
   - Help: press "Help". The card says what the buttons and your hands do, under "With controllers" and "With hands". "Back" returns.
   - Voice: the window lists the voices that are on the computer. "Play" lets the orb say a sentence in that voice. Press "Use" on the one you like: it then reads "In use", and the next answer is spoken with it. Reload the page: your voice is still the one in use. If only Amy is listed, a line says how to add voices.
   - Is the window easy to read and to hit, with a controller and with a pinch?
8. **Scroll.** When the chat has more lines than fit, push the right stick about half way: the text glides slowly. Push it all the way: it glides faster. Let go: it comes to rest on a whole row, never between two. A short flick moves it by one row.
9. **Smoothness.** Leave VR, put `?fps=1` at the end of the room's address, reload and Enter VR. The panel's title now shows the frame rate and the slowest frame, for example "72 fps, slowest 14 ms". Move the panel, open Settings, talk once and scroll. The first number should stay at 72 or more. Note the lowest number you saw, and anything that stuttered. Afterwards take `?fps=1` out of the address again and reload.
10. **After a pause.** Take the headset off for half a minute, put it on again, and talk. Does it work? If the panel says "Mic problem", note the sentence that follows it. The room asks for the microphone again at your next press, so talking must work all the same.
11. **Passthrough.** Leave VR and press Enter passthrough. The panel and the orb sit in your real room, with no sky and no floor. Talk once by hand here too, and open Settings once.
12. **Leave and come back.** Leave, then Enter VR again. The conversation is still there, the four lines of step 1 are not said a second time, and the panel is where you left it.

## What to send back

- The numbers of the steps that failed, with a sentence each.
- From step 3: whether the panel kept its place and its angle after the reload, and whether anything jumped or came too close.
- From step 4: what the panel said with the microphone turned off.
- From step 5: how many of the ten messages by hand were heard at the first try, and whether the room ever listened when you had not asked.
- From step 6: whether a tap on the ball opened Settings every time, and whether it ever opened by itself.
- From step 7: which voice you chose, and whether the window was easy to read and to hit.
- From step 9: the lowest frame rate you saw, and the lines of `bridge/kbtest.log` that hold `frames:` (they hold numbers only).
- The lines that `npm run voice-check` printed, if it was run.
- If typing failed anywhere, also `bridge/kbtest.log`.

## Switches at the end of the address

Take a switch out of the address again when you are done with it, and reload.

- `?fps=1`: the panel's title shows the frame rate and the slowest frame in place of "Claude room", and the room leaves a line about its frames in `bridge/kbtest.log` every ten seconds and when you leave.
- `?layers=0`: the room asks the browser for a session without the "layers" feature. Meta's SDK always offers that feature, and the first room, where typing was proven, never did. This switch is the way back if the two do not get along.
- `?sharp=0`: the room is drawn as in the first headset check: three.js's own render scale (1) and foveation (1, its maximum). Without it the room draws with no foveation at a render scale of 1.5, for sharper text.
- `?scale=1.3`: another render scale, from 1 to 2, with no foveation. For trying a scale on the headset without a new build; if the room stutters at 1.5, try a lower one.
- `?kb=<address>`: only for a page opened from localhost, which is how the emulator tests run. It takes the keyboard's helper frame from that address instead of GitHub Pages.
