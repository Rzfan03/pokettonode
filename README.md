<div align="center">

# PokettoNode （ポケットノード）

**Turn an old Android phone into a home server — monitor it, manage packages, and open a terminal, all from the browser.**

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/Version-1.4.0-2EA44F" alt="Version 1.4.0">
  <img src="https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white" alt="Python 3.10+">
  <img src="https://img.shields.io/badge/Platform-Termux%20%7C%20Linux-24292f" alt="Platform: Termux / Linux">
  <img src="https://img.shields.io/badge/Dependencies-none%20(stdlib%20only)-2EA44F" alt="Dependencies: none">
</p>

</div>

PokettoNode runs on the phone itself (Termux, Python stdlib only) and gives
you real-time stats, services, packages, and a **real terminal in the
browser** — without picking the phone up.

Every number it shows is read from the device itself (`/proc`, sysfs, `sv`,
`dpkg`/`apt`). Nothing is made up: values Android does not let apps read are
shown empty, not guessed.

![Overview on desktop](docs/screenshots/overview-desktop.png)

## Features

- **Overview** — clock, CPU/RAM rings, storage, network traffic, and a grid of
  installed launchable apps plus your own shortcut tiles. Widgets can be
  reordered and hidden.
- **System** — device details: model, Android version, kernel, memory, disk,
  cores, network, history charts (sampled every 2 s, last 6 minutes), and
  power: battery readings when available plus a wake-lock toggle.
- **Services** — runit services (`sv`) with start/stop/restart controls, and
  a read-only view of scheduled (cron) jobs when cronie is installed.
- **Store** — search, install, and remove Termux packages (`pkg`), plus AI
  coding agents from outside the repo installed through their official
  channels (npm, pip, or their installer script): OpenCode, Claude Code,
  Codex, Gemini CLI, Goose, and Aider. Jobs are logged on Activity.
- **Activity** — this session's install/remove jobs and their output, plus
  a tail viewer for the server and SSH logs.
- **Console** — a real login shell (bash/zsh/fish/sh) in the browser via
  xterm.js + websocket, multi-tab (up to 6 sessions), resizing with the window.
- **Chat** — multi-session chatbot over free AI APIs (OpenRouter, Groq,
  Gemini, Mistral, Cloudflare Workers AI, or a local Ollama). Keys stay on
  the server in `~/.local/state/pokettonode/chat.env`; replies stream.
- **Files** — read-only browser for `$HOME` with downloads. Paths are confined
  to your home directory; the same caution as the Console applies.
- **Configuration** — Material 3 light/dark/system themes, accent color,
  image/video/GIF wallpaper (stored locally in the browser), density, corner
  radius, widget order, optional browser alerts for stopped services and low
  disk, and validated settings backup/restore (JSON).

## Quick start

All you need is **Python 3.10+**. No `npm install`, no build step, no pip
packages — the server uses only the standard library.

### Option 0 — one-liner (no clone)

```bash
curl -fsSL https://raw.githubusercontent.com/Rzfan03/pokettonode/main/install.sh | bash
```

Downloads the repo into `~/pokettonode` and runs `setup.sh`. Pass setup
flags after `--`, for example online mode:

```bash
curl -fsSL https://raw.githubusercontent.com/Rzfan03/pokettonode/main/install.sh | bash -s -- --online
```

### Option 1 — setup.sh (from a clone)

```bash
git clone https://github.com/Rzfan03/pokettonode.git
cd pokettonode
chmod +x setup.sh
./setup.sh
```

The script checks/installs Python 3.10+, validates the files, stops any
previous instance from the same directory (idempotent), starts the server,
and waits until it answers HTTP 200. It then prints the URL.

Then open it in a browser on the same device:

```
http://127.0.0.1:8099
```

Options:

```bash
PORT=8100 ./setup.sh                  # different port
./setup.sh --no-start                 # only check/install, do not start
./setup.sh --stop                     # stop the server
HOST=0.0.0.0 TOKEN=your-long-secret ./setup.sh   # LAN access (token required)
./setup.sh --online                         # LAN-ready in one go: generated token (.token) + HTTPS
./setup.sh --boot                         # Termux:Boot auto-start on boot (needs the Termux:Boot app)
```

### Option 2 — manual

```bash
python3 node.py --port 8099
# or, to keep it alive after the terminal closes:
setsid python3 node.py --port 8099 > server.log 2>&1 < /dev/null &
echo $! > server.pid
```

