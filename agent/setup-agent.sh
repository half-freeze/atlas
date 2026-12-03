#!/usr/bin/env bash
# Homelab Atlas - one-command agent setup for any Linux machine (a Docker host, a VM, an LXC,
# a Raspberry Pi, a VPS). Atlas shows you this command (Settings → Agents → "One Linux machine").
# Run it as root on that machine:
#
#   curl -fsSL http://<atlas>:8080/setup/agent.sh | bash -s -- http://<atlas>:8080 agt_xxxxxxxx
#
# It swaps the one-time setup code for an agent token, then installs the atlas-agent (systemd).
# The agent only REPORTS (health, disks, ports, Docker containers). Atlas never sends it commands.
# Undo:  curl -fsSL http://<atlas>:8080/agent/install.sh | bash -s uninstall
set -euo pipefail

ATLAS=${1:-}; CODE=${2:-}
ATLAS=${ATLAS%/}
die() { echo "ERROR: $*" >&2; exit 1; }
[ -n "$ATLAS" ] && [ -n "$CODE" ] || die "Usage: bash -s -- <atlas address> <setup code>  (copy the whole command from Atlas)"
[ "$(id -u)" -eq 0 ] || die "Run this as root (type: sudo -i, then paste the command again)."
command -v curl >/dev/null 2>&1 || die "curl is needed: apt install -y curl"
command -v systemctl >/dev/null 2>&1 || die "This machine has no systemd, so the agent cannot be installed this way."

HOST=$(hostname)
echo "==> Asking Atlas ($ATLAS) for an agent token for $HOST"
RESP=$(curl -sS -m 30 -w '\n%{http_code}' -H 'content-type: application/json' -d "{\"code\":\"$CODE\",\"hostname\":\"$HOST\"}" "$ATLAS/api/setup/register") || die "Could not reach Atlas at $ATLAS. Can this machine open that address?"
CODE_HTTP=$(printf '%s' "$RESP" | tail -n1)
RESP=$(printf '%s' "$RESP" | sed '$d')
if [ "$CODE_HTTP" != 200 ]; then
  MSG=$(printf '%s' "$RESP" | sed -n 's/.*"error"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
  die "Atlas said: ${MSG:-HTTP $CODE_HTTP}"
fi
AGENT_TOKEN=$(printf '%s' "$RESP" | sed -n 's/.*"agent_token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
[ -n "$AGENT_TOKEN" ] || die "Atlas did not send an agent token."

echo "==> Installing the atlas-agent"
curl -fsSL "$ATLAS/agent/install.sh" | ATLAS_URL="$ATLAS" ATLAS_TOKEN="$AGENT_TOKEN" bash
echo
if command -v docker >/dev/null 2>&1; then
  echo "Docker found: your containers will show on the map under $HOST within a minute."
fi
echo "All done. Go back to Atlas."
