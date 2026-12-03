#!/usr/bin/env bash
# Homelab Atlas - install or update without Docker, on Debian 12 / Ubuntu 22.04+ (LXC container or VM).
#
# Run as root from inside the unzipped / cloned atlas folder:
#     bash scripts/install.sh
# Run it again any time to update: your map, keys and users are kept. Easier: atlas-update
# (installed by this script, see scripts/update.sh), or Update now in Settings → System.
#
# Optional settings (put them in front of the command, e.g.  ATLAS_PORT=8090 bash scripts/install.sh):
#     ATLAS_PORT=8080          port to listen on
#     ATLAS_HOST=0.0.0.0       0.0.0.0 = reachable from your network, 127.0.0.1 = this machine only
#     ATLAS_DEMO=1             start with the made-up demo homelab (change later in /etc/atlas/atlas.env)
#
# What it does:
#   - installs git, curl and Node.js 22 (from NodeSource) if they are missing or too old
#   - creates a system user "atlas" (Atlas never runs as root)
#   - copies the app to /opt/atlas and installs its packages
#   - keeps your map in /var/lib/atlas/data and keys/users/logs in /var/lib/atlas/config
#   - writes settings to /etc/atlas/atlas.env (only the first time)
#   - adds and starts the systemd service "atlas"
set -euo pipefail
# A fresh container often has no language pack: use the built-in one to avoid "Setting locale failed" noise.
export LANG=C.UTF-8 LC_ALL=C.UTF-8
unset LANGUAGE

APP_DIR=/opt/atlas
STATE_DIR=/var/lib/atlas
ENV_DIR=/etc/atlas
ENV_FILE=$ENV_DIR/atlas.env
UNIT=/etc/systemd/system/atlas.service
NODE_MAJOR=22
NODE_MIN=22.19.0

say()  { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
ok()   { printf '    \033[32m✓\033[0m %s\n' "$*"; }
fail() { printf '\n\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Run this as root (type: sudo -i, then run it again)."
command -v apt-get >/dev/null || fail "This script needs Debian or Ubuntu (apt-get was not found)."
command -v systemctl >/dev/null || fail "This script needs systemd."

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -f "$SRC_DIR/package.json" ] && grep -q '"homelab-atlas"' "$SRC_DIR/package.json" \
  || fail "Run this from inside the atlas folder (the one with package.json)."
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$SRC_DIR/package.json" | head -1)"

UPDATING=0
[ -f "$UNIT" ] && UPDATING=1
if [ "$UPDATING" = 1 ]; then say "Updating Homelab Atlas to $VERSION"; else say "Installing Homelab Atlas $VERSION"; fi

# ---------- 1. system packages ----------
say "Checking system packages"
export DEBIAN_FRONTEND=noninteractive
need_pkgs=()
for p in git curl ca-certificates gnupg; do dpkg -s "$p" >/dev/null 2>&1 || need_pkgs+=("$p"); done
if [ "${#need_pkgs[@]}" -gt 0 ]; then
  apt-get update -qq
  apt-get install -y -qq "${need_pkgs[@]}" >/dev/null
  ok "installed ${need_pkgs[*]}"
else
  ok "git, curl and certificates already installed"
fi

# ---------- 2. Node.js ----------
version_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -1)" = "$2" ]; }
have_node=""
command -v node >/dev/null && have_node="$(node -v | tr -d v)"
if [ -n "$have_node" ] && version_ge "$have_node" "$NODE_MIN"; then
  ok "Node.js $have_node already installed"
else
  say "Installing Node.js $NODE_MAJOR"
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_$NODE_MAJOR.x nodistro main" \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs >/dev/null
  have_node="$(node -v | tr -d v)"
  version_ge "$have_node" "$NODE_MIN" || fail "Node.js $have_node is too old; $NODE_MIN or newer is needed."
  ok "Node.js $have_node"
fi

# ---------- 3. user and folders ----------
say "Preparing the atlas user and folders"
if ! id atlas >/dev/null 2>&1; then
  useradd --system --home-dir "$STATE_DIR" --shell /usr/sbin/nologin atlas
  ok "created system user atlas"
else
  ok "user atlas already exists"
fi
install -d -o atlas -g atlas -m 0750 "$STATE_DIR" "$STATE_DIR/data" "$STATE_DIR/config"
install -d -m 0755 "$ENV_DIR"
ok "map: $STATE_DIR/data   keys, users, logs: $STATE_DIR/config"

# ---------- 4. app files ----------
say "Copying the app to $APP_DIR"
[ "$UPDATING" = 1 ] && systemctl stop atlas 2>/dev/null || true
if [ "$SRC_DIR" != "$APP_DIR" ]; then
  install -d -m 0755 "$APP_DIR"
  # Replace the code, never touch data: only these app folders/files are copied.
  rm -rf "$APP_DIR/server" "$APP_DIR/web" "$APP_DIR/examples" "$APP_DIR/scripts" "$APP_DIR/agent"
  for item in server web examples scripts agent package.json package-lock.json LICENSE README.md CHANGELOG.md .env.example; do
    [ -e "$SRC_DIR/$item" ] && cp -a "$SRC_DIR/$item" "$APP_DIR/"
  done
fi
cd "$APP_DIR"
npm ci --omit=dev --no-audit --no-fund --no-update-notifier --loglevel=error
install -d -o atlas -g atlas "$APP_DIR/.demo"
chown -R root:root "$APP_DIR" && chown -R atlas:atlas "$APP_DIR/.demo"
ok "app files and packages ready"

