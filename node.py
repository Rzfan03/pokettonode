#!/usr/bin/env python3
"""pokettonode server: stdlib only, runs anywhere Python 3.10+ does.

All figures are read from the device itself (/proc, sysfs, sv, dpkg).
Android 14 blocks much of procfs for apps, so unreadable values stay empty
instead of being guessed.
"""

from __future__ import annotations

import argparse
import base64
import fcntl
import getpass
import hashlib
import http.client
import hmac
import mimetypes
import json
import os
import pty
import re
import resource
import secrets
import shlex
import select
import shutil
import signal
import socket
import ssl
import struct
import subprocess
import sys
import termios
import threading
import urllib.error
import urllib.request
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlparse

PREFIX = os.environ.get("PREFIX", "/data/data/com.termux/files/usr")
HOME = os.path.expanduser("~")
WEB_ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
STATE_DIR = os.path.join(HOME, ".local", "state", "pokettonode")
SAMPLE_INTERVAL = 2.0
HISTORY = 180  # 2s * 180 = 6 minutes

PKG_NAME = re.compile(r"^[a-z0-9][a-z0-9+.-]{0,63}$")

# One-tap installs in the store.
FEATURED = [
    ("nginx", "Static web server and reverse proxy"),
    ("nodejs-lts", "Node.js LTS runtime"),
    ("python", "Python 3 interpreter"),
    ("git", "Version control"),
    ("tmux", "Terminal multiplexer, keeps sessions alive"),
    ("cronie", "Cron scheduler"),
    ("rsync", "Fast incremental file transfer"),
    ("sqlite", "Embedded SQL database"),
    ("jq", "JSON processor for shell pipelines"),
    ("openssh", "SSH client and server"),
]


# AI coding agents and similar tools that live outside the Termux repo.
# Installs run their official channels (npm / pip / installer script).
EXTERNAL_APPS = [
    {"id": "opencode", "name": "OpenCode", "description": "AI coding agent in your terminal", "method": "npm", "spec": "opencode-ai", "detect": "opencode", "url": "https://opencode.ai"},
    {"id": "claude-code", "name": "Claude Code", "description": "Anthropic's terminal coding agent", "method": "npm", "spec": "@anthropic-ai/claude-code", "detect": "claude", "url": "https://claude.com/product/claude-code"},
    {"id": "codex", "name": "Codex", "description": "OpenAI's terminal coding agent", "method": "npm", "spec": "@openai/codex", "detect": "codex", "url": "https://developers.openai.com/codex"},
    {"id": "gemini-cli", "name": "Gemini CLI", "description": "Google's terminal AI assistant", "method": "npm", "spec": "@google/gemini-cli", "detect": "gemini", "url": "https://geminicli.com"},
    {"id": "goose", "name": "Goose", "description": "Block's open-source AI agent", "method": "script", "spec": "https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh", "detect": "goose", "binary": "~/.local/bin/goose", "url": "https://goose-docs.ai"},
    {"id": "aider", "name": "Aider", "description": "AI pair programming in your terminal", "method": "pip", "spec": "aider-chat", "detect": "aider", "url": "https://aider.chat"},
]


def external_catalog() -> list[dict]:
    return [
        {
            "name": a["id"],
            "label": a["name"],
            "description": a["description"],
            "external": True,
            "method": a["method"],
            "url": a["url"],
        }
        for a in EXTERNAL_APPS
    ]


def external_entry(entry_id: str) -> dict | None:
    return next((a for a in EXTERNAL_APPS if a["id"] == entry_id), None)


def external_installed(entry_id: str) -> bool:
    entry = external_entry(entry_id)
    if entry is None:
        return False
    if shutil.which(entry["detect"]):
        return True
    for cand in (
        os.path.join(HOME, ".local", "bin", entry["detect"]),
        os.path.join(PREFIX, "bin", entry["detect"]),
    ):
        if os.path.isfile(cand) and os.access(cand, os.X_OK):
            return True
    return False


def external_command(entry: dict, action: str) -> list[str]:
    if entry["method"] == "npm":
        return ["npm", action, "-g", entry["spec"]] if action == "install" else ["npm", "uninstall", "-g", entry["spec"]]
    if entry["method"] == "pip":
        return ["pip", action, entry["spec"]] if action == "install" else ["pip", "uninstall", "-y", entry["spec"]]
    if action == "install":
        return ["bash", "-c", f"curl -fsSL {shlex.quote(entry['spec'])} | bash"]
    return ["rm", "-f", os.path.expanduser(entry.get("binary", f"~/.local/bin/{entry['detect']}"))]


# --- system readers ---


def read_text(path: str) -> str | None:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            return fh.read()
    except OSError:
        return None


def run(cmd: list[str], timeout: float = 8.0) -> tuple[int, str]:
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            env={**os.environ, "SVDIR": os.path.join(PREFIX, "var", "service")},
        )
        return proc.returncode, (proc.stdout or "") + (proc.stderr or "")
    except (OSError, subprocess.SubprocessError) as exc:
        return 127, str(exc)


def proc_pids() -> list[int]:
    pids = []
    try:
        for name in os.listdir("/proc"):
            if name.isdigit():
                pids.append(int(name))
    except OSError:
        pass
    return pids


def proc_stat(pid: int) -> tuple[str, int, int, int] | None:
    """Return (comm, utime+stime jiffies, rss pages, ppid) for one pid."""
    raw = read_text(f"/proc/{pid}/stat")
    if not raw:
        return None
    try:
        head, rest = raw.rsplit(")", 1)
        comm = head.split("(", 1)[1]
        parts = rest.split()
        cpu = int(parts[11]) + int(parts[12])
        rss = int(parts[21])
        ppid = int(parts[1])
        return comm, cpu, rss, ppid
    except (IndexError, ValueError):
        return None


def calibrate_hz() -> int:
    """Derive USER_HZ so jiffies can be turned into seconds without guessing."""
    def self_cpu() -> int:
        st = proc_stat(os.getpid())
        return st[1] if st else 0

    j0, r0 = self_cpu(), resource.getrusage(resource.RUSAGE_SELF)
    t0 = time.monotonic()
    end = t0 + 0.2
    while time.monotonic() < end:
        pass
    j1, r1 = self_cpu(), resource.getrusage(resource.RUSAGE_SELF)
    wall = time.monotonic() - t0
    cpu = (r1.ru_utime + r1.ru_stime) - (r0.ru_utime + r0.ru_stime)
    if j1 > j0 and cpu > 0.01 and wall > 0:
        guess = (j1 - j0) / cpu
        for candidate in (100, 200, 250, 300):
            if abs(guess - candidate) < candidate * 0.25:
                return candidate
    return 100


