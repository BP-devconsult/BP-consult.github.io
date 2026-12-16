# Bridge

The program on your computer that the Quest room connects to. Same steps on Windows and Linux.

## One-time setup

1. Install [Node.js](https://nodejs.org) 20 or newer and [Tailscale](https://tailscale.com/download). Sign in to Tailscale with the same account on the computer and the Quest. On the Quest, Tailscale is the Android app, installed by sideloading with developer mode on.
2. In your tailnet admin page, turn on **MagicDNS** and **HTTPS certificates** (DNS tab).
3. Get the code: `git clone https://github.com/BP-devconsult/BP-consult.github.io` (or download the ZIP).
4. In the `bridge` folder: `npm install`

## Each time

1. Double-click the shortcut "Claude room bridge" on your desktop (make it once with `npm run shortcut` in the bridge folder). The bridge starts minimized and shows an 8-character pairing code in its window and in its log. `npm start` in the bridge folder does the same in a terminal.
2. In a second terminal (once is enough, it remembers): `tailscale serve --bg 8787`. It prints your `https://<computer>.<tailnet>.ts.net` address.
3. Put that name (without `https://`) in `config.json` as `publicHost` and restart the bridge, so only your own page can connect.
4. On the Quest, open that address in the Quest Browser, type the pairing code, then Enter VR.

A paired Quest stays paired for 30 days, also when the bridge is restarted. The bridge keeps only a fingerprint of each pairing, never the pairing itself. To forget every paired device, press "Forget all devices" in the room's Settings, or run `npm run forget-devices` in the bridge folder.

To stop the bridge, click its window and press Ctrl+C, or close the window.

## Public link (no Tailscale on the Quest)

`tailscale funnel --bg 8787` instead of `serve` makes the address reachable from the whole internet. Only the pairing code protects it: five wrong codes lock pairing for a minute and replace the code. Turn it off after testing with `tailscale funnel reset`.

## Home Wi-Fi link (no Tailscale on the Quest)

Private to your home network. The Quest shows a "not secure" warning once because the certificate is self-made.

1. In the `bridge` folder, make a certificate (Linux has `openssl`; on Windows use Git's copy, `& "C:\Program Files\Git\usr\bin\openssl.exe"`):
   `openssl req -x509 -newkey rsa:2048 -nodes -days 825 -subj "/CN=claude-room" -keyout lan-key.pem -out lan-cert.pem`
2. In `config.json` set `"lanPort": 8788` (keep `lanCert` and `lanKey` as in the example) and restart the bridge.
3. Allow port 8788 on private networks only. Windows (admin PowerShell): `New-NetFirewallRule -DisplayName "Claude room" -Direction Inbound -Protocol TCP -LocalPort 8788 -Profile Private -Action Allow`. Linux with ufw: `sudo ufw allow from 192.168.0.0/16 to any port 8788 proto tcp`.
4. Find the computer's Wi-Fi address (`ipconfig` or `ip addr`), open `https://<address>:8788/` on the Quest, accept the warning, and pair.

The `.pem` files are never committed.

## Voice

With voice set up, you hold A or X in the room and talk, or pinch thumb and middle finger and hold. The bridge turns what you say into text and answers aloud. Both happen on this computer: no sound goes to any service, and nothing costs money. Without voice the bridge works as before, with typed chat only.

A long message is heard in pieces of up to 15 seconds while you still hold the button, so after you let go the bridge only waits for the last piece.

Set it up once per computer, in the `bridge` folder:

1. `npm install`. It adds two speech packages, about 45 MB on Windows and 55 MB on Linux: `sherpa-onnx-node` (Apache-2.0) runs the models, and `piper-phonemize-node` (GPL-3.0-or-later) turns text into the sounds a voice speaks.
2. `npm run voice-setup`. It fetches five files, 224 MB, from huggingface.co into `bridge/models/` and checks each against its fingerprint. Run it again any time: files that are there and right are kept.

   | File | Size | What it is |
   |---|---|---|
   | `base.en-encoder.int8.onnx` | 29 MB | Whisper base.en, which hears |
   | `base.en-decoder.int8.onnx` | 131 MB | Whisper base.en |
   | `base.en-tokens.txt` | 0.8 MB | Whisper base.en |
   | `en_US-amy-medium.onnx` | 63 MB | the Piper voice "Amy", which speaks |
   | `tokens.txt` | 1 KB | the Piper voice |

   The first three come from `csukuangfj/sherpa-onnx-whisper-base.en`, the last two from `csukuangfj/vits-piper-en_US-amy-medium`. `speech/models.json` has each address, pinned to one commit, and each fingerprint.
3. `npm run voice-check`. The bridge's voice says a sentence and its ears have to hear it again. Then the check tries what the headset will ask of the engine besides: the same sound at the headset's rate, a text of more than 25 seconds, and stopping the voice in the middle of a text. It downloads nothing. A good result looks like this (the times and counts depend on the computer):

   ```
   Loading the speech engine ...
   speech: the engine is ready (hear: true, speak: true)
   Spoke: "The quick brown fox jumps over the lazy dog." (2.9 s of sound, made in 0.5 s)
   Heard: "The quick brown fox jumps over the lazy dog." (in 0.8 s)
   Heard at 48000 Hz, the headset's rate: "The quick brown fox jumps over the lazy dog." (in 0.9 s)
   Spoke a long text: 48.2 s of sound in 11 pieces, made in 7.9 s
   Heard the long text: 131 of 133 words came back (in 9.4 s)
   Stopped a long text after its first piece: the engine let go 0.6 s later
   Spoke again after the stop: 2.9 s of sound
   Spoke as Ryan: 2.7 s of sound, made in 0.5 s
   Heard Ryan: 9 of 9 words came back (in 0.8 s)
   Voice works on this computer: 9 of 9 words came back.
   ```

   The two lines about Ryan come once for each voice besides Amy that is fetched (see `npm run voice-setup -- ryan`); with only Amy there are none.

   Six of the nine words are enough, and two thirds of the long text's words. If it ends with "The voice check failed.", the lines just above it say why. Where one of the later steps went wrong, its line starts with "Problem:", and the other steps are tried all the same.
4. Restart the bridge. Its window says `speech: the engine is ready`. In the room, pair again, hold A or X and talk.

If the room says "Voice is not ready: Voice is not set up on this computer", steps 1 and 2 are missing on the computer the bridge runs on.

**More voices.** The picker in the room's Settings window lists the voices that are on this computer. Amy comes with the setup above. To add Ryan and Lessac, run `npm run voice-setup -- ryan lessac`. Each voice is about 63 MB (a model and a small file of tokens), fetched from huggingface.co and checked against its fingerprint like the others.

**Turning voice off.** In `config.json` set `"speech": { "engine": "none" }` and restart the bridge. `"engine": "auto"` turns it on again. `"threads"` (1 to 16) is how many processor threads each model may use; unless it is set, half of the computer's threads, at least 2 and at most 4.

**On battery.** A laptop on battery may run the speech engine about half as fast. On the PC, on battery, the processor ran at about half its base speed, and the voice check heard its long text in 17.0 s, against 9.2 s in its first run the day before. If the answers come slowly, plug the laptop in.

**Another settings file.** If the environment variable `BRIDGE_CONFIG` names a file, the bridge and `npm run voice-check` read it in place of `config.json`. The room's tests start a bridge of their own this way.

The models and the two packages are never committed.

## Agents

Real Claude Code agents answer in the room. They run through the Agent SDK, and they use the Claude Code that is already installed on this computer.

- **Install.** Once, in the folder `bridge/agents/sdk`: `npm install --omit=optional --ignore-scripts`. It fetches the Agent SDK and its three helper packages, about 38 MB. The two options keep out the 315 MB Windows program that would otherwise come with it: the agents use the Claude Code that is already installed on the computer.
- **Sign-in.** Claude Code on the computer must be signed in with your Claude plan: run `claude auth login` once in a terminal. The bridge never reads or stores your sign-in; Settings in the room shows only which plan is in use.
- **Folders.** The config key `folders` is the list of folders agents may work in. Only the folders of this list can be picked for an agent, and with an empty list no agent can be started. A folder that holds the data folder or the checkout of this repo, or lies inside one of them, is left out. Agents never work outside the list, also not through `..` or a link. The "Folders" button of a chat window opens another folder of the list to that agent.
- **Models and levels.** An agent starts with the model the new agent page shows: Opus 5.5 at medium effort unless the config says otherwise. The page offers Opus 5.5, Fable 5.2, Sonnet 5.5 and Haiku 5.5. "Use Sonnet", "use Haiku" and "use Opus" switch the model by voice. An agent has three levels: "Ask first", "Edits OK" and "No prompts". "No prompts" can be switched on only from the headset, in two presses.
- To try the room without using your plan, add `?agent=fake` to the room's address; see "Trying the room without a real agent".

## Trying the room without a real agent

To try the room without a real agent, add `?agent=fake` to the end of the room's address. A scripted stand-in answers then, nothing is sent to Claude, and its rooms are kept apart from your real ones.

## The data folder

The bridge keeps what it must remember in `vr-room-data` in your user folder, unless `dataDir` in `config.json` names another folder. The bridge refuses to start when that folder lies inside the checkout, because the repo is public. The folder holds the rooms, their windows and chats, the agents, the paired devices, the preferences, the daily log files, and the trash of deleted rooms, which is kept 30 days. A file that cannot be read is set aside with the ending `.broken`, a fresh one is made, and the bridge says so. The folder is never committed and never leaves the computer.

## Updating

In the repo folder: `git pull`. That brings the newest room: GitHub builds it into the `web` folder after each change, so nothing is built on your computer. Restart the bridge when a file in the `bridge` folder changed, and run `npm install` there again when `package.json` changed. A room that is newer than the running bridge says so: "Restart the bridge on the PC to finish the update." Since the voice loop, `npm install` also fetches the two speech packages of the "Voice" part (about 45 MB on Windows and 55 MB on Linux). If you do not want them, run `npm install --omit=optional` instead: the bridge then works as before, with typed chat only. The Agent SDK has a folder of its own, `bridge/agents/sdk`, so that this does not touch it; see "Agents".

## What it serves

- `/` is the room.
- `/phase1/` is the first room (plain three.js), kept as a link check.
- `/kbtest3.html` is the headset test for the Quest keyboard. Run it if typing in VR stops working after a browser update; its lines land in `kbtest.log` next to `server.js`.
- `/?layers=0` is the room without the "layers" feature in its VR session. Try it if the Quest keyboard opens in the room but your text does not arrive.

After an update of the room, [docs/HEADSET-CHECK.md](../docs/HEADSET-CHECK.md) lists what to try on the Quest and what to send back.

## Settings

Copy `config.example.json` to `config.json` to change a setting. `config.json` is never committed.

- `port`: the port the bridge listens on (8787).
- `host`: the address it listens on (`127.0.0.1`).
- `publicHost`: your `ts.net` name without `https://`, so that only your own page can connect (empty).
- `maxBadCodes`: how many wrong pairing codes lock pairing (5).
- `lockSeconds`: how long pairing stays locked (60).
- `allowedOrigins`: more page addresses that may connect (none).
- `lanPort`: the port of the home Wi-Fi link (0 is off).
- `lanCert`: the certificate file of that link (`lan-cert.pem` in the example, empty by default).
- `lanKey`: the key file of that link (`lan-key.pem` in the example, empty by default).
- `speech`: the speech settings.
  - `engine`: `auto` (the default) or `none`.
  - `threads`: how many processor threads each model may use, 1 to 16. Unless it is set, half of the computer's threads, at least 2 and at most 4.
- `dataDir`: the data folder (empty: `vr-room-data` in your user folder).
- `tokenDays`: how long a pairing lasts, in days (30, from 1 to 365).
- `folders`: the folders agents may work in, for example `C:\\Users\\you\\projects` (empty: no agent can be started). In `config.json` every backslash of a path is written twice, as here.
- `agents`: the agent settings.
  - `runtime`: `sdk`, the only form that is built.
  - `model`: the model an agent starts with (`claude-opus-5-5`).
  - `effort`: how hard it thinks, one of low, medium, high, xhigh or max (`medium`).
  - `claudePath`: where the `claude` program is (empty: the bridge looks for it itself).

## Stop sharing

`tailscale serve reset`
