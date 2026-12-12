// End-to-end tests against fake Proxmox / Portainer APIs. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from './mock-servers.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-test-'));
process.env.ATLAS_DATA_DIR = path.join(tmp, 'data');
process.env.ATLAS_CONFIG_DIR = path.join(tmp, 'config');
process.env.ATLAS_LOG_STDOUT = '0';

let mock, store, collectors, secrets, health, state, auth, ai, backup, redact;

before(async () => {
  mock = await startMock();
  secrets = await import('../server/secrets.js');
  secrets.initSecrets();
  store = await import('../server/store.js');
  store.loadStore();
  collectors = await import('../server/collectors/index.js');
  health = await import('../server/health.js');
  state = await import('../server/state.js');
  auth = await import('../server/auth.js');
  auth.initAuth();
  ai = await import('../server/ai/index.js');
  backup = await import('../server/backup.js');
  ({ redact } = await import('../server/log.js'));
});
after(() => { mock.server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('a new install starts with default categories, types and a dashboard', () => {
  assert.ok(store.get('categories', 'media'));
  assert.ok(store.get('types', 'lxc'));
  assert.ok(store.get('dashboards', 'main'));
  const t = store.get('types', 'lxc');
  for (const f of ['created_at', 'created_by', 'updated_at', 'updated_by']) assert.ok(t[f], `has ${f}`);
});

test('Proxmox: wrong key gives a clear error with a hint', async () => {
  const src = { id: 'px', kind: 'proxmox', name: 'PX', url: mock.url, token_id: 'atlas@pve!ro' };
  const r = await collectors.testSource(src, { token_secret: 'WRONG' });
  assert.equal(r.ok, false);
  assert.match(r.error, /401/);
  assert.match(r.hint, /refused|key/i);
});

test('Proxmox: finds host, guests, storage and backup job, as AI guesses', async () => {
  const s = store.create('sources', { id: 'px', kind: 'proxmox', name: 'PX', url: mock.url, token_id: 'atlas@pve!ro', verify_tls: false }, 'user:test');
  secrets.setSecret('source:px:token_secret', 'SECRET123');
  const st = await collectors.runSource(s, { manual: true });
  assert.equal(st.status, 'ok', st.error);
  const web = store.find('nodes', n => n.source_ref === 'pve1/101');
  assert.ok(web);
  assert.equal(web.vmid, 'CT 101');
  assert.equal(web.category_id, 'media');           // from tag cat-media
  assert.equal(web.access, 'public');               // from tag public
  assert.equal(web.description, 'Web server');      // from Proxmox Notes
  assert.equal(web.endpoints[0].host, '192.0.2.101');
  assert.equal(web.confirmed, false);               // new things are AI guesses
  assert.equal(web.created_by, 'system:collector:proxmox');
  const host = store.find('nodes', n => n.source_ref === 'node/pve1');
  assert.equal(web.parent_id, host.id);
  assert.equal(host.fields.cpu, 'Test CPU');
  assert.ok(store.find('nodes', n => n.type_id === 'storage'));
  assert.ok(store.find('nodes', n => n.type_id === 'job'));
  const win = store.find('nodes', n => n.source_ref === 'pve1/200');
  assert.equal(win.expected_state, 'stopped');
  const lvm = store.find('nodes', n => n.source_ref === 'storage/pve1/local-lvm');
  assert.ok(store.find('links', l => l.from_id === web.id && l.to_id === lvm.id && l.kind === 'storage'), 'disk on local-lvm drawn as a storage line');
  assert.ok(store.find('links', l => l.from_id === host.id && l.to_id === web.id && l.kind === 'gpu'), 'GPU passthrough drawn');
  // a storage folder bind-mounted into the CT ("/mnt/pve/photos,mp=/mnt/photos") is a line too
  const photos = store.find('nodes', n => n.source_ref === 'storage/pve1/photos');
  assert.ok(store.find('links', l => l.from_id === web.id && l.to_id === photos.id && l.label === 'mount'), 'bind-mounted NFS storage drawn');
  assert.equal(web.fields.mounts, 'photos at /mnt/photos');
  assert.equal(photos.fields.server, '192.0.2.50'); assert.equal(photos.fields.export, '/mnt/tank/photos');
});

test('Proxmox: last backup is read from the backup task log (read-only users do not see backup files)', async () => {
  const end = Math.floor(Date.now() / 1000) - 3600;
  mock.state.tasks = [{ upid: 'UPID:pve1:1:2:3:vzdump::root@pam:', type: 'vzdump', id: '', status: 'OK', starttime: end - 600, endtime: end }];
  mock.state.taskLog = ['INFO: starting new backup job', 'INFO: Starting Backup of VM 101 (lxc)', 'INFO: Finished Backup of VM 101 (00:01:02)', 'INFO: Backup job finished successfully'];
  await collectors.runSource(store.get('sources', 'px'), { manual: true });
  const web = store.find('nodes', n => n.source_ref === 'pve1/101');
  assert.equal(state.getLive(web.id).last_backup, new Date(end * 1000).toISOString());
  mock.state.tasks = []; mock.state.taskLog = [];
});

test('a field edited by hand is locked; scans do not change it back', async () => {
  const web = store.find('nodes', n => n.source_ref === 'pve1/101');
  store.update('nodes', web.id, { description: 'My own words', locked_fields: ['description'] }, 'user:test');
  mock.state.guests[0].name = 'web-renamed';
  await collectors.runSource(store.get('sources', 'px'), { manual: true });
  const after = store.get('nodes', web.id);
  assert.equal(after.description, 'My own words');
  assert.equal(after.name, 'web-renamed');           // name was not locked, so it follows Proxmox
  assert.equal(after.updated_by, 'system:collector:proxmox');
});

test('a guest that disappears is marked missing, not deleted', async () => {
  mock.state.guests = mock.state.guests.filter(g => g.vmid !== 102);
  await collectors.runSource(store.get('sources', 'px'), { manual: true });
  const db = store.find('nodes', n => n.source_ref === 'pve1/102');
  assert.ok(db, 'still there');
  assert.ok(db.missing_since);
});

test('Portainer: containers go inside the chosen parent; unhealthy shows amber', async () => {
  const parent = store.find('nodes', n => n.source_ref === 'pve1/101');
  const s = store.create('sources', { id: 'pt', kind: 'portainer', name: 'PT', url: mock.url, verify_tls: false, parent_node_id: parent.id }, 'user:test');
  secrets.setSecret('source:pt:api_key', 'PKEY');
  const st = await collectors.runSource(s, { manual: true });
  assert.equal(st.status, 'ok', st.error);
  const sonarr = store.find('nodes', n => n.name === 'sonarr');
  assert.equal(sonarr.parent_id, parent.id);
  assert.equal(sonarr.endpoints[0].port, 8989);
  const broken = store.find('nodes', n => n.name === 'broken');
  state.setLive(parent.id, { status: 'up' }, { quiet: true });
  assert.equal(health.computeStatus(broken).status, 'degraded');
});

test('status: down parent makes children "unreachable"', () => {
  const parent = store.find('nodes', n => n.source_ref === 'pve1/101');
  state.setLive(parent.id, { status: 'down' }, { quiet: true });
  const sonarr = store.find('nodes', n => n.name === 'sonarr');
  assert.equal(health.computeStatus(sonarr).status, 'unreachable');
});

test('probes: TCP and HTTP checks', async () => {
  const port = Number(new URL(mock.url).port);
  assert.equal((await health.probe({ host: '127.0.0.1', port })).ok, true);
  assert.equal((await health.probe({ url: `${mock.url}/ok` })).ok, true);
  assert.equal((await health.probe({ host: '127.0.0.1', port: 1 })).ok, false);
});

test('secrets never appear in data files or logs', () => {
  const all = fs.readdirSync(process.env.ATLAS_DATA_DIR, { recursive: true }).filter(f => f.endsWith('.yaml')).map(f => fs.readFileSync(path.join(process.env.ATLAS_DATA_DIR, f), 'utf8')).join('\n');
  assert.ok(!all.includes('SECRET123'));
  assert.ok(!all.includes('PKEY'));
  assert.equal(redact({ msg: 'token SECRET123 here', password: 'x' }).msg, 'token •••• here');
  assert.equal(redact({ password: 'hunter22' }).password, '••••');
});

test('audit log records who changed what', async () => {
  const { queryAudit } = await import('../server/audit.js');
  const e = queryAudit({ actor: 'user:test' });
  assert.ok(e.some(x => x.action === 'update' && x.changes?.some(c => c.field === 'description' && c.new === 'My own words')));
});

test('users: owner setup, login, wrong password, tokens', () => {
  assert.equal(auth.needsSetup(), true);
  auth.createUser({ name: 'owner', password: 'correct horse', role: 'owner' });
  assert.equal(auth.needsSetup(), false);
  assert.ok(auth.login('owner', 'correct horse', '1.1.1.1'));
  assert.equal(auth.login('owner', 'wrong', '1.1.1.2'), null);
  const t = auth.createToken({ name: 'kiosk', role: 'kiosk', dashboard_id: 'main' });
  assert.match(t.token, /^atl_/);
  const who = auth.identify({ headers: { authorization: `Bearer ${t.token}` } });
  assert.equal(who.role, 'kiosk');
  assert.ok(!JSON.stringify(auth.listTokens()).includes(t.token));
});

test('Ask Atlas proposals are applied with the AI as actor and the user as confirmer', () => {
  const r = ai.applyProposal({ op: 'add_node', name: 'Minecraft', type_id: 'game-server', category_id: 'Gaming', host: '192.0.2.150', port: 25565 }, 'ai:ollama:test-model', 'user:owner');
  assert.equal(r.created_by, 'ai:ollama:test-model');
  assert.equal(r.confirmed_by, 'user:owner');
  assert.ok(store.get('categories', 'gaming'), 'new category created');
});

test('exports and backup round-trip', async () => {
  const md = backup.exportMarkdown();
  assert.match(md, /Machines and services/);
  assert.ok(!md.includes('SECRET123'));
  const buf = await backup.makeBackup('pass phrase');
  assert.ok(buf.length > 100);
  const r = await backup.restoreBackup(buf, 'pass phrase', 'user:test');
  assert.equal(r.ok, true);
  assert.ok(store.get('categories', 'gaming'));
});
