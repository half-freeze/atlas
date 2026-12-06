// Tests for the v0.2 sources (TrueNAS, Tailscale, Cloudflare, Coolify, Pi-hole) and the new checks
// (disk / pool, certificate, backup age). All against fake APIs. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { startMock } from './mock-servers.js';
import { startMoreMocks } from './mock-more.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-src-'));
process.env.ATLAS_DATA_DIR = path.join(tmp, 'data');
process.env.ATLAS_CONFIG_DIR = path.join(tmp, 'config');
process.env.ATLAS_LOG_STDOUT = '0';

let px, more, store, collectors, secrets, state, alerts, checks, devices, health;
const byRef = (ref) => store.find('nodes', n => n.source_ref === ref);
const live = (id) => state.getLive(id) || {};
const check = (id, cid) => (live(id).checks || []).find(c => c.id === cid);

async function addSource(rec, secretsMap) {
  const s = store.create('sources', rec, 'user:test');
  for (const [k, v] of Object.entries(secretsMap)) secrets.setSecret(`source:${s.id}:${k}`, v);
  const st = await collectors.runSource(s, { manual: true });
  assert.equal(st.status, 'ok', `${rec.kind}: ${st.error}`);
  return s;
}

before(async () => {
  px = await startMock();
  more = await startMoreMocks();
  secrets = await import('../server/secrets.js'); secrets.initSecrets();
  store = await import('../server/store.js'); store.loadStore();
  collectors = await import('../server/collectors/index.js');
  state = await import('../server/state.js');
  alerts = await import('../server/alerts.js'); alerts.initAlerts();
  checks = await import('../server/checks.js');
  devices = await import('../server/devices.js');
  health = await import('../server/health.js');
  // Proxmox first, so other sources can add details to its guests.
  px.state.token = 'atlas@pve!ro=SECRET123';
  await addSource({ id: 'px', kind: 'proxmox', name: 'PX', url: px.url, token_id: 'atlas@pve!ro' }, { token_secret: 'SECRET123' });
});
after(() => { px.server.close(); more.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('TrueNAS: pools, shares, apps; full pool, degraded pool and failed sync are flagged', async () => {
  await addSource({ id: 'tn', kind: 'truenas', name: 'NAS', url: more.truenas.url }, { api_key: 'TNKEY' });
  const root = byRef('system');
  assert.equal(root.name, 'nas1');
  const tank = byRef('pool/tank');
  assert.equal(tank.parent_id, root.id);
  assert.equal(check(tank.id, 'disk').severity, 'critical');          // 97.5% full
  assert.equal(check(byRef('pool/fast').id, 'pool_health').ok, false); // DEGRADED
  assert.ok(byRef('smb/1') && byRef('nfs/2') && byRef('app/syncthing'));
  assert.equal(check(root.id, 'cloudsync-3').ok, false);
  const keys = alerts.activeAlerts().map(a => a.key);
  assert.ok(keys.includes(`check:disk:${tank.id}:critical`));
  assert.ok(keys.includes(`check:cloudsync-3:${root.id}:critical`));
  assert.equal(health.computeStatus(store.get('nodes', tank.id)).status, 'degraded');
});

test('TrueNAS 25.04+: uses the JSON-RPC WebSocket API, which accepts a read-only key (REST would answer 403)', async () => {
  await addSource({ id: 'tn25', kind: 'truenas', name: 'NAS25', url: more.truenas25.url }, { api_key: 'RO-KEY' });
  const r = await collectors.runSource(store.get('sources', 'tn25'));
  assert.equal(r.status, 'ok', r.error);
  assert.ok(more.state.rpcCalls.includes('auth.login_with_api_key') && more.state.rpcCalls.includes('pool.query'));
  const nodes = store.all('nodes').filter(n => n.source_id === 'tn25');
  assert.ok(nodes.some(n => n.name === 'nas25' && n.fields.version === '25.10.1'));
  assert.ok(nodes.some(n => n.name === 'photos (SMB)'));
  const bad = await collectors.testSource({ id: 'tn25b', kind: 'truenas', name: 'x', url: more.truenas25.url }, { api_key: 'wrong' });
  assert.match(bad.error || bad.message || JSON.stringify(bad), /refused the API key/);
});

test('TrueNAS versions: the version text decides edition, API and how apps are read', async () => {
  const { truenasVersion: tv } = await import('../server/collectors/truenas.js');
  const cases = {
    'FreeNAS-11.3-U5': ['CORE', false, 'jails'], 'TrueNAS-12.0-U8.1': ['CORE', false, 'jails'], 'TrueNAS-13.0-U6.2': ['CORE', false, 'jails'], 'TrueNAS-13.3-RELEASE': ['CORE', false, 'jails'],
    'TrueNAS-SCALE-22.12.4.2': ['SCALE', false, 'kubernetes'], 'TrueNAS-SCALE-23.10.2': ['SCALE', false, 'kubernetes'], 'TrueNAS-SCALE-24.04.2.5': ['SCALE', false, 'kubernetes'],
    'TrueNAS-SCALE-24.10.2.4': ['SCALE', false, 'docker'], '25.04.2.4': ['SCALE', true, 'docker'], '25.10.1': ['SCALE', true, 'docker'], '26.04.0': ['SCALE', true, 'docker'],
  };
  for (const [text, [edition, rpc, apps]] of Object.entries(cases)) {
    const v = tv(text);
    assert.deepEqual([v.edition, v.rpc, v.apps], [edition, rpc, apps], text);
  }
  assert.equal(tv('26.04.0').restGone, true);
  assert.equal(tv('25.10.1').restGone, false);
});

test('TrueNAS CORE 13: jails and VMs, and no questions about apps it does not have', async () => {
  await addSource({ id: 'tncore', kind: 'truenas', name: 'Old', url: more.truenasCore.url }, { api_key: 'OLDKEY' });
  const r = await collectors.runSource(store.get('sources', 'tncore'));
  assert.equal(r.status, 'ok', r.error);
  const nodes = store.all('nodes').filter(n => n.source_id === 'tncore');
  const root = nodes.find(n => n.name === 'oldnas');
  assert.equal(root.fields.edition, 'CORE'); assert.equal(root.fields.read_with, 'REST API v2.0');
  assert.ok(nodes.some(n => n.name === 'plex' && n.fields.kind === 'plugin (plexmediaserver)'));
  assert.ok(nodes.some(n => n.name === 'win' && n.type_id === 'vm'));
  assert.ok(!more.state.restPaths.core.includes('/app') && !more.state.restPaths.core.includes('/chart/release'));
});

test('TrueNAS SCALE 23.10: apps come from Kubernetes chart releases', async () => {
  await addSource({ id: 'tncobia', kind: 'truenas', name: 'Mid', url: more.truenasCobia.url }, { api_key: 'OLDKEY' });
  const r = await collectors.runSource(store.get('sources', 'tncobia'));
  assert.equal(r.status, 'ok', r.error);
  assert.ok(store.all('nodes').some(n => n.source_id === 'tncobia' && n.name === 'nextcloud' && n.fields.version === '27.1.0'));
  assert.ok(!more.state.restPaths.cobia.includes('/app') && !more.state.restPaths.cobia.includes('/jail'));
});

test('TrueNAS: a key is never sent over plain http to another machine (TrueNAS would revoke it)', async () => {
  const r = await collectors.testSource({ id: 'tn3', kind: 'truenas', name: 'x', url: 'http://192.0.2.30' }, { api_key: 'K' });
  assert.match(r.error || r.message || JSON.stringify(r), /https:\/\/192\.0\.2\.30/);
});

test('TrueNAS: wrong key gives a clear error', async () => {
  const r = await collectors.testSource({ id: 'tn2', kind: 'truenas', name: 'x', url: more.truenas.url }, { api_key: 'nope' });
  assert.equal(r.ok, false);
  assert.match(r.error, /401/);
});

test('Tailscale: known guest gets its 100.x address, unknown phone is added, expiring key is flagged', async () => {
  await addSource({ id: 'ts', kind: 'tailscale', name: 'TS', tailnet: '-', api_base: more.tailscale.url, client_id: 'CID' }, { client_secret: 'CSECRET' });
  const web = byRef('pve1/101');
  const fresh = store.get('nodes', web.id);
  assert.equal(fresh.fields.tailscale_ip, '100.64.0.5');
  assert.ok(fresh.endpoints.some(e => e.kind === 'vpn' && e.host === '100.64.0.5'));
  assert.equal(store.filter('nodes', n => n.name === 'web').length, 1, 'no duplicate');
  assert.equal(check(web.id, 'ts_key').severity, 'warning');
  const phone = byRef('device/d2');
  assert.ok(phone);
  assert.equal(phone.confirmed, false);
  assert.equal(health.computeStatus(phone).status, 'stopped'); // offline phone is not "down"
});

test('Cloudflare: public hostname marks the app public, unknown target becomes an item, degraded tunnel is flagged', async () => {
  await addSource({ id: 'cf', kind: 'cloudflare', name: 'CF', api_base: more.cloudflare.url }, { api_token: 'CFTOKEN' });
  const web = store.get('nodes', byRef('pve1/101').id);
  assert.equal(web.access, 'public');
  assert.ok(web.endpoints.some(e => e.kind === 'public' && e.url === 'https://web.example.com'));
  assert.equal(web.fields.login_wall, 'none');
  const wiki = byRef('host/wiki.example.com');
  assert.ok(wiki, 'unmatched hostname added');
  assert.match(wiki.fields.login_wall, /Access/);
  const tunnel = byRef('tunnel/t1');
  assert.equal(check(tunnel.id, 'tunnel').severity, 'warning');
  assert.ok(store.find('links', l => l.from_id === tunnel.id && l.to_id === web.id && l.kind === 'public'));
});

test('Coolify: server matched to the Proxmox guest, apps go inside it, unhealthy app is degraded', async () => {
  const det = await collectors.detect(more.coolify.url);
  assert.equal(det.kind, 'coolify');
  await addSource({ id: 'cl', kind: 'coolify', name: 'Coolify', url: more.coolify.url, verify_tls: false }, { api_token: 'CLTOKEN' });
  const db = byRef('pve1/102');
  const blog = byRef('application/a1');
  assert.equal(blog.parent_id, db.id);
  assert.equal(blog.endpoints[0].url, 'https://blog.example.com');
  health.recompute(blog.id);
  assert.equal(live(blog.id).status, 'degraded');
});

test('Pi-hole: first scan learns devices quietly, a new device later raises an alert', async () => {
  const det = await collectors.detect(more.pihole.url);
  assert.equal(det.kind, 'pihole');
  const det2 = await collectors.detect(`${more.pihole.url}/admin/`);
  assert.equal(det2.kind, 'pihole', 'the admin page address works too');
  assert.equal(det2.url, more.pihole.url);
  const s = await addSource({ id: 'ph', kind: 'pihole', name: 'Pi-hole', url: more.pihole.url }, { password: 'PHPASS' });
  assert.equal(devices.listDevices().length, 2);
  assert.equal(devices.unknownCount(), 0, 'first scan = baseline, all known');
  more.state.devices.push({ id: 3, hwaddr: 'aa:bb:cc:00:00:03', macVendor: 'Unknown maker', lastQuery: Math.floor(Date.now() / 1000), ips: [{ ip: '192.0.2.160', name: 'stranger' }] });
  await collectors.runSource(store.get('sources', s.id), { manual: true });
  assert.equal(devices.unknownCount(), 1);
  const hist = alerts.alertHistory(20).map(a => a.title);
  assert.ok(hist.some(t => /New device on your network: stranger/.test(t)));
  const r = await collectors.testSource({ id: 'ph2', kind: 'pihole', name: 'x', url: more.pihole.url }, { password: 'wrong' });
  assert.equal(r.ok, false);
});

test('Backup age: covered guest with an old backup is flagged, fresh one is fine', () => {
  const web = byRef('pve1/101');
  state.setLive(web.id, { backup_covered: true, last_backup: new Date(Date.now() - 80 * 3600000).toISOString() });
  let c = checks.evaluate(store.get('nodes', web.id)).find(x => x.id === 'backup');
  assert.equal(c.ok, false);
  assert.match(c.detail, /3 days ago/);
  assert.ok(alerts.activeAlerts().some(a => a.key === `check:backup:${web.id}:warning`));
  state.setLive(web.id, { last_backup: new Date(Date.now() - 2 * 3600000).toISOString() });
  c = checks.evaluate(store.get('nodes', web.id)).find(x => x.id === 'backup');
  assert.equal(c.ok, true);
  assert.ok(!alerts.activeAlerts().some(a => a.key === `check:backup:${web.id}:warning`), 'alert cleared quietly');
});

test('Certificate: reads days left from a real TLS server', async () => {
  // A throw-away self-signed certificate made with node's built-in test fixtures is not available,
  // so check the reader against an in-process TLS server using a generated key pair.
  const { generateKeyPairSync, X509Certificate } = await import('node:crypto');
  if (typeof X509Certificate !== 'function') return;
  const { execFileSync } = await import('node:child_process');
  let key, cert;
  try {
    const dir = fs.mkdtempSync(path.join(tmp, 'cert-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '5', '-subj', '/CN=localhost'], { stdio: 'ignore' });
    key = fs.readFileSync(path.join(dir, 'k.pem')); cert = fs.readFileSync(path.join(dir, 'c.pem'));
  } catch { generateKeyPairSync; return; } // no openssl on this machine: skip
  const srv = tls.createServer({ key, cert }, (s) => s.end());
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const n = store.create('nodes', { id: 'tls-test', name: 'tls-test', type_id: 'app', endpoints: [{ id: 'e1', kind: 'local', url: `https://localhost:${srv.address().port}`, probe: true }] }, 'user:test');
  await checks.runCertChecks({ force: true });
  srv.close();
  const c = live(n.id).cert;
  assert.ok(c && !c.error, JSON.stringify(c));
  assert.ok(c.days >= 3 && c.days <= 5);
  assert.equal(c.self_signed, true);
  const k = checks.evaluate(store.get('nodes', n.id)).find(x => x.id === 'cert');
  assert.equal(k.ok, false);
  assert.equal(k.severity, 'warning');
});
