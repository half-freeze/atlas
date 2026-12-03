// Tests for v0.4: atlas-agent reports and the Network & security data. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-v04-'));
process.env.ATLAS_DATA_DIR = path.join(tmp, 'data');
process.env.ATLAS_CONFIG_DIR = path.join(tmp, 'config');
process.env.ATLAS_LOG_STDOUT = '0';

let store, agent, state, alerts, health, auth;
const tokenUser = { id: 't-1', name: 'test-vm', role: 'agent', perms: ['agent'], actor: 'token:test-vm' };
const report = (over = {}) => ({
  agent_version: '1.0.0', platform: 'linux', kind: 'vm', hostname: 'build-box', os: 'Debian 12', kernel: '6.1', uptime: 100, interval: 60,
  cpu: { percent: 12, load1: 0.3, cores: 4 }, memory: { total: 8e9, used: 2e9 }, ips: ['192.0.2.88'],
  disks: [{ mount: '/', total: 100e9, used: 97e9 }, { mount: '/data', total: 1e12, used: 1e11 }],
  failed_services: ['backup.service'], containers: [{ name: 'web', image: 'nginx', state: 'running', status: 'Up 2 hours (unhealthy)' }],
  users: [{ name: 'me', tty: 'pts/0', since: 'today', from: '192.0.2.5' }],
  ports: [{ proto: 'tcp', address: '0.0.0.0', port: 22, process: 'sshd' }, { proto: 'tcp', address: '127.0.0.1', port: 5432, process: 'postgres' }],
  updates: { count: 7, security: 2, reboot_required: true }, ...over,
});

before(async () => {
  (await import('../server/secrets.js')).initSecrets();
  store = await import('../server/store.js'); store.loadStore();
  alerts = await import('../server/alerts.js'); alerts.initAlerts();
  state = await import('../server/state.js');
  health = await import('../server/health.js');
  agent = await import('../server/agent.js');
  auth = await import('../server/auth.js'); auth.initAuth();
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('agent tokens can only report (health and job steps)', () => {
  assert.deepEqual(auth.ROLES.agent, ['agent', 'activity']); // report health + job steps, nothing else
  const t = auth.createToken({ name: 'pc', role: 'agent' });
  assert.match(t.token, /^atl_/);
});

test('first report adds the machine as an AI guess with its checks', () => {
  const r = agent.ingestReport(tokenUser, report());
  const n = store.get('nodes', r.item);
  assert.equal(n.name, 'build-box');
  assert.equal(n.confirmed, false);
  assert.equal(n.fields.os, 'Debian 12');
  const checks = state.getLive(n.id).checks;
  const by = (id) => checks.find(c => c.id === id);
  assert.equal(by('disk:/').severity, 'critical');
  assert.equal(by('services').ok, false);
  assert.match(by('updates').detail, /2 security/);
  assert.equal(by('reboot').ok, false);
  assert.equal(by('containers').ok, false);
  assert.equal(by('agent').ok, true);
  assert.equal(health.computeStatus(n).status, 'degraded');
  assert.equal(r.new_ports, 0, 'first report learns ports quietly');
});

test('a new open port is reported, a localhost-only one is not', () => {
  const r = agent.ingestReport(tokenUser, report({ ports: [...report().ports, { proto: 'tcp', address: '0.0.0.0', port: 8080, process: 'python3' }, { proto: 'tcp', address: '127.0.0.1', port: 9000, process: 'x' }] }));
  assert.equal(r.new_ports, 1);
  assert.ok(alerts.alertHistory(10).some(a => a.event === 'new_port' && /8080/.test(a.title)));
});

test('agent on a machine Atlas already knows adds details instead of a copy', () => {
  store.create('nodes', { id: 'media-vm', name: 'media-vm', type_id: 'vm', endpoints: [{ id: 'e', kind: 'local', host: '192.0.2.90' }] }, 'user:test');
  const other = { ...tokenUser, id: 't-2', name: 'media' };
  const r = agent.ingestReport(other, report({ hostname: 'MEDIA-VM', ips: ['192.0.2.90'], failed_services: [], disks: [{ mount: '/', total: 1e11, used: 1e10 }] }));
  assert.equal(r.item, 'media-vm');
  assert.equal(store.filter('nodes', n => /media-vm/i.test(n.name)).length, 1);
  assert.equal(store.get('nodes', 'media-vm').agent_source, 'agent-t-2');
});

test('no report for a while: agent-only machine is down; known machine gets a failing agent check', () => {
  const id = store.find('nodes', n => n.name === 'build-box').id;
  state.setLive(id, { agent_last: new Date(Date.now() - 10 * 60000).toISOString(), probe_ok: undefined });
  assert.equal(health.computeStatus(store.get('nodes', id)).status, 'down');
  state.setLive('media-vm', { agent_last: new Date(Date.now() - 10 * 60000).toISOString() });
  health.recompute('media-vm');
  const c = state.getLive('media-vm').checks.find(x => x.id === 'agent');
  assert.equal(c.ok, false);
  assert.match(c.detail, /no report for 10 min/);
});

test('agentMachines lists ports and logged-in users for the Network page', () => {
  const m = agent.agentMachines();
  const bb = m.find(x => x.name === 'build-box');
  assert.ok(bb.ports.some(p => p.port === 8080));
  assert.equal(bb.users[0].from, '192.0.2.5');
});

test('Atlas logins: a new address is noticed', () => {
  auth.createUser?.({ name: 'owner1', password: 'longenough1', role: 'owner' });
  let seen = null;
  assert.ok(auth.login('owner1', 'longenough1', '192.0.2.5'));
  auth.login('owner1', 'longenough1', '192.0.2.5', { onNewIp: () => { seen = 'same'; } });
  assert.equal(seen, null);
  auth.login('owner1', 'longenough1', '192.0.2.77', { onNewIp: (n, ip) => { seen = ip; } });
  assert.equal(seen, '192.0.2.77');
  assert.ok(auth.listSessions().length >= 3);
});
