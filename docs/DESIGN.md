# VR Claude room: design

A personal WebXR room for Meta Quest 3. You talk to your Claude Code agents running on a headless Linux laptop, they answer out loud, and they put things around you: pages, artifacts, images and 3D models. Typing works as a backup.

Status: draft for Bobby's sign-off. Items marked **(open)** still need a decision.

## Goals

- Voice first: talk and hear answers, with typed chat as a backup.
- Show things in the room: Markdown, artifact HTML, live web pages, images, 3D models, and agent-written 3D scenes.
- Several agents at once, each with its own look, voice line colour and permission level.
- No app to build for the room: open a page in Quest Browser and press Enter VR. The only app on the headset is Tailscale.
- Quest 3 only.

## Non-goals (for now)

- Quest 2 support.
- Multiplayer.
- Avatars (planned later; the presence system leaves room for them).
- Hand tracking beyond pinch.
- Any link to other existing agent setups on the laptop.

## How it fits together

```
Quest 3 (Quest Browser)                      Linux laptop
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
- **The bridge** runs on the laptop. Its config (pairing secret, Tailscale name, keys) lives in a git-ignored file on the laptop, never in this repo.

## The space

- Default: an infinite space in a solid colour or a soft blended gradient, with an optional floor.
- Passthrough: Quest 3 colour passthrough through WebXR `immersive-ar`.
- Themed spaces later: realistic or cartoon environments (360 images or glTF scenes).
- Agents can change the space on request ("make it a sunset") with a `set_environment` tool.

## Agent presence

Each agent picks one, and you can change it:

- A spiky orb in the spirit of the Claude mark (our own shape, not a copy of the logo).
- A plain glowing orb in a colour you choose.
- Nothing visible.
- Avatars, later.

The presence shows state: idle, listening (pulse), thinking, speaking (ripple), waiting for approval.

## Chat panel

Optional and toggleable. A scrollable panel with the full conversation, each line tagged with the agent's name and colour. Scroll with the thumbstick. A text box with the system keyboard covers typed input.

## Talking

- Push-to-talk on a controller button.
- Always listening, with barge-in so you can interrupt an agent mid-sentence.
- Both modes, with a toggle on the settings panel.
- With several agents, you address one by name, or talk to the one you are facing or last spoke with.
- Speech engine: **(open)** local on the laptop (Whisper-type speech to text, local voice) or cloud voice services. Plan: local first, built so cloud can be swapped in. Depends on the laptop's CPU, GPU and RAM.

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

**HTML on panels:** use Quest Browser's experimental HTML-in-canvas support where it works. Fallback: the bridge renders the page in headless Chromium and streams frames to the panel, sending your clicks back.

## Agents and permissions

- Each VR agent is a Claude Code session run by the bridge through the Claude Agent SDK, signed in with your Claude plan.
- Each agent has its own permission level, set by voice or on the settings panel, and changeable any time.
- Approval requests appear in the room; approve or deny by pinch, button or voice.
- Switching an agent to "no prompts" needs a deliberate confirmation: a spoken "yes, I'm sure" plus a button hold, as a guard against a stray phrase.

## Sessions and memory

- Resume an existing session: same conversation and the same things in the room, restored where you left them.
- Start a new session: fresh.
- The room layout (panels, positions, space) is saved per session on the bridge.

## Settings panel

Summoned with a controller button. Holds: space picker and passthrough, orb style and colour per agent, chat panel on or off, push-to-talk vs always listening, placement chattiness, per-agent permission level, session list (resume or new).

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

## Tech

- Room: plain three.js with WebXR, no build step needed (ES modules from a CDN, pinned versions). **(open: confirm)**
- Bridge: Node, `ws`, Claude Agent SDK, Playwright Chromium for page rendering, speech engine per the decision above.
- Hosting: the room is served from GitHub Pages for this repo, or by the bridge itself through Tailscale (simpler: one origin, no mixed content). Plan: the bridge serves it; GitHub Pages hosts a demo mode that runs without a bridge.

## Repo layout

```
web/        the room (static files)
bridge/     the laptop bridge (Node)
docs/       this design, test checklists
```

## Phases

1. **Link check.** Room with Enter VR, the gradient space, passthrough toggle, one text panel; bridge hello-world over Tailscale with pairing. Proves HTTPS, wss, mic and WebXR on the Quest 3.
2. **Voice loop.** Push-to-talk, then always listening with barge-in; one agent's orb; chat panel and typed input.
3. **Agents.** Agent SDK sessions, streaming replies, several agents with their own orbs, permissions and in-room approvals, resume vs new.
4. **Showing things.** Markdown, images, HTML panels (with Chromium fallback), glTF models, sandboxed scenes, `set_environment`, placement questions.
5. **Polish.** Settings panel complete, reconnects, controls help card, saved layouts, a headset test checklist.

Each phase ends with a short checklist for Bobby to run on the Quest 3, since it can't be tested in a real headset from the build side. Page logic is tested on desktop with the Immersive Web Emulator and headless Chromium.