def read_meminfo() -> dict:
    raw = read_text("/proc/meminfo") or ""
    values = {}
    for line in raw.splitlines():
        if ":" in line:
            key, _, rest = line.partition(":")
            num = rest.strip().split(" ")[0]
            if num.isdigit():
                values[key] = int(num) * 1024
    total = values.get("MemTotal", 0)
    avail = values.get("MemAvailable", values.get("MemFree", 0))
    swap_total = values.get("SwapTotal", 0)
    swap_free = values.get("SwapFree", 0)
    return {
        "total": total,
        "used": max(total - avail, 0),
        "available": avail,
        "cached": values.get("Cached", 0),
        "swap_total": swap_total,
        "swap_used": max(swap_total - swap_free, 0),
    }


def read_disk() -> dict:
    st = os.statvfs(HOME)
    total = st.f_blocks * st.f_frsize
    free = st.f_bfree * st.f_frsize
    avail = st.f_bavail * st.f_frsize
    return {"total": total, "used": total - free, "free": avail}


def read_cores() -> dict:
    base = "/sys/devices/system/cpu"
    freqs, maxes = [], []
    for idx in range(64):
        cur = read_text(f"{base}/cpu{idx}/cpufreq/scaling_cur_freq")
        if cur is None:
            continue
        freqs.append(int(cur.strip()) * 1000)
        top = read_text(f"{base}/cpu{idx}/cpufreq/cpuinfo_max_freq")
        maxes.append(int(top.strip()) * 1000 if top else 0)
    if not freqs:
        online = read_text(f"{base}/online") or ""
        count = len(online.replace("-", " ").split()) or os.cpu_count() or 0
        return {"count": count, "freqs": [0] * count, "max": 0}
    return {"count": len(freqs), "freqs": freqs, "max": max(maxes) if maxes else 0}


def read_net() -> list[dict]:
    code, out = run(["ifconfig"], timeout=4)
    if code != 0:
        return []
    nets, current = [], None
    for line in out.splitlines():
        if re.match(r"^[a-z]", line):
            current = line.split(":")[0].split(" ")[0]
            if current == "lo":
                current = None
        elif current and "inet " in line:
            ip = line.split("inet ", 1)[1].split(" ")[0]
            nets.append({"iface": current, "ip": ip})
            current = None
    return nets


def read_services() -> list[dict]:
    svdir = os.path.join(PREFIX, "var", "service")
    try:
        names = sorted(n for n in os.listdir(svdir) if os.path.isdir(os.path.join(svdir, n)))
    except OSError:
        return []
    services = []
    for name in names:
        code, out = run(["sv", "status", name], timeout=4)
        state, pid, since = "unknown", None, None
        match = re.match(r"(run|down|finish|once):\s+\S+:\s+(?:\(pid (\d+)\)\s+(\d+)s|.*normally up|.*not running)", out.strip())
        if out.startswith("run:"):
            state = "running"
        elif out.startswith("down:"):
            state = "stopped"
        if match:
            pid = int(match.group(2)) if match.group(2) else None
            since = int(match.group(3)) if match.group(3) else None
        services.append(
            {
                "name": name,
                "state": state,
                "pid": pid,
                "up_seconds": since,
                "supervised": True,
                "raw": out.strip(),
            }
        )
    return services


def read_identity() -> dict:
    def prop(key: str) -> str:
        code, out = run(["getprop", key], timeout=3)
        return out.strip() if code == 0 else ""

    uname = os.uname()
    return {
        "model": prop("ro.product.model") or "unknown",
        "android": prop("ro.build.version.release") or uname.release,
        "kernel": uname.release,
        "machine": uname.machine,
        "hostname": uname.nodename,
        "runtime": "Termux",
    }


def count_sessions() -> int:
    """One sshd-session child of the main sshd daemon per connection."""
    stats = {pid: proc_stat(pid) for pid in proc_pids()}
    daemons = {pid for pid, st in stats.items() if st and st[0] == "sshd"}
    return sum(
        1
        for st in stats.values()
        if st and st[0] == "sshd-session" and st[3] in daemons
    )


def top_processes(limit: int = 6) -> list[dict]:
    rows = []
    for pid in proc_pids():
        st = proc_stat(pid)
        if not st:
            continue
        comm, _cpu, rss, _ppid = st
        if rss <= 0:
            continue
        rows.append({"pid": pid, "name": comm, "rss": rss * os.sysconf("SC_PAGE_SIZE")})
    rows.sort(key=lambda r: r["rss"], reverse=True)
    return rows[:limit]


class Collector:
    """Samples the device on a fixed interval and keeps a short history."""

    def __init__(self) -> None:
        self.hz = calibrate_hz()
        self.lock = threading.Lock()
        self.history: deque[dict] = deque(maxlen=HISTORY)
        self.snapshot: dict = {}
        self._prev_cpu = self._total_cpu()
        self._prev_at = time.monotonic()
        self._identity = read_identity()
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def _total_cpu(self) -> int:
        total = 0
        for pid in proc_pids():
            st = proc_stat(pid)
            if st:
                total += st[1]
        return total

    def _loop(self) -> None:
        while True:
            try:
                self._sample()
            except Exception as exc:  # never let the sampler die
                print(f"sample error: {exc}", file=sys.stderr, flush=True)
            time.sleep(SAMPLE_INTERVAL)

    def _sample(self) -> None:
        now = time.monotonic()
        jiffies = self._total_cpu()
        delta_j = max(jiffies - self._prev_cpu, 0)
        delta_t = max(now - self._prev_at, 0.001)
        self._prev_cpu, self._prev_at = jiffies, now
        # Only processes this account can read; Android hides the rest of procfs.
        usage = min((delta_j / self.hz) / delta_t * 100.0, 100.0)

        mem = read_meminfo()
        cores = read_cores()
        point = {"t": int(time.time()), "cpu": round(usage, 1), "mem": round(mem["used"] / max(mem["total"], 1) * 100, 1)}

        snapshot = {
            "identity": self._identity,
            "uptime": int(time.clock_gettime(time.CLOCK_BOOTTIME)),
            "boot_at": int(time.time() - time.clock_gettime(time.CLOCK_BOOTTIME)),
            "mem": mem,
            "disk": read_disk(),
            "cpu": {**cores, "usage": round(usage, 1), "processes": len(proc_pids())},
            "services": read_services(),
            "ssh_sessions": count_sessions(),
            "net": read_net(),
            "top": top_processes(),
            "sampled_at": int(time.time()),
        }
        with self.lock:
            self.snapshot = snapshot
            self.history.append(point)

    def get(self) -> dict:
        with self.lock:
            return {"snapshot": self.snapshot, "series": list(self.history)}


