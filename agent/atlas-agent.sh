#!/usr/bin/env bash
# atlas-agent for Linux - reports this machine's health to Homelab Atlas. It ONLY reports:
# it accepts no commands and changes nothing on this machine.
#
# Every minute it sends: host name, OS, uptime, CPU, memory, disks, failed services,
# Docker containers, pending updates, who is logged in, which ports are listening, and the
# scheduled jobs on this machine (systemd timers and cron), recent kernel errors about disks / USB /
# memory, and when each disk was last connected (/dev/disk/by-id), so Atlas can tell why something broke.
#
#   atlas-agent once      send one report now and print it (good for testing)
#   atlas-agent print     print the report without sending it
#   atlas-agent loop      keep sending (this is what the service runs)
#   atlas-agent event "Nightly sync" "Copying photos" [running|done|failed] [item]
#                         tell Atlas a step of a job happened (Atlas learns workflows from these)
#
# Settings come from /etc/atlas-agent.env (or the environment):
#   ATLAS_URL=http://192.0.2.20:8080   ATLAS_TOKEN=atl_...   ATLAS_INTERVAL=60   ATLAS_INSECURE=0
#   ATLAS_AUTO_UPDATE=0   never update this agent by itself, even when Atlas allows it
set -u
AGENT_VERSION=1.6.0
[ -r /etc/atlas-agent.env ] && . /etc/atlas-agent.env
ATLAS_URL="${ATLAS_URL:-}"; ATLAS_TOKEN="${ATLAS_TOKEN:-}"; ATLAS_INTERVAL="${ATLAS_INTERVAL:-60}"
STATE_DIR="${ATLAS_STATE_DIR:-/var/lib/atlas-agent}"

# JSON string escape (one line)
js() { printf '%s' "$1" | tr -d '\000-\010\013\014\016-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/\\t/g' | tr '\n\r' '  '; }
num() { case "$1" in ''|*[!0-9.]*) printf '0' ;; *) printf '%s' "$1" ;; esac; }

cpu_percent() {
  read -r _ a b c d e f g _ < /proc/stat; t1=$((a+b+c+d+e+f+g)); i1=$((d+e)); sleep 1
  read -r _ a b c d e f g _ < /proc/stat; t2=$((a+b+c+d+e+f+g)); i2=$((d+e))
  dt=$((t2-t1)); [ "$dt" -gt 0 ] && echo $(( (100*(dt-(i2-i1)))/dt )) || echo 0
}

disks_json() {
  df -P -B1 -x tmpfs -x devtmpfs -x squashfs -x overlay -x efivarfs -x fuse.lxcfs 2>/dev/null | awk 'NR>1 && $2>0 {print $6"\t"$2"\t"$3}' | sort -u -k1,1 | head -20 |
  while IFS=$'\t' read -r mount total used; do printf '{"mount":"%s","total":%s,"used":%s},' "$(js "$mount")" "$(num "$total")" "$(num "$used")"; done | sed 's/,$//'
}

services_json() {
  command -v systemctl >/dev/null 2>&1 || return 0
  systemctl --failed --no-legend --plain 2>/dev/null | awk '{print $1}' | head -30 | while read -r u; do printf '"%s",' "$(js "$u")"; done | sed 's/,$//'
}

containers_json() {
  command -v docker >/dev/null 2>&1 || return 0
  # host folders each container uses (bind mounts), so Atlas can tell which app uses which NAS share
  local binds; binds=$(docker ps -aq 2>/dev/null | head -100 | xargs -r docker inspect --format '{{.Name}}{{"\t"}}{{range .Mounts}}{{if eq .Type "bind"}}{{.Source}}|{{end}}{{end}}' 2>/dev/null | sed 's#^/##')
  docker ps -a --format '{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}\t{{.Ports}}' 2>/dev/null | head -100 |
  while IFS=$'\t' read -r n i s st p; do
    b=$(printf '%s\n' "$binds" | awk -F'\t' -v n="$n" '$1==n {print $2; exit}')
    printf '{"name":"%s","image":"%s","state":"%s","status":"%s","ports":"%s","binds":"%s"},' "$(js "$n")" "$(js "$i")" "$(js "$s")" "$(js "$st")" "$(js "$p")" "$(js "$b")"
  done | sed 's/,$//'
}

