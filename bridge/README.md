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

## Settings

Copy `config.example.json` to `config.json` to change the port or pairing length. `config.json` is never committed.

## Stop sharing

`tailscale serve reset`