# --- package store ---

JOBS: deque[dict] = deque(maxlen=40)
JOBS_LOCK = threading.Lock()

# Login sessions and throttling. SESSIONS maps session id -> expiry (epoch).
AUTH_LOCK = threading.Lock()
SESSIONS: dict[str, float] = {}
FAILED_LOGINS: dict[str, dict] = {}
SESSION_TTL = 7 * 86400
LOGIN_MAX_FAILS = 5
LOGIN_LOCKOUT_SECONDS = 60

_INSTALLED_CACHE: dict = {"at": 0.0, "names": set()}
_SEARCH_CACHE: dict[str, tuple[float, list]] = {}


def installed_names() -> set[str]:
    now = time.time()
    if now - _INSTALLED_CACHE["at"] > 60:
        _INSTALLED_CACHE["names"] = {row["name"] for row in installed_packages()}
        _INSTALLED_CACHE["at"] = now
    return _INSTALLED_CACHE["names"]


def installed_packages() -> list[dict]:
    code, out = run(["dpkg-query", "-W", "-f=${Package}\t${Version}\t${Status}\n"], timeout=20)
    rows = []
    for line in out.splitlines():
        parts = line.split("\t")
        if len(parts) != 3:
            continue
        name, version, status = parts
        if not status.endswith("installed"):
            continue
        if name.endswith(":arm64") or name.endswith(":all"):
            name = name.split(":")[0]
        rows.append({"name": name, "version": version, "installed": True})
    rows.sort(key=lambda r: r["name"])
    return rows


def _mark_installed(rows: list[dict]) -> list[dict]:
    names = installed_names()
    for row in rows:
        if row.get("external"):
            row["installed"] = external_installed(row["name"])
        else:
            row["installed"] = row["name"] in names
    return rows


def search_packages(query: str) -> list[dict]:
    query = query.strip()
    cached = _SEARCH_CACHE.get(query)
    if cached and time.time() - cached[0] < 300:
        return cached[1]

    if not query:
        names = [name for name, _desc in FEATURED]
        code, out = run(["apt-cache", "show"] + names, timeout=20)
        described = {}
        current = None
        for line in out.splitlines():
            if line.startswith("Package:"):
                current = line.split(":", 1)[1].strip()
            elif line.startswith("Description-en:") or line.startswith("Description:"):
                if current and current not in described:
                    described[current] = line.split(":", 1)[1].strip()
        result = [
            {"name": name, "description": described.get(name, desc), "featured": True}
            for name, desc in FEATURED
        ] + external_catalog()
        _SEARCH_CACHE[query] = (time.time(), result)
        return result

    if len(query) < 2:
        return []
    code, out = run(["apt-cache", "search", "--names-only", query], timeout=25)
    rows = []
    for line in out.splitlines():
        name, _, description = line.partition(" - ")
        name = name.strip()
        if not name or not PKG_NAME.match(name):
            continue
        rows.append({"name": name, "description": description.strip()})
        if len(rows) >= 40:
            break
    needle = query.lower()
    matches = [r for r in external_catalog() if needle in r["name"] or needle in r["label"].lower()]
    rows = matches + rows
    _SEARCH_CACHE[query] = (time.time(), rows)
    return rows


def start_job(kind: str, package: str, source: str = "termux") -> dict:
    if source == "external":
        entry = external_entry(package)
        if entry is None:
            raise ValueError("unknown external package")
        label, target, channel = entry["name"], entry["id"], entry["method"]
    else:
        if not PKG_NAME.match(package):
            raise ValueError("invalid package name")
        label, target, channel = package, package, "termux"
    job = {
        "id": f"{int(time.time() * 1000)}",
        "kind": kind,
        "package": label,
        "target": target,
        "source": channel,
        "status": "running",
        "started_at": int(time.time()),
        "finished_at": None,
        "log": [],
    }
    with JOBS_LOCK:
        JOBS.appendleft(job)
    threading.Thread(target=_run_job, args=(job,), daemon=True).start()
    return job


def _run_job(job: dict) -> None:
    verb = "install" if job["kind"] == "install" else "uninstall"
    if job.get("source", "termux") == "termux":
        argv = ["pkg", verb, "-y", job["target"]]
    else:
        entry = external_entry(job["target"])
        if entry is None:
            job["log"].append("unknown external package")
            job["status"] = "failed"
            job["finished_at"] = int(time.time())
            return
        argv = external_command(entry, job["kind"])
    job["log"].append("$ " + " ".join(argv))
    local_bin = os.path.join(HOME, ".local", "bin")
    env = {
        **os.environ,
        "DEBIAN_FRONTEND": "noninteractive",
        "PATH": os.environ.get("PATH", "") + os.pathsep + local_bin,
    }
    try:
        proc = subprocess.Popen(
            argv,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
            env=env,
        )
        assert proc.stdout is not None
        for line in proc.stdout:
            line = line.rstrip()
            if line:
                job["log"].append(line)
                if len(job["log"]) > 300:
                    del job["log"][:100]
        job["status"] = "done" if proc.wait() == 0 else "failed"
    except OSError as exc:
        job["log"].append(str(exc))
        job["status"] = "failed"
    job["finished_at"] = int(time.time())
    _INSTALLED_CACHE["at"] = 0.0


LOG_FILES = {
    "server": os.path.join(os.path.dirname(os.path.abspath(__file__)), "server.log"),
    "sshd": os.path.join(PREFIX, "var", "log", "sv", "sshd", "current"),
}


def read_log(name: str, limit: int = 200) -> dict:
    path = LOG_FILES.get(name)
    if path is None:
        raise ValueError("unknown log")
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as fh:
            if size > 262144:
                fh.seek(size - 262144)
            text = fh.read().decode("utf-8", "replace")
    except OSError:
        return {"file": name, "available": False, "lines": []}
    return {"file": name, "available": True, "lines": text.splitlines()[-limit:]}


def read_cron() -> dict:
    if shutil.which("crontab") is None:
        return {"installed": False, "running": False, "lines": [], "hint": "Install cronie from the Store to schedule jobs."}
    code, out = run(["crontab", "-l"], timeout=5)
    lines = out.splitlines() if code == 0 else []
    running = any((proc_stat(pid) or ("",))[0] == "crond" for pid in proc_pids())
    return {"installed": True, "running": running, "lines": lines}


def jobs_snapshot() -> list[dict]:
    with JOBS_LOCK:
        return list(JOBS)


# --- files (read-only, confined to $HOME) ---

FILES_ROOT = os.path.realpath(HOME)
DOWNLOAD_MAX = 64 * 1024 * 1024


