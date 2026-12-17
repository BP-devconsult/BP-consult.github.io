# Headset check: stage 3A.1 (real agents, saved rooms, windows)

The things only a real Quest 3 and your PC can show. It takes about fifty minutes, in the order of a normal evening. When a step fails, note its number and what you saw, and go on with the next step if you can.

## Before you start

- On the computer, in the repo folder: `git pull`. If the computer is a laptop, plug it in.
- The agents need the Agent SDK on the PC, once. In the folder `bridge/agents/sdk`: `npm install --omit=optional --ignore-scripts`. It fetches the Agent SDK and its three helper packages, about 38 MB, which you agreed to on 2026-12-16. It leaves out the 315 MB Windows program, because the room uses the Claude Code that is already on your PC.
- Claude Code on the PC must be signed in with your Claude plan. If you are not sure, open a terminal and run `claude auth login` once. The room never sees your password or your key.
- Name the folders the agents may work in: in `bridge/config.json`, the list `folders`, for example `C:\Users\you\projects\notes` (see the "Agents" part of [bridge/README.md](../bridge/README.md)). Name at least two folders for this check. With an empty list no agent can be started.
- Voice is set up as before. If it is not set up on this computer yet, in the `bridge` folder: `npm install` (it fetches the two speech packages, about 45 MB on Windows and 55 MB on Linux), then `npm run voice-setup` (it fetches the speech models, five files, 224 MB), then `npm run voice-check`. A good check ends with "Voice works on this computer".
- Make the desktop shortcut once: in the `bridge` folder, `npm run shortcut`. From now on you start the bridge by a double-click on it.
- On the Quest: open the room's address in Quest Browser as before and reload the page once.

## What is new since the last check

- The chat answers with a real Claude Code agent that works in a folder you picked. It asks you before it does something, and it stops when you say "stop".
- Each agent has its own chat window, with a small orb at the left end of its title bar. The big orb shows how the agent you are with is doing: working, needs you, done, trouble or stopped.
- You can open another folder of your list to an agent from its chat window.
- Rooms save themselves on the PC. The headset always opens the home room first, and a room comes back as you left it, with every window and every chat.
- Every window has a title bar: move it, tilt it, make it bigger or smaller by its corner, and minimize it to the dock.
- A pairing now lasts 30 days, also when the bridge is restarted.

## The steps

1. **Start the bridge.** Close a bridge that still runs. Double-click the shortcut on the desktop. The bridge starts minimized and nothing asks for admin rights. Its window and its log show the pairing code.
2. **Pair and see the home room.** Enter VR and pair with the code. The home room opens. The first time it is empty, except for the orb and the chat panel. Is the text sharp? Point at "Type a message" on the chat panel, pull the trigger and type "hello". No agent is there yet, so the panel answers "I heard: hello. No agent chat is picked, so no agent got it. Pick an agent chat window, then say it again there."
3. **Start an agent.** Press B or Y to open Settings and press "New agent". Point at "Pull the trigger here to type a name." and pull the trigger: the Quest keyboard opens. Type a name, for example Ada, and press the check mark. Only the folders of your config are listed: pick one, keep the model, and press "Start". The agent starts, and its chat window stands in front of you.
4. **Type to the agent.** Point at "Pull the trigger here to type." on the chat window and pull the trigger: the Quest keyboard opens. Type "what files are in this folder?" and press the check mark. The answer is written into the window as it comes and lists the real files of that folder. The big orb and the small orb on the window's title bar show "working" while the agent works.
   - If the keyboard opens but your text does not arrive: leave VR, put `?layers=0` at the end of the room's address, reload, Enter VR and try again. If both ways fail, open `kbtest3.html` at the room's address and run it once, and send the file `bridge/kbtest.log`.
5. **Talk and listen.** Point at the chat window and pull the trigger once, so you are with this agent. Hold A or X, ask "what is this folder for, in three sentences?", and let go. The answer is spoken sentence by sentence. Names of folders and files are read out, a long path only by its last part. Code blocks and tables are not. Ask for something long: the voice reads all of it, however long it is. Press A or X while it speaks: it is silent at once, and the rest of that message is not read out.
   - Give A or X a short tap: nothing is sent. Hold it for two seconds and say nothing: no words appear.
