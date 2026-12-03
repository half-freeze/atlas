#!/usr/bin/env bash
# Homelab Atlas - put the atlas-agent in MANY containers at once, from the Proxmox host Shell.
# Atlas shows you this command (Settings → Agents → "All containers on a Proxmox host"):
#
#   curl -fsSL http://<atlas>:8080/setup/lxcs.sh | bash -s -- http://<atlas>:8080 agt_xxxxxxxx
#
# For every RUNNING container (LXC) on this host it runs the normal one-command agent setup inside it
# (pct exec). Containers without systemd or curl are skipped and listed at the end. VMs are not
# touched: open a VM's console and use the single-machine command there.
# Add container numbers to do only those:   ... | bash -s -- <atlas> <code> 104 110
set -euo pipefail

ATLAS=${1:-}; CODE=${2:-}
ATLAS=${ATLAS%/}
shift 2 2>/dev/null || true
ONLY="$*"
die() { echo "ERROR: $*" >&2; exit 1; }
[ -n "$ATLAS" ] && [ -n "$CODE" ] || die "Usage: bash -s -- <atlas address> <setup code> [container numbers]"
[ "$(id -u)" -eq 0 ] || die "Run this as root in the Proxmox host Shell (node name → Shell)."
command -v pct >/dev/null 2>&1 || die "pct not found. Run this on the Proxmox host itself (node name → Shell)."

done_list=(); skipped=()
for id in $(pct list | awk 'NR>1 && $2=="running" {print $1}'); do
  if [ -n "$ONLY" ] && ! printf ' %s ' "$ONLY" | grep -q " $id "; then continue; fi
  name=$(pct config "$id" 2>/dev/null | sed -n 's/^hostname: //p')
  echo
  echo "==> CT $id ${name:+($name)}"
  if ! pct exec "$id" -- sh -c 'command -v systemctl >/dev/null && command -v curl >/dev/null' 2>/dev/null; then
    echo "    skipped: needs systemd and curl inside (Alpine or a minimal image?)"
    skipped+=("$id${name:+ $name}: no systemd or curl"); continue
  fi
  if pct exec "$id" -- bash -c "curl -fsSL '$ATLAS/setup/agent.sh' | bash -s -- '$ATLAS' '$CODE'" ; then
    done_list+=("$id${name:+ $name}")
  else
    skipped+=("$id${name:+ $name}: setup failed (see above)")
  fi
done

# Tell Atlas we are finished, so the code stops working now instead of in 60 minutes.
sk=$(printf '"%s",' "${skipped[@]+"${skipped[@]}"}" | sed 's/,$//')
curl -fsS -m 15 -H 'content-type: application/json' -d "{\"code\":\"$CODE\",\"skipped\":[${sk}]}" "$ATLAS/api/setup/finish" >/dev/null 2>&1 || true

echo
echo "==================================================="
echo "Agent set up in ${#done_list[@]} container(s): ${done_list[*]:-none}"
if [ ${#skipped[@]} -gt 0 ]; then echo "Skipped:"; printf '  - %s\n' "${skipped[@]}"; fi
echo "Back in Atlas, the containers report within a minute."
