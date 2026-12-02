// Tests for v0.3: MCP endpoint, workflow runs, workflow discovery, app widgets. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-v03-'));
process.env.ATLAS_DATA_DIR = path.join(tmp, 'data');
process.env.ATLAS_CONFIG_DIR = path.join(tmp, 'config');
process.env.ATLAS_LOG_STDOUT = '0';

let store, mcp, flows, alerts, state, widgets, secrets, appMock;
const reader = { actor: 'token:agent', perms: ['read'] };
const proposer = { actor: 'token:agent', perms: ['read', 'propose'] };
const call = (user, name, args = {}) => mcp.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, user).result;

before(async () => {
  secrets = await import('../server/secrets.js'); secrets.initSecrets();
  store = await import('../server/store.js'); store.loadStore();
  alerts = await import('../server/alerts.js'); alerts.initAlerts();
  state = await import('../server/state.js');
  mcp = await import('../server/mcp.js');
  flows = await import('../server/flows.js');
  widgets = await import('../server/widgets.js');
  const A = 'user:test';
  store.create('nodes', { id: 'pve', name: 'pve', type_id: 'host', endpoints: [{ id: 'e', kind: 'local', host: '192.0.2.10', port: 8006 }] }, A);
  store.create('nodes', { id: 'web', name: 'web', type_id: 'lxc', vmid: 'CT 101', parent_id: 'pve', description: 'Blog web server', endpoints: [{ id: 'e', kind: 'local', host: '192.0.2.11', port: 80 }] }, A);
  store.create('nodes', { id: 'db', name: 'db', type_id: 'lxc', vmid: 'CT 102', parent_id: 'pve' }, A);
  store.create('nodes', { id: 'local-lvm', name: 'local-lvm', type_id: 'storage', parent_id: 'pve' }, A);
  store.create('nodes', { id: 'backup-job', name: 'Backup job backup-1', type_id: 'job', parent_id: 'pve', source_id: 'px', source_ref: 'backup/backup-1', fields: { storage: 'local-lvm', schedule: '02:00', guests: '101,102' } }, A);
  state.setLive('web', { status: 'down', reason: 'Not answering', backup_covered: true });
  state.setLive('db', { status: 'up', backup_covered: true });
  store.create('nodes', { id: 'gitea', name: 'gitea', type_id: 'lxc', parent_id: 'pve' }, A);
  store.create('nodes', { id: 'coolify', name: 'coolify', type_id: 'vm', parent_id: 'pve' }, A);
  store.create('nodes', { id: 'blog', name: 'blog', type_id: 'app', parent_id: 'coolify', fields: { coolify_kind: 'application', repo: 'gitea.home/me/blog' } }, A);
  store.create('nodes', { id: 'watchtower', name: 'watchtower', type_id: 'docker', parent_id: 'db', fields: { image: 'containrrr/watchtower' } }, A);
  store.create('nodes', { id: 'app1', name: 'app1', type_id: 'docker', parent_id: 'db' }, A);
  store.create('flows', { id: 'nightly', name: 'Nightly', steps: [{ node_id: 'db', title: 'Start' }, { node_id: 'local-lvm', title: 'Saved' }] }, A);

  // fake app APIs for widgets
  appMock = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const j = (d, c = 200) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)); };
    if (u.pathname === '/Sessions') return /Token="JF"/.test(req.headers.authorization || '') ? j([{ UserName: 'kid', DeviceName: 'TV', NowPlayingItem: { Name: 'Movie A', Type: 'Movie' } }, { UserName: 'x', DeviceName: 'Phone' }]) : j({}, 401);
    if (u.pathname === '/api/server/statistics') return req.headers['x-api-key'] === 'IM' ? j({ photos: 1200, videos: 30, usage: 5e10 }) : j({}, 401);
    if (u.pathname.startsWith('/api/states/')) return req.headers.authorization === 'Bearer HA' ? j({ entity_id: u.pathname.split('/').pop(), state: '21.5', attributes: { friendly_name: 'Living room', unit_of_measurement: '°C' } }) : j({}, 401);
    if (u.pathname === '/api/households/mealplans/today') return j([{ entryType: 'dinner', recipe: { name: 'Fried rice' } }, { entryType: 'lunch', title: 'Soup' }]);
    if (u.pathname === '/api/objects/shopping_list') return req.headers['grocy-api-key'] === 'GR' ? j([{ product_id: 1, amount: 2, note: '' }, { product_id: null, amount: 1, note: 'Bread' }]) : j({}, 401);
    if (u.pathname === '/api/objects/products') return j([{ id: 1, name: 'Milk' }]);
    if (u.pathname === '/api/v3/queue') return req.headers['x-api-key'] === 'AR' ? j({ totalRecords: 1, records: [{ title: 'Show S01E02', sizeleft: 5e8, size: 1e9, status: 'downloading', timeleft: '00:10:00' }] }) : j({}, 401);
    j({}, 404);
  });
  await new Promise(r => appMock.listen(0, '127.0.0.1', r));
});
after(() => { appMock.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('MCP: initialize, list tools by permission, unknown method', () => {
  const init = mcp.handleMcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 't' } } }, reader).result;
  assert.equal(init.protocolVersion, '2025-06-18');
  assert.equal(init.serverInfo.name, 'homelab-atlas');
  assert.equal(mcp.handleMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, reader), null);
  const names = (u) => mcp.handleMcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, u).result.tools.map(t => t.name);
  assert.ok(names(reader).includes('search_items'));
  assert.ok(!names(reader).includes('propose_item'));
  assert.ok(names(proposer).includes('propose_item'));
  assert.equal(mcp.handleMcp({ jsonrpc: '2.0', id: 3, method: 'nope' }, reader).error.code, -32601);
});