6. **A card that waits.** Ask "make a file named hello.txt that says hi". A card stands on the chat window: "Ada asks for your OK.", with "Allow", "Deny" and "Always allow in this folder". Allow is the bright button. The orb shows "needs you" and a soft chime sounds. Now wait one whole minute and do nothing: the card must still wait. Then press "Allow". The agent goes on and says it made the file.
7. **A risky card, answered by voice.** Ask "delete hello.txt". The card says "Take a careful look: this can delete things or run a command on your computer." and Deny is the bright button. Say "deny". The agent says it did not do it. If the room did not hear "deny" exactly, your words go to Ada as a message and the card still waits: say "deny" again.
8. **Always allow.** Ask for a second small file in the same folder. On its card press "Always allow in this folder". Ask for a third file: no card comes this time.
9. **A question.** Ask "ask me which color to use, with three choices". The card shows the three choices. Point at the second one and pull the trigger. Ask again and press "Answer in your own words", then type an answer.
10. **Stop.** Ask "count slowly to two hundred". While it counts, say "stop". Within two seconds the chat says "Stopped. Send a message to go on." Ask it to count again, and this time press "Stop" on the chat window. Then send a message and say "stop" at once, before any answer has come: it stops as well.
11. **Model and permission level.** Say "use Sonnet": the model button reads "Model: Sonnet". Ask "which model are you?". Press "Ask first": it turns to "Edits OK". Press it again: a note asks "No prompts?" and the button says "Press again". Point at the text of the chat and pull the trigger: the button reads "Edits OK" again and nothing changed. Then press it, read the note, and press it again to reach "No prompts" (a second press that follows at once does nothing): the orb wears the red label "No prompts". Press it once more to go back to "Ask first".
12. **Another folder.** On Ada's chat window press "Folders". Settings opens on the page "Folders for Ada", which lists the folders of your config by name; Ada's own is marked "its own folder". Press another one: the note says that the folder is open to Ada now, and "It works there from your next message." Ask Ada for a small file in that folder: a risky card comes, also after step 8, because "Always allow" covers only Ada's own folder. Deny it. Ask Ada to count slowly to fifty, and while she counts press "Folders" and a third folder if you have one: the page says "The agent is busy right now. Wait until it is done, or stop it, then open the folder again."
13. **Windows.** Hold the title bar of the chat window: it follows your hand, and it turns and tilts with your wrist. Pull the corner grip to make it bigger and smaller: it keeps its shape. The buttons on the title bar are pictures with no words. Press the button with one light line low in its square: the window goes to the dock under your view; press its tile and it comes back. Press the button with two rings, one inside the other: the window turns back to you. The small orb at the left end of the title bar shows how Ada is doing, as the big orb does.
14. **Rooms.** Say "new room": the room list opens. Close it and press "Rooms" on the chat panel: it opens by hand as well. Press "New room from here". The room asks for a name. Before you give it, type a word into Ada's chat window: it goes to Ada, not into the name. Wait until Ada has answered that word, then point at "Type a message" on the chat panel, type Launch and press the check mark. Wait for the agent's summary. If the room says that the agent is busy, wait until Ada is done and press "Try again". When the summary is there, the button beside "Take this summary into the new room." reads "Yes" (a press turns it to "No"): keep it at "Yes" and press "Create room". Before you open Launch, ask Ada for something long. Press "Open" on Launch: within five seconds you are there, and the panel says You are in the room "Launch" now. After a minute say "go home": Ada has finished her answer while you were away, and the small orb on her chat window shows that she is done: a green ring with a check mark in its middle. Say "go home" again: the panel says "You are in the home room already." Say "open Launch room": you are in Launch again. Say "go home".
   - In the room list try "Rename", "Duplicate" and "Archive" on Launch. Press "Delete": it asks "Delete this room?" first. Press "Keep".