On Android, start from [Termux](https://termux.dev), then run the two commands
above inside Termux. Open the URL in the browser on the same phone.

### Access from other devices (LAN / hotspot)

By default the server binds to `127.0.0.1` only. To open it from a laptop on
the same network, a token is **required**:

```bash
HOST=0.0.0.0 TOKEN=replace-with-a-long-secret ./setup.sh
# open: http://<phone-ip-on-the-lan>:8099/?token=replace-with-a-long-secret
```

Or skip opening a LAN port entirely and tunnel over SSH from your laptop:

```bash
ssh -L 8099:127.0.0.1:8099 <user>@<phone-ip>
# then open http://127.0.0.1:8099 on the laptop
```

> Never expose this port directly to the internet. The token is sent as a
> query string on first login and then stored as an HttpOnly cookie, but the
> traffic itself is still unencrypted without HTTPS / a reverse proxy.

### Installation methods for external apps

Some tools do not live in the Termux repository. PokettoNode installs them
through their official channels — the same commands you can run yourself in
Termux (the Store page runs these for you as tracked jobs):

```bash
# OpenCode — official installer script
curl -fsSL https://opencode.ai/v2/install | bash

# ...or via npm instead
npm install -g opencode-ai

# Other terminal AI agents via npm
npm install -g @anthropic-ai/claude-code @openai/codex @google/gemini-cli

# Aider via pip
pip install aider-chat

# Goose — official installer script
curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | bash
```

npm needs `nodejs-lts` and pip needs `python` (both one tap away in the
Store). Only run an installer script you trust — read it first with
`curl -fsSL <url>` if you are unsure.

## Usage

- **Navigation**: Overview, System, Services, Store, Activity, and Console are
  the main tabs; the gear icon opens Configuration. On phones the navigation
  becomes a floating bottom dock (icons only).
- **Console**: press **+** to add a shell session (max. 6), click a tab to
  switch, **×** to close it. Each tab is a real login session — a process
  running in one tab does not stop when you switch away. **New session**
  restarts the active tab.
- **Chat**: pick a provider and model, then message. Sessions are tabs
  (up to 8) kept in this browser. Configure providers server-side in
  `~/.local/state/pokettonode/chat.env` (e.g. `OPENROUTER_API_KEY=...`,
  `GROQ_API_KEY=...`, `GOOGLE_AI_API_KEY=...`), then restart the server.
  Keys are never sent to the browser.
- **Store**: searches under 2 characters show featured packages. Installs and
  removals run as jobs; follow them on the job card or the Activity page.
- **Configuration**: every preference lives only in the browser you are using
  (localStorage; wallpaper in IndexedDB, max. 12 MB) — never on the server.
  Export produces JSON you can move to another browser; Import validates the
  file and shows a summary before applying anything.

## Server configuration

| Flag | Default | Description |
| --- | --- | --- |
| `--host` | `127.0.0.1` | Bind interface. Anything beyond localhost requires `--token`. |
| `--port` | `8099` | HTTP port. |
| `--token` | — | Access token (header `X-Node-Token`, cookie `poketto_token`, or `?token=` query). Required for non-localhost hosts. |

`PREFIX` (where Termux keeps `pkg`/`sv`) is honored when set. Otherwise
setup.sh reads `HOST`, `PORT`, and `TOKEN` from the environment.

Optional per-page requirements: **Services** needs runit (`sv status`; on
Termux, the `termux-services` package); **Store** needs `pkg`/`apt-cache`
(bundled with Termux). Elsewhere both degrade gracefully — the rest of the
dashboard still works.

## Security

PokettoNode gives whoever can sign in a login shell on your phone, so treat
the token like a password.

- **Local by default.** The server binds to `127.0.0.1`. Binding anywhere
  else requires a token, and browsers are sent to a login page first.
- **Accounts first.** The first visit to a fresh server walks you through
  creating a username/password account (PBKDF2-hashed in
  `~/.local/state/pokettonode/users.json`). Afterwards you sign in with it;
  the token remains as an API credential and a recovery fallback, and
  `python3 node.py --create-user NAME` manages accounts from Termux.
- **Sessions, not master tokens.** Signing out (Configuration → Sign out)
  invalidates the session server-side. Signing in (or opening `?token=...` once)
  issues a random session cookie (7 days, HttpOnly, `Secure` under HTTPS).
  The master token itself is never stored in a cookie. Comparisons are
  constant-time, and 5 wrong attempts from one IP lock logins for 60 seconds.
- **Responses are locked down**: a Content-Security-Policy, `nosniff`,
  `no-referrer` (so the token never leaks via referral headers), and
  frame-blocking headers are sent on every reply.
- **Files stay home.** The file browser and downloads cannot leave `$HOME`
  (`..` and symlink escapes are rejected; downloads capped at 64 MB).
- The API (`/api/*`, console websocket included) requires the session, the
  `X-Node-Token` header, or the token query when a token is set.

### Putting it online

The server speaks HTTPS when given `--tls-cert/--tls-key`. The easiest safe
setup on your own network is one command:

```bash
./setup.sh --online
```

That binds `0.0.0.0`, reuses or generates a random token in `.token`
(mode 600, printed once) as a fallback credential, and generates a
self-signed certificate under
`~/.local/state/pokettonode/tls/`. Expect one browser warning for the
self-signed cert — it encrypts the traffic but does not prove identity.

For anything beyond your trusted LAN, do not port-forward this server.
Put it behind a private network instead — Tailscale, WireGuard, an SSH
tunnel (`ssh -L 8099:127.0.0.1:8099 ...`), or a tunnel like Cloudflare
Tunnel — and keep the bind on `127.0.0.1`. A token sent over plain HTTP on
a shared network can be sniffed by anyone on that network.

#### Cloudflare Tunnel with your own domain

The phone needs no inbound ports: `cloudflared` dials out to Cloudflare,
which terminates HTTPS for your domain and forwards to the phone.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open
   **Zero Trust → Networks → Tunnels** and create a tunnel (name it
   anything, e.g. `pokettonode`). Copy the connector token.
2. On the phone, install the connector and save the token (mode 600):
   ```bash
   curl -fsSL -o $PREFIX/bin/cloudflared \
     https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64
   chmod +x $PREFIX/bin/cloudflared
   mkdir -p ~/.local/state/pokettonode
   printf %s 'PASTE_TOKEN_HERE' > ~/.local/state/pokettonode/cloudflare.token
   chmod 600 ~/.local/state/pokettonode/cloudflare.token
   ```
3. Run PokettoNode bound to localhost only, then start the tunnel:
   ```bash
   cd ~/pokettonode && ./setup.sh
   setsid cloudflared tunnel --no-autoupdate run \
     --token "$(cat ~/.local/state/pokettonode/cloudflare.token)" \
     > cloudflared.log 2>&1 < /dev/null &
   ```
4. Back in the tunnel settings, add a **Public Hostname**:
   subdomain `node` on your domain → service `http://127.0.0.1:8099`.
   (Or `https://127.0.0.1:8099` if the server runs `--online`, with
   *No TLS Verify* enabled under the hostname's TLS settings.)
   DNS is created automatically. Open `https://node.<your-domain>` and
   sign in with your account — no certificate warnings.

To survive reboots, run the server with `./setup.sh --boot` and put an
equivalent `cloudflared ... run --token ...` loop in
`~/.termux/boot/`. Revoke access anytime by deleting the tunnel in the
dashboard.

## Architecture

```
Browser ──HTTP──▶ node.py (ThreadingHTTPServer, stdlib only)
   │                ├─ Collector: samples /proc + sysfs every 2 s (180 points)
   │                ├─ Store: `pkg install/remove` jobs on background threads
   │                └─ /console/ws: pty + login shell per tab (websocket)
   └── web/  static, no build: index.html, app.css, app.js, charts.js
```

- `node.py` — the whole backend in one stdlib Python file: JSON API, static
  file serving, package store, and the console websocket (pty).
- `web/index.html` — structure of all seven views plus the import dialog.
- `web/app.js` — hash routing (`#/overview` … `#/console`), API polling,
  settings, and the console tab manager.
- `web/charts.js` — dependency-free SVG charts (line/bars/rings), colored via
  theme CSS variables.
- `web/app.css` — monochrome Material 3 design tokens; the accent color only
  ever tints controls, never data.
- `web/vendor/` — xterm.js and Font Awesome vendored in, so nothing needs a
  CDN (complete files including their licenses).

Charts always start short after a restart and fill up over about 6 minutes
(180 samples × 2 s). That is the real behavior, not a bug.

## Repository structure

```
pokettonode/
├── node.py            # server (Python standard library only)
├── setup.sh           # idempotent installer + launcher
├── README.md
├── LICENSE            # MIT (vendored components keep their own licenses)
├── docs/screenshots/  # screenshots used in this README
└── web/
    ├── index.html
    ├── app.js
    ├── app.css
    ├── charts.js
    ├── fonts/         # Roboto variable fonts (woff2)
    └── vendor/        # xterm.js, Font Awesome
```

## Troubleshooting

- **`Address already in use`** — an old instance is still running.
  `./setup.sh --stop`, then `./setup.sh` again, or `kill $(cat server.pid)`.
- **Blank page / "device unreachable"** — the server is not running or it is on
  a different port. Check `cat server.log`.
- **Console: "connection lost"** — the session was refused (more than 6
  sessions, wrong token, or a foreign origin). Close other tabs and retry.
- **CPU/charts look empty at first** — normal; history fills over ~6 minutes.
  Some metrics are always empty because Android 14 blocks them for regular
  apps (`/proc/stat`, `/proc/loadavg`, listening-port lists).
- **Cannot open it from a laptop** — the server binds to localhost only. Use
  the SSH tunnel (see Quick start) or `HOST=0.0.0.0` + `TOKEN=...`.

## License and credits

PokettoNode's own code is released under the **MIT License** — see
[LICENSE](LICENSE).

Vendored components (each under its own license):

- [xterm.js](https://github.com/xtermjs/xterm.js) — MIT (`web/vendor/xterm/LICENSE`)
- [Font Awesome Free 6.7.2](https://fontawesome.com) — icons CC BY 4.0, fonts SIL OFL 1.1
- [Roboto & Roboto Mono](https://fonts.google.com) — Apache License 2.0