def _file_path(rel: str) -> str | None:
    """Resolve rel inside FILES_ROOT; None when it escapes (incl. via symlink)."""
    candidate = os.path.realpath(os.path.join(FILES_ROOT, rel or "."))
    if candidate != FILES_ROOT and not candidate.startswith(FILES_ROOT + os.sep):
        return None
    return candidate


def list_files(rel: str) -> dict | None:
    path = _file_path(rel)
    if path is None or not os.path.isdir(path):
        return None
    entries = []
    try:
        names = sorted(os.listdir(path), key=str.lower)
    except OSError:
        return None
    for name in names:
        full = os.path.join(path, name)
        try:
            st = os.stat(full)
        except OSError:
            continue
        is_dir = os.path.isdir(full)
        entries.append({
            "name": name,
            "type": "dir" if is_dir else "file",
            "size": None if is_dir else st.st_size,
            "modified": int(st.st_mtime),
        })
    rel_norm = os.path.relpath(path, FILES_ROOT)
    return {
        "path": "" if rel_norm == "." else rel_norm,
        "entries": entries,
    }


# --- accounts ---

USERS_FILE = os.path.join(STATE_DIR, "users.json")
PBKDF2_ITERATIONS = 310_000
_users_cache: dict = {"at": 0.0, "users": []}


def load_users() -> list[dict]:
    """Users from disk, re-read only when the file changes."""
    try:
        mtime = os.path.getmtime(USERS_FILE)
    except OSError:
        return []
    if mtime != _users_cache["at"]:
        try:
            with open(USERS_FILE, encoding="utf-8") as fh:
                data = json.load(fh)
            _users_cache["users"] = data.get("users", []) if isinstance(data, dict) else []
        except (OSError, ValueError):
            _users_cache["users"] = []
        _users_cache["at"] = mtime
    return _users_cache["users"]


def has_users() -> bool:
    return bool(load_users())


def save_users(users: list[dict]) -> None:
    os.makedirs(STATE_DIR, exist_ok=True)
    tmp = USERS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump({"version": 1, "users": users}, fh, indent=2)
    os.chmod(tmp, 0o600)
    os.replace(tmp, USERS_FILE)
    _users_cache["at"] = os.path.getmtime(USERS_FILE)
    _users_cache["users"] = users


def make_user(username: str, password: str) -> dict:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ITERATIONS)
    return {
        "username": username,
        "salt": salt.hex(),
        "hash": digest.hex(),
        "iterations": PBKDF2_ITERATIONS,
        "created": int(time.time()),
    }


def check_password(user: dict, password: str) -> bool:
    try:
        salt = bytes.fromhex(user["salt"])
        expected = bytes.fromhex(user["hash"])
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, int(user["iterations"]))
    except (KeyError, ValueError):
        return False
    return hmac.compare_digest(digest, expected)


def valid_username(name: str) -> bool:
    return bool(re.fullmatch(r"[A-Za-z0-9_.@-]{3,32}", name or ""))


def create_user(username: str, password: str) -> tuple[bool, str]:
    """Returns (ok, error). The first account may be created from the setup page."""
    if not valid_username(username):
        return False, "username must be 3-32 characters: letters, digits, . _ @ -"
    if len(password or "") < 8:
        return False, "password must be at least 8 characters"
    users = load_users()
    if any(u.get("username", "").lower() == username.lower() for u in users):
        return False, "that username is taken"
    users.append(make_user(username, password))
    save_users(users)
    return True, ""


def find_user(username: str) -> dict | None:
    name = (username or "").strip().lower()
    return next((u for u in load_users() if u.get("username", "").lower() == name), None)


# --- chat proxy (free AI APIs, keys stay on the phone) ---

CHAT_ENV_FILE = os.path.join(STATE_DIR, "chat.env")
CHAT_CACHE: dict = {"at": 0.0, "openrouter": []}
CHAT_ENV_KEYS = (
    "OPENROUTER_API_KEY", "OPENROUTER_BASE_URL", "GROQ_API_KEY", "GOOGLE_AI_API_KEY",
    "MISTRAL_API_KEY", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "OLLAMA_BASE_URL",
)


def chat_env() -> dict:
    """API keys from chat.env, overridden by real environment variables."""
    vals: dict[str, str] = {}
    try:
        with open(CHAT_ENV_FILE, encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                vals[key.strip()] = value.strip().strip('"').strip("'")
    except OSError:
        pass
    for key in CHAT_ENV_KEYS:
        if os.environ.get(key):
            vals[key] = os.environ[key]
    return vals


def _get_json(url: str, timeout: float = 8.0):
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8", "replace"))


def openrouter_models(env: dict) -> list[dict]:
    base = env.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/")
    now = time.time()
    if CHAT_CACHE["openrouter"] and now - CHAT_CACHE["at"] < 600 and env.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/") == base:
        return CHAT_CACHE["openrouter"]
    models = []
    try:
        data = _get_json(base + "/models").get("data", [])
        for m in data:
            if str(m.get("id", "")).endswith(":free"):
                models.append({"id": m["id"], "label": m.get("name") or m["id"]})
    except Exception:
        models = []
    CHAT_CACHE["at"] = now
    CHAT_CACHE["openrouter"] = models
    return models


def chat_providers() -> list[dict]:
    """Configured providers only; each entry keeps its key server-side."""
    env = chat_env()
    out: list[dict] = []

    def add(pid, label, base, models, key=None):
        if models:
            out.append({"id": pid, "label": label, "base_url": base.rstrip("/"), "key": key, "models": models})

    if env.get("OPENROUTER_API_KEY") or env.get("OPENROUTER_BASE_URL"):
        add("openrouter", "OpenRouter (free)", env.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1"),
            openrouter_models(env), env.get("OPENROUTER_API_KEY"))
    if env.get("GROQ_API_KEY"):
        add("groq", "Groq", "https://api.groq.com/openai/v1", [
            {"id": "llama-3.3-70b-versatile", "label": "Llama 3.3 70B"},
            {"id": "llama-3.1-8b-instant", "label": "Llama 3.1 8B instant"},
            {"id": "qwen-qwq-32b", "label": "Qwen QwQ 32B"},
        ], env["GROQ_API_KEY"])
    if env.get("GOOGLE_AI_API_KEY"):
        add("gemini", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", [
            {"id": "gemini-2.5-flash-lite", "label": "Gemini 2.5 Flash-Lite"},
            {"id": "gemini-2.5-flash", "label": "Gemini 2.5 Flash"},
            {"id": "gemini-2.0-flash", "label": "Gemini 2.0 Flash"},
        ], env["GOOGLE_AI_API_KEY"])
    if env.get("MISTRAL_API_KEY"):
        add("mistral", "Mistral", "https://api.mistral.ai/v1", [
            {"id": "mistral-small-latest", "label": "Mistral Small"},
            {"id": "ministral-8b-latest", "label": "Ministral 8B"},
            {"id": "codestral-latest", "label": "Codestral"},
        ], env["MISTRAL_API_KEY"])
    if env.get("CLOUDFLARE_API_TOKEN") and env.get("CLOUDFLARE_ACCOUNT_ID"):
        add("workersai", "Cloudflare Workers AI",
            f"https://api.cloudflare.com/client/v4/accounts/{env['CLOUDFLARE_ACCOUNT_ID']}/ai/v1", [
                {"id": "@cf/meta/llama-3.3-70b-instruct-fp8-fast", "label": "Llama 3.3 70B (Workers AI)"},
                {"id": "@cf/qwen/qwen2.5-coder-32b-instruct", "label": "Qwen2.5 Coder 32B (Workers AI)"},
            ], env["CLOUDFLARE_API_TOKEN"])
    ollama_base = env.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434/v1").rstrip("/")
    try:
        data = _get_json(ollama_base + "/models", timeout=1.5).get("data", [])
        add("ollama", "Ollama (this phone)", ollama_base,
            [{"id": m["id"], "label": m["id"]} for m in data if m.get("id")])
    except Exception:
        pass
    return out


