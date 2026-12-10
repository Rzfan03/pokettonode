#!/bin/sh
# PokettoNode one-liner installer. Downloads the repo and runs setup.sh.
#
#   curl -fsSL https://raw.githubusercontent.com/Rzfan03/pokettonode/main/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/Rzfan03/pokettonode/main/install.sh | bash -s -- --online
#
# Env: POKETTONODE_DIR (default ~/pokettonode), POKETTONODE_BRANCH (default main).
set -eu

DIR="${POKETTONODE_DIR:-$HOME/pokettonode}"
BRANCH="${POKETTONODE_BRANCH:-main}"
URL="https://codeload.github.com/Rzfan03/pokettonode/tar.gz/refs/heads/$BRANCH"

mkdir -p "$DIR"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

echo "pokettonode: downloading $BRANCH into $DIR"
curl -fsSL "$URL" | tar xz -C "$tmp" --strip-components=1
cp -a "$tmp"/. "$DIR"/

cd "$DIR"
exec ./setup.sh "$@"
