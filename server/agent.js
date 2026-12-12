// atlas-agent reports: machines with no API (VMs, LXCs, Windows PCs, a Raspberry Pi, a VPS) send
// their health every minute. The agent only reports - Atlas never sends it commands.
import * as store from './store.js';
import { getLive, setLive } from './state.js';
import { linkShares } from './sharelinks.js';
import { findMatch, mergeChecks, mergeResult } from './collectors/index.js';
import { emitEvent, resolveAlert, isActive, addEvidence } from './alerts.js';
import { recompute, hostEvidence } from './health.js';
import { logger } from './log.js';
import { now, newId, slug } from './util.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { bus } from './events.js';
import { config } from './config.js';

/** The agent version this Atlas hands out (read from the script it serves). */
const AGENT_SCRIPT = (() => { try { return fs.readFileSync(path.join(config.root, 'agent', 'atlas-agent.sh')); } catch { return null; } })();
export const AGENT_LATEST = AGENT_SCRIPT ? (String(AGENT_SCRIPT).match(/^AGENT_VERSION=([\d.]+)/m)?.[1] || '') : '';
/** SHA-256 of the Linux agent Atlas serves: an agent that updates itself checks its download against it. */
export const AGENT_SHA256 = AGENT_SCRIPT ? crypto.createHash('sha256').update(AGENT_SCRIPT).digest('hex') : '';
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

// Machines that still report with a key Atlas does not know (Atlas reinstalled, or the key revoked).
const rejected = new Map(); // ip -> { ip, first, last, count }
bus.on('agent-rejected', (ip) => {
  const r = rejected.get(ip) || { ip, first: now(), count: 0 };
  r.last = now(); r.count++;
  rejected.set(ip, r);
  if (r.count === 1) log.warn(`A machine at ${ip} reports with an unknown agent key. Set the agent up again on it (Settings → Agents → One Linux machine).`);
});
export function rejectedAgents() {
  const nodes = store.all('nodes');
  return [...rejected.values()].filter(r => Date.now() - Date.parse(r.last) < 24 * 3600000)
    .map(r => { const n = nodes.find(x => (x.endpoints || []).some(e => e.host === r.ip)); return { ...r, node_id: n?.id || null, name: n?.name || null }; });
}
export function forgetRejected(ip) { rejected.delete(ip); }

const log = logger('agent');
const PUBLIC_ADDR = /^(0\.0\.0\.0|::|\*|\[::\]|)$/;