# --- power ---

WAKELOCK = {"active": False}


def read_battery() -> dict:
    """Battery from Termux:API when present; sysfs is denied to apps on many phones."""
    code, out = run(["termux-battery-status"], timeout=4)
    if code == 0:
        try:
            data = json.loads(out)
        except ValueError:
            data = {}
        pct = data.get("percentage")
        if isinstance(pct, (int, float)):
            return {
                "available": True,
                "source": "termux-api",
                "percentage": int(pct),
                "status": str(data.get("status") or ""),
                "plugged": data.get("isPlugged"),
                "health": str(data.get("health") or ""),
                "temperature": data.get("temperature"),
                "voltage": data.get("voltage"),
            }
    base = "/sys/class/power_supply/battery"
    capacity = read_text(base + "/capacity")
    if capacity is not None:
        temp = read_text(base + "/temp")
        return {
            "available": True,
            "source": "sysfs",
            "percentage": int(capacity.strip()),
            "status": (read_text(base + "/status") or "").strip(),
            "plugged": None,
            "health": (read_text(base + "/health") or "").strip(),
            "temperature": int(temp.strip()) / 10 if temp else None,
            "voltage": None,
        }
    return {
        "available": False,
        "source": None,
        "hint": "Install Termux:API (pkg install termux-api, plus the Termux:API app) for battery readings.",
    }


def power_payload() -> dict:
    return {
        "battery": read_battery(),
        "wakelock": {
            "supported": shutil.which("termux-wake-lock") is not None,
            "active": WAKELOCK["active"],
        },
    }


def set_wakelock(enabled: bool) -> tuple[bool, str]:
    cmd = "termux-wake-lock" if enabled else "termux-wake-unlock"
    if shutil.which(cmd) is None:
        return False, f"{cmd} not found (install termux-api)"
    code, out = run([cmd], timeout=10)
    if code != 0:
        return False, out.strip() or f"{cmd} failed"
    WAKELOCK["active"] = enabled
    return True, ""


# --- console: login shell over websocket (binary = terminal, text = control) ---

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
WS_MAX_INPUT = 1 << 20
CONSOLE_SLOTS = threading.BoundedSemaphore(6)


def console_shell() -> tuple[str, list[str]]:
    """The user's login shell, with Termux as the fallback locations."""
    shell = os.environ.get("SHELL") or ""
    if not (os.path.isfile(shell) and os.access(shell, os.X_OK)):
        shell = ""
        for name in ("bash", "zsh", "fish", "sh"):
            for base in (os.path.join(PREFIX, "bin"), "/bin", "/usr/bin"):
                candidate = os.path.join(base, name)
                if os.access(candidate, os.X_OK):
                    shell = candidate
                    break
            if shell:
                break
    shell = shell or "/bin/sh"
    argv = [shell, "-l"] if os.path.basename(shell) in {"bash", "zsh", "fish"} else [shell]
    return shell, argv


def ws_frame(opcode: int, payload: bytes) -> bytes:
    head = bytes([0x80 | opcode])
    size = len(payload)
    if size < 126:
        head += bytes([size])
    elif size < 65536:
        head += bytes([126]) + struct.pack("!H", size)
    else:
        head += bytes([127]) + struct.pack("!Q", size)
    return head + payload


def ws_read(rfile) -> tuple[int, bytes] | None:
    head = rfile.read(2)
    if len(head) < 2:
        return None
    opcode = head[0] & 0x0F
    masked = bool(head[1] & 0x80)
    size = head[1] & 0x7F
    if size == 126:
        size = struct.unpack("!H", rfile.read(2))[0]
    elif size == 127:
        size = struct.unpack("!Q", rfile.read(8))[0]
    if size > WS_MAX_INPUT:
        raise ValueError("frame too large")
    mask = rfile.read(4) if masked else b""
    payload = rfile.read(size) if size else b""
    if len(payload) < size:
        return None
    if masked:
        payload = bytes(byte ^ mask[index & 3] for index, byte in enumerate(payload))
    return opcode, payload


def reap(pid: int) -> None:
    """Give the shell a moment to leave on SIGHUP, then insist."""
    for _ in range(10):
        try:
            if os.waitpid(pid, os.WNOHANG)[0] == pid:
                return
        except OSError:
            return
        time.sleep(0.03)
    for sig in (signal.SIGHUP, signal.SIGKILL):
        try:
            os.killpg(pid, sig)
        except OSError:
            pass
    try:
        os.waitpid(pid, 0)
    except OSError:
        pass


# --- http ---


