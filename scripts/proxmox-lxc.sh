#!/usr/bin/env bash
# Homelab Atlas - make a new Proxmox LXC container and install Atlas in it, in one go.
#
# Run as root in the Proxmox HOST shell (Proxmox web page → click your node → >_ Shell),
# from inside the unzipped / cloned atlas folder:
#     bash scripts/proxmox-lxc.sh
#
# Change any default by putting it in front, for example:
#     CTID=150 IP=192.0.2.50/24 GW=192.0.2.1 bash scripts/proxmox-lxc.sh
#
#   CTID        container ID                  default: next free ID
#   CT_NAME     host name                     default: atlas
#   STORAGE     disk storage                  default: local-lvm
#   TPL_STORAGE template storage              default: local
#   DISK_GB     disk size in GB               default: 8
#   RAM_MB      memory in MB                  default: 1024
#   CORES       CPU cores                     default: 1
#   BRIDGE      network bridge                default: vmbr0
#   IP          dhcp, or an address with /24  default: dhcp
#   GW          gateway (needed with a fixed IP)
#   VLAN        VLAN tag (optional)
#   ATLAS_PORT  port inside the container     default: 8080
#   ATLAS_DEMO  1 = start with the demo       default: 0
#
# Update an existing Atlas container later (from a newer atlas folder):
#     CTID=150 bash scripts/proxmox-lxc.sh update
#
# The container: Debian 12, unprivileged, starts at boot, root password printed at the end.
# Atlas runs inside it as a systemd service (no Docker needed).
set -euo pipefail
# Commands run inside the new container inherit these; a fresh Debian template has no en_US locale.
export LANG=C.UTF-8 LC_ALL=C.UTF-8
unset LANGUAGE

say()  { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
ok()   { printf '    \033[32m✓\033[0m %s\n' "$*"; }
fail() { printf '\n\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Run this as root on the Proxmox host."
command -v pct >/dev/null && command -v pveam >/dev/null \
  || fail "pct was not found. Run this on the Proxmox host itself (node → Shell), not inside a container."

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -f "$SRC_DIR/package.json" ] && grep -q '"homelab-atlas"' "$SRC_DIR/package.json" \
  || fail "Run this from inside the atlas folder (the one with package.json)."

MODE="${1:-create}"
case "$MODE" in create|update) ;; *) fail "Unknown option '$MODE'. Use no option to create, or 'update'." ;; esac
if [ "$MODE" = update ]; then
  [ -n "${CTID:-}" ] || fail "Say which container to update, e.g.  CTID=150 bash scripts/proxmox-lxc.sh update"
  pct status "$CTID" >/dev/null 2>&1 || fail "Container $CTID does not exist."
fi
CTID="${CTID:-$(pvesh get /cluster/nextid)}"
CT_NAME="${CT_NAME:-atlas}"
STORAGE="${STORAGE:-local-lvm}"
TPL_STORAGE="${TPL_STORAGE:-local}"
DISK_GB="${DISK_GB:-8}"
RAM_MB="${RAM_MB:-1024}"
CORES="${CORES:-1}"
BRIDGE="${BRIDGE:-vmbr0}"
IP="${IP:-dhcp}"
GW="${GW:-}"
VLAN="${VLAN:-}"
ATLAS_PORT="${ATLAS_PORT:-8080}"
ATLAS_DEMO="${ATLAS_DEMO:-0}"

DEMO_TXT=""; [ "$ATLAS_DEMO" = 1 ] && DEMO_TXT=", demo mode"