function cleanReport(b) {
  const arr = (x, n = 100) => (Array.isArray(x) ? x.slice(0, n) : []);
  return {
    agent_version: String(b.agent_version || ''), platform: String(b.platform || ''), kind: String(b.kind || ''),
    hostname: String(b.hostname || '').slice(0, 100), os: String(b.os || '').slice(0, 120), kernel: String(b.kernel || '').slice(0, 80),
    uptime: Number(b.uptime) || 0, interval: Math.max(15, Number(b.interval) || 60),
    cpu: { percent: Number(b.cpu?.percent) || 0, load1: Number(b.cpu?.load1) || 0, cores: Number(b.cpu?.cores) || 1 },
    memory: { total: Number(b.memory?.total) || 0, used: Number(b.memory?.used) || 0 },
    ips: arr(b.ips, 8).map(String),
    disks: arr(b.disks, 20).map(d => ({ mount: String(d.mount || ''), total: Number(d.total) || 0, used: Number(d.used) || 0 })).filter(d => d.total > 0),
    failed_services: arr(b.failed_services, 30).map(String),
    containers: arr(b.containers).map(c => ({ name: String(c.name || '').slice(0, 100), image: String(c.image || '').slice(0, 200), state: String(c.state || ''), status: String(c.status || '').slice(0, 100), ports: String(c.ports || '').slice(0, 500), binds: String(c.binds || '').split('|').map(x => x.trim()).filter(x => x.startsWith('/')).slice(0, 30) })).filter(c => c.name),
    // NFS / SMB shares mounted inside this machine (agent 1.6.0+): which NAS folder is where
    netmounts: arr(b.netmounts, 30).map(m => ({ src: String(m.src || '').slice(0, 300), path: String(m.path || '').slice(0, 300), type: String(m.type || '').slice(0, 20) })).filter(m => m.src && m.path.startsWith('/')),
    users: arr(b.users, 30).map(u => ({ name: String(u.name || ''), tty: String(u.tty || ''), since: String(u.since || ''), from: String(u.from || '') })),
    ports: arr(b.ports).map(p => ({ proto: String(p.proto || 'tcp'), address: String(p.address || ''), port: Number(p.port) || 0, process: String(p.process || '') })).filter(p => p.port),
    kernel_errors: arr(b.kernel_errors, 40).map(x => ({ time: String(x.time || '').slice(0, 40).replace(/([+-]\d\d)(\d\d)$/, '$1:$2'), msg: String(x.msg || '').slice(0, 300) })).filter(x => x.msg),
    disk_ids: arr(b.disk_ids, 60).map(x => ({ id: String(x.id || '').slice(0, 120), dev: String(x.dev || '').slice(0, 30), since: Number(x.since) || 0 })).filter(x => x.id),
    schedules: arr(b.schedules, 60).map(x => ({ kind: x.kind === 'timer' ? 'timer' : x.kind === 'task' ? 'task' : 'cron', name: String(x.name || '').slice(0, 120), schedule: String(x.schedule || '').slice(0, 120), user: String(x.user || '').slice(0, 60), command: String(x.command || '').slice(0, 300), next: String(x.next || '').slice(0, 60), last: String(x.last || '').slice(0, 60), result: String(x.result || '').slice(0, 40), on: x.on === 'yes' || x.on === 'no' ? x.on : '', description: String(x.description || '').slice(0, 300) })).filter(x => x.name || x.command),
    updates: { count: Number(b.updates?.count) || 0, security: Number(b.updates?.security) || 0, reboot_required: !!b.updates?.reboot_required },
  };
}