# ---------- 5. settings ----------
if [ ! -f "$ENV_FILE" ]; then
  say "Writing settings to $ENV_FILE"
  cat > "$ENV_FILE" <<EOF
# Homelab Atlas settings. After a change run:  systemctl restart atlas
# Everything else is set in the web page (Settings).

# 0.0.0.0 = open from other devices on your network. 127.0.0.1 = only this machine.
ATLAS_HOST=${ATLAS_HOST:-0.0.0.0}
ATLAS_PORT=${ATLAS_PORT:-8080}

# 1 = demo mode (made-up homelab, nothing is sent, your real data is not touched)
ATLAS_DEMO=${ATLAS_DEMO:-0}

ATLAS_DATA_DIR=$STATE_DIR/data
ATLAS_CONFIG_DIR=$STATE_DIR/config
ATLAS_DEMO_DIR=$APP_DIR/.demo

# 1 when Atlas is behind a reverse proxy (Caddy, Nginx, Traefik)
ATLAS_TRUST_PROXY=0

# Link shown under Help → About (your copy of the source code)
ATLAS_SOURCE_URL=
EOF
  chmod 0640 "$ENV_FILE"; chgrp atlas "$ENV_FILE"
  ok "settings written"
else
  ok "keeping your settings in $ENV_FILE"
fi

# ---------- 6. service ----------
say "Setting up the atlas service"
cat > "$UNIT" <<EOF
[Unit]
Description=Homelab Atlas
Documentation=file://$APP_DIR/README.md
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=atlas
Group=atlas
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
Environment=NODE_ENV=production
ExecStart=$(command -v node) server/index.js
Restart=always
RestartSec=3
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF
# The "Update now" button: Atlas (which runs as the user atlas, not root) only leaves a small
# request file with the version; this root service notices it and runs atlas-update.
install -m 0755 "$APP_DIR/scripts/update.sh" /usr/local/bin/atlas-update
# Forgotten password: atlas-reset-password <name> (runs as the atlas user, then restarts Atlas).
cat > /usr/local/bin/atlas-reset-password <<EOF
#!/usr/bin/env bash
# Set a new password for one Atlas account. Usage: atlas-reset-password [name]
set -e
set -a; . "$ENV_FILE"; set +a
runuser -u atlas -- env ATLAS_DATA_DIR="\$ATLAS_DATA_DIR" ATLAS_CONFIG_DIR="\$ATLAS_CONFIG_DIR" "$(command -v node)" "$APP_DIR/scripts/reset-password.mjs" "\$@"
if [ -n "\${1:-}" ]; then systemctl restart atlas; echo "Atlas restarted - log in with the new password."; fi
EOF
chmod 0755 /usr/local/bin/atlas-reset-password
# shellcheck disable=SC1090
CONF_DIR="$(. "$ENV_FILE"; echo "${ATLAS_CONFIG_DIR:-$STATE_DIR/config}")"
cat > /etc/systemd/system/atlas-update.path <<EOF
[Unit]
Description=Homelab Atlas: notice the Update now button

[Path]
PathExists=$CONF_DIR/update-request

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/atlas-update.service <<EOF
[Unit]
Description=Homelab Atlas: update (started by the Update now button)

[Service]
Type=oneshot
ExecStart=/usr/local/bin/atlas-update --from-request
TimeoutStartSec=900
EOF
if [ -n "${ATLAS_UPDATE_SOURCE:-}" ]; then
  printf '%s\n' "$ATLAS_UPDATE_SOURCE" > "$ENV_DIR/update-source"; chmod 0644 "$ENV_DIR/update-source"
fi
systemctl daemon-reload
systemctl enable atlas >/dev/null 2>&1
systemctl enable --now atlas-update.path >/dev/null 2>&1 || true
systemctl restart atlas
ok "service enabled (starts by itself after a reboot)"
if [ -f "$ENV_DIR/update-source" ]; then ok "updates come from $(cat "$ENV_DIR/update-source"): Update now in Settings → System, or atlas-update"
else ok "to update later: atlas-update https://github.com/OWNER/REPO  (after that, Update now works in Settings → System)"; fi

# ---------- 7. check ----------
say "Waiting for Atlas to answer"
# shellcheck disable=SC1090
PORT="$(. "$ENV_FILE"; echo "${ATLAS_PORT:-8080}")"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then
    IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
    printf '\n\033[1;32mHomelab Atlas %s is running.\033[0m\n\n' "$VERSION"
    printf '  Open:      http://%s:%s\n' "${IP:-<this-machine-ip>}" "$PORT"
    printf '  Status:    systemctl status atlas\n'
    printf '  Log:       journalctl -u atlas -n 50     (or Settings → System Log in the web page)\n'
    printf '  Settings:  %s  (then: systemctl restart atlas)\n' "$ENV_FILE"
    printf '  Update:    Settings → System → Update now   (or: atlas-update)\n\n'
    # shellcheck disable=SC1090
    if [ "$(. "$ENV_FILE"; echo "${ATLAS_DEMO:-0}")" = 1 ]; then
      printf '  Demo mode: made-up homelab, you are logged in automatically.\n'
      printf '  To use your own: set ATLAS_DEMO=0 in %s, then systemctl restart atlas\n\n' "$ENV_FILE"
    elif [ "$UPDATING" = 0 ]; then
      printf '  First visit asks you to create the owner account.\n\n'
    fi
    exit 0
  fi
  sleep 1
done
fail "Atlas did not answer on port $PORT. See why with:  journalctl -u atlas -n 50"
