// Tests for v0.8: scheduled jobs from the agent (checks + workflows), workflows learned from repeated
// runs, agent self-update offer, TrueNAS one-command setup, CrowdSec, Cloudflare DNS names. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startMoreMocks } from './mock-more.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-v08-'));
process.env.ATLAS_DATA_DIR = path.join(tmp, 'data');
process.env.ATLAS_CONFIG_DIR = path.join(tmp, 'config');
process.env.ATLAS_LOG_STDOUT = '0';

let more, store, setup, agent, auth, secrets, state, flows, activity, collectors, alerts, security;
const A = 'user:test';
const live = (id) => state.getLive(id) || {};
const check = (id, cid) => (live(id).checks_src || []).find(c => c.id === cid) || (live(id).checks || []).find(c => c.id === cid);

before(async () => {
  more = await startMoreMocks();
  secrets = await import('../server/secrets.js'); secrets.initSecrets();
  store = await import('../server/store.js'); store.loadStore();
  auth = await import('../server/auth.js'); auth.initAuth();
  alerts = await import('../server/alerts.js'); alerts.initAlerts();
  setup = await import('../server/setup.js');
  agent = await import('../server/agent.js');
  state = await import('../server/state.js');
  flows = await import('../server/flows.js');
  activity = await import('../server/activity.js');
  collectors = await import('../server/collectors/index.js');
  security = await import('../server/security.js');
});
after(() => { more.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const machine = (name, ip, extra = {}) => {
  const tok = auth.createToken({ name, role: 'agent' });
  const user = { id: tok.id, name: tok.name, role: 'agent', actor: `token:${name}` };
  const base = { hostname: name, platform: 'linux', kind: 'lxc', ips: [ip], os: 'Debian 12', agent_version: agent.AGENT_LATEST, ...extra };
  return { user, base, send: (more = {}) => agent.ingestReport(user, { ...base, ...more }, ip) };
};

test('scheduled jobs: system timers are left out, a failed job is a warning, the report keeps them', () => {
  const m = machine('backup-box', '192.0.2.61');
  const r = m.send({ schedules: [
    { kind: 'timer', name: 'apt-daily.timer', schedule: 'OnBootUSec 5min', result: 'success' },
    { kind: 'timer', name: 'photo-sync.timer', schedule: '*-*-* 02:00:00', command: '/usr/local/bin/photo-sync.sh', next: 'Fri 2026-12-04 02:00:00 UTC', result: 'exit-code' },
    { kind: 'cron', name: 'atlas-jobs', schedule: '30 7 * * 0', user: 'root', command: 'rsync -a /srv/photos 192.0.2.30:/mnt/tank/photos' },
    { kind: 'cron', name: 'e2scrub_all', schedule: '10 3 * * 0', command: 'e2scrub_all' },
  ] });
  assert.equal(r.ok, true);
  const mine = agent.ownSchedules(live(r.item).agent.schedules);
  assert.deepEqual(mine.map(j => j.name), ['photo-sync', 'atlas-jobs']);
  const c = check(r.item, 'schedules');
  assert.equal(c.ok, false);
  assert.match(c.detail, /photo-sync failed/);
});

test('scheduled jobs become workflows; a command that names another item adds it as a step', () => {
  const nas = store.create('nodes', { id: 'nas', name: 'nas', type_id: 'hardware', endpoints: [{ id: 'e1', kind: 'local', host: '192.0.2.30', port: 443 }], fields: {}, tags: [] }, A);
  flows.discoverFlows();
  const host = store.find('nodes', n => n.name === 'backup-box');
  const sync = store.all('flows').find(f => f.job?.node_id === host.id && f.job.kind === 'cron');
  assert.ok(sync, 'cron job became a workflow');
  assert.equal(sync.confirmed, false);
  assert.equal(sync.name, 'Rsync');
  assert.deepEqual(sync.steps.map(s => s.node_id), [host.id, nas.id]);
  assert.equal(sync.trigger, 'cron job · every Sunday at 07:30 (30 7 * * 0)');
  const timer = store.all('flows').find(f => f.job?.name === 'photo-sync');
  assert.ok(timer, 'a one-step timer workflow is kept too');
  assert.equal(timer.name, 'Photo sync');
  assert.equal(timer.steps.length, 1);
  assert.ok(!store.all('flows').some(f => /apt|e2scrub/i.test(f.name)), 'no system jobs');
});

test('self-update: offered only when allowed, only to older Linux agents, with the script checksum', () => {
  const m = machine('old-agent', '192.0.2.62', { agent_version: '1.2.0' });
  assert.equal(m.send().agent_update, undefined, 'off by default');
  store.saveSettings({ agents: { auto_update: true } }, A);
  const r = m.send();
  assert.equal(r.agent_update.version, agent.AGENT_LATEST);
  assert.equal(r.agent_update.sha256, crypto.createHash('sha256').update(fs.readFileSync(path.join(process.cwd(), 'agent', 'atlas-agent.sh'))).digest('hex'));
  assert.equal(machine('new-agent', '192.0.2.63').send().agent_update, undefined, 'already newest');
  assert.equal(machine('win', '192.0.2.64', { platform: 'windows', agent_version: '1.0.0' }).send().agent_update, undefined, 'Windows updates by hand');
  store.saveSettings({ agents: { auto_update: false } }, A);
});

test('learned workflow: three runs with the same steps become a suggestion; later runs light it up', () => {
  const a = machine('runner', '192.0.2.65');
  a.send();
  const nas = store.get('nodes', 'nas');
  const run = () => {
    activity.recordActivity({ job: 'Nightly photo copy', message: 'Copying photos' }, a.user);
    activity.recordActivity({ job: 'Nightly photo copy', message: 'Saved on the NAS', item: '192.0.2.30' }, a.user);
    return activity.recordActivity({ job: 'Nightly photo copy', message: 'Finished', status: 'done' }, a.user);
  };
  run(); run();
  assert.equal(store.get('flows', 'learned-nightly-photo-copy'), undefined, 'not after two runs');
  const third = run();
  assert.equal(third.run_status, 'ok');
  const f = store.get('flows', 'learned-nightly-photo-copy');
  assert.ok(f, 'suggested after three matching runs');
  assert.equal(f.confirmed, false);
  assert.equal(f.job_key, 'nightly-photo-copy');
  const runner = store.find('nodes', n => n.name === 'runner');
  assert.deepEqual(f.steps.map(s => s.node_id), [runner.id, nas.id, runner.id], 'the machine that sent a step is its item unless the step names one');
  assert.equal(f.steps[1].title, 'Saved on the NAS');
  assert.equal(f.steps[2].title, 'Finished');
  const job = activity.activityJobs().find(j => j.key === 'nightly-photo-copy');
  assert.equal(job.flow_id, f.id);
  // A fourth run reports into the workflow's own history.
  const r = run();
  assert.equal(r.workflow, f.id);
  assert.equal(flows.flowRuns(f.id, 1)[0].status, 'ok');
  // Failed runs never teach anything and raise the workflow alert.
  activity.recordActivity({ job: 'Nightly photo copy', message: 'Disk full', status: 'failed' }, a.user);
  assert.equal(flows.flowRuns(f.id, 1)[0].status, 'failed');
  assert.throws(() => activity.recordActivity({ message: 'no job' }, a.user), /which job/);
});

test('cron lines in plain words', () => {
  assert.equal(flows.cronText('0 3 * * *'), 'every day at 03:00');
  assert.equal(flows.cronText('17 * * * *'), 'every hour at :17');
  assert.equal(flows.cronText('0 */6 * * *'), 'every 6 hours at :00');
  assert.equal(flows.cronText('30 7 * * 1,4'), 'every Monday, Thursday at 07:30');
  assert.equal(flows.cronText('0 2 1 * *'), 'on day 1 of every month at 02:00');
  assert.equal(flows.cronText('@reboot'), 'when the machine starts');
  assert.equal(flows.cronText('*/5 1-3 * * *'), '*/5 1-3 * * *', 'unusual lines stay as they are');
});

test('roles: agent and write tokens may report job steps; read and kiosk tokens may not', () => {
  assert.ok(auth.ROLES.agent.includes('activity'));
  assert.ok(auth.ROLES.write.includes('activity'));
  assert.ok(!auth.ROLES.read.includes('activity'));
  assert.ok(!auth.ROLES.kiosk.includes('activity'));
});

test('TrueNAS setup code: sudo command, makes the source with the key kept as a secret', async () => {
  const c = setup.createSetupCode({ kind: 'truenas' }, A, 'http://192.0.2.20:8080');
  assert.match(c.code, /^tns_/);
  assert.equal(c.command, `curl -fsSL http://192.0.2.20:8080/setup/truenas.sh | sudo bash -s -- http://192.0.2.20:8080 ${c.code}`);
  assert.equal(c.agent, false);
  const key = '3-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
  await assert.rejects(setup.registerWithCode({ code: c.code, url: 'nope', api_key: key }, '192.0.2.30'), /address/);
  const c2 = setup.createSetupCode({ kind: 'truenas' }, A, 'http://192.0.2.20:8080');
  const r = await setup.registerWithCode({ code: c2.code, url: 'https://127.0.0.1:9', api_key: key, hostname: 'nas', version: 'TrueNAS-SCALE-25.04' }, '192.0.2.30');
  assert.equal(r.ok, true);
  assert.equal(r.agent_token, undefined);
  const s = store.get('sources', r.source.id);
  assert.equal(s.kind, 'truenas');
  assert.equal(s.url, 'https://127.0.0.1:9');
  assert.equal(s.api_key, undefined, 'the key is not in the data');
  assert.equal(secrets.getSecret(`source:${s.id}:api_key`), key);
  // Same TrueNAS again: only the key changes.
  const c3 = setup.createSetupCode({ kind: 'truenas' }, A, 'http://x');
  await setup.registerWithCode({ code: c3.code, url: 'https://127.0.0.1:9/', api_key: `${key}X`, hostname: 'nas' }, '192.0.2.30');
  assert.equal(store.filter('sources', x => x.kind === 'truenas').length, 1);
  assert.equal(secrets.getSecret(`source:${s.id}:api_key`), `${key}X`);
  store.update('sources', s.id, { enabled: false }, A);
});

test('CrowdSec: detected, reads only local decisions, shows them on the Network page, one summary a day', async () => {
  const det = await collectors.detect(more.crowdsec.url);
  assert.equal(det.kind, 'crowdsec');
  const src = store.create('sources', { id: 'cs', kind: 'crowdsec', name: 'CrowdSec', url: more.crowdsec.url }, A);
  secrets.setSecret('source:cs:api_key', 'WRONG');
  let st = await collectors.runSource(src, { manual: true });
  assert.equal(st.status, 'error');
  assert.match(st.error, /refused the key/);
  secrets.setSecret('source:cs:api_key', 'CSKEY');
  st = await collectors.runSource(src, { manual: true });
  assert.equal(st.status, 'ok', st.error);
  let v = security.securityView();
  assert.equal(v.total, 2, 'community list not listed');
  assert.deepEqual(v.blocked.map(b => b.reason).sort(), ['http-probing', 'ssh-bf']);
  const item = store.find('nodes', n => n.source_id === 'cs' && n.source_ref === 'lapi');
  assert.match(check(item.id, 'crowdsec').detail, /2 address/);
  // A new block later the same day is counted, and reported once the day is over.
  more.state.decisions.push({ id: 14, origin: 'crowdsec', scenario: 'crowdsecurity/ssh-bf', scope: 'Ip', type: 'ban', value: '198.51.100.70', duration: '4h' });
  await collectors.runSource(src, { manual: true });
  v = security.securityView();
  assert.equal(v.total, 3);
  assert.equal(v.sources[0].today, 1);
  assert.ok(alerts.EVENTS.some(e => e.id === 'attack_blocked'));
});

test('Cloudflare DNS: names pointing at an address become public doors; tunnel, private and other records are not', async () => {
  const src = store.create('sources', { id: 'cf', kind: 'cloudflare', name: 'CF', api_base: more.cloudflare.url }, A);
  secrets.setSecret('source:cf:api_token', 'CFTOKEN');
  let st = await collectors.runSource(src, { manual: true });
  assert.equal(st.status, 'ok', st.error);
  const dns = () => store.filter('nodes', n => n.source_id === 'cf' && String(n.source_ref).startsWith('dns/') && !n.missing_since).map(n => n.name).sort();
  assert.deepEqual(dns(), ['games.example.com', 'photos.example.com', 'shop.example.com']);
  const games = store.find('nodes', n => n.source_ref === 'dns/games.example.com');
  assert.equal(games.access, 'public');
  assert.equal(games.fields.proxied, 'no');
  assert.equal(check(games.id, 'dns-proxy').ok, false);
  // With the home IP set, only names pointing at home stay.
  store.update('sources', 'cf', { home_ip: '203.0.113.7' }, A);
  st = await collectors.runSource(store.get('sources', 'cf'), { manual: true });
  assert.deepEqual(dns(), ['games.example.com', 'photos.example.com']);
  assert.match(st.summary, /2 DNS name\(s\) pointing at your home/);
});

test('an item found again clears its "no longer found" alert; an offline storage is down, not missing', () => {
  const src = store.create('sources', { id: 'pvx', kind: 'proxmox', name: 'PVX', url: 'https://127.0.0.1:9' }, A);
  const share = { ref: 'storage/pve/share', type: 'storage', name: 'share_folder', status: 'running', fields: { kind: 'nfs' } };
  collectors.mergeResult(src, [share]);
  const n = store.find('nodes', x => x.source_id === 'pvx' && x.source_ref === 'storage/pve/share');
  collectors.mergeResult(src, []); // the NAS was down and the old collector dropped the share
  assert.ok(store.get('nodes', n.id).missing_since);
  assert.ok(alerts.isActive(`missing:${n.id}`));
  collectors.mergeResult(src, [share]); // back
  assert.equal(store.get('nodes', n.id).missing_since, null);
  assert.equal(alerts.isActive(`missing:${n.id}`), false, 'alert cleared');
});

test('a failing check that disappears (its source stops reporting it) clears its alert', async () => {
  const checks = await import('../server/checks.js');
  const n = store.create('nodes', { id: 'chk-node', name: 'chk-node', type_id: 'app', fields: {}, tags: [], endpoints: [] }, A);
  state.setLive(n.id, { checks_src: [{ id: 'pool', label: 'Pool', ok: false, severity: 'warning', detail: 'degraded', source_id: 'x' }] });
  checks.evaluate(store.get('nodes', n.id));
  assert.ok(alerts.isActive(`check:pool:${n.id}:warning`));
  state.setLive(n.id, { checks_src: [] });
  checks.evaluate(store.get('nodes', n.id));
  assert.equal(alerts.isActive(`check:pool:${n.id}:warning`), false);
});

test('update: copyable commands for the repository; Update now only after root chose the source', async () => {
  const up = await import('../server/updates.js');
  const etc = path.join(tmp, 'etc'), units = path.join(tmp, 'units');
  fs.mkdirSync(etc, { recursive: true }); fs.mkdirSync(units, { recursive: true });
  process.env.ATLAS_ETC_DIR = etc; process.env.ATLAS_UNIT_DIR = units;
  assert.equal(up.rawScriptUrl('https://github.com/someone/atlas'), 'https://raw.githubusercontent.com/someone/atlas/main/scripts/update.sh');
  assert.equal(up.rawScriptUrl('https://git.example.com/me/atlas.git'), 'https://git.example.com/me/atlas/raw/branch/main/scripts/update.sh');
  store.saveSettings({ system: { update_source: 'https://github.com/someone/atlas' } }, A);
  fs.writeFileSync(path.join(units, 'atlas.service'), '');
  let i = up.installInfo();
  assert.equal(i.kind, 'systemd');
  assert.equal(i.button, false);
  assert.match(i.commands.host, /^pct exec <CT number> -- bash -c "curl -fsSL https:\/\/raw\.githubusercontent\.com\/someone\/atlas\/main\/scripts\/update\.sh \| bash -s -- https:\/\/github\.com\/someone\/atlas"$/);
  assert.throws(() => up.requestUpdate('0.9.0'), /once by hand/);
  fs.writeFileSync(path.join(etc, 'update-source'), 'https://github.com/someone/atlas\n');
  fs.writeFileSync(path.join(units, 'atlas-update.path'), '');
  i = up.installInfo();
  assert.equal(i.button, true);
  assert.equal(i.commands.inside, 'atlas-update');
  assert.throws(() => up.requestUpdate('../../x'), /Check for a newer version/);
  const r = up.requestUpdate('v0.9.0');
  assert.equal(r.version, '0.9.0');
  assert.equal(fs.readFileSync(path.join(process.env.ATLAS_CONFIG_DIR, 'update-request'), 'utf8'), 'version=0.9.0\n');
  assert.equal(up.updateProgress().state, 'waiting');
  fs.rmSync(path.join(process.env.ATLAS_CONFIG_DIR, 'update-request'));
  fs.appendFileSync(path.join(process.env.ATLAS_CONFIG_DIR, 'update.log'), 'STARTED\n\x1b[1;31mERROR: boom\x1b[0m\nRESULT: failed\n');
  const p = up.updateProgress();
  assert.equal(p.state, 'failed');
  assert.ok(p.log.includes('ERROR: boom') && !p.log.includes('\x1b'));
  delete process.env.ATLAS_ETC_DIR; delete process.env.ATLAS_UNIT_DIR;
});

test('Scheduled Jobs page: what, when (plain words), where, what it reaches; old agents named', () => {
  assert.equal(flows.calendarText('Sun *-*-* 07:30:00'), 'every Sunday at 07:30');
  assert.equal(flows.calendarText('Mon..Fri *-*-* 22:00:00'), 'on weekdays at 22:00');
  assert.equal(flows.calendarText('*-*-01 03:00:00'), 'on day 1 of every month at 03:00');
  assert.equal(flows.calendarText('OnBootUSec 5min'), '5min after the machine starts');
  assert.equal(flows.cronText('*/15 * * * *'), 'every 15 minutes');
  const m = machine('jobbox', '192.0.2.71');
  m.send({ schedules: [
    { kind: 'timer', name: 'photo-copy.timer', schedule: 'Mon..Fri *-*-* 22:00:00', command: 'rsync -a /srv/p 192.0.2.30:/tank', next: 'today 22:00', result: 'exit-code' },
    { kind: 'cron', name: 'crontab of root', schedule: '*/15 * * * *', user: 'root', command: 'curl -fsS https://hc.example.com/ping/x' },
    { kind: 'timer', name: 'logrotate.timer', schedule: 'daily', result: 'success' },
  ] });
  machine('oldbox', '192.0.2.72', { agent_version: '1.2.0' }).send();
  const r = flows.scheduleList();
  const mine = r.jobs.filter(j => j.node_name === 'jobbox');
  assert.equal(mine.length, 2, 'system timer left out');
  const copy = mine.find(j => j.kind === 'timer');
  assert.equal(copy.when, 'on weekdays at 22:00');
  assert.equal(copy.failed, true);
  assert.deepEqual(copy.reaches.map(t => t.id), ['nas']);
  assert.equal(r.jobs[0].failed, true, 'failed jobs first');
  const ping = mine.find(j => j.kind === 'cron');
  assert.equal(ping.title, 'Web call to hc.example.com');
  assert.equal(ping.when, 'every 15 minutes');
  assert.deepEqual(ping.outside, ['hc.example.com']);
  assert.ok(r.old_agents.some(o => o.name === 'oldbox'));
});

test('incident evidence: a VM paused in io-error is down with the reason; host kernel errors and a re-connected disk go with the alert', async () => {
  const { startMock } = await import('./mock-servers.js');
  const health = await import('../server/health.js');
  const pm = await startMock();
  try {
    pm.state.guests.push({ vmid: 100, name: 'storage-vm', type: 'qemu', node: 'pve1', status: 'running', cpu: 0, mem: 1e9, maxmem: 8e9 });
    pm.state.qmp = { 100: 'io-error' };
    const src = store.create('sources', { id: 'pvq', kind: 'proxmox', name: 'PVQ', url: pm.url, token_id: 'atlas@pve!ro', verify_tls: false }, A);
    secrets.setSecret('source:pvq:token_secret', 'SECRET123');
    const st = await collectors.runSource(src, { manual: true });
    assert.equal(st.status, 'ok', st.error);
    const vm = store.find('nodes', n => n.source_id === 'pvq' && n.source_ref === 'pve1/100');
    const host = store.find('nodes', n => n.source_id === 'pvq' && n.source_ref === 'node/pve1');
    // The agent on the host saw the USB disk drop.
    const tok = auth.createToken({ name: 'pve1-agent', role: 'agent' });
    const user = { id: tok.id, name: tok.name, role: 'agent', actor: 'token:pve1-agent' };
    store.update('nodes', host.id, { agent_source: `agent-${tok.id}` }, A);
    const nowS = Math.floor(Date.now() / 1000);
    const base = { hostname: 'pve1', platform: 'linux', kind: 'host', ips: ['192.0.2.250'], agent_version: '1.4.0', uptime: 86400 * 40 };
    agent.ingestReport(user, { ...base, disk_ids: [{ id: 'ata-BIG14T_X', dev: 'sda', since: nowS - 86400 * 40 }, { id: 'usb-SMALL4T_Y-0:0', dev: 'sdc', since: nowS - 3600 }] }, '192.0.2.250');
    const iso = new Date(Date.now() - 10 * 60000).toISOString();
    const r = agent.ingestReport(user, { ...base, kernel_errors: [{ time: iso.replace(/:(\d\d)\.\d+Z$/, ':$1+0000'), msg: 'sd 9:0:0:0: [sdc] Synchronize Cache(10) failed: Result: hostbyte=DID_ERROR' }],
      disk_ids: [{ id: 'ata-BIG14T_X', dev: 'sda', since: nowS - 86400 * 40 }, { id: 'usb-SMALL4T_Y-0:0', dev: 'sdc', since: nowS - 60 }] }, '192.0.2.250');
    assert.equal(r.item, host.id);
    const live = state.getLive(host.id).agent;
    assert.equal(live.disk_ids.find(d => d.dev === 'sdc').reconnected, true);
    assert.equal(live.disk_ids.find(d => d.dev === 'sda').reconnected, false);
    assert.ok(alerts.alertHistory(50).some(x => x.event === 'disk_reconnected' && /sdc/.test(x.title)), 'disk dropped and came back alert');
    assert.ok(live.kernel_errors[0].time.endsWith('+00:00'), 'time zone made readable');
    // The VM: down, with the word and the host evidence.
    const c = health.computeStatus(vm);
    assert.equal(c.status, 'down');
    assert.match(c.reason, /paused \(io-error\) - a disk it writes to stopped answering/);
    health.recompute(vm.id);
    const a = alerts.alertHistory(50).find(x => x.event === 'node_down' && x.node_id === vm.id);
    assert.equal(a.title, 'storage-vm (VM 100) - paused (io-error)', 'the reason is in the title');
    // The VM went down before the host's agent reported; its next report adds the evidence.
    agent.ingestReport(user, { ...base, kernel_errors: [{ time: iso.replace(/:(\d\d)\.\d+Z$/, ':$1+0000'), msg: 'sd 9:0:0:0: [sdc] Synchronize Cache(10) failed: Result: hostbyte=DID_ERROR' }],
      disk_ids: [{ id: 'ata-BIG14T_X', dev: 'sda', since: nowS - 86400 * 40 }, { id: 'usb-SMALL4T_Y-0:0', dev: 'sdc', since: nowS - 60 }] }, '192.0.2.250');
    await new Promise(r2 => setTimeout(r2, 20));
    const open = alerts.activeAlerts().find(x => x.key === `down:${vm.id}`);
    assert.match(open.message, /DID_ERROR/);
    assert.match(open.message, /usb-SMALL4T_Y-0:0 \(sdc\) was connected again/);
    assert.match(health.hostEvidence(store.get('nodes', vm.id)), /^On pve1 \(the host\):/);
    // Back to running: it is up again.
    pm.state.qmp = {};
    await collectors.runSource(store.get('sources', 'pvq'), { manual: true });
    assert.notEqual(health.computeStatus(store.get('nodes', vm.id)).status, 'down');
  } finally { pm.server?.close?.(); pm.close?.(); }
});
