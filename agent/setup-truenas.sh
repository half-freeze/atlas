#!/usr/bin/env bash
# Homelab Atlas — one-command TrueNAS SCALE setup. Atlas shows you this command (Settings → Sources →
# "Connect TrueNAS with one command"). Paste it in the TrueNAS Shell (System → Shell), as root:
#
#   curl -fsSL http://<atlas>:8080/setup/truenas.sh | sudo bash -s -- http://<atlas>:8080 tns_xxxxxxxx
#
# What it does on this TrueNAS (nothing else):
#   1. makes the local user "atlas" (no password, cannot log in, no SMB) if it is not there yet
#   2. gives its group the built-in READONLY_ADMIN role (it can only READ, never change anything)
#   3. makes (or remakes) its API key "atlas" and sends it to Atlas with your one-time setup code
# Needs TrueNAS SCALE 24.10 (Electric Eel) or newer. Older versions and CORE: add the key by hand.
# Undo: Credentials → Users → atlas → Delete (this also removes its API key), and
#       Credentials → Groups → Privileges → "Atlas read-only" → Delete.
set -euo pipefail

ATLAS=${1:-}; CODE=${2:-}
ATLAS=${ATLAS%/}
die() { echo "ERROR: $*" >&2; exit 1; }
[ -n "$ATLAS" ] && [ -n "$CODE" ] || die "Usage: bash -s -- <atlas address> <setup code>  (copy the whole command from Atlas)"
[ "$(id -u)" -eq 0 ] || die "Run this as root: put sudo in front of bash (… | sudo bash -s -- …), as Atlas shows it."
command -v midclt >/dev/null 2>&1 || die "midclt not found. Run this in the TrueNAS Shell (System → Shell), not on another machine."
command -v python3 >/dev/null 2>&1 || die "python3 not found (it is part of TrueNAS SCALE). Is this TrueNAS SCALE?"
command -v curl >/dev/null 2>&1 || die "curl not found."

USERNAME=atlas
PRIV="Atlas read-only"
KEY_NAME=atlas
# Read one value from midclt's JSON answer: py 'expression using d'
py() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

VERSION=$(midclt call system.version 2>/dev/null | tr -d '"')
echo "==> TrueNAS $VERSION"
case "$VERSION" in
  *CORE*|*FreeNAS*) die "This is TrueNAS CORE. Add the key by hand: Atlas → Settings → Sources → Add a source → TrueNAS shows the steps." ;;
esac

echo "==> 1/4 Read-only user $USERNAME"
if [ "$(midclt call user.query "[[\"username\",\"=\",\"$USERNAME\"]]" | py 'len(d)')" -gt 0 ]; then
  echo "    already there"
else
  midclt call user.create "{\"username\":\"$USERNAME\",\"full_name\":\"Homelab Atlas (read-only)\",\"group_create\":true,\"password_disabled\":true,\"shell\":\"/usr/sbin/nologin\",\"smb\":false}" >/dev/null \
    || die "Could not make the user $USERNAME."
  echo "    made"
fi
GID=$(midclt call group.query "[[\"group\",\"=\",\"$USERNAME\"]]" | py 'd[0]["gid"] if d else ""')
[ -n "$GID" ] || die "Could not find the group $USERNAME."

echo "==> 2/4 Role READONLY_ADMIN for that group (read only)"
PID=$(midclt call privilege.query "[[\"name\",\"=\",\"$PRIV\"]]" 2>/dev/null | py 'd[0]["id"] if d else ""') \
  || die "This TrueNAS has no roles (privilege.query failed). Atlas needs TrueNAS SCALE 24.10 or newer for the one-command setup — add the key by hand instead."
if [ -n "$PID" ]; then
  midclt call privilege.update "$PID" "{\"local_groups\":[$GID],\"roles\":[\"READONLY_ADMIN\"],\"web_shell\":false}" >/dev/null
  echo "    already there (checked)"
else
  midclt call privilege.create "{\"name\":\"$PRIV\",\"local_groups\":[$GID],\"ds_groups\":[],\"roles\":[\"READONLY_ADMIN\"],\"web_shell\":false}" >/dev/null \
    || die "Could not give the read-only role."
  echo "    given"
fi

echo "==> 3/4 API key \"$KEY_NAME\" for $USERNAME"
for id in $(midclt call api_key.query "[[\"name\",\"=\",\"$KEY_NAME\"]]" | py '" ".join(str(k["id"]) for k in d)'); do
  midclt call api_key.delete "$id" >/dev/null 2>&1 || true
done
OUT=$(midclt call api_key.create "{\"name\":\"$KEY_NAME\",\"username\":\"$USERNAME\"}" 2>&1) \
  || die "Could not make the API key: $OUT"
KEY=$(printf '%s' "$OUT" | py 'd.get("key","")')
[ -n "$KEY" ] || die "TrueNAS did not return the new key."

# The address Atlas should use: this machine's IP on the route towards Atlas, and the web UI port.
ATLAS_HOST=$(printf '%s' "$ATLAS" | sed -E 's#^[a-z]+://##; s#[/:].*$##')
ATLAS_IP=$(getent ahostsv4 "$ATLAS_HOST" 2>/dev/null | awk 'NR==1{print $1}' || true)
MY_IP=""
[ -n "$ATLAS_IP" ] && MY_IP=$(ip -4 route get "$ATLAS_IP" 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)
[ -n "$MY_IP" ] || MY_IP=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
[ -n "$MY_IP" ] || die "Could not find this machine's IP address."
PORT=$(midclt call system.general.config | py 'd.get("ui_httpsport", 443)')
TN_URL="https://$MY_IP"; [ "$PORT" = 443 ] || TN_URL="$TN_URL:$PORT"
HOST=$(midclt call network.configuration.config | py 'd.get("hostname","")' 2>/dev/null || hostname)

echo "==> 4/4 Sending it to Atlas ($ATLAS) as $TN_URL"
BODY=$(CODE="$CODE" URL="$TN_URL" KEY="$KEY" HOST="$HOST" VER="$VERSION" python3 -c 'import json,os; print(json.dumps({"code":os.environ["CODE"],"url":os.environ["URL"],"api_key":os.environ["KEY"],"hostname":os.environ["HOST"],"version":os.environ["VER"]}))')
RESP=$(printf '%s' "$BODY" | curl -sS -m 30 -w '\n%{http_code}' -H 'content-type: application/json' --data-binary @- "$ATLAS/api/setup/register") || die "Could not reach Atlas at $ATLAS. Can this TrueNAS open that address?"
unset KEY BODY OUT
CODE_HTTP=$(printf '%s' "$RESP" | tail -n1)
RESP=$(printf '%s' "$RESP" | sed '$d')
if [ "$CODE_HTTP" != 200 ]; then
  MSG=$(printf '%s' "$RESP" | sed -n 's/.*"error"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
  die "Atlas said: ${MSG:-HTTP $CODE_HTTP}"
fi
echo
echo "All done. TrueNAS is now a source in Atlas: pools, shares, apps and jobs show up within a minute."
