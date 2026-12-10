#!/bin/sh
# pokettonode installer/launcher. Idempotent: safe to run again.
#
#   ./setup.sh                                  # install if needed, start on 127.0.0.1:8099
#   HOST=0.0.0.0 TOKEN=secret ./setup.sh        # reachable from LAN (token required)
#   ./setup.sh --no-start                       # only check/install Python
#   ./setup.sh --stop                           # stop the running server
#   ./setup.sh --boot                           # Termux:Boot auto-start on boot (bakes HOST/PORT/TOKEN)
#   ./setup.sh --unboot                         # remove the boot script
#   ./setup.sh --https                          # serve HTTPS with a self-signed cert (auto-generated)
#   ./setup.sh --online                         # LAN-ready: 0.0.0.0 + generated token (.token) + HTTPS
set -eu

cd "$(dirname "$0")"
HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-8099}"
TOKEN="${TOKEN:-}"
PID_FILE="server.pid"
LOG_FILE="server.log"
START=1
BOOT=0
HTTPS=0
ONLINE=0
TLS_ARGS=""

for arg in "$@"; do
  case "$arg" in
    --no-start) START=0 ;;
    --boot) BOOT=1 ;;
    --https) HTTPS=1 ;;
    --online) ONLINE=1 ;;
    --unboot)
      boot_file="$HOME/.termux/boot/pokettonode"
      if [ -f "$boot_file" ]; then
        rm -f "$boot_file"
        echo "removed $boot_file"
      else
        echo "no boot script installed"
      fi
      exit 0
      ;;
    --stop)
      if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
        kill "$(cat "$PID_FILE")"
        echo "stopped (pid $(cat "$PID_FILE"))"
      else
        echo "not running"
      fi
      exit 0
      ;;
    --help|-h)
      sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

die() { echo "error: $*" >&2; exit 1; }

# --- Python >= 3.10 -----------------------------------------------------------
python_ok() {
  command -v python3 >/dev/null 2>&1 || return 1
  python3 -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)' 2>/dev/null
}

if ! python_ok; then
  echo "Python 3.10+ not found, installing..."
  if command -v pkg >/dev/null 2>&1; then          # Termux
    pkg install -y python
  elif command -v apt-get >/dev/null 2>&1; then    # Debian/Ubuntu
    apt-get update -qq && apt-get install -y -qq python3
  else
    die "install Python 3.10+ first (https://www.python.org/downloads/), then re-run"
  fi
fi
python_ok || die "python3 is older than 3.10; pokettonode needs 3.10+"
echo "python: $(python3 --version)"

[ -f node.py ] && [ -f web/index.html ] || die "run this from the pokettonode directory (node.py + web/ not found)"
python3 -m py_compile node.py || die "node.py does not compile"
echo "files: ok"

# In Termux the Store/Services pages use pkg/sv when present; both are
# optional and the dashboard works without them.
if command -v pkg >/dev/null 2>&1; then
  for tool in pkg; do
    command -v "$tool" >/dev/null 2>&1 || pkg install -y "$tool"
  done
fi

# --- online mode: LAN bind + saved token + HTTPS -------------------------------
if [ "$ONLINE" = 1 ]; then
  HTTPS=1
  case "$HOST" in
    127.0.0.1|localhost|::1) HOST=0.0.0.0 ;;
  esac
  if [ -z "$TOKEN" ]; then
    if [ -f .token ]; then
      TOKEN="$(cat .token)"
      echo "online: using token from .token"
    else
      TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
      printf %s "$TOKEN" > .token
      chmod 600 .token
      echo "online: generated token (also saved in .token, mode 600):"
      echo "  $TOKEN"
    fi
  fi
fi

if [ "$HTTPS" = 1 ]; then
  TLS_DIR="$HOME/.local/state/pokettonode/tls"
  TLS_CERT="$TLS_DIR/cert.pem"
  TLS_KEY="$TLS_DIR/key.pem"
  if ! command -v openssl >/dev/null 2>&1; then
    echo "https: openssl not found, installing..."
    if command -v pkg >/dev/null 2>&1; then
      pkg install -y openssl-tool >/dev/null 2>&1 || pkg install -y openssl >/dev/null 2>&1 || true
    elif command -v apt-get >/dev/null 2>&1; then
      apt-get install -y -qq openssl >/dev/null 2>&1 || true
    fi
  fi
  command -v openssl >/dev/null 2>&1 || die "openssl is required for HTTPS; install it or use an SSH tunnel instead"
  if [ ! -f "$TLS_CERT" ] || [ ! -f "$TLS_KEY" ]; then
    mkdir -p "$TLS_DIR"
    chmod 700 "$TLS_DIR"
    SAN="IP:127.0.0.1,DNS:localhost"
    case "$HOST" in
      *[!0-9.]*) ;;
      *) SAN="$SAN,IP:$HOST" ;;
    esac
    openssl req -x509 -newkey rsa:2048 -nodes -days 825 \
      -keyout "$TLS_KEY" -out "$TLS_CERT" \
      -subj "/CN=pokettonode" -addext "subjectAltName=$SAN" 2>/dev/null \
      || die "openssl failed to generate a certificate"
    chmod 600 "$TLS_KEY"
    echo "https: self-signed certificate generated in $TLS_DIR"
  fi
  TLS_ARGS="--tls-cert $TLS_CERT --tls-key $TLS_KEY"
fi

