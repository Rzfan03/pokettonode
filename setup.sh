#!/bin/sh
# pokettonode installer/launcher. Idempotent: safe to run again.
#
#   ./setup.sh                                  # install if needed, start on 127.0.0.1:8099
#   HOST=0.0.0.0 TOKEN=secret ./setup.sh        # reachable from LAN (token required)
#   ./setup.sh --no-start                       # only check/install Python
#   ./setup.sh --stop                           # stop the running server
#   ./setup.sh --boot                           # Termux:Boot auto-start on boot (bakes HOST/PORT/TOKEN)
#   ./setup.sh --unboot                         # remove the boot script
set -eu

cd "$(dirname "$0")"
HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-8099}"
TOKEN="${TOKEN:-}"
PID_FILE="server.pid"
LOG_FILE="server.log"
START=1
BOOT=0

for arg in "$@"; do
  case "$arg" in
    --no-start) START=0 ;;
    --boot) BOOT=1 ;;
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
      sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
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

# --- Termux:Boot auto-start ---------------------------------------------------
if [ "$BOOT" = 1 ]; then
  if command -v pkg >/dev/null 2>&1 || [ -d "${PREFIX:-/nonexistent}/bin" ]; then
    mkdir -p "$HOME/.termux/boot"
    BOOT_HOST="$HOST" BOOT_PORT="$PORT" BOOT_TOKEN="$TOKEN" BOOT_DIR="$PWD" \
    BOOT_PY="$(command -v python3)" BOOT_BASH="$(command -v bash || echo /data/data/com.termux/files/usr/bin/bash)" \
    BOOT_OUT="$HOME/.termux/boot/pokettonode" python3 -c '
import os, shlex
e = os.environ
args = "--host " + shlex.quote(e["BOOT_HOST"]) + " --port " + shlex.quote(e["BOOT_PORT"])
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
  setsid python3 node.py --host "$HOST" --port "$PORT" --token "$TOKEN" >"$LOG_FILE" 2>&1 < /dev/null &
else
  setsid python3 node.py --host "$HOST" --port "$PORT" >"$LOG_FILE" 2>&1 < /dev/null &
fi
echo $! > "$PID_FILE"
sleep 1

# Health check with Python itself (no curl/wget needed). Login shells on some
# systems lack setsid in PATH; if the pid died, fall back to nohup.
if ! kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  if [ -n "$TOKEN" ]; then
    nohup python3 node.py --host "$HOST" --port "$PORT" --token "$TOKEN" >"$LOG_FILE" 2>&1 < /dev/null &
  else
    nohup python3 node.py --host "$HOST" --port "$PORT" >"$LOG_FILE" 2>&1 < /dev/null &
  fi
  echo $! > "$PID_FILE"
  sleep 1
fi

URL="http://$HOST:$PORT"
[ -n "$TOKEN" ] && URL="$URL/?token=$TOKEN"
attempt=0
while [ $attempt -lt 10 ]; do
  if URL_CHECK="$URL" python3 -c '
import os, sys, urllib.request
try:
    sys.exit(0 if urllib.request.urlopen(os.environ["URL_CHECK"], timeout=2).status == 200 else 1)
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
echo "  log:   $LOG_FILE"
echo "  stop:  kill \"\$(cat $PID_FILE)\"   or   ./setup.sh --stop"
case "$HOST" in
  127.0.0.1|localhost|::1)
    echo "  note: reachable only from this device. For LAN/other devices:"
    echo "        HOST=0.0.0.0 TOKEN=long-secret ./setup.sh"
    ;;
esac
