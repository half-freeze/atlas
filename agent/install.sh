#!/usr/bin/env bash
# Install (or update) the atlas-agent on a Linux machine with systemd. Run as root:
#
#   curl -fsSL http://<atlas>:8080/agent/install.sh | ATLAS_URL=http://<atlas>:8080 ATLAS_TOKEN=atl_... bash
#
# Update it (keeps its key):  curl -fsSL http://<atlas>:8080/agent/install.sh | bash -s update
# Remove it again:   curl -fsSL http://<atlas>:8080/agent/install.sh | bash -s uninstall
set -euo pipefail

remove_agent() {
  systemctl disable --now atlas-agent 2>/dev/null || true
  rm -f /etc/systemd/system/atlas-agent.service /usr/local/bin/atlas-agent /etc/atlas-agent.env
  rm -rf /var/lib/atlas-agent
  systemctl daemon-reload 2>/dev/null || true
}

# Update: keep this machine's key and address, only replace the agent script.
if [ "${1:-}" = update ]; then
  [ "$(id -u)" -eq 0 ] || { echo "Run this as root (sudo -i first)." >&2; exit 1; }
  [ -r /etc/atlas-agent.env ] || { echo "No atlas-agent here yet. Use the setup command from Atlas instead." >&2; exit 1; }
  # shellcheck disable=SC1091
  . /etc/atlas-agent.env
  K=""; [ "${ATLAS_INSECURE:-0}" = 1 ] && K="-k"
  old=$(/usr/local/bin/atlas-agent version 2>/dev/null || echo "?")
  echo "==> Updating atlas-agent $old from ${ATLAS_URL%/}"
  # shellcheck disable=SC2086
  curl -fsSL $K "${ATLAS_URL%/}/agent/atlas-agent.sh" -o /usr/local/bin/atlas-agent.new
  chmod 0755 /usr/local/bin/atlas-agent.new && mv /usr/local/bin/atlas-agent.new /usr/local/bin/atlas-agent
  systemctl restart atlas-agent
  echo "Done: atlas-agent $(/usr/local/bin/atlas-agent version) (was $old)."
  exit 0
fi

if [ "${1:-}" = uninstall ]; then
  remove_agent
  echo "atlas-agent removed."
  exit 0
fi

[ "$(id -u)" -eq 0 ] || { echo "Run this as root (sudo -i first)." >&2; exit 1; }
: "${ATLAS_URL:?Set ATLAS_URL, e.g. ATLAS_URL=http://192.0.2.20:8080}"
: "${ATLAS_TOKEN:?Set ATLAS_TOKEN (Atlas → Settings → Agents → Add a machine)}"
command -v curl >/dev/null || { echo "curl is needed: apt install -y curl" >&2; exit 1; }
command -v systemctl >/dev/null || { echo "This installer needs systemd." >&2; exit 1; }
K=""; [ "${ATLAS_INSECURE:-0}" = 1 ] && K="-k"

# Already installed (an old version, or a key Atlas no longer knows)? Remove it cleanly first.
if [ -e /usr/local/bin/atlas-agent ] || [ -e /etc/atlas-agent.env ] || [ -e /etc/systemd/system/atlas-agent.service ]; then
  echo "==> Found an existing atlas-agent ($(/usr/local/bin/atlas-agent version 2>/dev/null || echo 'unknown version')) - removing it first"
  remove_agent
fi

echo "==> Downloading atlas-agent from ${ATLAS_URL%/}"
# shellcheck disable=SC2086
curl -fsSL $K "${ATLAS_URL%/}/agent/atlas-agent.sh" -o /usr/local/bin/atlas-agent.new
chmod 0755 /usr/local/bin/atlas-agent.new && mv /usr/local/bin/atlas-agent.new /usr/local/bin/atlas-agent

umask 077
cat > /etc/atlas-agent.env <<EOF
ATLAS_URL=${ATLAS_URL%/}
ATLAS_TOKEN=${ATLAS_TOKEN}
ATLAS_INTERVAL=${ATLAS_INTERVAL:-60}
ATLAS_INSECURE=${ATLAS_INSECURE:-0}
EOF
chmod 600 /etc/atlas-agent.env

cat > /etc/systemd/system/atlas-agent.service <<'EOF'
[Unit]
Description=Homelab Atlas agent (reports only)
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/local/bin/atlas-agent loop
Restart=always
RestartSec=10
Nice=10

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now atlas-agent >/dev/null 2>&1
systemctl restart atlas-agent

echo "==> Sending a first report"
if /usr/local/bin/atlas-agent once >/dev/null; then
  echo "Done. This machine now shows on the Atlas map (as an AI guess if Atlas did not know it yet)."
else
  echo "The first report failed. Check ATLAS_URL and ATLAS_TOKEN in /etc/atlas-agent.env, then: systemctl restart atlas-agent" >&2
  exit 1
fi
