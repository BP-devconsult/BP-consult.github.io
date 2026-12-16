# VR Claude room: design

A personal WebXR room for Meta Quest 3. You talk to your Claude Code agents running on a bridge computer (Bobby's Windows PC or the headless Linux laptop), they answer out loud, and they put things around you: pages, artifacts, images and 3D models. Typing works as a backup.

Status: draft for Bobby's sign-off. Items marked **(open)** still need a decision.

## Goals

- Voice first: talk and hear answers, with typed chat as a backup.
- Show things in the room: Markdown, artifact HTML, live web pages, images, 3D models, and agent-written 3D scenes.
- Several agents at once, each with its own look, voice line colour and permission level.
- No native app to build: the room is a web page you open in Quest Browser (later installable as a Quest app, see "Meta platform features"). Tailscale is the only other app on the headset.
- Quest 3 only.
- Use Meta's own Quest Browser features wherever WebXR exposes them (system keyboard, hands, passthrough, scene understanding, anchors, layers): see "Meta platform features".

## Non-goals (for now)

- Quest 2 support.
- Multiplayer.
- Avatars (planned later; the presence system leaves room for them).
- Any link to other existing agent setups on the laptop.

## How it fits together

```
Quest 3 (Quest Browser)                      Bridge computer (Windows PC or Linux laptop)
+----------------------------+   wss/https   +-----------------------------+
| Static three.js WebXR room | <-----------> | Bridge (Node)               |
|  - spaces / passthrough    |               |  - pairing + sessions       |
|  - agent orbs              |               |  - Claude Agent SDK agents  |
|  - panels, models          |               |  - speech to text / TTS     |
|  - mic capture, audio out  |               |  - room tools (show_*, ...) |
|  - settings panel          |               |  - headless Chromium render |
+----------------------------+               +-----------------------------+
```

- **The room** is static files (HTML, JS) in this repo. It holds no secrets and knows nothing until it is paired with a bridge.
- **The bridge** runs on either bridge computer: the Windows PC or the Linux laptop (CPU only, no GPU). Its config (pairing secret, Tailscale name, keys) lives in a git-ignored file on that computer, never in this repo.

## The space

- Default: an infinite space in a solid colour or a soft blended gradient, with an optional floor.
- Passthrough: Quest 3 colour passthrough through WebXR `immersive-ar`. The room must clear to a transparent background in passthrough.
- In passthrough, panels can sit on your real walls and desk (see "Meta platform features").
- Themed spaces later: realistic or cartoon environments (360 images or glTF scenes).
- Agents can change the space on request ("make it a sunset") with a `set_environment` tool.

## Agent presence

Each agent picks one, and you can change it:

- A spiky orb in the spirit of the Claude mark (our own shape, not a copy of the logo).
- A plain glowing orb in a colour you choose.
- Nothing visible.
- Avatars, later.

Each orb's voice comes from where the orb is (Web Audio spatial panning), so you can hear which agent is talking.

The presence shows state: idle, listening (pulse), thinking, speaking (ripple), waiting for approval. Built so far (2B): a listening orb swells with your voice, a thinking orb turns faster while its glow breathes, and a speaking orb swells with its own voice. From the written answer to the first sound of its voice the orb keeps thinking. While the microphone starts, the orb shows the thinking look too, and the panel says "Mic starting".

## Chat panel

Optional and toggleable. A scrollable panel with the full conversation, each line tagged with the agent's name and colour. The right stick scrolls it: the text glides, faster the further the stick is pushed, and comes to rest on a whole row (since 2C). The panel's header holds the buttons "Face me" and "Settings". Typed input uses the Quest system keyboard only (see "Meta platform features" for the detour that typing needs on Quest Browser 158).

## Talking

- Push-to-talk on a controller button: hold A or X while you talk, and let go when you are done (built in 2B). A tap sends nothing. A message may last a minute. Pressing the button while the orb speaks silences it. The flat page has a Hold to talk button that does the same. A message of which the microphone caught less than 0.3 s is not sent either: when that is because the microphone was still starting, the room says so ("Mic ready") and asks you to say it again.
- Always listening, with barge-in so you can interrupt an agent mid-sentence.
- Both modes, with a toggle on the settings panel.
- With several agents, you address one by name, or talk to the one you are facing or last spoke with.
- Speech engine: free and local only, on the bridge computer: that much is decided. No paid voice services, and no sound leaves the bridge computer. Whisper base.en hears and a Piper voice speaks. How the two are run was confirmed on 2026-12-08. This design first named the programs whisper.cpp and Piper. 2B runs the same kind of models with sherpa-onnx instead, on the processor, in a process of the bridge's own, with Piper's phonemizer beside it for the voice: both come ready-made for Windows and Linux through `npm install`, where the two programs would have to be fetched or built one by one. The bridge downloads nothing by itself: the two packages come with `npm install` in the bridge folder and the models with `npm run voice-setup`, each run by hand on the bridge computer. `bridge/README.md` tells how to set it up.
- The microphone's sound leaves the headset only while the talk button is held, with the 0.3 s just before the press. The microphone closes when the session ends and after two minutes without talking. A microphone that ends by itself is closed too: the room says so, and the next press asks for it again.
- With hands, a pinch of thumb and middle finger is the talk button (built in 2C). Held for 0.15 s it starts a message; the message ends when the fingers are 3 cm apart again, or 1.5 s after the hand left view. A pinch of thumb and index finger stays the press on what you point at, and a hand that presses, points or rests starts no message. The hints the room gives name the way that was used: A or X, the pinch, or the page's button.
- A small ball above each wrist shows what the talk is doing: grey at rest, white while the microphone starts, orange and swelling with the voice while the room listens, white while the words are on their way, light blue while the answer is coming. A tap on it with the index finger of the other hand opens Settings.
- A long talk is heard while the button is still held: whenever 17 s of it are not heard yet, the first 10 to 15 s of them, cut at the quietest tenth of a second, go to the speech engine at once. After the button is let go only the rest is left to hear, and one `heard` carries the whole text (since fix round 2B.1, 2026-12-09; the first headset check counted 25 to 30 s from letting go to the answer for 40 s of talk).

**Voice on the wire (2B).** Voice travels on the room's WebSocket to the bridge, beside the chat.

- Sound is sent as binary messages: four bytes with the number of the talk or the voice it belongs to (unsigned, low byte first), then the samples, 16-bit, low byte first, one channel.
- The room sends `talk_start` (with `id` and `rate`, the sample rate of its audio context), then the sound, then `talk_end`, or `talk_cancel` to take a tap back. `voice_stop` tells the bridge to be quiet.
- The bridge sends `voice` (with `hear`, `speak` and `problem`: what it can do, after pairing and whenever that changes), `heard` (with `id` and the `text` it understood, or a `problem`), `say` (with `agent` and `text`: the answer in writing), and for the spoken answer `voice_start` (with `id`, `rate` and `agent`), the sound, and `voice_end` (with `id`, and a `problem` if there was one).
- Voices (2C): the room sends `voices_list` to ask which voices the bridge computer has. It sends `voice_set` (with `voiceId`) to pick the voice for this room, and `voice_sample` (with `voiceId`) to hear a voice say a short hello, which stops whatever is being spoken and changes no choice. The bridge answers `voices_list` and `voice_set` with `voices` (with `voices`, a list of `id` and `name`, and `voiceId`, the voice in force). A sample is answered with the voice itself, with `voices` when the id is not on the list, and with nothing while the engine cannot speak; the room then says why in Settings. The choice lasts as long as the connection, so the room sends it again at every connection. A voice that is gone gives way to Amy.
- After pairing the bridge sends `ready` with `features`, a list of what it can do. A room that does not find `voices` in it tells the person "Restart the bridge on the PC to finish the update."
- Every problem the bridge tells the room is a plain sentence. The engine's own words about a failure go only to the bridge window, and the window never shows what a person said or typed, a pairing code that was tried, or a token.

## Showing things

Agent tools:

| Tool | What it does |
|---|---|
| `say` | Speak a line (also goes to the chat panel) |
| `show_markdown` | Text panel |
| `show_html` | Artifact or HTML page on a panel |
| `show_url` | Live web page on a panel |
| `show_image` | Image panel |
| `show_3d` | glTF model you can grab, scale and turn |
| `show_scene` | Agent-written three.js scene, run in a sandbox |
| `set_environment` | Change the space or switch passthrough |
| `ask_placement` | Ask where to put something |

**Placement:** the agent asks where to put something unless the answer is obvious, and offers a default ("in front of you, or pinned on your left?"). You answer by voice or just grab and move it. You can give standing rules ("always put pages on my left") and set how often it asks.

**Text on panels:** text-heavy panels (Markdown, chat, the Chromium fallback) are drawn as WebXR quad or cylinder layers where possible, so text stays sharp (see "Meta platform features").

**HTML on panels:** use Quest Browser's experimental HTML-in-canvas support where it works. Fallback: the bridge renders the page in headless Chromium and streams frames to the panel, sending your clicks back.

## Agents and permissions

- Each VR agent is a Claude Code session run by the bridge through the Claude Agent SDK, signed in with your Claude plan.
- Each agent has its own permission level, set by voice or on the settings panel, and changeable any time.
- Approval requests appear in the room; approve or deny by pinch, button or voice.
- Switching an agent to "No prompts" takes two presses on its level button, and only from the headset; while it is on, the orb wears a red "No prompts" label (built in 3A.1).

How the agents, their cards and the rooms were built in stage 3A.1, and what was decided along the way, is in [DESIGN-3A1.md](DESIGN-3A1.md).

## Sessions and memory

- Resume an existing session: same conversation and the same things in the room, restored where you left them.
- Start a new session: fresh.
- The room layout (panels, positions, space) is saved per session on the bridge.
- Since 3A.1 each room is kept by the bridge in the data folder on the PC (not in the checkout): its windows, its agents and their chats. The headset always opens the home room first.
- In passthrough, panels pinned to the real room are restored with Meta's persistent anchors, so they come back on the same wall or desk.

## Meta platform features

Checked against Meta's Quest Browser WebXR docs (developers.meta.com/horizon/documentation/web) on 2026-12-05. Each feature is requested as optional and checked at runtime, so the room still works if one is missing.

| Feature | How we use it | Notes from Meta's docs |
|---|---|---|
| System keyboard | Typed chat and pairing code in VR | Quest Browser 26.1+. Check `session.isSystemKeyboardSupported`. Keyboard up = session `visibilitychange` to `visible-blurred`, closed = back to `visible`. Each opening starts a fresh edit. Bobby wants only the Quest keyboard, no drawn keyboard. **Typing needs a detour on Quest Browser 158** (measured on Bobby's Quest 3 on 2026-12-06; Meta's own sample fails the same way). Two facts: (1) While an immersive session runs, the browser does not count the page as focused (`document.hasFocus()` is false), and Chromium throws away keyboard text for a page that is not focused: only empty key presses (code 229) arrive. A frame that runs in a process of its own is exempt. (2) Only a text box in the page itself brings the keyboard up. A box in a frame never does, whichever of the two runs the session. **What works, and what any new room must keep:** inside the XR `select` handler, call `blur()` then `focus()` on a plain visible `<input type="text">` in the page. 0.4 s after `visible-blurred`, if `document.hasFocus()` is false, a plain visible box in a frame from another site does the same and takes the typing over. That frame is `web/kb.html`, loaded from GitHub Pages, so it needs internet; the Enter buttons live in it, so it has seen a tap. Read the text from that box's `input` events: the keyboard rewrites the whole word at every key, sends no usable key events, and its check mark ends with a `change` event. Proven in the phase 1 room on 2026-12-06 (now `web/phase1/room.js`); the IWSDK room carries the same recipe in `room/src/keyboard/`. `web/kbtest3.html` is the headset test that found this: run it again if a browser update breaks typing. Two things seen at the first 2B headset check (2026-12-09): the session can report `visible` for a moment while the keyboard stays up, so a close counts only after half a second without `visible-blurred`; and after the Quest's own passthrough, the keyboard still came up and the frame took over, but no key reached either box until the person left VR and entered again. When no key at all arrived in such a use, the room says so on the panel, and it logs every view change outside a keyboard use. |
| Hand tracking | Hands work as well as controllers: pinch to select and grab, pinch-hold for push-to-talk | `hand-tracking` optional feature. Meta's design guidance treats hands as a first-class input. |
| Passthrough | Mixed reality mode | `immersive-ar`, transparent clear colour. |
| Plane and mesh detection | "Put it on the wall / desk": the agent places panels on real surfaces; mesh labels (table, wall) give it words to use | `plane-detection`, `mesh-detection`. Needs the Quest's space setup; the browser asks permission; planes arrive 2 to 3 s after start. `initiateRoomCapture()` once per session if there are no planes. |
| Hit test | Point at a real surface to place something | `hit-test`. |
| Anchors | Pinned panels stay put if you recenter; persistent anchors restore them next time | `anchors`. Persistent: `requestPersistentHandle` / `restorePersistentAnchor`. Only 8 per site, none in private mode, cleared with site data, so we anchor groups of panels, not every panel. |
| Depth sensing | Later: real objects (your hands, furniture) hide panels behind them | `depth-sensing`. Costs GPU; phase 5 at the earliest. |
| WebXR Layers | Crisp text panels and the Chromium page stream as quad/cylinder layers; a cube layer for gradient skies | `layers`. Composited directly, so text is sharper and GPU load drops. Layers draw over the scene, so they need care with depth and grabbing. The IWSDK room always offers `layers` in its session request; the phase 1 room, where typing was proven, never did. An address ending in `?layers=0` leaves it out (see `docs/HEADSET-CHECK.md`). |
| Fixed foveation | Saves GPU | None: the room is mostly text, and Meta warns that text shows foveation artifacts most. three.js starts at its maximum, 1, so the room sets 0 with `renderer.xr.setFoveation` before any session (room/src/render-quality.js). |
| Render scale | Sharpness against GPU time | 1.5. At the browser's own scale, 1.0, a Quest 3 draws 1680 x 1760 pixels for each eye, below its display's 2064 x 2208, and the first headset check found the text soft. `renderer.xr.setFramebufferScaleFactor`, before any session. `?sharp=0` gives three.js's defaults back (scale 1, foveation 1) and `?scale=` tunes the scale from 1 to 2. A browser may give less than is asked, so each session start leaves a line in the bridge's `kbtest.log`: what was asked, by which switch, and the size and foveation of the layer the browser gave. |
| Frame rate | Smooth 72 Hz baseline, 90 Hz when the room is light | `session.updateTargetFrameRate` where supported. |
| Install as an app | The room as an app in the Quest library | PWA with a web manifest, packaged with Meta's PWA tools and sideloaded (developer mode is already on for Tailscale). As a PWA it launches straight into the room: Meta says the icon tap counts as the user action for `requestSession`. |

**Performance rules from Meta's guide:** few draw calls; one light at most and no real-time shadows; KTX2/Basis compressed textures; avoid big overlapping transparent surfaces; stop drawing hidden panels; clear to black or white in VR; update far or idle things less often than every frame; measure each change.

**Comfort:** the room is stationary (no artificial movement). Panels open at a comfortable reading distance, a little below eye level, and never inside arm's reach unless you pull them in. The space never moves on its own.

**Windows (since 2C).** A window that is held by its grey bar follows the hand and turns and tilts with it, up to 60 degrees up or down, and stays the way it is left. "Face me" in the chat's header turns the chat's face back to the person, with an ease of 0.4 s. The chat's place and angle are kept in the browser (under `claudeRoomWindows`) and come back after a reload; a kept place that cannot be read, or that lies outside the room (more than 10 m from the middle to either side, or forward or back, under the floor or more than 3 m up), is not used. The room itself moves a window only when it is asked to ("Face me", and "Bring the chat here" in Settings), and once at the start of a session when the chat is behind the person or closer than 0.6 m: then the chat eases in front of the person and the panel says "Chat moved". Nothing the room places lands within 0.6 m of the head or outside the forward 200 degrees.

**Framework (decided 2026-12-06):** Meta's Immersive Web SDK (IWSDK 1.0, Oct 2026) is built on three.js and gives hands and controllers, grabbing, ray and poke, spatial UI (UIKitML), scene understanding, anchors, spatial audio, the IWER emulator and an MCP server that lets agents test the room on the headset. It needs an npm/Vite build step. Decided: the room moves to IWSDK from phase 2. Phase 1 stays as the plain three.js link check. The built output is still static files, served by the bridge and GitHub Pages as before.

**Debugging:** Chrome DevTools on the PC through `chrome://inspect` with the Quest on USB; Meta's Immersive Web Emulator / IWER on desktop.

## Settings panel

Summoned with a controller button. Holds: space picker and passthrough, orb style and colour per agent, chat panel on or off, push-to-talk vs always listening, placement chattiness, per-agent permission level, session list (resume or new).

**Built in 2C.** B or Y, a tap on a wrist ball, or the "Settings" button in the chat's header opens the Settings window 0.9 m in front of the person; the same again closes it. It holds a voice picker (the voices that are on the bridge computer, each with "Play" and "Use"; the choice is kept in the browser and told to the bridge at every connection), a space picker, "Bring the chat here", and a help card that is made from the same list as the controls themselves (`room/src/controls-list.js`). The rest of the list above comes with later stages.

## Connecting the headset to the laptop

Decided: **Tailscale on the Quest.** The Tailscale app is sideloaded on the Quest 3 (developer mode), so the headset and laptop share a private tailnet and the bridge is never on the public internet.

- The bridge is published inside the tailnet with `tailscale serve`, which gives it a real HTTPS certificate on its `*.ts.net` name. That satisfies Quest Browser's HTTPS and `wss` rules with no certificate warnings.
- Only devices on Bobby's tailnet can reach it. A one-time pairing code still guards the first connection from a new browser, as a second lock.
- Works anywhere the Quest has internet, not only at home.
- The `ts.net` name stays in the laptop's git-ignored config, never in this repo.

## Security

- This repo is public: no tokens, keys, hostnames or laptop addresses in it.
- The room page holds nothing secret; everything sensitive stays in the bridge's git-ignored config.
- Pairing code is single use; session tokens expire; the bridge only accepts its own origin.
- Agent-written 3D scenes and HTML run sandboxed (iframe sandbox / worker), not in the room's own context.
- What you say goes to the bridge computer and nowhere else, and only while the talk button is held.

## Tech

- Room: from phase 2 built on Meta's Immersive Web SDK (`@iwsdk/core` 1.2, three.js inside) with a Vite build; sources in `room/`, built files in `web/` (see "Repo layout"). The phase 1 room (plain three.js 0.187.0 as ES modules from a CDN, no build step) stays at `web/phase1/` as the link check.
- Bridge: Node, `ws`, Claude Agent SDK, Playwright Chromium for page rendering. For speech (confirmed on 2026-12-08, see "Talking"), the npm packages `sherpa-onnx-node` (Apache-2.0; Whisper base.en and a Piper voice on ONNX Runtime) and `piper-phonemize-node` (GPL-3.0-or-later); both are optional and never part of this repo, and a bridge without them has no voice and works as before. Runs on Windows and Linux.
- Hosting: the room is served from GitHub Pages for this repo, or by the bridge itself through Tailscale (simpler: one origin, no mixed content). Plan: the bridge serves it; GitHub Pages hosts a demo mode that runs without a bridge.

## Repo layout

```
room/                 the room's sources (Vite + Meta's IWSDK), with unit tests and emulator tests
room/public/          files that go into the build as they are: the Quest keyboard's helper frame (kb.html),
                      the headset keyboard test (kbtest3.html), the phase 1 room (phase1/), the scene, the panel
web/                  the built room: static files, written by the build only, never by hand
bridge/               the bridge on your computer (Node); it serves web/
bridge/models/        the speech models, fetched by `npm run voice-setup`; never committed
docs/                 this design, and HEADSET-CHECK.md: what to try on the Quest after an update of the room
.github/workflows/    build-room.yml builds room/ into web/
```

**Build.** Only sources are pushed. After a push to `main` that changes `room/`, GitHub Actions runs the unit tests and builds the room in one job, which can only read the repo. A second job, which runs no code from npm, commits the result to `web/` ("Build the room from ...") and asks GitHub Pages to publish it. The bridge serves `web/` from its copy of the repo, so `git pull` on the computer brings the new room; nothing is built there. To work on the room itself: in `room/`, `npm ci`, then `npm test` (unit tests), `npm run build`, and `npm run test:emulator` (the built room in headless Chrome with Meta's WebXR emulator; needs Chrome and `npm install` in `bridge/`). There are eight suites now: room, keyboard, controls, settings, windows, hands, voice and page. The browser of the tests is started with every outside address blocked. `?fps=1` at the end of the room's address shows a frame meter in the panel's title.

**Kept as they are.** `kb.html` and `kbtest3.html` were proven on the headset and keep their content and their GitHub Pages addresses; the phase 1 room stays unchanged under `web/phase1/`. A unit test holds their fingerprints. After any change to `kb.html`, typing has to be checked on the headset again.

## Phases

1. **Link check.** Room with Enter VR, the gradient space, passthrough toggle, one text panel; bridge hello-world over Tailscale with pairing. Proves HTTPS, wss, mic and WebXR on the Quest 3.
2. **Voice loop.** Push-to-talk (controller button or pinch), then always listening with barge-in; one agent's orb with spatial voice; chat panel and typed input with the Quest system keyboard.
3. **Agents.** Agent SDK sessions, streaming replies, several agents with their own orbs, permissions and in-room approvals, resume vs new.
4. **Showing things.** Markdown, images, HTML panels (with Chromium fallback) on sharp layers, glTF models, sandboxed scenes, `set_environment`, placement questions, placing on real walls and desks with planes, meshes, hit test and anchors.
5. **Polish.** Settings panel complete, reconnects, controls help card, saved layouts with persistent anchors, install as a Quest app (PWA), performance pass (foveation, frame rate), depth occlusion, a headset test checklist.

Each phase ends with a short checklist for Bobby to run on the Quest 3, since it can't be tested in a real headset from the build side. Page logic is tested on desktop with the Immersive Web Emulator and headless Chromium.

**Where it stands (2026-12-16).** Phase 1 is done. Phase 2 is built in three parts. 2A, the room rebuilt on IWSDK: the five spaces and passthrough, the orb, a scrolling chat panel with typed chat through the Quest keyboard, controllers and hands (point and pull the trigger or pinch), a grab bar for the panel, the bridge link. 2B, the voice loop: hold A or X and talk, your words appear in the chat, and the orb answers aloud from where it floats; the real speech engine runs on the bridge computer, and its download was agreed on 2026-12-08. Both passed their headset check on 2026-12-09, with a round of fixes after it. 2C is built and waits for its headset check: talking with a pinch of thumb and middle finger, a ball at each wrist, windows that tilt and keep their place, a voice picker, smooth scrolling and a Settings window on B or Y. Always listening and barge-in are no longer part of 2C: they come with a later stage. 3A.1 is built and waits for its headset check: real Claude Code agents that ask before they act and stop when told, rooms that save themselves and open again as they were, and windows with a title bar that can be moved, resized, tilted and minimized.
