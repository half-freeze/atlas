// Demo mode (ATLAS_DEMO=1): made-up homelab with moving numbers, so anyone can try Atlas without servers.
// No real collectors or health checks run in demo mode.
import * as store from './store.js';
import { setLive, setSourceState, sample, seedHistory } from './state.js';
import { audit, queryAudit } from './audit.js';
import { broadcast } from './events.js';
import { emitEvent } from './alerts.js';
import { now } from './util.js';
import { nodeChecks, worstCheck, evaluate } from './checks.js';
import { listDevices, resetDevices } from './devices.js';
import { recordFlowEvent, flowRuns, discoverFlows } from './flows.js';
import { updateSecurity } from './security.js';
import { recordActivity, activityJobs } from './activity.js';

// Made-up results for the extra checks, so every kind shows up once in the demo.
const H = 3600000;
function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
function demoExtras(n) {
  const x = {};
  const https = (n.endpoints || []).find(e => e.kind === 'public' && /^https:/.test(e.url || '')) || (n.endpoints || []).find(e => /^https:/.test(e.url || ''));
  if (https) {
    const host = new URL(https.url).hostname;
    const days = n.id === 'wiki' ? 9 : n.id === 'pve' ? 640 : 35 + (hash(n.id) % 50);
    x.cert = { host, days, expires: new Date(Date.now() + days * 86400000).toISOString(), issuer: n.id === 'pve' ? '' : "Let's Encrypt", self_signed: n.id === 'pve', checked_at: now() };
  }
  if ((n.type_id === 'lxc' || n.type_id === 'vm') && n.parent_id === 'pve' && n.expected_state !== 'stopped') {
    x.backup_covered = true;
    x.last_backup = new Date(Date.now() - (n.id === 'gitea' ? 76 : 4 + (hash(n.id) % 16)) * H).toISOString();
  }
  const src = {
    pve: [{ id: 'backup_run', label: 'Last backup run', ok: true, detail: 'OK · last night 02:00' }],
    'media-pool': [{ id: 'pool_health', label: 'Pool health', ok: true, detail: 'Healthy' }],
    'photos-pool': [{ id: 'pool_health', label: 'Pool health', ok: true, detail: 'Healthy' }],
    'cloud-tunnel': [{ id: 'tunnel', label: 'Tunnel', ok: true, detail: 'healthy · 2 connection(s)' }],
    laptop: [{ id: 'ts_key', label: 'Tailscale key', ok: false, severity: 'warning', detail: 'expires in 6 days', help: 'Open the Tailscale admin console → Machines → this device → ⋯ → Disable key expiry, or log in again on the device.' }],
    nas: [{ id: 'cloudsync-1', label: 'Cloud sync "Offsite photos"', ok: true, detail: 'OK · today 03:10' }],
  }[n.id];
  if (src) x.checks_src = src;
  const ag = DEMO_AGENTS[n.id];
  if (ag) {
    x.agent = { ...ag, received: now() }; x.agent_last = now(); x.agent_interval = 60;
    x.checks_src = [...(x.checks_src || []), { id: 'services', label: 'Services', ok: true, detail: 'all running' }, { id: 'updates', label: 'Updates', ok: true, detail: ag.updates.count ? `${ag.updates.count} waiting` : 'up to date' }, ...(ag.schedules ? [{ id: 'schedules', label: 'Scheduled jobs', ok: false, severity: 'warning', detail: 'photo-sync failed the last time' }] : [])];
  }
  return x;
}