# --- Termux:Boot auto-start ---------------------------------------------------
if [ "$BOOT" = 1 ]; then
  if command -v pkg >/dev/null 2>&1 || [ -d "${PREFIX:-/nonexistent}/bin" ]; then
    mkdir -p "$HOME/.termux/boot"
    BOOT_HOST="$HOST" BOOT_PORT="$PORT" BOOT_TOKEN="$TOKEN" BOOT_DIR="$PWD" \
    BOOT_PY="$(command -v python3)" BOOT_BASH="$(command -v bash || echo /data/data/com.termux/files/usr/bin/bash)" \
    BOOT_TLS_CERT="${TLS_CERT:-}" BOOT_TLS_KEY="${TLS_KEY:-}" \
    BOOT_OUT="$HOME/.termux/boot/pokettonode" python3 -c '
import os, shlex
e = os.environ
args = "--host " + shlex.quote(e["BOOT_HOST"]) + " --port " + shlex.quote(e["BOOT_PORT"])
if e["BOOT_TLS_CERT"] and e["BOOT_TLS_KEY"]:
    args += " --tls-cert " + shlex.quote(e["BOOT_TLS_CERT"]) + " --tls-key " + shlex.quote(e["BOOT_TLS_KEY"])
if e["BOOT_TOKEN"]:
    args += " --token " + shlex.quote(e["BOOT_TOKEN"])
lines = [
    "#!" + e["BOOT_BASH"],
    "# pokettonode auto-start (installed by setup.sh --boot)",
    "cd " + shlex.quote(e["BOOT_DIR"]) + " || exit 1",
    "setsid " + shlex.quote(e["BOOT_PY"]) + " node.py " + args + " > server.log 2>&1 < /dev/null &",
    "echo $! > server.pid",
]
open(e["BOOT_OUT"], "w").write("\n".join(lines) + "\n")
'
    chmod +x "$HOME/.termux/boot/pokettonode"
    echo "boot: installed $HOME/.termux/boot/pokettonode (needs the Termux:Boot app)"
  else
    echo "boot: skipped (Termux:Boot is Termux-only; on Linux use systemd or cron)"
  fi
fi

[ "$START" = 1 ] || { echo "ready. start anytime with: python3 node.py --port $PORT"; exit 0; }

# --- refuse non-localhost without a token (same rule as the server) ----------
case "$HOST" in
  127.0.0.1|localhost|::1) ;;
  *)
    [ -n "$TOKEN" ] || die "binding $HOST needs TOKEN, e.g. HOST=0.0.0.0 TOKEN=long-secret ./setup.sh"
    ;;
esac

# --- stop a previous instance from this directory ----------------------------
if [ -f "$PID_FILE" ]; then
  old="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$old" ] && kill -0 "$old" 2>/dev/null; then
    kill "$old" && sleep 1
    echo "restarting (old pid $old)"
  fi
fi

# --- start -------------------------------------------------------------------
if [ -n "$TOKEN" ]; then
  setsid python3 node.py --host "$HOST" --port "$PORT" $TLS_ARGS --token "$TOKEN" >"$LOG_FILE" 2>&1 < /dev/null &
else
  setsid python3 node.py --host "$HOST" --port "$PORT" $TLS_ARGS >"$LOG_FILE" 2>&1 < /dev/null &
fi
echo $! > "$PID_FILE"
sleep 1

# Health check with Python itself (no curl/wget needed). Login shells on some
# systems lack setsid in PATH; if the pid died, fall back to nohup.
if ! kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  if [ -n "$TOKEN" ]; then
    nohup python3 node.py --host "$HOST" --port "$PORT" $TLS_ARGS --token "$TOKEN" >"$LOG_FILE" 2>&1 < /dev/null &
  else
    nohup python3 node.py --host "$HOST" --port "$PORT" $TLS_ARGS >"$LOG_FILE" 2>&1 < /dev/null &
  fi
  echo $! > "$PID_FILE"
  sleep 1
fi

# 0.0.0.0 is a bind address a browser cannot open; display loopback instead.
URL_HOST="$HOST"
[ "$HOST" = "0.0.0.0" ] && URL_HOST="127.0.0.1"
if [ "$HTTPS" = 1 ]; then URL="https://$URL_HOST:$PORT"; else URL="http://$URL_HOST:$PORT"; fi
attempt=0
while [ $attempt -lt 10 ]; do
  if URL_CHECK="$URL" python3 -c '
import os, ssl, sys, urllib.request
ctx = ssl._create_unverified_context()
try:
    sys.exit(0 if urllib.request.urlopen(os.environ["URL_CHECK"], timeout=2, context=ctx).status == 200 else 1)
except Exception:
    sys.exit(1)
' 2>/dev/null; then
    break
  fi
  attempt=$((attempt + 1))
  sleep 1
done
kill -0 "$(cat "$PID_FILE")" 2>/dev/null || die "server exited during startup; see $LOG_FILE"

echo ""
echo "pokettonode is running (pid $(cat "$PID_FILE"))"
echo "  open:  $URL"
[ -n "$TOKEN" ] && echo "  sign in:  enter your token on the login page"
[ "$ONLINE" = 1 ] && echo "  warning:  online mode exposes a login shell to your network. Prefer a VPN or tunnel for permanent access (see README - Security)."
[ "$HTTPS" = 1 ] && echo "  note:     self-signed certificate - your browser will warn once; that is expected."
echo "  log:   $LOG_FILE"
echo "  stop:  kill \"\$(cat $PID_FILE)\"   or   ./setup.sh --stop"
case "$HOST" in
  127.0.0.1|localhost|::1)
    echo "  note: reachable only from this device. For LAN/other devices:"
    echo "        HOST=0.0.0.0 TOKEN=long-secret ./setup.sh"
    ;;
esac