# Network shares mounted on this machine (NFS, SMB, sshfs, GlusterFS, Ceph, WebDAV, smbnetfs): where on the NAS, and where here
netmounts_json() {
  [ -r /proc/mounts ] || return 0
  awk '$3 ~ /^(nfs|nfs4|cifs|smb3|fuse\.sshfs|glusterfs|fuse\.glusterfs|ceph|fuse\.ceph|davfs|fuse\.smbnetfs)$/ {print $1"\t"$2"\t"$3}' /proc/mounts 2>/dev/null | sort -u | head -30 |
  while IFS=$'\t' read -r src path t; do printf '{"src":"%s","path":"%s","type":"%s"},' "$(js "$src")" "$(js "$path")" "$(js "$t")"; done | sed 's/,$//'
}

users_json() {
  who 2>/dev/null | head -30 | while read -r name tty d1 d2 rest; do
    from=$(printf '%s' "$rest" | sed -n 's/.*(\(.*\)).*/\1/p')
    printf '{"name":"%s","tty":"%s","since":"%s %s","from":"%s"},' "$(js "$name")" "$(js "$tty")" "$(js "$d1")" "$(js "$d2")" "$(js "$from")"
  done | sed 's/,$//'
}

ports_json() {
  if command -v ss >/dev/null 2>&1; then
    ss -H -tlnp 2>/dev/null | awk '{addr=$4; proc=$6; sub(/.*users:\(\("/,"",proc); sub(/".*/,"",proc); n=split(addr,p,":"); port=p[n]; host=substr(addr,1,length(addr)-length(port)-1); gsub(/[\[\]]/,"",host); print "tcp\t"host"\t"port"\t"proc}' | sort -u | head -80
  else
    # no "ss": read the kernel tables (no process names)
    for f in /proc/net/tcp /proc/net/tcp6; do
      [ -r "$f" ] && awk 'NR>1 && $4=="0A" {split($2,a,":"); print a[1]"\t"a[2]}' "$f"
    done | while IFS=$'\t' read -r hexip hexport; do
      port=$((16#$hexport))
      case "$hexip" in 00000000|00000000000000000000000000000000) host="0.0.0.0" ;; 0100007F|00000000000000000000000001000000) host="127.0.0.1" ;; *) host="other" ;; esac
      printf 'tcp\t%s\t%s\t\n' "$host" "$port"
    done | sort -u | head -80
  fi | while IFS=$'\t' read -r proto host port proc; do
    printf '{"proto":"%s","address":"%s","port":%s,"process":"%s"},' "$proto" "$(js "$host")" "$(num "$port")" "$(js "$proc")"
  done | sed 's/,$//'
}

updates_json() {
  # Checking updates is slow, so do it at most once an hour.
  mkdir -p "$STATE_DIR" 2>/dev/null
  local cache="$STATE_DIR/updates"
  if [ ! -f "$cache" ] || [ $(( $(date +%s) - $(stat -c %Y "$cache" 2>/dev/null || echo 0) )) -gt 3600 ]; then
    local total=0 sec=0
    if command -v apt-get >/dev/null 2>&1; then
      local list; list=$(apt-get -s -o Debug::NoLocking=1 upgrade 2>/dev/null | grep '^Inst ')
      total=$(printf '%s\n' "$list" | grep -c '^Inst' || true); sec=$(printf '%s\n' "$list" | grep -ci 'security' || true)
    elif command -v dnf >/dev/null 2>&1; then
      total=$(dnf -q check-update 2>/dev/null | grep -cE '^[a-zA-Z0-9]' || true); sec=$(dnf -q updateinfo list --security 2>/dev/null | wc -l || true)
    elif command -v apk >/dev/null 2>&1; then
      total=$(apk -u list 2>/dev/null | wc -l || true)
    fi
    printf '%s %s\n' "$(num "$total")" "$(num "$sec")" > "$cache" 2>/dev/null
  fi
  read -r t s < "$cache" 2>/dev/null || { t=0; s=0; }
  local reboot=false; [ -f /var/run/reboot-required ] && reboot=true
  printf '{"count":%s,"security":%s,"reboot_required":%s}' "$(num "${t:-0}")" "$(num "${s:-0}")" "$reboot"
}