class Handler(BaseHTTPRequestHandler):
    server_version = "pokettonode/1.4.0"
    token: str | None = None

    def log_message(self, fmt: str, *args) -> None:  # keep the console quiet
        return

    # helpers
    def _security_headers(self) -> None:
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; "
            "connect-src 'self' ws: wss:; object-src 'none'; form-action 'self'; "
            "base-uri 'self'; frame-ancestors 'none'",
        )
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")

    def _json(self, payload, status: int = 200, headers: list[tuple[str, str]] | None = None) -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._security_headers()
        for key, value in headers or []:
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def _error(self, message: str, status: int = 400) -> None:
        self._json({"error": message}, status)

    def _client_ip(self) -> str:
        return self.client_address[0] if self.client_address else ""

    def _token_ok(self, candidate) -> bool:
        return bool(self.token) and bool(candidate) and hmac.compare_digest(str(candidate), self.token)

    def _cookie(self, name: str) -> str | None:
        for part in (self.headers.get("Cookie") or "").split(";"):
            key, _, value = part.strip().partition("=")
            if key == name:
                return value
        return None

    def _new_session(self) -> str:
        sid = secrets.token_urlsafe(32)
        now = time.time()
        with AUTH_LOCK:
            for old in [k for k, exp in SESSIONS.items() if exp < now]:
                del SESSIONS[old]
            SESSIONS[sid] = now + SESSION_TTL
        return sid

    def _session_cookie(self, sid: str) -> str:
        secure = "; Secure" if isinstance(self.connection, ssl.SSLSocket) else ""
        return f"poketto_session={sid}; Path=/; HttpOnly; SameSite=Lax{secure}"

    def _session_valid(self, sid: str | None) -> bool:
        if not sid:
            return False
        with AUTH_LOCK:
            exp = SESSIONS.get(sid, 0)
            if exp < time.time():
                SESSIONS.pop(sid, None)
                return False
            return True

    def _record_failure(self) -> None:
        ip = self._client_ip()
        with AUTH_LOCK:
            rec = FAILED_LOGINS.setdefault(ip, {"n": 0, "until": 0.0})
            rec["n"] += 1
            if rec["n"] >= LOGIN_MAX_FAILS:
                rec["until"] = time.time() + LOGIN_LOCKOUT_SECONDS
                rec["n"] = 0

    def _record_success(self) -> None:
        with AUTH_LOCK:
            FAILED_LOGINS.pop(self._client_ip(), None)

    def _login_limited(self) -> bool:
        with AUTH_LOCK:
            return FAILED_LOGINS.get(self._client_ip(), {}).get("until", 0) > time.time()

    def _authorised(self, query: dict) -> bool:
        if not self.token and not has_users():
            return True
        presented = False
        header = self.headers.get("X-Node-Token")
        if header is not None:
            presented = True
            if self._token_ok(header):
                self._record_success()
                return True
        if self._session_valid(self._cookie("poketto_session")):
            self._record_success()
            return True
        # Legacy cookies carried the master token itself; accept while migrating.
        legacy = self._cookie("poketto_token") or self._cookie("pn_token")
        if legacy is not None:
            presented = True
            if self._token_ok(legacy):
                self._record_success()
                return True
        supplied = (query.get("token") or [None])[0]
        if supplied is not None:
            presented = True
            if self._token_ok(supplied):
                self._record_success()
                return True
        if presented:
            self._record_failure()
        return False

    def _origin_ok(self) -> bool:
        """Browsers always send Origin on a websocket; a foreign page must not
        be able to open a shell on this host. Non-browser clients send none."""
        origin = self.headers.get("Origin")
        if not origin:
            return True
        host = (self.headers.get("Host") or "").lower()
        try:
            netloc = urlparse(origin).netloc.lower()
        except ValueError:
            return False
        return bool(netloc) and netloc == host

    def _console(self, query: dict) -> None:
        if (self.token or has_users()) and self._login_limited():
            self._error("too many attempts, retry later", 429)
            return
        if not self._authorised(query):
            self._error("unauthorised", 401)
            return
        if not self._origin_ok():
            self._error("cross-origin console", 403)
            return
        key = self.headers.get("Sec-WebSocket-Key")
        if (self.headers.get("Upgrade") or "").lower() != "websocket" or not key:
            self._error("websocket upgrade required", 426)
            return
        if not CONSOLE_SLOTS.acquire(blocking=False):
            self._error("too many console sessions", 429)
            return
        try:
            accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
            self.send_response(101, "Switching Protocols")
            self.send_header("Upgrade", "websocket")
            self.send_header("Connection", "Upgrade")
            self.send_header("Sec-WebSocket-Accept", accept)
            self.end_headers()
            self._console_shell()
        finally:
            CONSOLE_SLOTS.release()

    def _console_shell(self) -> None:
        shell, argv = console_shell()
        pid, fd = pty.fork()
        if pid == 0:  # child: the pty is already its controlling terminal
            try:
                os.chdir(HOME)
                os.execvpe(
                    shell,
                    argv,
                    {**os.environ, "TERM": "xterm-256color", "COLORTERM": "truecolor"},
                )
            except OSError:
                pass
            os._exit(127)

        os.set_blocking(fd, False)
        sock = self.connection
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
        for name, value in (("TCP_KEEPIDLE", 30), ("TCP_KEEPINTVL", 10), ("TCP_KEEPCNT", 3)):
            option = getattr(socket, name, None)
            if option is not None:
                try:
                    sock.setsockopt(socket.IPPROTO_TCP, option, value)
                except OSError:
                    pass

        stop = threading.Event()
        write_lock = threading.Lock()

        def send(opcode: int, payload: bytes) -> None:
            try:
                with write_lock:
                    sock.sendall(ws_frame(opcode, payload))
            except OSError:
                stop.set()

        def pump() -> None:
            while not stop.is_set():
                try:
                    ready, _, _ = select.select([fd], [], [], 0.4)
                except (OSError, ValueError):
                    break
                if not ready:
                    continue
                try:
                    data = os.read(fd, 65536)
                except BlockingIOError:
                    continue
                except OSError:
                    data = b""
                if not data:
                    break
                send(0x2, data)
            send(0x1, json.dumps({"t": "exit"}).encode())
            stop.set()

        reader = threading.Thread(target=pump, daemon=True)
        reader.start()
        send(0x1, json.dumps({
            "t": "ready",
            "shell": os.path.basename(shell),
            "pid": pid,
            "cwd": HOME,
        }).encode())

        try:
            while not stop.is_set():
                frame = ws_read(self.rfile)
                if frame is None:
                    break
                opcode, payload = frame
                if opcode == 0x8:  # close
                    break
                if opcode == 0x9:  # ping
                    send(0xA, payload)
                    continue
                if opcode == 0xA:
                    continue
                if opcode == 0x1:
                    try:
                        message = json.loads(payload or b"{}")
                    except (ValueError, UnicodeDecodeError):
                        continue
                    if message.get("t") == "resize":
                        try:
                            cols = int(message.get("cols") or 0)
                            rows = int(message.get("rows") or 0)
                        except (TypeError, ValueError):
                            continue
                        if 0 < cols <= 500 and 0 < rows <= 200:
                            try:
                                fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
                            except OSError:
                                break
                    continue
                if opcode in (0x2, 0x0) and payload:
                    try:
                        os.write(fd, payload)
                    except OSError:
                        break
        except (ValueError, OSError):
            pass
        finally:
            stop.set()
            send(0x8, b"\x03\xe8")  # 1000 normal closure
            try:
                os.close(fd)
            except OSError:
                pass
            reap(pid)

    def _chat(self, body: dict) -> None:
        pid = str(body.get("provider") or "")
        model = str(body.get("model") or "")
        provider = next((p for p in chat_providers() if p["id"] == pid), None)
        if provider is None:
            self._error("unknown provider", 400)
            return
        if model not in [m["id"] for m in provider["models"]]:
            self._error("unknown model", 400)
            return
        raw = body.get("messages")
        if not isinstance(raw, list) or not raw or len(raw) > 100:
            self._error("messages required", 400)
            return
        clean = [
            {"role": m.get("role") if m.get("role") in ("system", "user", "assistant") else "user",
             "content": str(m.get("content") or "")}
            for m in raw if isinstance(m, dict) and m.get("content")
        ]
        if not clean:
            self._error("messages required", 400)
            return
        parsed = urlparse(provider["base_url"])
        path = (parsed.path or "").rstrip("/") + "/chat/completions"
        payload = json.dumps({"model": model, "messages": clean, "stream": True}).encode()
        headers = {"Content-Type": "application/json", "Accept": "text/event-stream"}
        if provider.get("key"):
            headers["Authorization"] = f"Bearer {provider['key']}"
        conn_class = http.client.HTTPSConnection if parsed.scheme == "https" else http.client.HTTPConnection
        conn = conn_class(parsed.hostname, parsed.port, timeout=120)
        try:
            conn.request("POST", path, payload, headers)
            response = conn.getresponse()
        except Exception as exc:
            conn.close()
            self._error(f"provider unreachable: {exc}", 502)
            return
        if response.status != 200:
            snippet = response.read(2000).decode("utf-8", "replace").strip()
            conn.close()
            self._error(f"provider returned {response.status}: {snippet[:200]}", 502)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self._security_headers()
        self.end_headers()
        try:
            while True:
                chunk = response.read1(4096) if hasattr(response, "read1") else response.read(4096)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except (OSError, http.client.HTTPException):
            pass
        finally:
            conn.close()

    def _body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            return {}

    # static files
    def _serve_static(self, path: str, query: dict) -> None:
        rel = path.lstrip("/") or "index.html"
        if rel == "":
            rel = "index.html"
        pending_session = None
        if self.token or has_users():
            supplied = (query.get("token") or [None])[0]
            if supplied is not None and self._token_ok(supplied):
                pending_session = self._new_session()
                self._record_success()
            elif supplied is not None and self.token:
                self._record_failure()
            allowed = rel in ("login.html", "setup.html") or rel.endswith((".css", ".woff2", ".js"))
            if not pending_session and not allowed and not self._session_valid(self._cookie("poketto_session")):
                self.send_response(302)
                self.send_header("Location", "/login.html")
                self._security_headers()
                self.end_headers()
                return
        target = os.path.normpath(os.path.join(WEB_ROOT, rel))
        if not target.startswith(WEB_ROOT) or not os.path.isfile(target):
            target = os.path.join(WEB_ROOT, "index.html")
        ctype = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "text/javascript; charset=utf-8",
            ".woff2": "font/woff2",
            ".svg": "image/svg+xml",
        }.get(os.path.splitext(target)[1], "application/octet-stream")
        try:
            with open(target, "rb") as fh:
                body = fh.read()
        except OSError:
            self._error("not found", 404)
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self._security_headers()
        # No stale UI: markup/styles/scripts are never cached. Fonts are immutable.
        ext = os.path.splitext(target)[1]
        if ext == ".woff2":
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        elif ext in {".html", ".css", ".js"}:
            self.send_header("Cache-Control", "no-store")
        else:
            self.send_header("Cache-Control", "no-cache")
        if pending_session:
            self.send_header("Set-Cookie", self._session_cookie(pending_session))
        self.end_headers()
        self.wfile.write(body)

    def _serve_download(self, rel: str) -> None:
        path = _file_path(rel)
        if path is None:
            self._error("path outside home", 403)
            return
        if not os.path.isfile(path):
            self._error("not a file", 404)
            return
        size = os.path.getsize(path)
        if size > DOWNLOAD_MAX:
            self._error("file too large to download here", 413)
            return
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        filename = quote(os.path.basename(path))
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(size))
        self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{filename}")
        self.send_header("Cache-Control", "no-store")
        self._security_headers()
        self.end_headers()
        with open(path, "rb") as fh:
            while True:
                chunk = fh.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)

    # routes
    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        path = parsed.path
        if path == "/console/ws":
            self._console(query)
            return
        if not path.startswith("/api/"):
            self._serve_static(path, query)
            return
        if path == "/api/auth-info":
            if not self.token and not has_users():
                mode = "open"
            elif has_users():
                mode = "password"
            else:
                mode = "setup"
            self._json({"mode": mode, "tokenFallback": bool(self.token)})
            return
        if (self.token or has_users()) and self._login_limited():
            self._error("too many attempts, retry later", 429)
            return
        if not self._authorised(query):
            self._error("unauthorised", 401)
            return
        if path == "/api/chat/providers":
            self._json({"providers": [
                {"id": p["id"], "label": p["label"], "models": p["models"]} for p in chat_providers()
            ]})
        elif path == "/api/overview":
            self._json(COLLECTOR.get() if COLLECTOR else {})
        elif path == "/api/power":
            self._json(power_payload())
        elif path == "/api/services":
            self._json({"services": read_services()})
        elif path == "/api/store":
            q = (query.get("q") or [""])[0]
            if (query.get("filter") or [""])[0] == "installed":
                self._json({"packages": installed_packages(), "installed": True})
            else:
                self._json({"packages": _mark_installed(search_packages(q)), "installed": False})
        elif path == "/api/files":
            result = list_files((query.get("path") or [""])[0])
            if result is None:
                self._error("unknown path", 404)
            else:
                self._json(result)
        elif path == "/api/files/download":
            self._serve_download((query.get("path") or [""])[0])
        elif path == "/api/cron":
            self._json(read_cron())
        elif path == "/api/logs":
            name = (query.get("file") or ["server"])[0]
            try:
                self._json(read_log(name))
            except ValueError as exc:
                self._error(str(exc))
        elif path == "/api/jobs":
            self._json({"jobs": jobs_snapshot()})
        elif path.startswith("/api/jobs/"):
            job_id = path.rsplit("/", 1)[-1]
            found = next((j for j in jobs_snapshot() if j["id"] == job_id), None)
            if found is None:
                self._error("unknown job", 404)
            else:
                self._json(found)
        else:
            self._error("unknown endpoint", 404)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        body = self._body()
        path = parsed.path
        if path == "/api/logout":
            if not self._origin_ok():
                self._error("cross-origin logout", 403)
                return
            sid = self._cookie("poketto_session")
            if sid:
                with AUTH_LOCK:
                    SESSIONS.pop(sid, None)
            secure = "; Secure" if isinstance(self.connection, ssl.SSLSocket) else ""
            headers = [
                ("Set-Cookie", f"poketto_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}"),
                ("Set-Cookie", f"poketto_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}"),
                ("Set-Cookie", f"pn_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}"),
            ]
            self._json({"ok": True}, headers=headers)
            return
        if path in ("/api/login", "/api/setup"):
            if self._login_limited():
                self._error("too many attempts, retry later", 429)
                return
            if not self._origin_ok():
                self._error("cross-origin login", 403)
                return
            if path == "/api/setup":
                if has_users():
                    self._error("an account already exists", 409)
                    return
                ok, message = create_user(str(body.get("username") or ""), str(body.get("password") or ""))
                if not ok:
                    self._error(message, 400)
                    return
                self._record_success()
                sid = self._new_session()
                self._json({"ok": True}, headers=[("Set-Cookie", self._session_cookie(sid))])
                return
            username = str(body.get("username") or "")
            password = str(body.get("password") or "")
            authed = False
            if username and password:
                user = find_user(username)
                authed = bool(user and check_password(user, password))
            if not authed and body.get("token"):
                authed = self._token_ok(body.get("token"))
            if authed:
                self._record_success()
                sid = self._new_session()
                self._json({"ok": True}, headers=[("Set-Cookie", self._session_cookie(sid))])
            else:
                self._record_failure()
                self._error("invalid credentials", 401)
            return
        if (self.token or has_users()) and self._login_limited():
            self._error("too many attempts, retry later", 429)
            return
        if not self._authorised(query):
            self._error("unauthorised", 401)
            return
        try:
            if path == "/api/chat":
                self._chat(body)
            elif path == "/api/services":
                name = str(body.get("name", ""))
                action = str(body.get("action", ""))
                if action not in {"start", "stop", "restart"}:
                    self._error("unknown action")
                    return
                if not re.fullmatch(r"[A-Za-z0-9_.@-]{1,64}", name):
                    self._error("invalid service name")
                    return
                verb = {"start": "up", "stop": "down", "restart": "restart"}[action]
                code, out = run(["sv", verb, name], timeout=15)
                self._json({"ok": code == 0, "output": out.strip(), "services": read_services()})
            elif path == "/api/power/wakelock":
                enabled = body.get("enabled") is True
                ok, message = set_wakelock(enabled)
                if not ok:
                    self._error(message, 501)
                    return
                self._json({"ok": True, **power_payload()})
            elif path == "/api/store":
                action = str(body.get("action", "install"))
                package = str(body.get("package", ""))
                if action not in {"install", "remove"}:
                    self._error("unknown action")
                    return
                source = "external" if str(body.get("source", "")) == "external" else "termux"
                job = start_job("install" if action == "install" else "remove", package, source)
                self._json({"job": job}, 202)
            else:
                self._error("unknown endpoint", 404)
        except ValueError as exc:
            self._error(str(exc))