const DEMO_AGENTS = {
  coolify: { platform: 'linux', agent_version: '1.3.0', os: 'Ubuntu 24.04 LTS',
    schedules: [
      { kind: 'timer', name: 'db-dump.timer', schedule: '*-*-* 01:30:00', user: 'root', command: '/usr/local/bin/db-dump.sh --to 192.0.2.40:/mnt/backups', next: 'tonight 01:30', last: 'last night 01:30', result: 'success', on: 'yes', description: 'Dump the app database to the NAS' },
      { kind: 'cron', name: 'crontab of root', schedule: '0 6 * * 1', user: 'root', command: '/opt/scripts/cert-report.sh', result: '', on: 'yes', description: 'Weekly list of certificates that expire soon' },
      { kind: 'cron', name: 'crontab of root', schedule: '0 3 * * 0', user: 'root', command: '/opt/scripts/old-cleanup.sh', result: '', on: 'no', description: '' },
      { kind: 'timer', name: 'photo-sync.timer', schedule: 'Mon..Fri *-*-* 22:00:00', user: 'root', command: '/usr/bin/rsync -a /srv/photos/ 192.0.2.40:/mnt/tank/photos/', next: 'today 22:00', last: 'yesterday 22:00', result: 'exit-code', on: 'yes', description: 'Photo sync to the NAS' },
      { kind: 'cron', name: 'crontab of root', schedule: '*/15 * * * *', user: 'root', command: 'curl -fsS https://hc.example.com/ping/abc123 >/dev/null', result: '' },
      { kind: 'timer', name: 'logrotate.timer', schedule: 'daily', user: 'root', command: '/usr/sbin/logrotate /etc/logrotate.conf', result: 'success', on: 'yes', description: 'Rotate log files' },
      { kind: 'cron', name: 'pihole', schedule: '4 4 * * 7', user: 'root', command: 'PATH="$PATH:/usr/sbin:/usr/local/bin/" pihole updateGravity >/var/log/pihole/pihole_updateGravity.log', result: '', on: 'yes', description: '' },
    ], disks: [{ mount: '/', total: 107e9, used: 41e9 }], failed_services: [], updates: { count: 4, security: 0, reboot_required: false },
    users: [{ name: 'root', tty: 'pts/0', since: 'today 09:12', from: '192.0.2.5' }],
    ports: [{ proto: 'tcp', address: '0.0.0.0', port: 22, process: 'sshd' }, { proto: 'tcp', address: '0.0.0.0', port: 80, process: 'traefik' }, { proto: 'tcp', address: '0.0.0.0', port: 443, process: 'traefik' }, { proto: 'tcp', address: '0.0.0.0', port: 8000, process: 'coolify' }, { proto: 'tcp', address: '127.0.0.1', port: 5432, process: 'postgres' }],
    containers: [{ name: 'coolify', image: 'coollabsio/coolify', state: 'running', status: 'Up 3 days' }, { name: 'blog', image: 'blog:latest', state: 'running', status: 'Up 2 days' }, { name: 'wiki', image: 'wiki:latest', state: 'running', status: 'Up 2 days' }] },
  'code-server': { platform: 'linux', agent_version: '1.1.0', os: 'Debian GNU/Linux 12 (bookworm)', disks: [{ mount: '/', total: 32e9, used: 11e9 }], failed_services: [], updates: { count: 0, security: 0, reboot_required: false },
    users: [], ports: [{ proto: 'tcp', address: '0.0.0.0', port: 22, process: 'sshd' }, { proto: 'tcp', address: '0.0.0.0', port: 8443, process: 'node' }, { proto: 'tcp', address: '0.0.0.0', port: 5000, process: 'python3' }], containers: [] },
};

const DEMO_DEVICES = [
  ['aa:bb:cc:10:00:01', '192.0.2.150', 'living-room-tv', 'Example TV Co', true],
  ['aa:bb:cc:10:00:02', '192.0.2.151', 'kids-tablet', 'Example Tablets', true],
  ['aa:bb:cc:10:00:03', '192.0.2.152', 'my-phone', 'Example Phones', true],
  ['aa:bb:cc:10:00:04', '192.0.2.153', 'smart-plug-1', 'Example Plugs', true],
  ['aa:bb:cc:10:00:05', '192.0.2.154', 'printer', 'Example Printers', true],
  ['aa:bb:cc:10:00:06', '192.0.2.30', 'jellyfin', '', true],
  ['aa:bb:cc:10:00:07', '192.0.2.40', 'nas', '', true],
  ['aa:bb:cc:10:00:08', '192.0.2.199', '', 'Unknown Maker Ltd', false],
];