ips_json() {
  { hostname -I 2>/dev/null || ip -4 -o addr show 2>/dev/null | awk '{print $4}' | cut -d/ -f1; } | tr ' ' '\n' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' | grep -v '^127\.' | head -8 | while read -r ip; do printf '"%s",' "$ip"; done | sed 's/,$//'
}

# Scheduled jobs: systemd timers and cron lines. Fields are split by \037 (empty fields stay).
schedules_json() {
  local US=$'\037'
  # Fields: kind, name, schedule, user, command, next, last, result, on (yes/no), description
  {
    if command -v systemctl >/dev/null 2>&1; then
      systemctl list-timers --all --no-legend --plain 2>/dev/null | awk '{for(i=1;i<=NF;i++) if ($i ~ /\.timer$/) {print $i; break}}' | sort -u | head -40 |
      while read -r t; do
        local svc cal cmd next last result on desc act
        svc=$(systemctl show "$t" -p Unit --value 2>/dev/null)
        cal=$(systemctl show "$t" -p TimersCalendar --value 2>/dev/null | sed -n 's/.*OnCalendar=\([^;]*\) ;.*/\1/p' | head -1 | sed 's/ *$//')
        [ -z "$cal" ] && cal=$(systemctl show "$t" -p TimersMonotonic --value 2>/dev/null | sed -n 's/^{ \([A-Za-z]*\)=\([^ ;]*\).*/\1 \2/p' | head -1)
        next=$(systemctl show "$t" -p NextElapseUSecRealtime --value 2>/dev/null)
        last=$(systemctl show "$t" -p LastTriggerUSec --value 2>/dev/null)
        cmd=$(systemctl show "$svc" -p ExecStart --value 2>/dev/null | sed -n 's/.*argv\[\]=\([^;]*\) ;.*/\1/p' | head -1 | sed 's/ *$//')
        result=$(systemctl show "$svc" -p Result --value 2>/dev/null)
        act=$(systemctl show "$t" -p ActiveState --value 2>/dev/null)
        if [ "$act" = "active" ]; then on=yes; else on=no; fi
        desc=$(systemctl show "$svc" -p Description --value 2>/dev/null)
        if [ -z "$desc" ] || [ "$desc" = "$svc" ]; then desc=$(systemctl show "$t" -p Description --value 2>/dev/null); fi
        printf 'timer%s%s%s%s%sroot%s%s%s%s%s%s%s%s%s%s%s%s\n' "$US" "$t" "$US" "$cal" "$US" "$US" "$cmd" "$US" "$next" "$US" "$last" "$US" "$result" "$US" "$on" "$US" "$desc"
      done
    fi
    # cron: a line switched off with "#" is reported as off; a comment just above a job is its description
    # shellcheck disable=SC2016
    local CRON_AWK='
      function job(line, off,   f, s, u, k, c, i, n) {
        n = split(line, f, /[ \t]+/)
        if (f[1] ~ /^@/) { s = f[1]; k = 2 } else { if (n < 6) return; s = f[1]" "f[2]" "f[3]" "f[4]" "f[5]; k = 6 }
        if (sys) { u = f[k]; k++ } else u = user
        c = ""; for (i = k; i <= n; i++) c = c (i > k ? " " : "") f[i]
        if (c == "" || c ~ /run-parts|anacron|e2scrub|sessionclean|debian-sa1|popularity-contest|\/var\/backups\/home\.tgz/) return
        print "cron", name, s, u, c, "", "", "", (off ? "no" : "yes"), desc
      }
      /^[ \t]*$/ { desc = ""; next }
      /^[A-Za-z_][A-Za-z0-9_]*=/ { next }
      /^[ \t]*#/ {
        t = $0; sub(/^[ \t]*#+[ \t]*/, "", t)
        if (t ~ /^(@(reboot|yearly|annually|monthly|weekly|daily|hourly)|[0-9*\/,-]+[ \t]+[0-9*\/,-]+[ \t]+[0-9*\/,?LW-]+[ \t]+[0-9A-Za-z*\/,-]+[ \t]+[0-9A-Za-z*\/,?L#-]+)[ \t]+[^ \t]/) { job(t, 1); desc = ""; next }
        if (t !~ /^(m h|Edit this file|Each task|indicating|and what|To define|minute \(m\)|and day of week|Notice that|daemon|Output of the|email to|For example|at 5 a\.m|For more information|$)/) { if (desc != "") desc = desc " "; desc = substr(desc t, 1, 200) }
        next
      }
      { t = $0; sub(/^[ \t]+/, "", t); job(t, 0); desc = "" }'
    for f in /etc/crontab /etc/cron.d/*; do
      [ -f "$f" ] && [ -r "$f" ] || continue
      awk -v name="$(basename "$f")" -v sys=1 -v OFS="$US" "$CRON_AWK" "$f"
    done
    for f in /var/spool/cron/crontabs/* /var/spool/cron/*; do
      [ -f "$f" ] && [ -r "$f" ] || continue
      awk -v name="crontab of $(basename "$f")" -v user="$(basename "$f")" -v sys=0 -v OFS="$US" "$CRON_AWK" "$f"
    done
  } 2>/dev/null | head -60 | while IFS="$US" read -r k n s u c nx l r on d; do
    printf '{"kind":"%s","name":"%s","schedule":"%s","user":"%s","command":"%s","next":"%s","last":"%s","result":"%s","on":"%s","description":"%s"},' \
      "$(js "$k")" "$(js "$n")" "$(js "$s")" "$(js "$u")" "$(js "${c:0:300}")" "$(js "$nx")" "$(js "$l")" "$(js "$r")" "$(js "$on")" "$(js "${d:0:200}")"
  done | sed 's/,$//'
}

# Kernel lines from the last 24 h that matter when something breaks: disk, USB, file system, memory.
KERNEL_PATTERN='error|fail|I/O|hostbyte|DID_|sense key|medium|reset|disconnect|uas|timeout|offline|abort|blk_update|Buffer I/O|zio|ZFS|EXT4-fs|XFS|btrfs|nvme|ata[0-9.]+: (exception|failed|hard resetting|SError)|call trace|panic|oops|hung task|Out of memory|oom-kill|mce:|EDAC|thermal|watchdog'
kernel_json() {
  local US=$'\037'
  {
    if command -v journalctl >/dev/null 2>&1 && journalctl -k -n 1 -q --no-pager >/dev/null 2>&1; then
      journalctl -k --since "-24h" -o short-iso -q --no-pager 2>/dev/null | grep -Ei "$KERNEL_PATTERN" | tail -n 40 |
        sed -E "s/^([^ ]+) [^ ]+ kernel: (.*)$/\1${US}\2/"
    elif dmesg -T >/dev/null 2>&1; then
      dmesg -T 2>/dev/null | grep -Ei "$KERNEL_PATTERN" | tail -n 40 | while IFS= read -r line; do
        t=$(printf '%s' "$line" | sed -n 's/^\[\([^]]*\)\].*/\1/p'); m=$(printf '%s' "$line" | sed 's/^\[[^]]*\] *//')
        printf '%s%s%s\n' "$(date -d "$t" -Iseconds 2>/dev/null)" "$US" "$m"
      done
    fi
  } | while IFS="$US" read -r t m; do
    [ -n "$m" ] || continue
    printf '{"time":"%s","msg":"%s"},' "$(js "$t")" "$(js "${m:0:300}")"
  done | sed 's/,$//'
}

# Each disk once (by its ata- / nvme- / usb- name) with the time its /dev/disk/by-id entry was made.
# udev makes it again when the disk drops and comes back, so that time shows a USB / cable drop.
diskids_json() {
  [ -d /dev/disk/by-id ] || return 0
  local seen=" " f n dev
  for f in /dev/disk/by-id/ata-* /dev/disk/by-id/nvme-* /dev/disk/by-id/usb-* /dev/disk/by-id/mmc-* /dev/disk/by-id/scsi-*; do
    [ -L "$f" ] || continue
    n=$(basename "$f")
    case "$n" in *-part[0-9]*|nvme-eui.*|nvme-nvme.*) continue ;; esac
    dev=$(basename "$(readlink -f "$f")")
    case "$seen" in *" $dev "*) continue ;; esac
    seen="$seen$dev "
    printf '{"id":"%s","dev":"%s","since":%s},' "$(js "$n")" "$(js "$dev")" "$(num "$(stat -c %Y "$f" 2>/dev/null)")"
  done | sed 's/,$//'
}