/** Handle one report from an agent token. Returns the map item it belongs to. */
export function ingestReport(user, body, ip) {
  if (ip) rejected.delete(ip);
  const r = cleanReport(body || {});
  if (!r.hostname) throw Object.assign(new Error('Report has no hostname'), { status: 400 });
  const sourceId = `agent-${user.id}`;
  const actor = `agent:${user.name}`;
  // 1. Which item is this machine? The one this agent reported before, else one with the same name / IP.
  let node = store.find('nodes', n => n.source_id === sourceId && n.source_ref === 'host')
    || store.find('nodes', n => n.agent_source === sourceId)
    || findMatch({ names: [r.hostname], ips: r.ips }, sourceId);
  if (!node) {
    const t = now();
    node = store.create('nodes', {
      id: slug(r.hostname), name: r.hostname, type_id: r.platform === 'windows' ? 'device' : (['lxc', 'vm', 'host'].includes(r.kind) ? r.kind : 'vm'),
      category_id: store.get('categories', 'unsorted') ? 'unsorted' : null, site_id: 'home', access: 'lan', expected_state: 'running',
      description: `${r.os} - reported by the atlas-agent`, tags: [],
      endpoints: r.ips[0] ? [{ id: newId('ep-'), kind: 'local', host: r.ips[0], probe: false }] : [],
      fields: {}, source_id: sourceId, source_ref: 'host', agent_source: sourceId, confirmed: false, added_on: t, first_seen: t, locked_fields: [],
    }, actor, 'first report from the atlas-agent');
    emitEvent('new_item', { title: `New machine reporting: ${r.hostname}`, message: `${r.os}. It is on the map as an AI guess - confirm it in AI guesses.`, severity: 'info' });
    log.info(`New machine reporting: ${r.hostname} (${r.os})`);
  } else if (node.agent_source !== sourceId) {
    store.update('nodes', node.id, { agent_source: sourceId }, actor, 'atlas-agent installed', { silent: true });
  }
  // 2. Details that change rarely go on the item (unless a person locked them).
  const locked = new Set(node.locked_fields || []);
  if (!locked.has('fields')) {
    const f = { ...(node.fields || {}), os: r.os, kernel: r.kernel, agent: `${r.platform} agent ${r.agent_version}` };
    if (JSON.stringify(f) !== JSON.stringify(node.fields || {})) store.update('nodes', node.id, { fields: f }, actor, 'details from the atlas-agent', { silent: true });
  }
  // 3. Live facts and checks.
  const prev = getLive(node.id) || {};
  const listen = r.ports.filter(p => PUBLIC_ADDR.test(p.address));
  const known = new Set(prev.agent?.ports_known || []);
  const firstReport = !prev.agent;
  const newPorts = firstReport ? [] : listen.filter(p => !known.has(`${p.proto}/${p.port}`));
  const checks = [];
  for (const d of r.disks) {
    const pct = Math.round((d.used / d.total) * 100);
    const h = store.settings().health || {};
    const warn = Number(h.disk_warn_percent ?? 85), crit = Number(h.disk_crit_percent ?? 95);
    if (pct >= warn) checks.push({ id: `disk:${d.mount}`, label: `Disk ${d.mount}`, ok: false, severity: pct >= crit ? 'critical' : 'warning', detail: `${pct}% full`, event: 'disk_full' });
  }
  const mainDisk = r.disks.find(d => d.mount === '/' || d.mount === 'C:') || r.disks[0];
  if (mainDisk && !checks.some(c => c.id === `disk:${mainDisk.mount}`)) checks.push({ id: `disk:${mainDisk.mount}`, label: `Disk ${mainDisk.mount}`, ok: true, detail: `${Math.round((mainDisk.used / mainDisk.total) * 100)}% full` });
  checks.push(r.failed_services.length
    ? { id: 'services', label: 'Services', ok: false, severity: 'warning', detail: `${r.failed_services.length} failed: ${r.failed_services.slice(0, 4).join(', ')}`, help: 'See why with: systemctl status <name> (Windows: Services app).' }
    : { id: 'services', label: 'Services', ok: true, detail: 'all running' });
  if (r.updates.security) checks.push({ id: 'updates', label: 'Updates', ok: false, severity: 'warning', detail: `${r.updates.security} security update(s) waiting (${r.updates.count} in total)` });
  else checks.push({ id: 'updates', label: 'Updates', ok: true, detail: r.updates.count ? `${r.updates.count} waiting` : 'up to date' });
  const jobs = ownSchedules(r.schedules);
  const failedJobs = jobs.filter(j => j.result && !/^(success|0|)$/i.test(j.result));
  if (jobs.length) checks.push(failedJobs.length
    ? { id: 'schedules', label: 'Scheduled jobs', ok: false, severity: 'warning', detail: `${failedJobs.map(j => j.name).slice(0, 3).join(', ')} failed the last time`, help: 'See why with: systemctl status <name> or journalctl -u <name> -n 50 (Windows: Task Scheduler → History).' }
    : { id: 'schedules', label: 'Scheduled jobs', ok: true, detail: `${jobs.length} job(s)` });
  // Disks by /dev/disk/by-id: an entry made again after the machine started means that disk (or its
  // USB link) dropped and came back. A different date per disk tells one bus from the whole machine.
  const boot = Math.floor(Date.now() / 1000) - (r.uptime || 0);
  const before = new Map(((prev.agent || {}).disk_ids || []).map(d => [d.id, d]));
  for (const d of r.disk_ids) {
    d.reconnected = r.uptime > 0 && d.since > boot + 300;
    const old = before.get(d.id);
    const fresh = old ? old.since && d.since && d.since !== old.since : (prev.agent && d.reconnected && Date.now() / 1000 - d.since < 7200);
    if (fresh) emitEvent('disk_reconnected', { key: `disk:${node.id}:${d.id}`, title: `${node.name}: disk ${d.dev} dropped and came back`, message: `${d.id} (${d.dev}) was connected again at ${new Date(d.since * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}, while the machine kept running. Usually a USB cable, hub, enclosure or its power. Anything using that disk (a VM, a pool, a share) may have paused.`, severity: 'warning', node_id: node.id });
    if (old && isActive(`diskgone:${node.id}:${d.id}`)) resolveAlert(`diskgone:${node.id}:${d.id}`);
  }
  if (r.disk_ids.length) for (const [id, d] of before) if (!r.disk_ids.some(x => x.id === id)) emitEvent('disk_gone', { key: `diskgone:${node.id}:${id}`, title: `${node.name}: disk ${d.dev} is gone`, message: `${id} (${d.dev}) is no longer connected. Anything using it will fail until it is back.`, severity: 'critical', node_id: node.id });
  // Something under this machine is already down (e.g. a VM paused in io-error)? Add what this
  // report shows (kernel errors, a disk that dropped) to that alert, so it says why.
  if (r.kernel_errors.length || r.disk_ids.some(d => d.reconnected)) {
    const under = (id, seen = new Set()) => store.children(id).flatMap(c => (seen.has(c.id) ? [] : (seen.add(c.id), [c, ...under(c.id, seen)])));
    setTimeout(() => { for (const c of under(node.id)) if (isActive(`down:${c.id}`)) addEvidence(`down:${c.id}`, hostEvidence(c)); }, 0);
  }
  const lostDisks = r.disk_ids.filter(d => d.reconnected);
  if (r.disk_ids.length) checks.push(lostDisks.length
    ? { id: 'disks-link', label: 'Disks stayed connected', ok: false, severity: 'warning', detail: `${lostDisks.map(d => d.dev).join(', ')} reconnected after start`, help: 'Look at the kernel errors below; check that disk\'s cable, hub or enclosure.' }
    : { id: 'disks-link', label: 'Disks stayed connected', ok: true, detail: `${r.disk_ids.length} disk(s) since start` });
  if (r.updates.reboot_required) checks.push({ id: 'reboot', label: 'Restart needed', ok: false, severity: 'warning', detail: 'after updates' });
  const badContainers = r.containers.filter(c => /unhealthy/i.test(c.status) || /restarting/i.test(c.state));
  if (badContainers.length) checks.push({ id: 'containers', label: 'Containers', ok: false, severity: 'warning', detail: `${badContainers.map(c => c.name).slice(0, 4).join(', ')} unhealthy or restarting` });
  setLive(node.id, {
    agent: { ...r, received: now(), ports_known: [...new Set([...known, ...listen.map(p => `${p.proto}/${p.port}`)])] },
    agent_last: now(), agent_interval: r.interval,
    source_status: 'running', last_seen: now(),
    ...(node.source_id === sourceId ? { metrics: { cpu: r.cpu.percent / 100, mem: r.memory.used, mem_max: r.memory.total, ...(mainDisk ? { disk: mainDisk.used, disk_max: mainDisk.total } : {}), uptime: r.uptime } } : {}),
    checks_src: mergeChecks(prev.checks_src, checks, sourceId),
  }, { quiet: true });
  for (const p of newPorts) {
    emitEvent('new_port', { key: `port:${node.id}:${p.proto}/${p.port}`, title: `New open port on ${node.name}: ${p.port}`, message: `${p.process ? `${p.process} ` : ''}now listens on ${p.address || 'all addresses'}:${p.port}. If you did not expect this, check what started it.`, severity: 'warning', node_id: node.id });
  }
  let containers = null;
  try { containers = syncContainers(node, r, sourceId); } catch (e) { log.warn(`Could not put the containers of ${node.name} on the map: ${e.message}`); }
  try { linkShares(); } catch (e) { log.warn(`Storage lines failed: ${e.message}`); }
  recompute(node.id);
  const out = { ok: true, item: node.id, name: node.name, new_ports: newPorts.length, ...(containers ? { containers } : {}) };
  // Let the agent update itself when the owner allowed it (Settings → Agents) and it is older.
  if ((store.settings().agents || {}).auto_update && r.platform === 'linux' && AGENT_LATEST && AGENT_SHA256 && newer(AGENT_LATEST, r.agent_version)) {
    out.agent_update = { version: AGENT_LATEST, sha256: AGENT_SHA256, url: '/agent/atlas-agent.sh' };
  }
  return out;
}

