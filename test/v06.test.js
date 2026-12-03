// Tests for v0.6: one-command setup codes (Proxmox / agent) and Docker containers from the agent. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-v06-'));
process.env.ATLAS_DATA_DIR = path.join(tmp, 'data');
process.env.ATLAS_CONFIG_DIR = path.join(tmp, 'config');
process.env.ATLAS_LOG_STDOUT = '0';

let store, setup, agent, auth, secrets, state;
const A = 'user:test';

before(async () => {
  secrets = await import('../server/secrets.js'); secrets.initSecrets();
  store = await import('../server/store.js'); store.loadStore();
  auth = await import('../server/auth.js'); auth.initAuth();
  setup = await import('../server/setup.js');
  agent = await import('../server/agent.js');
  state = await import('../server/state.js');
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const pveBody = (code, extra = {}) => ({ code, url: 'https://127.0.0.1:9', token_id: 'atlas@pve!atlas', token_secret: '11111111-2222-3333-4444-555555555555', hostname: 'pve', ...extra });

test('setup code: shown once, works once, makes the Proxmox source and keeps the secret out of the data', async () => {
  const c = setup.createSetupCode({ kind: 'proxmox', agent: true }, A, 'http://192.0.2.20:8080/');
  assert.match(c.code, /^pve_/);
  assert.equal(c.command, `curl -fsSL http://192.0.2.20:8080/setup/proxmox.sh | bash -s -- http://192.0.2.20:8080 ${c.code}`);
  assert.equal(setup.getSetupCode(c.id).status, 'waiting');
  assert.ok(!JSON.stringify(setup.listSetupCodes()).includes(c.code), 'the code itself is never stored');
  const r = await setup.registerWithCode(pveBody(c.code), '192.0.2.10');
  assert.equal(r.ok, true);
  assert.match(r.agent_token, /^atl_/, 'agent token because the box was ticked');
  const src = store.get('sources', r.source.id);
  assert.equal(src.kind, 'proxmox');
  assert.equal(src.token_id, 'atlas@pve!atlas');
  assert.equal(src.token_secret, undefined);
  assert.equal(secrets.getSecret(`source:${src.id}:token_secret`), '11111111-2222-3333-4444-555555555555');
  assert.equal(setup.getSetupCode(c.id).status, 'done');
  assert.ok(auth.listTokens().some(t => t.role === 'agent' && t.name === 'pve'));
  await assert.rejects(setup.registerWithCode(pveBody(c.code), '192.0.2.10'), /already used/);
});

test('setup code: running it again for the same Proxmox only replaces the key', async () => {
  const before = store.all('sources').length;
  const c = setup.createSetupCode({ kind: 'proxmox' }, A, 'http://x');
  const r = await setup.registerWithCode(pveBody(c.code, { token_secret: 'aaaaaaaa-bbbb' }), '192.0.2.10');
  assert.equal(store.all('sources').length, before);
  assert.equal(r.agent_token, undefined, 'no agent unless ticked');
  assert.equal(secrets.getSecret(`source:${r.source.id}:token_secret`), 'aaaaaaaa-bbbb');
});

test('setup code: wrong, expired and bad input are refused; too many wrong codes block the address', async () => {
  await assert.rejects(setup.registerWithCode({ code: 'pve_nope' }, '198.51.100.7'), /not known/);
  const c = setup.createSetupCode({ kind: 'proxmox' }, A, 'http://x');
  await assert.rejects(setup.registerWithCode(pveBody(c.code, { url: 'not a url' }), '198.51.100.8'), /address/);
  await assert.rejects(setup.registerWithCode(pveBody(c.code, { token_id: 'bad' }), '198.51.100.8'), /token ID/);
  const codes = JSON.parse(fs.readFileSync(path.join(tmp, 'config', 'setup-codes.json'), 'utf8'));
  codes.find(x => x.id === c.id).expires = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(path.join(tmp, 'config', 'setup-codes.json'), JSON.stringify(codes));
  setup._reload();
  await assert.rejects(setup.registerWithCode(pveBody(c.code), '198.51.100.8'), /expired/);
  for (let i = 0; i < 10; i++) await assert.rejects(setup.registerWithCode({ code: `x${i}` }, '198.51.100.9'));
  await assert.rejects(setup.registerWithCode({ code: 'x' }, '198.51.100.9'), /Too many/);
  assert.throws(() => setup.createSetupCode({ kind: 'portainer' }, A, 'http://x'), /Setup works for/);
});

test('agent setup code gives an agent token', async () => {
  const c = setup.createSetupCode({ kind: 'agent' }, A, 'http://192.0.2.20:8080');
  assert.match(c.command, /\/setup\/agent\.sh \| bash -s -- http:\/\/192\.0\.2\.20:8080 agt_/);
  const r = await setup.registerWithCode({ code: c.code, hostname: 'docker-vm' }, '192.0.2.50');
  assert.match(r.agent_token, /^atl_/);
  assert.equal(r.source, undefined);
});

test('docker ports text is read right', () => {
  assert.deepEqual(agent.parseDockerPorts('0.0.0.0:8096->8096/tcp, :::8096->8096/tcp, 127.0.0.1:5432->5432/tcp, 53/udp').map(p => `${p.ip}|${p.host_port}|${p.container_port}`),
    ['0.0.0.0|8096|8096', '127.0.0.1|5432|5432']);
});

test('agent containers become items under the machine; gone ones are marked missing; duplicates are not copied', () => {
  const tok = auth.createToken({ name: 'docker-vm', role: 'agent' });
  const user = { id: tok.id, name: tok.name };
  const base = { hostname: 'docker-vm', platform: 'linux', kind: 'vm', ips: ['192.0.2.50'], os: 'Debian 12', agent_version: '1.1.0' };
  const r1 = agent.ingestReport(user, { ...base, containers: [
    { name: 'jellyfin', image: 'jellyfin/jellyfin', state: 'running', status: 'Up 2 hours', ports: '0.0.0.0:8096->8096/tcp, :::8096->8096/tcp' },
    { name: 'db', image: 'postgres:16', state: 'running', status: 'Up 2 hours (unhealthy)', ports: '127.0.0.1:5432->5432/tcp' },
    { name: 'old', image: 'busybox', state: 'exited', status: 'Exited (0) 3 days ago', ports: '' },
  ] });
  assert.equal(r1.containers.added, 3);
  const host = store.get('nodes', r1.item);
  const kids = store.filter('nodes', n => n.parent_id === host.id);
  const jf = kids.find(n => n.name === 'jellyfin');
  assert.equal(jf.type_id, 'docker');
  assert.equal(jf.endpoints[0].host, '192.0.2.50');
  assert.equal(jf.endpoints[0].port, 8096);
  assert.equal(jf.confirmed, false, 'new items are AI guesses');
  const db = kids.find(n => n.name === 'db');
  assert.equal(db.endpoints.length, 0, 'bound to 127.0.0.1 only: no address to open');
  assert.ok(state.getLive(db.id).checks_src.some(c => c.id === 'container-health' && !c.ok));
  assert.equal(kids.find(n => n.name === 'old').expected_state, 'stopped');
  // next report: "old" was removed
  const r2 = agent.ingestReport(user, { ...base, containers: [
    { name: 'jellyfin', image: 'jellyfin/jellyfin', state: 'running', status: 'Up', ports: '0.0.0.0:8096->8096/tcp' },
    { name: 'db', image: 'postgres:16', state: 'running', status: 'Up', ports: '' },
  ] });
  assert.equal(r2.containers.missing, 1);
  assert.ok(store.get('nodes', kids.find(n => n.name === 'old').id).missing_since);
  assert.equal(store.filter('nodes', n => n.parent_id === host.id).length, 3, 'nothing duplicated');
  // A container another source already shows on this machine is not copied
  store.create('nodes', { id: 'portainer-grafana', name: 'grafana', type_id: 'docker', source_id: 'portainer', source_ref: 'x/grafana', endpoints: [{ id: 'e1', kind: 'local', host: '192.0.2.50', port: 3000 }] }, A);
  const r3 = agent.ingestReport(user, { ...base, containers: [{ name: 'grafana', image: 'grafana/grafana', state: 'running', status: 'Up', ports: '0.0.0.0:3000->3000/tcp' }] });
  assert.equal(r3.containers.shown_by_other_source, 1);
  assert.ok(!store.find('nodes', n => n.parent_id === host.id && n.name === 'grafana'));
  // Turned off in settings: nothing new is made
  store.saveSettings({ agents: { containers: false } }, A);
  const r4 = agent.ingestReport(user, { ...base, containers: [{ name: 'new-one', image: 'x', state: 'running', status: 'Up', ports: '' }] });
  assert.equal(r4.containers, undefined);
  store.saveSettings({ agents: { containers: true } }, A);
});

test('Proxmox notes in HTML become readable text', async () => {
  const { cleanNotes } = await import('../server/collectors/proxmox.js');
  assert.equal(cleanNotes("<div align='center'><a href='https://community-scripts.org'><img src='x'/></a><h2 style='x'>Jellyfin LXC</h2><p><a href='https://ko-fi.com/x'>coffee</a></p></div>"), 'Jellyfin LXC — installed with a Proxmox VE Helper-Script');
  assert.equal(cleanNotes('<p>My <b>notes</b> &amp; more</p>'), 'My notes & more');
  assert.equal(cleanNotes('plain **markdown**'), 'plain **markdown**');
});

test('well-known apps are sorted into the default categories', async () => {
  const { knownCategory } = await import('../server/known-apps.js');
  const c = (name, extra = {}) => knownCategory({ name, ...extra });
  assert.equal(c('sonarr'), 'media');
  assert.equal(c('ts-seerr'), 'media');
  assert.equal(c('homeArrstack'), 'media');
  assert.equal(c('labAIstack'), 'ai-agents');
  assert.equal(c('pihole'), 'edge-network');
  assert.equal(c('x', { fields: { image: 'lscr.io/linuxserver/radarr:latest' } }), 'media');
  assert.equal(c('immich_folder', { type: 'storage' }), 'storage-photos');
  assert.equal(c('ct-200', { description: 'Pihole LXC — installed with a Proxmox VE Helper-Script' }), 'edge-network');
  assert.equal(c('my-thing'), null);
});

test('well-known app chains become workflow guesses (request a movie / show, local AI chat)', async () => {
  const flows = await import('../server/flows.js');
  const mk = (id, image) => store.create('nodes', { id, name: id, type_id: 'docker', parent_id: 'docker-vm', fields: { image } }, A);
  mk('seerr', 'ghcr.io/seerr-team/seerr:latest'); mk('radarr', 'lscr.io/linuxserver/radarr'); mk('sonarr', 'lscr.io/linuxserver/sonarr');
  mk('prowlarr', 'lscr.io/linuxserver/prowlarr'); mk('qbittorrent', 'lscr.io/linuxserver/qbittorrent'); mk('jellyfin', 'jellyfin/jellyfin');
  mk('open-webui', 'ghcr.io/open-webui/open-webui'); mk('ollama', 'ollama/ollama');
  flows.discoverFlows();
  const movie = store.get('flows', 'auto-request-movie');
  assert.deepEqual(movie.steps.map(s => store.get('nodes', s.node_id).name), ['seerr', 'radarr', 'prowlarr', 'qbittorrent', 'radarr', 'jellyfin']);
  assert.equal(movie.confirmed, false);
  assert.ok(store.get('flows', 'auto-request-tv-show'));
  assert.deepEqual(store.get('flows', 'auto-ai-chat').steps.map(s => s.node_id), ['open-webui', 'ollama', 'open-webui']);
});

test('one setup code can set up many containers, until the script says it is finished', async () => {
  const c = setup.createSetupCode({ kind: 'agent', bulk: true }, A, 'http://192.0.2.20:8080');
  assert.match(c.command, /\/setup\/lxcs\.sh \| bash -s -- http:\/\/192\.0\.2\.20:8080 agt_/);
  const a = await setup.registerWithCode({ code: c.code, hostname: 'ct-one' }, '192.0.2.61');
  const b = await setup.registerWithCode({ code: c.code, hostname: 'ct-two' }, '192.0.2.62');
  assert.notEqual(a.agent_token, b.agent_token, 'each container gets its own key');
  assert.equal(setup.getSetupCode(c.id).status, 'working');
  setup.finishCode({ code: c.code, skipped: ['105 alpine: no systemd or curl'] });
  const st = setup.getSetupCode(c.id);
  assert.equal(st.status, 'done');
  assert.deepEqual(st.result.machines, ['ct-one', 'ct-two']);
  await assert.rejects(setup.registerWithCode({ code: c.code, hostname: 'ct-three' }, '192.0.2.63'), /already used/);
});