kind() {
  if [ -f /run/systemd/container ] || grep -qa 'container=lxc' /proc/1/environ 2>/dev/null; then echo lxc
  elif command -v systemd-detect-virt >/dev/null 2>&1 && [ "$(systemd-detect-virt 2>/dev/null)" != "none" ]; then echo vm
  else echo host; fi
}

report() {
  local os="Linux"; [ -r /etc/os-release ] && os=$(. /etc/os-release; printf '%s' "${PRETTY_NAME:-Linux}")
  local mt ma; mt=$(awk '/^MemTotal:/ {print $2*1024}' /proc/meminfo); ma=$(awk '/^MemAvailable:/ {print $2*1024}' /proc/meminfo)
  local load cores; load=$(cut -d' ' -f1 /proc/loadavg); cores=$(nproc 2>/dev/null || echo 1)
  printf '{"agent_version":"%s","platform":"linux","kind":"%s","hostname":"%s","os":"%s","kernel":"%s","uptime":%s,"interval":%s,' \
    "$AGENT_VERSION" "$(kind)" "$(js "$(hostname)")" "$(js "$os")" "$(js "$(uname -r)")" "$(num "$(cut -d. -f1 /proc/uptime)")" "$(num "$ATLAS_INTERVAL")"
  printf '"cpu":{"percent":%s,"load1":%s,"cores":%s},"memory":{"total":%s,"used":%s},' "$(cpu_percent)" "$(num "$load")" "$(num "$cores")" "$(num "$mt")" "$(( $(num "$mt") - $(num "$ma") ))"
  printf '"ips":[%s],"disks":[%s],"failed_services":[%s],"containers":[%s],"users":[%s],"ports":[%s],"schedules":[%s],"kernel_errors":[%s],"disk_ids":[%s],"netmounts":[%s],"updates":%s}' \
    "$(ips_json)" "$(disks_json)" "$(services_json)" "$(containers_json)" "$(users_json)" "$(ports_json)" "$(schedules_json)" "$(kernel_json)" "$(diskids_json)" "$(netmounts_json)" "$(updates_json)"
}

