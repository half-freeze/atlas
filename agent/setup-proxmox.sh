#!/usr/bin/env bash
# Homelab Atlas - one-command Proxmox setup. Atlas shows you this command (Settings → Sources →
# "Connect Proxmox with one command"). Paste it in the Proxmox host Shell, as root:
#
#   curl -fsSL http://<atlas>:8080/setup/proxmox.sh | bash -s -- http://<atlas>:8080 pve_xxxxxxxx
#
# What it does on this Proxmox host (nothing else):
#   1. makes the user atlas@pve if it is not there yet
#   2. gives it the PVEAuditor role on / (PVEAuditor can only READ, never change anything)
#   3. makes (or remakes) its API token "atlas" and sends it to Atlas with your one-time setup code
#   4. only if you ticked it in Atlas: installs the atlas-agent on this host too
# Undo:  pveum user delete atlas@pve        (and: curl -fsSL <atlas>/agent/install.sh | bash -s uninstall)
set -euo pipefail

ATLAS=${1:-}; CODE=${2:-}
ATLAS=${ATLAS%/}
die() { echo "ERROR: $*" >&2; exit 1; }
[ -n "$ATLAS" ] && [ -n "$CODE" ] || die "Usage: bash -s -- <atlas address> <setup code>  (copy the whole command from Atlas)"
[ "$(id -u)" -eq 0 ] || die "Run this as root. In the Proxmox web page: click the node name → Shell."
command -v pveum >/dev/null 2>&1 || die "pveum not found. Run this on the Proxmox host itself (node → Shell), not inside a container."
command -v curl >/dev/null 2>&1 || die "curl is needed: apt install -y curl"

PVE_USER=atlas@pve
TOKEN_NAME=atlas

echo "==> 1/4 Read-only user $PVE_USER"
if pveum user list --output-format json 2>/dev/null | grep -qF "\"$PVE_USER\""; then
  echo "    already there"
else
  pveum user add "$PVE_USER" --comment "Homelab Atlas (read-only)"
  echo "    made"
fi

echo "==> 2/4 Role PVEAuditor on / (read only)"
pveum acl modify / --users "$PVE_USER" --roles PVEAuditor

echo "==> 3/4 API token $PVE_USER!$TOKEN_NAME"
pveum user token remove "$PVE_USER" "$TOKEN_NAME" >/dev/null 2>&1 || true
OUT=$(pveum user token add "$PVE_USER" "$TOKEN_NAME" --privsep 0 --comment "Homelab Atlas" --output-format json)
SECRET=$(printf '%s' "$OUT" | sed -n 's/.*"value"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
[ -n "$SECRET" ] || die "Could not read the new token from pveum."

# The address Atlas should use: this host's IP on the route towards Atlas.
ATLAS_HOST=$(printf '%s' "$ATLAS" | sed -E 's#^[a-z]+://##; s#[/:].*$##')
ATLAS_IP=$(getent ahostsv4 "$ATLAS_HOST" 2>/dev/null | awk 'NR==1{print $1}' || true)
MY_IP=""
[ -n "$ATLAS_IP" ] && MY_IP=$(ip -4 route get "$ATLAS_IP" 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)
[ -n "$MY_IP" ] || MY_IP=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
[ -n "$MY_IP" ] || die "Could not find this host's IP address."
PVE_URL="https://$MY_IP:8006"
HOST=$(hostname 2>/dev/null || cat /etc/hostname)

echo "==> 4/4 Sending it to Atlas ($ATLAS) as $PVE_URL"
BODY=$(printf '{"code":"%s","url":"%s","token_id":"%s","token_secret":"%s","hostname":"%s"}' "$CODE" "$PVE_URL" "$PVE_USER!$TOKEN_NAME" "$SECRET" "$HOST")
RESP=$(curl -sS -m 30 -w '\n%{http_code}' -H 'content-type: application/json' -d "$BODY" "$ATLAS/api/setup/register") || die "Could not reach Atlas at $ATLAS. Can this host open that address?"
unset SECRET BODY OUT
CODE_HTTP=$(printf '%s' "$RESP" | tail -n1)
RESP=$(printf '%s' "$RESP" | sed '$d')
if [ "$CODE_HTTP" != 200 ]; then
  MSG=$(printf '%s' "$RESP" | sed -n 's/.*"error"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
  die "Atlas said: ${MSG:-HTTP $CODE_HTTP}"
fi
echo "    Done. Proxmox is now a source in Atlas."

AGENT_TOKEN=$(printf '%s' "$RESP" | sed -n 's/.*"agent_token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
if [ -n "$AGENT_TOKEN" ]; then
  echo "==> Installing the atlas-agent on this host"
  curl -fsSL "$ATLAS/agent/install.sh" | ATLAS_URL="$ATLAS" ATLAS_TOKEN="$AGENT_TOKEN" bash
fi
echo
echo "All done. Go back to Atlas: the map fills in by itself within a minute."