test('MCP: summary, search, get_item', () => {
  const s = call(reader, 'map_summary').structuredContent;
  assert.ok(s.needs_attention.some(n => n.id === 'web'));
  const r = call(reader, 'search_items', { query: 'blog web' }).structuredContent;
  assert.equal(r.items[0].id, 'web');
  const g = call(reader, 'get_item', { id: 'pve' }).structuredContent;
  assert.ok(g.contains.includes('web'));
  assert.equal(call(reader, 'get_item', { id: 'zzz' }).isError, true);
});

test('MCP: read token cannot propose; propose token adds an AI guess', () => {
  assert.equal(call(reader, 'propose_item', { name: 'valheim' }).isError, true);
  const r = call(proposer, 'propose_item', { name: 'valheim', type: 'game-server', inside: 'pve', host: '192.0.2.60', port: 2456 }).structuredContent;
  assert.equal(r.added_as_guess.confirmed, false);
  const n = store.get('nodes', 'valheim');
  assert.equal(n.created_by, 'token:agent');
  assert.equal(n.parent_id, 'pve');
  assert.equal(call(proposer, 'propose_item', { name: 'valheim' }).isError, true, 'no duplicates');
});

test('Workflow runs: steps, done at the end, failure raises an alert', () => {
  const f = store.get('flows', 'nightly');
  flows.recordFlowEvent(f, { step: 0, status: 'running' }, 'token:script');
  const done = flows.recordFlowEvent(f, { step: 1, status: 'done', message: 'ok' }, 'token:script');
  assert.equal(done.run_status, 'ok');
  flows.recordFlowEvent(f, { step: 0, status: 'running' }, 'token:script');
  const bad = flows.recordFlowEvent(f, { step: 1, status: 'failed', message: 'disk full' }, 'token:script');
  assert.equal(bad.run_status, 'failed');
  assert.ok(alerts.activeAlerts().some(a => a.key === 'flow:nightly' && /failed/.test(a.title)));
  const runs = flows.flowRuns('nightly');
  assert.equal(runs.length, 2);
  assert.equal(runs[0].status, 'failed');
  flows.recordFlowEvent(f, { step: 0, status: 'running' }, 'token:script');
  flows.recordFlowEvent(f, { step: 1, status: 'done' }, 'token:script');
  assert.ok(!alerts.activeAlerts().some(a => a.key === 'flow:nightly'), 'cleared after a good run');
});

test('Workflow discovery: backup job, Coolify deploy and Watchtower become AI-guess workflows', () => {
  const made = flows.discoverFlows();
  const backup = store.get('flows', 'auto-backup-job');
  assert.ok(backup, made.map(f => f.id).join(','));
  assert.equal(backup.confirmed, false);
  assert.deepEqual(backup.steps.map(s => s.node_id), ['backup-job', 'web', 'db', 'local-lvm']);
  const deploy = store.get('flows', 'auto-deploy-blog');
  assert.deepEqual(deploy.steps.map(s => s.node_id), ['gitea', 'coolify', 'blog']);
  assert.ok(store.get('flows', 'auto-updates-watchtower'));
  assert.equal(flows.discoverFlows().length, 0, 'not suggested twice');
  // rejected → never suggested again
  store.create('ignored', { id: 'discovery--auto-deploy-blog', source_id: 'discovery', source_ref: 'auto-deploy-blog' }, 'user:test');
  store.remove('flows', 'auto-deploy-blog', 'user:test');
  assert.equal(flows.discoverFlows().length, 0);
});

test('App widgets: Jellyfin, Immich, Home Assistant, Mealie, Grocy, Sonarr', async () => {
  const base = `http://127.0.0.1:${appMock.address().port}`;
  let n = 0;
  const w = (kind, extra, secret) => {
    const id = `w-${kind}-${++n}`;
    const d = store.get('dashboards', 'main');
    store.update('dashboards', 'main', { widgets: [...(d.widgets || []), { id, kind, url: base, ...extra }] }, 'user:test');
    if (secret) secrets.setSecret(`widget:main:${id}`, secret);
    return widgets.widgetData(kind, { dash: 'main', wid: id });
  };
  const jf = await w('jellyfin', {}, 'JF');
  assert.equal(jf.playing.length, 1);
  assert.equal(jf.playing[0].title, 'Movie A');
  const im = await w('immich', {}, 'IM');
  assert.equal(im.photos, 1200);
  const ha = await w('homeassistant', { entities: 'sensor.living_temp' }, 'HA');
  assert.equal(ha.entities[0].value, '21.5 °C');
  const me = await w('mealie', {}, 'ME');
  assert.ok(me.meals.some(m => m.name === 'Fried rice'));
  const gr = await w('grocy', {}, 'GR');
  assert.deepEqual(gr.items.map(i => i.name).sort(), ['Bread', 'Milk']);
  const ar = await w('arr', {}, 'AR');
  assert.equal(ar.items[0].title, 'Show S01E02');
  const bad = await w('jellyfin', {}, 'WRONG');
  assert.match(bad.error, /wants a key/);
  assert.equal(bad.needs_key, true, 'a refused key is not "down"');
  assert.equal(bad.unreachable, undefined);
});