send() {
  [ -n "$ATLAS_URL" ] && [ -n "$ATLAS_TOKEN" ] || { echo "Set ATLAS_URL and ATLAS_TOKEN in /etc/atlas-agent.env" >&2; return 2; }
  local k=""; [ "${ATLAS_INSECURE:-0}" = 1 ] && k="-k"
  local out code
  out=$(mktemp)
  code=$(report | curl -sS $k -m 20 -o "$out" -w '%{http_code}' -H "Authorization: Bearer $ATLAS_TOKEN" -H 'content-type: application/json' --data-binary @- "${ATLAS_URL%/}/api/agent/report") || code=000
  if [ "$code" = 200 ]; then cat "$out"; rm -f "$out"; return 0; fi
  rm -f "$out"
  # 401/403: Atlas does not know this key any more (Atlas was reinstalled, or the key was revoked).
  if [ "$code" = 401 ] || [ "$code" = 403 ]; then return 3; fi
  echo "atlas-agent: Atlas answered HTTP $code" >&2
  return 1
}

STATE_DIR="${ATLAS_STATE_DIR:-/var/lib/atlas-agent}"

# Atlas can allow agents to update themselves (Settings -> Agents). Its answer then names the new
# version and the SHA-256 of the script; the download must match it exactly or nothing changes.
# ATLAS_AUTO_UPDATE=0 in /etc/atlas-agent.env turns this off on this machine whatever Atlas says.
self_update() {
  [ "${ATLAS_AUTO_UPDATE:-1}" = 0 ] && return 1
  local answer="$1" want sum self new k=""
  want=$(printf '%s' "$answer" | sed -n 's/.*"agent_update":{[^}]*"version":"\([0-9.]*\)".*/\1/p')
  sum=$(printf '%s' "$answer" | sed -n 's/.*"agent_update":{[^}]*"sha256":"\([0-9a-f]\{64\}\)".*/\1/p')
  [ -n "$want" ] && [ -n "$sum" ] && [ "$want" != "$AGENT_VERSION" ] || return 1
  command -v sha256sum >/dev/null 2>&1 || return 1
  self=$(readlink -f "$0" 2>/dev/null || echo "$0"); [ -w "$self" ] || return 1
  [ "${ATLAS_INSECURE:-0}" = 1 ] && k="-k"
  new="$self.new"
  curl -fsS $k -m 60 "${ATLAS_URL%/}/agent/atlas-agent.sh" -o "$new" 2>/dev/null || { rm -f "$new"; return 1; }
  if [ "$(sha256sum "$new" | cut -d' ' -f1)" != "$sum" ] || ! bash -n "$new" 2>/dev/null; then
    echo "atlas-agent: the downloaded update did not match what Atlas announced; keeping $AGENT_VERSION" >&2; rm -f "$new"; return 1
  fi
  chmod 0755 "$new" && mv -f "$new" "$self" || { rm -f "$new"; return 1; }
  echo "atlas-agent: updated $AGENT_VERSION -> $want" >&2
  return 0
}