// Timers and cron jobs every Linux system has. They are not "your" jobs, so they are not shown
// as workflows or checked (a failed apt-daily is the system's business, not a homelab job).
const SYSTEM_JOBS = /^(apt-daily|apt-daily-upgrade|dpkg-db-backup|e2scrub|fstrim|logrotate|man-db|motd-news|systemd-tmpfiles|phpsessionclean|sysstat|plocate|mlocate|updatedb|ua-timer|update-notifier|snapd|fwupd|anacron|certbot-renew-dummy|exim4|unattended-upgrades|pveupdate|pve-daily-update|pve-manager|zfs-scrub|zfs-trim|lvm2|mdcheck|mdmonitor|btrfs|systemd-|xfs_scrub|dnf-makecache|raid-check|cron-daily|popularity-contest|google-|cloud-init|ntpsec|chrony|atop|sa-update|spamassassin|clamav|apache2|nginx|sssd|polkit)/i;
const SYSTEM_TASK_PATH = /^\\(Microsoft|Mozilla|GoogleSystem|Apple|Adobe|NVIDIA|Intel|OneDrive)/i;
export function ownSchedules(list) {
  return (list || []).filter(j => {
    const base = String(j.name || '').replace(/\.timer$/, '').replace(/^crontab of /, '');
    if (j.kind === 'task') return !SYSTEM_TASK_PATH.test(j.name) && !/^(OneDrive|MicrosoftEdge|GoogleUpdate|Adobe|CCleaner|npcap|User_Feed)/i.test(j.name.split('\\').pop());
    if (SYSTEM_JOBS.test(base)) return false;
    if (/^(e2scrub|zfsutils-linux|php|sysstat|mdadm|certbot|ntp|popularity-contest|raid-check|0hourly)$/i.test(base)) return false;
    return true;
  }).map(j => ({ ...j, name: String(j.name).replace(/\.timer$/, '') }));
}