if [ "$MODE" = create ]; then
pct status "$CTID" >/dev/null 2>&1 && fail "Container $CTID already exists. Pick another: CTID=<number> bash scripts/proxmox-lxc.sh"
pvesm status -storage "$STORAGE" >/dev/null 2>&1 || fail "Storage '$STORAGE' not found. See your storages with: pvesm status"
if [ "$IP" != "dhcp" ]; then
  [[ "$IP" == */* ]] || fail "IP needs a /24 (or other) at the end, e.g. IP=192.0.2.50/24"
  [ -n "$GW" ] || fail "With a fixed IP, also give the gateway, e.g. GW=192.0.2.1"
fi

cat <<EOF

  Homelab Atlas - new LXC container
  ---------------------------------
  ID ........ $CTID          Name ..... $CT_NAME
  Disk ...... ${DISK_GB} GB on $STORAGE
  Memory .... ${RAM_MB} MB      Cores .... $CORES
  Network ... $BRIDGE, IP $IP${GW:+, gateway $GW}${VLAN:+, VLAN $VLAN}
  Atlas ..... port $ATLAS_PORT$DEMO_TXT

EOF
if [ -t 0 ]; then
  read -r -p "Create it? [Y/n] " answer
  case "${answer:-y}" in [Yy]*) ;; *) echo "Nothing was changed."; exit 0 ;; esac
fi

# ---------- 1. template ----------
say "Finding the Debian 12 template"
pveam update >/dev/null 2>&1 || true
TEMPLATE="$(pveam list "$TPL_STORAGE" 2>/dev/null | awk '/debian-12-standard/ {print $1}' | sort -V | tail -1)"
if [ -z "$TEMPLATE" ]; then
  name="$(pveam available --section system | awk '/debian-12-standard/ {print $2}' | sort -V | tail -1)"
  [ -n "$name" ] || fail "Could not find a debian-12-standard template. Check the host's internet connection."
  pveam download "$TPL_STORAGE" "$name"
  TEMPLATE="$TPL_STORAGE:vztmpl/$name"
fi
ok "$TEMPLATE"

# ---------- 2. container ----------
say "Creating container $CTID"
ROOT_PASS="$(openssl rand -hex 8)"
NET="name=eth0,bridge=$BRIDGE,ip=$IP"
[ -n "$GW" ] && NET="$NET,gw=$GW"
[ -n "$VLAN" ] && NET="$NET,tag=$VLAN"
pct create "$CTID" "$TEMPLATE" \
  --hostname "$CT_NAME" \
  --cores "$CORES" --memory "$RAM_MB" --swap 512 \
  --rootfs "$STORAGE:$DISK_GB" \
  --net0 "$NET" \
  --unprivileged 1 --features nesting=1 \
  --onboot 1 \
  --password "$ROOT_PASS" \
  --description "Homelab Atlas - live map of this homelab. Port $ATLAS_PORT." \
  --tags atlas >/dev/null
pct start "$CTID"
ok "created and started"

say "Waiting for the container's network"
for _ in $(seq 1 60); do
  if pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1; then ok "network is up"; break; fi
  sleep 2
done
pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1 \
  || fail "Container $CTID has no internet. Check the bridge/IP/gateway, then delete it (pct destroy $CTID --purge) and run again."
ROOT_PASS_LINE="  Root password:        $ROOT_PASS     <- for Proxmox → $CTID → Console
  No password needed:   pct enter $CTID   (from this Proxmox Shell)"
else
  CT_NAME="$(pct config "$CTID" | awk '/^hostname:/ {print $2}')"
  say "Updating Atlas in container $CTID ($CT_NAME)"
  [ "$(pct status "$CTID" | awk '{print $2}')" = running ] || { pct start "$CTID"; sleep 5; }
  ROOT_PASS_LINE=""
fi

# ---------- 3. copy Atlas in and install ----------
say "Copying Atlas into the container"
TMP_TAR="$(mktemp /tmp/atlas-XXXXXX.tgz)"
tar -C "$SRC_DIR" --exclude=node_modules --exclude=.demo --exclude=data --exclude=config \
    --exclude=.git --exclude='.personal-denylist*' --exclude=.env -czf "$TMP_TAR" .
pct exec "$CTID" -- rm -rf /root/atlas-src
pct exec "$CTID" -- mkdir -p /root/atlas-src
pct push "$CTID" "$TMP_TAR" /root/atlas-src.tgz
rm -f "$TMP_TAR"
pct exec "$CTID" -- tar -xzf /root/atlas-src.tgz -C /root/atlas-src
pct exec "$CTID" -- rm -f /root/atlas-src.tgz
ok "copied"

# Where updates come from: the address this copy was cloned from (if it is a plain https address),
# otherwise the public GitHub repository. ATLAS_UPDATE_SOURCE=... before the command changes it.
UPDATE_SRC="${ATLAS_UPDATE_SOURCE:-}"
if [ -z "$UPDATE_SRC" ]; then
  ORIGIN="$(git -C "$SRC_DIR" remote get-url origin 2>/dev/null || true)"
  case "$ORIGIN" in https://*@*) ORIGIN="" ;; esac   # never pass on a password inside the address
  case "$ORIGIN" in https://*) UPDATE_SRC="${ORIGIN%.git}" ;; *) UPDATE_SRC="https://github.com/half-freeze/atlas" ;; esac
fi

say "Installing Atlas inside the container (takes a few minutes)"
pct exec "$CTID" -- env ATLAS_PORT="$ATLAS_PORT" ATLAS_DEMO="$ATLAS_DEMO" ATLAS_UPDATE_SOURCE="$UPDATE_SRC" bash /root/atlas-src/scripts/install.sh

CT_IP="$(pct exec "$CTID" -- hostname -I 2>/dev/null | awk '{print $1}')"
ATLAS_PORT="$(pct exec "$CTID" -- sh -c '. /etc/atlas/atlas.env; echo "${ATLAS_PORT:-8080}"' 2>/dev/null || echo "$ATLAS_PORT")"
cat <<EOF

$(printf '\033[1;32m')All done.$(printf '\033[0m')

  Open Homelab Atlas:   http://${CT_IP:-<container-ip>}:$ATLAS_PORT
  Container:            $CTID ($CT_NAME)
$ROOT_PASS_LINE

  Updates:       come from $UPDATE_SRC
                 Use Settings → System → Update now in Atlas.

EOF