# A script tells Atlas a step of a job happened. Atlas groups the steps by job name into runs,
# and suggests a workflow once the same steps repeat.
event() {
  [ -n "$ATLAS_URL" ] && [ -n "$ATLAS_TOKEN" ] || { echo "Set ATLAS_URL and ATLAS_TOKEN in /etc/atlas-agent.env" >&2; return 2; }
  local job="${1:-}" msg="${2:-}" st="${3:-running}" item="${4:-}" k=""
  [ -n "$job" ] || { echo 'Usage: atlas-agent event "Job name" "What happened" [running|done|failed] [item]' >&2; return 2; }
  [ "${ATLAS_INSECURE:-0}" = 1 ] && k="-k"
  printf '{"job":"%s","message":"%s","status":"%s","item":"%s","hostname":"%s"}' "$(js "$job")" "$(js "$msg")" "$(js "$st")" "$(js "$item")" "$(js "$(hostname)")" |
    curl -fsS $k -m 15 -H "Authorization: Bearer $ATLAS_TOKEN" -H 'content-type: application/json' --data-binary @- "${ATLAS_URL%/}/api/activity" >/dev/null
}

note() { mkdir -p "$STATE_DIR" 2>/dev/null && printf '%s %s\n' "$(date -Is)" "$1" > "$STATE_DIR/status" 2>/dev/null || true; }

case "${1:-once}" in
  print) report; echo ;;
  once) rc=0; send || rc=$?; if [ "$rc" = 3 ]; then echo "Atlas refused this machine's key. Run the setup command from Atlas (Settings -> Agents -> One Linux machine) on this machine." >&2; fi; [ "$rc" = 0 ] && echo; exit "$rc" ;;
  loop)
    while true; do
      rc=0; answer=$(send) || rc=$?
      if [ "$rc" = 0 ]; then
        note ok
        case "$answer" in *'"agent_update":{'*) if self_update "$answer"; then note updated; exec "$(readlink -f "$0" 2>/dev/null || echo "$0")" loop; fi ;; esac
        sleep "$ATLAS_INTERVAL"
      elif [ "$rc" = 3 ]; then
        echo "atlas-agent: Atlas refused this machine's key (Atlas was reinstalled or the key was revoked). In Atlas: Settings -> Agents -> One Linux machine, and run it here; it replaces this agent. Trying again in 10 minutes." >&2
        note key-refused; sleep 600
      else echo "atlas-agent: report failed (will retry)" >&2; note failed; sleep "$ATLAS_INTERVAL"; fi
    done ;;
  event) shift; event "$@"; exit $? ;;
  version) echo "$AGENT_VERSION" ;;
  *) echo "Usage: atlas-agent once|print|loop|event|version" >&2; exit 2 ;;
esac