const walk = new Map();
function rw(key, base, spread, min = 0, max = 1) {
  const v = walk.has(key) ? walk.get(key) : base;
  const n = Math.min(max, Math.max(min, v + (Math.random() - 0.5) * spread));
  walk.set(key, n);
  return n;
}

function tick(firstRun = false) {
  for (const n of store.all('nodes')) {
    const stopped = n.expected_state === 'stopped' || n.access === 'off';
    let status = stopped ? 'stopped' : 'up';
    let reason = stopped ? 'Stopped on purpose' : '';
    let ms = stopped ? null : Math.round(rw(`ms:${n.id}`, 40 + Math.random() * 60, 30, 8, 400));
    if (n.id === 'dns') { status = 'degraded'; ms = Math.round(rw('ms:dns', 820, 120, 600, 1100)); reason = `Slow: ${ms} ms`; }
    const metrics = n.type_id === 'host'
      ? { cpu: rw(`cpu:${n.id}`, 0.18, 0.06, 0.05, 0.6), mem: rw(`mem:${n.id}`, 0.72, 0.01, 0.6, 0.8) * 68719476736, mem_max: 68719476736, uptime: 1209600 }
      : n.type_id === 'storage' ? { disk: (n.fields?.used_ratio || 0.5) * (n.fields?.bytes || 4e12), disk_max: n.fields?.bytes || 4e12 }
        : stopped ? null : { cpu: rw(`cpu:${n.id}`, 0.05, 0.04, 0.0, 0.5), mem: rw(`mem:${n.id}`, 0.4, 0.02, 0.1, 0.9) * 2147483648, mem_max: 2147483648 };
    const extras = demoExtras(n);
    const checks = nodeChecks(n, { metrics, ...extras });
    const bad = worstCheck(checks);
    if (bad && status === 'up') { status = 'degraded'; reason = `${bad.label}: ${bad.detail}`; }
    setLive(n.id, { ...extras, checks, status, reason, probe_ms: ms, probe_ok: !stopped, metrics, checked_at: now(), last_seen: now(), since: firstRun ? new Date(Date.now() - 86400000 * 3).toISOString() : undefined }, { quiet: !firstRun && Math.random() > 0.3 });
    sample(n.id, { up: status === 'up' || status === 'degraded' ? 1 : 0, ms, cpu: metrics?.cpu ?? null, mem: metrics?.mem_max ? metrics.mem / metrics.mem_max : null });
  }
  broadcast('tick', { at: now() });
}

const DEMO_SUMMARY = {
  proxmox: '1 host(s), 20 guests, 3 storage', portainer: '1 environment(s), 12 containers', truenas: '2 pool(s), 1 share(s), 0 app(s)',
  coolify: '1 server(s), 3 app(s), 0 service(s), 0 database(s)', tailscale: '9 device(s), 6 connected', cloudflare: '1 tunnel(s), 3 public hostname(s)', pihole: '8 device(s) seen',
};

let flowStep = 0;
function flowTick() {
  const f = store.get('flows', 'weekly-updates');
  if (!f) return;
  const steps = f.steps || [];
  recordFlowEvent(f, { step: flowStep, status: flowStep === steps.length - 1 ? 'done' : 'running' }, 'agent:demo');
  flowStep = (flowStep + 1) % steps.length;
}