class Server(ThreadingHTTPServer):
    """Accepts TLS and plain HTTP on one port; plain HTTP is redirected to HTTPS."""

    tls_context: ssl.SSLContext | None = None

    def get_request(self):
        while True:
            sock, addr = self.socket.accept()
            if self.tls_context is None:
                return sock, addr
            try:
                sock.settimeout(5)
                first = sock.recv(1, socket.MSG_PEEK)
            except OSError:
                sock.close()
                continue
            if first == b"\x16":  # TLS ClientHello
                try:
                    wrapped = self.tls_context.wrap_socket(sock, server_side=True)
                except OSError:
                    sock.close()
                    continue
                wrapped.settimeout(None)
                return wrapped, addr
            # Plain HTTP(S) request line to an HTTPS port: redirect, do not drop.
            try:
                peek = sock.recv(4096, socket.MSG_PEEK).decode("iso-8859-1", "replace")
                lines = peek.split("\r\n")
                parts = lines[0].split(" ") if lines else []
                target = parts[1] if len(parts) > 1 else "/"
                if "://" in target:
                    target = "/" + target.split("/", 3)[3] if target.count("/") == 3 else "/"
                host = next(
                    (line.split(":", 1)[1].strip() for line in lines[1:] if line.lower().startswith("host:")),
                    f"127.0.0.1:{self.server_address[1]}",
                )
                reply = f"HTTP/1.1 302 Found\r\nLocation: https://{host}{target}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                sock.sendall(reply.encode())
            except OSError:
                pass
            sock.close()


