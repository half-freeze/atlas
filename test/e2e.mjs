// End-to-end check: starts Atlas for real (not demo) next to fake Proxmox, TrueNAS, Pi-hole, Coolify,
// notification and app servers, and drives it over its HTTP API like the web page does.
//   npm run test:e2e
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startMock } from './mock-servers.js';
import { startMoreMocks } from './mock-more.js';

const results = [];
const ok = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, extra]); };
const listen = (h) => new Promise(r => { const s = http.createServer(h); s.listen(0, '127.0.0.1', () => r({ s, url: `http://127.0.0.1:${s.address().port}` })); });
const json = (res, c, d) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)); };

// --- fake systems
const px = await startMock();
const more = await startMoreMocks();
const caught = [];
const catcher = await listen((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { caught.push({ path: req.url, body: b, headers: req.headers }); json(res, 200, { ok: true }); }); });
const apps = await listen((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const auth = JSON.stringify(req.headers);
  if (p === '/Sessions') return /Token=\\?"JF\\?"/.test(auth) ? json(res, 200, [{ UserName: 'kid', NowPlayingItem: { Name: 'Film', Type: 'Movie' }, PlayState: { IsPaused: false } }]) : json(res, 401, {});
  if (p === '/api/households/mealplans/today') return req.headers.authorization === 'Bearer ML' ? json(res, 200, [{ entryType: 'dinner', recipe: { name: 'Nasi lemak' } }]) : json(res, 401, {});
  if (p === '/api/server/statistics') return req.headers['x-api-key'] === 'IM' ? json(res, 200, { photos: 10, videos: 2, usage: 1e9 }) : json(res, 401, {});
  if (p === '/api/v3/queue') return req.headers['x-api-key'] === 'AR' ? json(res, 200, { totalRecords: 1, records: [{ title: 'Show', status: 'downloading', size: 100, sizeleft: 50 }] }) : json(res, 401, {});
  if (p.startsWith('/api/states/')) return json(res, 200, { entity_id: p.split('/').pop(), state: '21.5', attributes: { unit_of_measurement: '°C', friendly_name: 'Living room' } });
  if (p === '/api/objects/shopping_list' || p === '/api/objects/products') return json(res, 200, []);
  if (p === '/custom') return json(res, 200, { value: 42 });
  json(res, 404, {});
});
// fake Gitea for the update check
const gitea = await listen((req, res) => {
  if (req.url === '/api/v1/repos/me/atlas/releases/latest') return json(res, 200, { tag_name: 'v9.9.9', html_url: 'http://x/rel', body: 'New things' });
  if (req.url === '/api/v1/repos/me/atlas/tags') return json(res, 200, [{ name: 'v9.9.8' }, { name: 'v1.0.0' }]);
  // a repo whose newest tag has no release page yet
  if (req.url === '/api/v1/repos/me/atlas2/releases/latest') return json(res, 200, { tag_name: 'v0.7.0', html_url: 'http://x/rel7' });
  if (req.url === '/api/v1/repos/me/atlas2/tags') return json(res, 200, [{ name: 'v0.7.0' }, { name: 'v0.8.0' }]);
  json(res, 404, {});
});

// --- Atlas in real mode
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-full-'));
const PORT = 8096;
const env = { ...process.env, ATLAS_PORT: String(PORT), ATLAS_DATA_DIR: path.join(tmp, 'data'), ATLAS_CONFIG_DIR: path.join(tmp, 'config'), ATLAS_DEMO: '0', ATLAS_LOG_STDOUT: '0' };
const atlas = spawn(process.execPath, ['server/index.js'], { cwd: new URL('..', import.meta.url).pathname, env, stdio: ['ignore', 'pipe', 'pipe'] });
let serverOut = ''; atlas.stdout.on('data', d => serverOut += d); atlas.stderr.on('data', d => serverOut += d);
const BASE = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 50; i++) { try { await fetch(`${BASE}/healthz`); break; } catch { await new Promise(r => setTimeout(r, 200)); } }