export function startDemo() {
  // Keep the example "AI guesses" fresh: found 3 days ago, so the countdown shows 11 days left.
  const threeDays = new Date(Date.now() - 3 * 86400000).toISOString();
  for (const n of store.filter('nodes', x => x.confirmed === false)) store.update('nodes', n.id, { added_on: threeDays, reminded: false }, 'system:demo', 'demo reset', { silent: true });
  for (const c of store.filter('categories', x => x.confirmed === false)) store.update('categories', c.id, { added_on: threeDays, reminded: false }, 'system:demo', 'demo reset', { silent: true });
  for (const f of store.filter('flows', x => x.confirmed === false)) store.update('flows', f.id, { added_on: threeDays, reminded: false }, 'system:demo', 'demo reset', { silent: true });
  // One task flagged "check this task": the Windows VM changed after its task was last touched.
  const win = store.get('nodes', 'windows-vm');
  if (win && store.get('tasks', 'task-demo6')) store.update('nodes', win.id, { fields: { ...(win.fields || {}), os_version: 'Windows 11 24H2' } }, 'system:proxmox', 'changed in Proxmox');
  // History for uptime bars and graphs.
  for (const n of store.all('nodes')) {
    const stopped = n.expected_state === 'stopped' || n.access === 'off';
    seedHistory(n.id, (i) => ({
      up: stopped ? 0 : (n.id === 'dns' && i % 97 < 2) ? 0.7 : (n.id === 'media-stack' && i === 30) ? 0.85 : 1,
      ms: 30 + Math.abs(Math.sin(i / 5)) * 60, cpu: n.type_id === 'host' ? 0.12 + Math.abs(Math.sin(i / 7)) * 0.2 + Math.random() * 0.05 : 0.04 + Math.random() * 0.03, mem: 0.6 + Math.sin(i / 11) * 0.05,
    }));
  }
  // A few example changes for the audit log, credited to different actors.
  if (!queryAudit({ limit: 1 }).length) {
    const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
    const lines = [
      { at: ago(70), actor: 'system:collector:proxmox', action: 'create', collection: 'nodes', id: 'minecraft', name: 'minecraft', reason: 'found by Proxmox (demo)' },
      { at: ago(69.9), actor: 'ai:ollama:demo-model', action: 'update', collection: 'nodes', id: 'minecraft', name: 'minecraft', changes: [{ field: 'description', old: '', new: 'AI guess: a Minecraft game server for friends.' }, { field: 'category_id', old: 'unsorted', new: 'gaming' }], reason: 'AI guess for a new item' },
      { at: ago(26), actor: 'user:demo', action: 'update', collection: 'nodes', id: 'jellyfin', name: 'jellyfin', changes: [{ field: 'description', old: 'Movies', new: 'Movies and series for the family. Public through reverse-proxy.' }], reason: 'edited by hand' },
      { at: ago(5), actor: 'system:collector:portainer', action: 'update', collection: 'nodes', id: 'qbittorrent', name: 'qbittorrent', changes: [{ field: 'ports', old: '8080→8080', new: '8080→8080, 6881→6881' }], reason: 'changed in Portainer (demo)' },
      { at: ago(1), actor: 'token:backup-script', action: 'update', collection: 'flows', id: 'nightly-backup', name: 'Nightly backup', reason: 'reported a live step' },
    ];
    for (const l of lines) audit(l);
  }
  if (!listDevices().length) {
    const t = (h) => new Date(Date.now() - h * H).toISOString();
    const nodes = store.all('nodes');
    resetDevices({ baseline: { 'demo-pihole': true }, devices: Object.fromEntries(DEMO_DEVICES.map(([mac, ip, name, vendor, known], i) => [mac, {
      id: mac, mac, ips: [ip], names: name ? [`${name}.lan`] : [], vendor, label: '', known, source_id: 'demo-pihole', queries: 40 * (i + 1),
      first_seen: t(known ? 900 : 2), last_seen: t(known ? (i % 3) * 0.2 : 0.1),
      node_id: nodes.find(n => (n.endpoints || []).some(e => e.host === ip))?.id || null,
    }])) });
  }
  // Example run history for the nightly backup (one failure three nights ago).
  const nb = store.get('flows', 'nightly-backup');
  if (nb && !flowRuns(nb.id, 1).length) {
    for (const [daysAgo, fail] of [[3, true], [2, false], [1, false]]) {
      const t0 = new Date(); t0.setDate(t0.getDate() - daysAgo); t0.setHours(2, 0, 0, 0);
      for (let i = 0; i < nb.steps.length; i++) {
        const last = i === nb.steps.length - 1;
        const at = new Date(t0.getTime() + i * 240000).toISOString();
        if (fail && i === 2) { recordFlowEvent(nb, { step: i, status: 'failed', message: 'Demo: the backups share was full' }, 'token:backup-script', { at }); break; }
        recordFlowEvent(nb, { step: i, status: last ? 'done' : 'running' }, 'token:backup-script', { at });
      }
    }
  }
  tick(true);
  // Workflows from the scheduled jobs the demo agent reports (and nothing else new).
  for (const f of discoverFlows().filter(x => !x.job)) store.remove('flows', f.id, 'system:demo', 'demo');
  // CrowdSec in the demo: a few blocked addresses (made-up, documentation ranges).
  updateSecurity({ id: 'demo-crowdsec', name: 'CrowdSec (demo)' }, { community: 15230, blocked: [
    { id: 1, ip: '198.51.100.23', scope: 'Ip', type: 'ban', reason: 'ssh-bf', until: new Date(Date.now() + 3.5 * H).toISOString() },
    { id: 2, ip: '198.51.100.87', scope: 'Ip', type: 'ban', reason: 'http-probing', until: new Date(Date.now() + 2.1 * H).toISOString() },
    { id: 3, ip: '203.0.113.140', scope: 'Ip', type: 'ban', reason: 'http-crawl-non_statics', until: new Date(Date.now() + 1.2 * H).toISOString() },
    { id: 4, ip: '203.0.113.0/24', scope: 'Range', type: 'ban', reason: 'manual', until: new Date(Date.now() + 70 * H).toISOString() },
  ] });
  // A script that reports its steps: two of the three matching runs Atlas needs to suggest it.
  if (!activityJobs().length) for (let i = 0; i < 2; i++) {
    recordActivity({ job: 'Photo copy to NAS', message: 'Copying new photos', item: 'immich' }, { actor: 'token:photo-script' });
    recordActivity({ job: 'Photo copy to NAS', message: 'Saved on the photos pool', item: 'photos-pool', status: 'done' }, { actor: 'token:photo-script' });
  }
  for (const n of store.all('nodes')) evaluate(n); // the example warnings also show on the Alerts page
  emitEvent('new_port', { key: 'demo:port', title: 'New open port on code-server: 5000', message: 'python3 now listens on 0.0.0.0:5000. If you did not expect this, check what started it.', severity: 'warning', node_id: 'code-server' });
  emitEvent('attack_blocked', { key: 'demo:crowdsec', title: 'CrowdSec (demo): 37 new address(es) blocked yesterday', message: 'Most for: ssh-bf (21), http-probing (12), http-crawl-non_statics (4). Nothing to do - CrowdSec blocked them.', severity: 'info' });
  emitEvent('new_login', { title: 'demo logged in to Atlas from a new address', message: '192.0.2.5. If this was not you, change your password in Settings → Users & Access.', severity: 'info' });
  for (const s of store.all('sources')) setSourceState(s.id, { status: 'ok', last_run: now(), duration_ms: 640, summary: DEMO_SUMMARY[s.kind] || '12 containers', error: null });
  emitEvent('item_missing', { key: 'demo:attention', title: 'dns is slow', message: 'Answers take about 800 ms - usually under 100 ms.', severity: 'warning', node_id: 'dns' });
  setInterval(tick, 5000);
  setInterval(flowTick, 2600);
}
