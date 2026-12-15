# Bridge

The program on your computer that the Quest room connects to. Same steps on Windows and Linux.

## One-time setup

1. Install [Node.js](https://nodejs.org) 20 or newer and [Tailscale](https://tailscale.com/download). Sign in to Tailscale with the same account on the computer and the Quest. On the Quest, Tailscale is the Android app, installed by sideloading with developer mode on.
2. In your tailnet admin page, turn on **MagicDNS** and **HTTPS certificates** (DNS tab).
3. Get the code: `git clone https://github.com/BP-devconsult/BP-consult.github.io` (or download the ZIP).
4. In the `bridge` folder: `npm install`

## Each time

1. In the `bridge` folder (Terminal on Linux, PowerShell on Windows): `npm start`. It prints an 8-character pairing code.
2. In a second terminal (once is enough, it remembers): `tailscale serve --bg 8787`. It prints your `https://<computer>.<tailnet>.ts.net` address.
3. Put that name (without `https://`) in `config.json` as `publicHost` and restart the bridge, so only your own page can connect.
4. On the Quest, open that address in the Quest Browser, type the pairing code, then Enter VR.

The Quest remembers the pairing for 12 hours. Restarting the bridge forgets all pairings.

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

## Updating

In the repo folder: `git pull`. That brings the newest room: GitHub builds it into the `web` folder after each change, so nothing is built on your computer. Restart the bridge when a file in the `bridge` folder changed, and run `npm install` there again when `package.json` changed. A room that is newer than the running bridge says so: "Restart the bridge on the PC to finish the update." Since the voice loop, `npm install` also fetches the two speech packages of the "Voice" part (about 45 MB on Windows and 55 MB on Linux). If you do not want them, run `npm install --omit=optional` instead: the bridge then works as before, with typed chat only. A restarted bridge has forgotten all pairings, so pair again.

## What it serves

- `/` is the room.
- `/phase1/` is the first room (plain three.js), kept as a link check.
- `/kbtest3.html` is the headset test for the Quest keyboard. Run it if typing in VR stops working after a browser update; its lines land in `kbtest.log` next to `server.js`.
- `/?layers=0` is the room without the "layers" feature in its VR session. Try it if the Quest keyboard opens in the room but your text does not arrive.

After an update of the room, [docs/HEADSET-CHECK.md](../docs/HEADSET-CHECK.md) lists what to try on the Quest and what to send back.

## Settings

Copy `config.example.json` to `config.json` to change the port or pairing length. `config.json` is never committed.

## Stop sharing

`tailscale serve reset`