/** "0.0.0.0:8096->8096/tcp, :::8096->8096/tcp, 53/udp" → [{ ip, host_port, container_port, proto }] (published ports only). */
export function parseDockerPorts(str) {
  const out = [];
  for (const part of String(str || '').split(',').map(x => x.trim()).filter(Boolean)) {
    const m = part.match(/^(.*):(\d+)(?:-\d+)?->(\d+)(?:-\d+)?\/(\w+)$/);
    if (!m) continue;
    const p = { ip: m[1].replace(/[[\]]/g, ''), host_port: Number(m[2]), container_port: Number(m[3]), proto: m[4] };
    if (!out.some(x => x.host_port === p.host_port && x.proto === p.proto)) out.push(p);
  }
  return out;
}

const containerStatus = (c) => (/^(running|restarting)$/i.test(c.state) ? 'running' : 'stopped');

/**
 * Docker containers the agent saw become items under the machine (like the Docker source does,
 * but with no Docker API and no open port: the agent pushes them). A container that another
 * source already shows (Docker / Portainer source, or the same address:port) is not copied.
 */
function syncContainers(node, r, sourceId) {
  if ((store.settings().agents || {}).containers === false) return null;
  const pseudo = { id: `${sourceId}-docker`, kind: 'docker', name: `atlas-agent on ${node.name}` };
  const mine = store.filter('nodes', n => n.source_id === pseudo.id);
  if (!r.containers.length && !mine.length) return null;
  const hostIp = r.ips[0] || (node.endpoints || []).find(e => e.kind === 'local')?.host || '';
  const others = store.filter('nodes', n => n.source_id !== pseudo.id && n.type_id === 'docker' && !n.missing_since);
  const mineByRef = new Map(mine.map(n => [n.source_ref, n]));
  // Is that other item on THIS machine? (Two machines can both run a container called "watchtower".)
  const ips = new Set([hostIp, ...r.ips].filter(Boolean));
  const onThisHost = (n) => {
    if (n.parent_id === node.id) return true;
    const parent = n.parent_id ? store.get('nodes', n.parent_id) : null;
    if ([n, parent].some(x => (x?.endpoints || []).some(e => ips.has(e.host)))) return true;
    const src = n.source_id ? store.get('sources', n.source_id) : null;
    return !!src?.url && [...ips].some(ip => String(src.url).includes(`//${ip}`));
  };
  const items = [];
  let skipped = 0;
  for (const c of r.containers) {
    const ref = `container/${c.name}`;
    const ports = parseDockerPorts(c.ports).filter(p => p.proto === 'tcp');
    const open = ports.filter(p => p.ip !== '127.0.0.1' && p.ip !== '::1');
    if (!mineByRef.has(ref)) {
      const dup = others.find(n => (slug(n.name) === slug(c.name) && onThisHost(n)) || (hostIp && open.some(p => (n.endpoints || []).some(e => e.host === hostIp && Number(e.port) === p.host_port))));
      if (dup) { skipped++; continue; }
    }
    const checks = [];
    if (/unhealthy/i.test(c.status)) checks.push({ id: 'container-health', label: 'Container health', ok: false, severity: 'warning', detail: 'Docker says this container is unhealthy', help: 'See why with: docker inspect --format "{{json .State.Health}}" ' + c.name });
    else if (/restarting/i.test(c.state)) checks.push({ id: 'container-health', label: 'Container health', ok: false, severity: 'warning', detail: 'keeps restarting', help: 'See why with: docker logs --tail 50 ' + c.name });
    items.push({
      ref, type: 'docker', name: c.name, parent_id: node.id, status: containerStatus(c),
      description: `Docker container (${c.image}) on ${node.name}`,
      fields: { image: c.image, ...(c.binds.length ? { binds: c.binds.join('; ') } : {}) },
      ports: ports.map(p => `${p.host_port}→${p.container_port}`).join(', ') || undefined,
      endpoints: open.length && hostIp ? [{ kind: 'local', host: hostIp, port: open[0].host_port }] : [],
      checks,
    });
  }
  const res = mergeResult(pseudo, items);
  return { reported: r.containers.length, on_map: items.length, shown_by_other_source: skipped, added: res.added, missing: res.missing };
}

/** Machines with an agent, for the Agents settings page and the Network page. */
export function agentMachines() {
  return store.all('nodes').filter(n => n.agent_source).map(n => {
    const l = getLive(n.id) || {};
    return { id: n.id, name: n.name, source: n.agent_source, auto_update: !!(store.settings().agents || {}).auto_update, outdated: !!(AGENT_LATEST && l.agent?.agent_version && newer(AGENT_LATEST, l.agent.agent_version)), latest: AGENT_LATEST, last: l.agent_last || null, interval: l.agent_interval || 60, os: l.agent?.os || n.fields?.os || '', platform: l.agent?.platform || '', version: l.agent?.agent_version || '', users: l.agent?.users || [], ports: l.agent?.ports || [], containers: l.agent?.containers || [], schedules: ownSchedules(l.agent?.schedules), failed_services: l.agent?.failed_services || [], updates: l.agent?.updates || null };
  });
}