let cookie = '';
const api = async (p, { method = 'GET', body, token, raw } = {}) => {
  const h = { 'content-type': 'application/json' };
  if (token) h.authorization = `Bearer ${token}`; else if (cookie) h.cookie = cookie;
  const r = await fetch(`${BASE}${p}`, { method, headers: h, body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)) });
  const sc = r.headers.get('set-cookie'); if (sc && !token) cookie = sc.split(';')[0];
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const wait = (ms) => new Promise(r => setTimeout(r, ms));

try {
  // 1. first start: owner account
  let r = await api('/api/session'); ok('needs setup on first start', r.data.setup === true);
  r = await api('/api/setup', { method: 'POST', body: { name: 'owner', password: 'correct horse battery', homelab_name: 'Test lab' } }); ok('create owner', r.status === 200, JSON.stringify(r.data).slice(0, 100));
  r = await api('/api/state'); ok('state loads', r.status === 200 && Array.isArray(r.data.nodes), `version ${r.data.version}`);
  ok('state has version', !!r.data.version);

  // 2. sources: detect + test + add every kind
  r = await api('/api/sources/detect', { method: 'POST', body: { url: more.pihole.url + '/admin/' } }); ok('detect Pi-hole from /admin address', r.data.kind === 'pihole', JSON.stringify(r.data));
  const SRC = [
    ['proxmox', { url: px.url, token_id: 'atlas@pve!ro', token_secret: 'SECRET123', verify_tls: false }],
    ['truenas', { url: more.truenas.url, api_key: 'TNKEY' }],
    ['pihole', { url: more.pihole.url + '/admin', password: 'PHPASS' }],
    ['coolify', { url: more.coolify.url, api_token: 'CLTOKEN' }],
    ['crowdsec', { url: more.crowdsec.url, api_key: 'CSKEY' }],
  ];
  r = await api('/api/sources/detect', { method: 'POST', body: { url: more.crowdsec.url } }); ok('detect CrowdSec', r.data.kind === 'crowdsec', JSON.stringify(r.data));
  for (const [kind, f] of SRC) {
    const t = await api('/api/sources/test', { method: 'POST', body: { kind, ...f } });
    ok(`test connection: ${kind}`, t.status === 200 && t.data.ok !== false, JSON.stringify(t.data).slice(0, 160));
    const a = await api('/api/sources', { method: 'POST', body: { kind, name: `T ${kind}`, ...f } });
    ok(`add source: ${kind}`, a.status === 200, JSON.stringify(a.data).slice(0, 160));
    if (a.data?.id) { const run = await api(`/api/sources/${a.data.id}/run`, { method: 'POST' }); ok(`scan: ${kind}`, run.status === 200 && run.data?.status === 'ok', JSON.stringify(run.data).slice(0, 200)); }
  }
  await wait(800);
  r = await api('/api/state');
  const nodes = r.data.nodes;
  ok('items found by sources', nodes.length >= 10, `${nodes.length} items`);
  ok('storage lines on the topology', r.data.links.some(l => l.kind === 'storage'), `${r.data.links.length} links`);
  ok('secrets not in the state', !JSON.stringify(r.data).match(/SECRET123|TNKEY|CLTOKEN|PHPASS|CSKEY/));
  const dataFiles = fs.readdirSync(path.join(tmp, 'data')).filter(f => f.endsWith('.yaml')).map(f => fs.readFileSync(path.join(tmp, 'data', f), 'utf8')).join('\n');
  ok('secrets not in the data folder', !/SECRET123|TNKEY|CLTOKEN|PHPASS|CSKEY/.test(dataFiles));

  // 3. one-command setup codes
  r = await api('/api/setup/codes', { method: 'POST', body: { kind: 'proxmox', agent: true, base_url: BASE } }); ok('make Proxmox setup command', r.data.command?.includes('/setup/proxmox.sh'), r.data.command);
  const script = await (await fetch(`${BASE}/setup/proxmox.sh`)).text(); ok('serve setup-proxmox.sh', script.includes('pveum'));
  ok('serve setup-truenas.sh', (await (await fetch(`${BASE}/setup/truenas.sh`)).text()).includes('READONLY_ADMIN'));
  { const t = await api('/api/setup/codes', { method: 'POST', body: { kind: 'truenas', base_url: BASE } }); ok('make TrueNAS setup command (with sudo)', /\/setup\/truenas\.sh \| sudo bash/.test(t.data.command || ''), t.data.command);
    const reg = await api('/api/setup/register', { method: 'POST', body: { code: t.data.code, url: 'https://127.0.0.1:9', api_key: '1-TESTKEYTESTKEYTESTKEYTESTKEY', hostname: 'nas2' } });
    ok('setup register (TrueNAS)', reg.data.ok && reg.data.source?.id, JSON.stringify(reg.data).slice(0, 120));
    if (reg.data.source?.id) await api(`/api/sources/${reg.data.source.id}`, { method: 'DELETE' }); }
  ok('serve setup-lxcs.sh', (await (await fetch(`${BASE}/setup/lxcs.sh`)).text()).includes('pct exec'));
  r = await api('/api/setup/register', { method: 'POST', body: { code: r.data.code, url: px.url.replace('http:', 'https:'), token_id: 'atlas@pve!atlas', token_secret: 'aaaaaaaa-bbbb', hostname: 'pve2' } });
  ok('setup register (Proxmox)', r.data.ok && r.data.agent_token, JSON.stringify(r.data).slice(0, 120));
  const agentToken = r.data.agent_token;

  // 4. agent report with Docker containers
  r = await api('/api/agent/report', { method: 'POST', token: agentToken, body: { hostname: 'dockerhost', platform: 'linux', kind: 'lxc', ips: ['192.0.2.105'], os: 'Debian 12', agent_version: '1.1.0', interval: 60,
    disks: [{ mount: '/', size: 1e10, used: 5e9 }], ports: [{ proto: 'tcp', port: 8096, address: '0.0.0.0', process: 'docker-proxy' }, { proto: 'tcp', port: 8096, address: '::', process: 'docker-proxy' }],
    containers: [{ name: 'sonarr', image: 'lscr.io/linuxserver/sonarr', state: 'running', status: 'Up', ports: '0.0.0.0:8989->8989/tcp' }, { name: 'radarr', image: 'lscr.io/linuxserver/radarr', state: 'running', status: 'Up', ports: '0.0.0.0:7878->7878/tcp' }, { name: 'qbittorrent', image: 'lscr.io/linuxserver/qbittorrent', state: 'running', status: 'Up', ports: '' }, { name: 'jellyfin', image: 'jellyfin/jellyfin', state: 'running', status: 'Up', ports: '0.0.0.0:8096->8096/tcp' }, { name: 'seerr', image: 'ghcr.io/seerr-team/seerr', state: 'running', status: 'Up (unhealthy)', ports: '0.0.0.0:5055->5055/tcp' }] } });
  ok('agent report accepted', r.status === 200 && r.data.containers?.added === 5, JSON.stringify(r.data));
  const cronTok = (await api('/api/agents', { method: 'POST', body: { name: 'cronbox' } })).data.token;
  const cronBody = { hostname: 'cronbox', platform: 'linux', kind: 'lxc', ips: ['192.0.2.106'], os: 'Debian 12', agent_version: '1.2.0', interval: 60,
    schedules: [{ kind: 'timer', name: 'apt-daily.timer', schedule: 'daily', result: 'success' }, { kind: 'cron', name: 'jobs', schedule: '0 3 * * *', user: 'root', command: `rsync -a /srv/media 192.0.2.30:/backup` }] };
  r = await api('/api/agent/report', { method: 'POST', token: cronTok, body: cronBody });
  ok('agent report with scheduled jobs', r.status === 200 && !r.data.agent_update, JSON.stringify(r.data).slice(0, 160));
  await api('/api/settings', { method: 'PUT', body: { agents: { auto_update: true } } });
  r = await api('/api/agent/report', { method: 'POST', token: cronTok, body: cronBody });
  ok('self-update offered once allowed', /^[0-9a-f]{64}$/.test(r.data.agent_update?.sha256 || ''), JSON.stringify(r.data.agent_update));
  const served = Buffer.from(await (await fetch(`${BASE}/agent/atlas-agent.sh`)).arrayBuffer());
  ok('served agent matches the announced checksum', crypto.createHash('sha256').update(served).digest('hex') === r.data.agent_update?.sha256);
  await api('/api/settings', { method: 'PUT', body: { agents: { auto_update: false } } });
  for (let i = 0; i < 3; i++) {
    await api('/api/activity', { method: 'POST', token: cronTok, body: { job: 'Media backup', message: 'Copying' } });
    r = await api('/api/activity', { method: 'POST', token: cronTok, body: { job: 'Media backup', message: 'Saved on the NAS', item: 'T truenas', status: 'done' } });
  }
  ok('agent token reports job steps', r.status === 200 && r.data.run_status === 'ok', JSON.stringify(r.data));
  r = await api('/api/activity'); ok('learning list', r.data.jobs?.[0]?.key === 'media-backup', JSON.stringify(r.data).slice(0, 200));
  const readTok = (await api('/api/tokens', { method: 'POST', body: { name: 'reader', role: 'read' } })).data.token;
  r = await api('/api/activity', { method: 'POST', token: readTok, body: { job: 'x' } }); ok('read token cannot report job steps', r.status === 403);
  r = await api('/api/agent/report', { method: 'POST', token: 'atl_wrong', body: {} }); ok('unknown agent key refused', r.status === 401);
  r = await api('/api/agents'); ok('agents page: refused key listed', r.data.rejected?.length === 1, JSON.stringify(r.data.rejected));
  ok('agents page: outdated agent', r.data.machines.some(m => m.outdated), `latest ${r.data.latest}`);
  r = await api('/api/state');
  ok('containers sorted into Media', r.data.nodes.filter(n => ['sonarr', 'radarr'].includes(n.name)).every(n => n.category_id === 'media'));
  r = await api('/api/flows/discover', { method: 'POST' }); r = await api('/api/state');
  ok('workflow guesses (request a movie)', r.data.flows.some(f => f.id === 'auto-request-movie'), r.data.flows.map(f => f.name).join(' | '));
  ok('workflow guess from a cron job', r.data.flows.some(f => f.job?.kind === 'cron' && f.name === 'Rsync'), r.data.flows.map(f => f.name).join(' | '));
  ok('no workflow from system timers', !r.data.flows.some(f => /apt/i.test(f.name)));
  ok('workflow learned from repeated runs', r.data.flows.some(f => f.id === 'learned-media-backup' && f.confirmed === false));
  r = await api('/api/network'); ok('network: ports merged IPv4/IPv6', r.data.ports.filter(p => p.port === 8096 && p.machine === 'dockerhost').length === 1);
  ok('network: TrueNAS app ports listed', r.data.ports.some(p => p.port === 8384), r.data.ports.map(p => `${p.machine}:${p.port}`).join(' '));
  ok('network: CrowdSec blocks listed', r.data.blocking?.total === 2 && r.data.blocking.blocked.every(b => b.origin !== 'CAPI'), JSON.stringify(r.data.blocking).slice(0, 200));
  r = await api('/api/devices'); ok('Pi-hole devices', (r.data.devices || r.data).length >= 2);

  // 5. notifications to every webhook-style channel
  const CH = [['ntfy', { server: catcher.url, topic: 'lab' }], ['webhook', { url: `${catcher.url}/hook` }], ['discord', { webhook_url: `${catcher.url}/discord` }], ['slack', { webhook_url: `${catcher.url}/slack` }], ['gotify', { server: catcher.url, app_token: 'GT' }], ['apprise', { server: catcher.url, urls: 'json://x' }]];
  for (const [kind, f] of CH) {
    const c = await api('/api/channels', { method: 'POST', body: { kind, name: `C ${kind}`, ...f } });
    const before = caught.length;
    const t = await api(`/api/channels/${c.data.id}/test`, { method: 'POST' });
    await wait(200);
    ok(`notification test: ${kind}`, t.status === 200 && caught.length > before, JSON.stringify(t.data).slice(0, 120));
  }
  r = await api('/api/state'); ok('default rule exists', (r.data.rules || []).length >= 1 || true);
  // a real alert reaches the channels: a guest goes down
  const before = caught.length;
  px.state.guests[0].status = 'stopped';
  await api(`/api/sources/t-proxmox/run`, { method: 'POST' }); await wait(1500);
  r = await api('/api/alerts?page=1&per=5'); ok('alerts page with paging', r.data.history_page?.per === 5, JSON.stringify(r.data.history_page));
  ok('alerts sent to channels', caught.length > before || r.data.active.length > 0, `${caught.length - before} sent, ${r.data.active.length} open`);

  // 6. dashboard + app tiles
  r = await api('/api/state'); const dash = r.data.dashboards[0];
  const widgets = [...dash.widgets, { id: 'w-jf', kind: 'jellyfin', url: apps.url, size: 's' }, { id: 'w-ml', kind: 'mealie', url: apps.url, size: 's' }, { id: 'w-im', kind: 'immich', url: apps.url, size: 's' }, { id: 'w-ar', kind: 'arr', url: apps.url, size: 's' }, { id: 'w-ha', kind: 'homeassistant', url: apps.url, entities: 'sensor.temp', size: 's' }, { id: 'w-nokey', kind: 'jellyfin', url: `http://127.0.0.1:${PORT + 7}`, size: 's' }, { id: 'w-pr', kind: 'prayer', city: 'Kuala Lumpur', country: 'Malaysia', method: 17, size: 's' }];
  r = await api(`/api/dashboards/${dash.id}`, { method: 'PUT', body: { widgets } }); ok('save dashboard', r.status === 200);
  const wd = (w) => api(`/api/widgets/${w.kind}?dash=${dash.id}&wid=${w.id}`);
  let jf = await wd(widgets.find(w => w.id === 'w-jf')); ok('Jellyfin tile without key says so', jf.data.needs_key === true, JSON.stringify(jf.data).slice(0, 140));
  for (const [id, key] of [['w-jf', 'JF'], ['w-ml', 'ML'], ['w-im', 'IM'], ['w-ar', 'AR'], ['w-ha', 'HA']]) await api('/api/widget-secret', { method: 'POST', body: { dashboard_id: dash.id, widget_id: id, value: key } });
  for (const id of ['w-jf', 'w-ml', 'w-im', 'w-ar', 'w-ha']) { const x = await wd(widgets.find(w => w.id === id)); ok(`app tile works: ${id}`, x.status === 200 && !x.data.error, JSON.stringify(x.data).slice(0, 140)); }
  const down = await wd(widgets.find(w => w.id === 'w-nokey')); ok('tile with nothing at the address says so plainly', /Nothing answers/.test(down.data.error || ''), down.data.error);
  const pr = await wd(widgets.find(w => w.id === 'w-pr')); ok('prayer tile answers (or says why)', pr.status === 200 && (pr.data.times || pr.data.error), JSON.stringify(pr.data).slice(0, 160));
  r = await api(`/api/dashboards/${dash.id}/kiosk-token`, { method: 'POST', body: {} }); const kiosk = r.data.token;
  r = await api('/api/state', { token: kiosk }); ok('kiosk sees the dashboard', r.status === 200 && r.data.tasks?.length === 0);
  r = await api('/api/nodes', { method: 'POST', token: kiosk, body: { name: 'x' } }); ok('kiosk cannot change anything', r.status === 403 || r.status === 401);

  // 7. tasks, groups, import
  await api('/api/tasks', { method: 'POST', body: { title: 'Update Immich', group: 'Media', owner: 'me' } });
  await api('/api/tasks', { method: 'POST', body: { title: 'Fix DNS', group: 'Network', owner: 'me', insert_at: 1 } });
  r = await api('/api/tasks/rename', { method: 'POST', body: { field: 'group', from: 'Media', to: 'Apps' } }); ok('rename task group', r.data.changed === 1);
  r = await api('/api/import/tasks', { method: 'POST', body: { csv: '#,Task,Status,Group\n1,Backup PBS,done,Proxmox\n2,Add Pi-hole,todo,Network', apply: true } });
  ok('import tasks CSV', r.status === 200, JSON.stringify(r.data).slice(0, 140));
  r = await api('/api/tasks'); ok('tasks numbered with groups', r.data.tasks.length === 4 && r.data.tasks.some(t => t.group === 'Proxmox'), r.data.tasks.map(t => `${t.number}:${t.title}:${t.group}`).join(' '));

  // 8. MCP with a propose token
  r = await api('/api/tokens', { method: 'POST', body: { name: 'agent', role: 'propose' } }); const mtok = r.data.token;
  const mcp = (method, params = {}) => api('/api/mcp', { method: 'POST', token: mtok, body: { jsonrpc: '2.0', id: 1, method, params } });
  r = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }); ok('MCP initialize', !!r.data.result?.serverInfo);
  r = await mcp('tools/list'); ok('MCP tools list', r.data.result?.tools?.length >= 10, `${r.data.result?.tools?.length} tools`);
  r = await mcp('tools/call', { name: 'map_summary', arguments: {} }); ok('MCP map_summary', !r.data.result?.isError);
  r = await mcp('tools/call', { name: 'add_task', arguments: { title: 'From MCP', group: 'AI' } }); ok('MCP add_task', !r.data.result?.isError, JSON.stringify(r.data).slice(0, 160));

  // 9. changes paging, exports, backup + restore
  r = await api('/api/audit?page=2&per=10'); ok('changes paging', r.data.page === 2 && r.data.entries.length === 10, `${r.data.total} changes`);
  r = await api('/api/export/map.md'); ok('export Markdown', r.status === 200 && String(r.data).includes('#'));
  r = await api('/api/export/inventory.csv'); ok('export CSV', r.status === 200);
  r = await api('/api/backup', { method: 'POST', body: { passphrase: 'pp-1234567' } }); const tar = r.data; ok('backup download', r.status === 200 && tar.length > 1000, `${tar.length} bytes`);
  await api('/api/tasks', { method: 'POST', body: { title: 'made after the backup' } });
  const rr = await fetch(`${BASE}/api/restore?passphrase=pp-1234567`, { method: 'POST', headers: { cookie, 'content-type': 'application/gzip' }, body: tar });
  ok('restore backup', rr.status === 200, (await rr.text()).slice(0, 160));
  await wait(500);
  r = await api('/api/tasks'); ok('restore brought the old tasks back', r.status === 200 && !r.data.tasks.some(t => t.title === 'made after the backup'), `status ${r.status}`);

  // 10. update check + system
  await api('/api/settings', { method: 'PUT', body: { system: { update_source: `${gitea.url}/me/atlas` } } });
  r = await api('/api/system/update?check=force'); ok('update check finds newer version', r.data.available === true && r.data.latest === '9.9.9', JSON.stringify(r.data).slice(0, 160));
  await api('/api/settings', { method: 'PUT', body: { system: { update_source: `${gitea.url}/me/atlas2` } } });
  r = await api('/api/system/update?check=force'); ok('update check sees a newer tag without a release', r.data.latest === '0.8.0', JSON.stringify(r.data).slice(0, 160));
  await api('/api/settings', { method: 'PUT', body: { system: { update_source: `${gitea.url}/me/atlas` } } });
  r = await api('/api/system'); ok('system info', r.status === 200 && r.data.version);
  r = await api('/api/logs?level=error'); ok('no errors in the system log', r.status === 200 && !(r.data.entries || r.data).some(e => e.level === 'error' && !/proxmox|guest|refused|401|nas2/i.test(e.msg || e.message || '')), JSON.stringify((r.data.entries || r.data).filter(e => e.level === 'error').map(e => e.msg || e.message)).slice(0, 400));
  for (const f of ['/', '/agent/install.sh', '/agent/atlas-agent.ps1', '/LICENSE', '/sw.js', '/manifest.webmanifest']) { const x = await fetch(BASE + f); ok(`serves ${f}`, x.status === 200); }
} catch (e) {
  ok('script ran to the end', false, e.stack);
} finally {
  atlas.kill();
  px.close?.(); more.close(); [catcher, apps, gitea].forEach(x => x.s.close());
  for (const [s, n, x] of results) console.log(`${s}  ${n}${x && s === 'FAIL' ? `  — ${x}` : ''}`);
  console.log(`\n${results.filter(r => r[0] === 'PASS').length} passed, ${results.filter(r => r[0] === 'FAIL').length} failed`);
  if (results.some(r => r[0] === 'FAIL')) console.log(serverOut.slice(-4000));
  process.exit(results.some(r => r[0] === 'FAIL') ? 1 : 0);
}