COLLECTOR: Collector | None = None


def main() -> None:
    parser = argparse.ArgumentParser(description="pokettonode dashboard")
    parser.add_argument("--port", type=int, default=8099)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--token", default=None, help="required when binding beyond localhost")
    parser.add_argument("--tls-cert", default=None, help="TLS certificate PEM (needs --tls-key)")
    parser.add_argument("--tls-key", default=None, help="TLS private key PEM (needs --tls-cert)")
    parser.add_argument("--create-user", default=None, metavar="USERNAME", help="create a login account, then exit")
    args = parser.parse_args()

    if args.create_user:
        name = args.create_user.strip()
        if not valid_username(name):
            parser.error("username must be 3-32 characters: letters, digits, . _ @ -")
        password = getpass.getpass("Password: ")
        if password != getpass.getpass("Confirm: "):
            print("Passwords do not match.", file=sys.stderr)
            sys.exit(1)
        ok, message = create_user(name, password)
        if not ok:
            print(message, file=sys.stderr)
            sys.exit(1)
        print(f"created user {name}")
        return

    if args.host not in {"127.0.0.1", "localhost", "::1"} and not args.token:
        parser.error("refusing to bind beyond localhost without --token")
    if bool(args.tls_cert) != bool(args.tls_key):
        parser.error("--tls-cert and --tls-key must be given together")
    if args.tls_cert and not (os.path.isfile(args.tls_cert) and os.path.isfile(args.tls_key)):
        parser.error("TLS certificate/key file not found")

    os.makedirs(STATE_DIR, exist_ok=True)
    global COLLECTOR
    COLLECTOR = Collector()
    time.sleep(0.4)  # let the first sample land before serving

    Handler.token = args.token
    server = Server((args.host, args.port), Handler)
    if args.tls_cert:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(args.tls_cert, args.tls_key)
        server.tls_context = context
    scheme = "https" if args.tls_cert else "http"
    print(f"pokettonode on {scheme}://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()