15. **Start fresh.** Say "start fresh". Ada gets a new, empty chat. Point at the chat window and push the right stick up, or press the up arrow at the right edge of the chat: the old chat is still there above it. Then tell Ada: "remember the word lemon".
16. **Restart the bridge.** Close the bridge's window on the PC, wait ten seconds, and double-click the shortcut again. The room connects again by itself, with no new code. Every window is where you left it, every chat is there, and the agent goes on: ask "which word did I ask you to remember?" and it says lemon.
17. **Without internet.** You can skip this step. It works only if you can cut the internet without cutting your home network, for example by pulling the cable that runs from your router to the wall. Do not turn off the Wi-Fi of the PC and do not pull its cable: the headset reaches the PC through them. With the internet cut, send Ada a message. Within about a minute the chat says "The PC cannot reach the internet, so the agent cannot answer. Check the connection of the PC, then send your message again." Put the cable back, wait until the internet works again and send the message again: Ada answers.
18. **Settings.** Press B or Y. Press "Agents". The window says how Claude Code is signed in (your Claude plan, never a secret) and lists the models Opus 5.5, Fable 5.2, Sonnet 5.5 and Haiku 5.5. The rule of step 8 is listed: remove it, then ask for another file and see that a card comes again.
19. **Smoothness.** Leave VR, put `?fps=1` at the end of the room's address, reload and Enter VR. With the chat windows open, move around for a minute and watch the frame rate in the panel's title: it should stay at 72 or more. Take `?fps=1` out again and reload.
20. **After a pause.** Take the headset off for half a minute, put it on again, reload the page and Enter VR. The home room opens first, as you left it.
21. **Forget all devices.** In Settings press "Agents", then "Forget all devices", then "Yes, forget them". The room asks for a new code. Pair once more with the code of the bridge's window. If the room waits for the bridge for a long time, the button reads "Stop waiting": a press tells you how to see whether the devices were forgotten. On the PC, `npm run forget-devices` in the `bridge` folder does the same.

## Check S13: twenty windows

Put `?s13=1` at the end of the room's address and reload, then Enter VR. The page connects to no bridge and opens twenty picture windows with the frame meter. Look around for a minute. It passes when the frame rate stays at 72 or more for the whole minute. Note the lowest number you saw. Take `?s13=1` out again and reload.

## Check S15: the bridge starts only when you start it

Restart the PC. After the restart the bridge must stay off: the room cannot connect. Double-click the shortcut on the desktop. It passes when the bridge starts minimized, nothing asks for admin rights, and the room connects within two minutes.

## Check S24: code from the cloud reaches GitHub from your PC

Once, sign in to GitHub on the PC. The PC session then carries a one-line change on a test branch from the cloud to your PC as one bundle file, applies it and pushes it. It passes when the commit shows on GitHub within five minutes and the files match. You only sign in; the rest runs without you.

## What to send back

- The numbers of the steps that failed, with a sentence each.
- From step 4: whether the answer was written piece by piece, and whether the list of files was right.
- From step 5: whether anything was read out that should not be, and how quickly the voice stopped when you pressed A or X. Also how many of your spoken messages were heard at the first try, and the lines `npm run voice-check` printed, if it was run.
- From step 6: whether the card ever went away or was answered while you waited.
- From step 10: how many seconds the stop took, by voice and by the button.
- From step 14: how long the switch to Launch took.
- From step 16: whether any window, chat or pairing was lost.
- From step 17, if you did it: how long it took until the chat said that the PC cannot reach the internet.
- From step 19: the lowest frame rate you saw.
- From the three checks: passed or failed, with the lowest frame rate of S13.
- If typing failed anywhere, also `bridge/kbtest.log`.

## Switches at the end of the address

Take a switch out of the address again when you are done with it, and reload.

- `?fps=1`: the panel's title shows the frame rate and the slowest frame, and the room leaves a line about its frames in `bridge/kbtest.log` every ten seconds and when you leave.
- `?s13=1`: the page for check S13: twenty picture windows and the frame meter, with no bridge.
- `?agent=fake`: the room talks to a stand-in agent that follows a script and uses no plan. Its rooms are kept apart from your own. Type "help" to it to see what it can show.
- `?layers=0`: the room asks the browser for a session without the "layers" feature. This switch is the way back if typing with the Quest keyboard stops working.
- `?sharp=0`: the room is drawn as in the first headset check, with three.js's own render scale and foveation.
- `?scale=1.3`: another render scale, from 1 to 2, with no foveation.
- `?kb=<address>`: only for a page opened from localhost, which is how the emulator tests run. It takes the keyboard's helper frame from that address instead of GitHub Pages.
