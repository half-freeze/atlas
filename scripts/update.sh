#!/usr/bin/env bash
# Homelab Atlas — update to the newest version, on the machine where Atlas runs (a Proxmox LXC
# container or any Debian / Ubuntu install made with install.sh). Your map, keys and users are kept.
#
# The first time, inside the Atlas machine as root (Proxmox: click the container → Console):
#     curl -fsSL https://raw.githubusercontent.com/OWNER/REPO/main/scripts/update.sh | bash -s -- https://github.com/OWNER/REPO
# Or from the Proxmox host Shell, for container 112:
#     pct exec 112 -- bash -c "curl -fsSL https://raw.githubusercontent.com/OWNER/REPO/main/scripts/update.sh | bash -s -- https://github.com/OWNER/REPO"
# Settings → System in Atlas shows these lines already filled in for your repository.
#
# After that, the command "atlas-update" is installed, and Settings → System has an Update now button:
#     atlas-update               newest version from the same repository
#     atlas-update 0.8.1         a chosen version
#     atlas-update --force       install again even if the version is the same
#
# Where it downloads from: the repository you give the first time (GitHub, Gitea or Forgejo, public).
# It is remembered in /etc/atlas/update-source (only root can change it). The Update now button can
# choose the version, never the place.
set -euo pipefail
export LANG=C.UTF-8 LC_ALL=C.UTF-8
unset LANGUAGE

ENV_FILE=/etc/atlas/atlas.env
LOCKED=/etc/atlas/update-source
APP_DIR=/opt/atlas

say()  { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
ok()   { printf '    \033[32m✓\033[0m %s\n' "$*"; }
fail() { printf '\n\033[1;31mERROR: %s\033[0m\n' "$*" >&2; [ -n "${LOG:-}" ] && echo "RESULT: failed" >> "$LOG"; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Run this as root (type: sudo -i, then run it again)."
command -v curl >/dev/null || fail "curl is missing: apt-get install -y curl"
command -v tar >/dev/null || fail "tar is missing: apt-get install -y tar"

CONF_DIR=/var/lib/atlas/config
# shellcheck disable=SC1090
[ -f "$ENV_FILE" ] && CONF_DIR="$(. "$ENV_FILE"; echo "${ATLAS_CONFIG_DIR:-/var/lib/atlas/config}")"

SRC=""; WANT=""; FORCE=0; FROM_REQ=0
for a in "$@"; do
  case "$a" in
    --from-request) FROM_REQ=1 ;;
    --force) FORCE=1 ;;
    -h|--help) sed -n '2,19p' "$0" 2>/dev/null || true; exit 0 ;;
    http://*|https://*) SRC="$a" ;;
    v[0-9]*|[0-9]*) WANT="${a#v}" ;;
    *) fail "I do not understand '$a'. Use: atlas-update [version] [--force]  (first time: atlas-update https://github.com/OWNER/REPO)" ;;
  esac
done

# The Update now button leaves a small request file; systemd starts this script for it.
if [ "$FROM_REQ" = 1 ]; then
  REQ="$CONF_DIR/update-request"
  [ -f "$REQ" ] || exit 0
  WANT="$(sed -n 's/^version=//p' "$REQ" | tr -cd '0-9.' | head -c 20)"
  rm -f "$REQ"
  LOG="$CONF_DIR/update.log"
  : > "$LOG"; chown atlas:atlas "$LOG" 2>/dev/null || true
  exec > >(tee -a "$LOG") 2>&1
  echo "STARTED: $(date -Is)"
  SRC=""   # the button never chooses where to download from
fi

[ -n "$SRC" ] || SRC="$(cat "$LOCKED" 2>/dev/null || true)"
# shellcheck disable=SC1090
[ -n "$SRC" ] || { [ -f "$ENV_FILE" ] && SRC="$(. "$ENV_FILE"; echo "${ATLAS_SOURCE_URL:-}")"; }
[ -n "$SRC" ] || fail "Say where to update from the first time, e.g.:  bash update.sh https://github.com/OWNER/REPO"
SRC="${SRC%/}"; SRC="${SRC%.git}"
HOST="$(printf '%s' "$SRC" | sed -nE 's#^(https?://[^/]+)/[^/]+/[^/]+$#\1#p')"
OWNER="$(printf '%s' "$SRC" | sed -nE 's#^https?://[^/]+/([^/]+)/[^/]+$#\1#p')"
REPO="$(printf '%s' "$SRC" | sed -nE 's#^https?://[^/]+/[^/]+/([^/]+)$#\1#p')"
[ -n "$HOST" ] && [ -n "$OWNER" ] && [ -n "$REPO" ] || fail "'$SRC' does not look like a repository address (https://host/owner/repo)."
case "$HOST" in
  https://github.com|http://github.com) API="https://api.github.com/repos/$OWNER/$REPO"; TARBALL="https://codeload.github.com/$OWNER/$REPO/tar.gz/refs/tags" ;;
  *) API="$HOST/api/v1/repos/$OWNER/$REPO"; TARBALL="$HOST/$OWNER/$REPO/archive" ;;
esac

CUR="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$APP_DIR/package.json" 2>/dev/null | head -1 || true)"
say "Homelab Atlas update  (you have ${CUR:-nothing yet}, from $SRC)"

# Newest version tag (v1.2.3) in the repository, or the one asked for.
TAGS="$(curl -fsSL -m 30 -H 'Accept: application/json' "$API/tags?per_page=100&limit=50" 2>/dev/null)" \
  || fail "Could not read the versions from $SRC. Is the repository public and can this machine reach it?"
pick() {
  printf '%s' "$TAGS" | tr ',' '\n' | sed -n 's/.*"name": *"\(v\{0,1\}[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)".*/\1/p' |
    awk -v want="$1" '{ v=$0; sub(/^v/, "", v); if (want != "" && v == want) { print $0; exit } if (want == "") print v " " $0 }' |
    { if [ -n "$1" ]; then cat; else sort -t. -k1,1n -k2,2n -k3,3n | tail -1 | cut -d' ' -f2; fi; }
}
TAG="$(pick "$WANT")"
[ -n "$TAG" ] || { [ -n "$WANT" ] && fail "Version $WANT was not found in $SRC."; fail "$SRC has no version tags (like v0.8.1) yet."; }
NEW="${TAG#v}"
ok "newest: $NEW"
if [ "$NEW" = "$CUR" ] && [ "$FORCE" = 0 ]; then
  ok "you already have $NEW — nothing to do (use --force to install it again)"
  [ -n "${LOG:-}" ] && echo "RESULT: ok (already $NEW)" >> "$LOG"
  exit 0
fi

say "Downloading $NEW"
TMP="$(mktemp -d /tmp/atlas-update-XXXXXX)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL -m 300 "$TARBALL/$TAG.tar.gz" | tar -xz -C "$TMP" --strip-components=1 \
  || fail "Could not download $TARBALL/$TAG.tar.gz"
[ -f "$TMP/package.json" ] && grep -q '"homelab-atlas"' "$TMP/package.json" && [ -f "$TMP/scripts/install.sh" ] \
  || fail "The download is not Homelab Atlas."
ok "downloaded"

# install.sh keeps the map, keys, users and settings; it replaces only the app files.
ATLAS_UPDATE_SOURCE="$SRC" bash "$TMP/scripts/install.sh"
[ -n "${LOG:-}" ] && echo "RESULT: ok ($NEW)" >> "$LOG"
exit 0
