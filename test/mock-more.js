// Fake TrueNAS, Tailscale, Cloudflare, Coolify and Pi-hole APIs for tests. Each runs on its own port.
import http from 'node:http';
import { WebSocketServer } from 'ws';

const json = (res, code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
const listen = (handler) => new Promise(r => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => r({ server: s, url: `http://127.0.0.1:${s.address().port}` })); });
const days = (n) => new Date(Date.now() + n * 86400000).toISOString();

export async function startMoreMocks() {
  const state = { devices: [
    { id: 1, hwaddr: 'aa:bb:cc:00:00:01', macVendor: 'Example Phones', firstSeen: 1700000000, lastQuery: Math.floor(Date.now() / 1000), numQueries: 50, ips: [{ ip: '192.0.2.150', name: 'kids-tablet.lan' }] },
    { id: 2, hwaddr: 'aa:bb:cc:00:00:02', macVendor: 'Example TV', firstSeen: 1700000000, lastQuery: Math.floor(Date.now() / 1000), numQueries: 9, ips: [{ ip: '192.0.2.151', name: '' }] },
  ] };

  const truenas = await listen((req, res) => {
    const p = new URL(req.url, 'http://x').pathname.replace('/api/v2.0', '');
    if (req.headers.authorization !== 'Bearer TNKEY') return json(res, 401, { message: 'Not authenticated' });
    if (p === '/system/info') return json(res, 200, { hostname: 'nas1', version: '24.10.0', physmem: 34359738368, uptime_seconds: 5000, model: 'Test box' });
    if (p === '/pool') return json(res, 200, [
      { name: 'tank', status: 'ONLINE', healthy: true, size: 8e12, allocated: 7.8e12 },
      { name: 'fast', status: 'DEGRADED', healthy: false, size: 1e12, allocated: 1e11 },
    ]);
    if (p === '/sharing/smb') return json(res, 200, [{ id: 1, name: 'media', path: '/mnt/tank/media', enabled: true }]);
    if (p === '/sharing/nfs') return json(res, 200, [{ id: 2, path: '/mnt/tank/backups', enabled: true }]);
    if (p === '/app') return json(res, 200, [{ name: 'syncthing', state: 'RUNNING', version: '1.0', active_workloads: { used_ports: [{ host_ports: [{ host_port: 8384 }] }] } }]);
    if (p === '/cloudsync') return json(res, 200, [{ id: 3, description: 'Offsite', enabled: true, job: { state: 'FAILED', error: 'Auth failed', time_finished: { $date: Date.now() - 3600000 } } }]);
    if (p === '/replication' || p === '/pool/snapshottask' || p === '/chart/release') return json(res, 200, []);
    return json(res, 404, { message: 'nope' });
  });

  // Older TrueNAS on the REST API: CORE 13 (jails, no apps) and SCALE 23.10 (Kubernetes chart releases).
  state.restPaths = { core: [], cobia: [] };
  const oldTrueNAS = (kind) => listen((req, res) => {
    const p = new URL(req.url, 'http://x').pathname.replace('/api/v2.0', '');
    state.restPaths[kind].push(p);
    if (req.headers.authorization !== 'Bearer OLDKEY') return json(res, 401, {});
    if (p === '/system/info') return json(res, 200, kind === 'core'
      ? { hostname: 'oldnas', version: 'TrueNAS-13.0-U6.2', physmem: 17179869184, uptime_seconds: 100, model: 'Old box' }
      : { hostname: 'cobia', version: 'TrueNAS-SCALE-23.10.2', physmem: 17179869184, uptime_seconds: 100, model: 'Mid box' });
    if (p === '/pool') return json(res, 200, [{ name: 'tank', status: 'ONLINE', healthy: true, size: 4e12, allocated: 1e12 }]);
    if (p === '/jail' && kind === 'core') return json(res, 200, [{ id: 'plex', host_hostname: 'plex', state: 'up', release: '13.1-RELEASE', plugin_name: 'plexmediaserver' }, { id: 'old', state: 'down', release: '12.4-RELEASE' }]);
    if (p === '/chart/release' && kind === 'cobia') return json(res, 200, [{ name: 'nextcloud', status: 'ACTIVE', human_version: '27.1.0' }]);
    if (p === '/vm') return json(res, 200, kind === 'core' ? [{ name: 'win', status: { state: 'STOPPED' }, vcpus: 2, memory: 4096 }] : []);
    if (['/sharing/smb', '/sharing/nfs', '/cloudsync', '/replication', '/pool/snapshottask'].includes(p)) return json(res, 200, []);
    return json(res, 404, { message: 'no such endpoint on this version' });
  });
  const truenasCore = await oldTrueNAS('core');
  const truenasCobia = await oldTrueNAS('cobia');

  // TrueNAS 25.10: the JSON-RPC WebSocket API works with a read-only key; its old REST API answers 403.
  const RPC = {
    'system.info': { hostname: 'nas25', version: '25.10.1', physmem: 68719476736, uptime_seconds: 900, model: 'New box' },
    'pool.query': [{ name: 'tank', status: 'ONLINE', healthy: true, size: 8e12, allocated: 2e12 }],
    'sharing.smb.query': [{ id: 1, name: 'photos', path: '/mnt/tank/photos', enabled: true }],
    'sharing.nfs.query': [], 'app.query': [], 'cloudsync.query': [], 'replication.query': [], 'pool.snapshottask.query': [],
  };
  const truenas25 = await listen((req, res) => json(res, 403, {}));
  state.rpcCalls = [];
  new WebSocketServer({ server: truenas25.server, path: '/api/current' }).on('connection', (ws) => {
    let authed = false;
    ws.on('message', (raw) => {
      const m = JSON.parse(raw); state.rpcCalls.push(m.method);
      const reply = (o) => ws.send(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...o }));
      if (m.method === 'auth.login_with_api_key') { authed = m.params[0] === 'RO-KEY'; return reply({ result: authed }); }
      if (!authed) return reply({ error: { code: -32001, message: 'Not authenticated', data: { errname: 'EACCES' } } });
      if (m.method in RPC) return reply({ result: RPC[m.method] });
      return reply({ error: { code: -32601, message: 'Method not found' } });
    });
  });

  const tailscale = await listen((req, res) => {
    if (req.url.startsWith('/oauth/token')) {
      let b = ''; req.on('data', c => { b += c; });
      return req.on('end', () => { const f = new URLSearchParams(b); return f.get('client_id') === 'CID' && f.get('client_secret') === 'CSECRET' ? json(res, 200, { access_token: 'TSKEY', token_type: 'Bearer', expires_in: 3600 }) : json(res, 401, { message: 'invalid client' }); });
    }
    if (req.headers.authorization !== 'Bearer TSKEY') return json(res, 401, { message: 'API token invalid' });
    return json(res, 200, { devices: [
      { id: 'd1', name: 'web.tailnet-example.ts.net', hostname: 'web', addresses: ['100.64.0.5'], os: 'linux', connectedToControl: true, expires: days(5), keyExpiryDisabled: false },
      { id: 'd2', name: 'my-phone.tailnet-example.ts.net', hostname: 'my-phone', addresses: ['100.64.0.9'], os: 'iOS', connectedToControl: false, lastSeen: days(-1), keyExpiryDisabled: true },
    ] });
  });

  const cloudflare = await listen((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (req.headers.authorization !== 'Bearer CFTOKEN') return json(res, 403, { success: false, errors: [{ message: 'Invalid token' }] });
    if (p === '/accounts') return json(res, 200, { result: [{ id: 'acc1', name: 'Home' }] });
    if (p === '/accounts/acc1/cfd_tunnel') return json(res, 200, { result: [{ id: 't1', name: 'home-tunnel', status: 'degraded', connections: [{}] }] });
    if (p === '/accounts/acc1/access/apps') return json(res, 200, { result: [{ name: 'Wiki login', domain: 'wiki.example.com' }] });
    if (p === '/zones') return json(res, 200, { result: [{ id: 'z1', name: 'example.com' }] });
    if (p === '/zones/z1/dns_records') return json(res, 200, { result: [
      { type: 'CNAME', name: 'web.example.com', content: 't1.cfargotunnel.com', proxied: true },
      { type: 'A', name: 'games.example.com', content: '203.0.113.7', proxied: false },
      { type: 'A', name: 'photos.example.com', content: '203.0.113.7', proxied: true },
      { type: 'A', name: 'shop.example.com', content: '198.51.100.20', proxied: true },
      { type: 'A', name: 'nas.example.com', content: '100.64.0.30', proxied: false },
      { type: 'MX', name: 'example.com', content: 'mail.example.net' },
    ] });
    if (p === '/accounts/acc1/cfd_tunnel/t1/configurations') return json(res, 200, { result: { config: { ingress: [
      { hostname: 'web.example.com', service: 'http://192.0.2.101:80' },
      { hostname: 'wiki.example.com', service: 'http://192.0.2.77:3000' },
      { service: 'http_status:404' },
    ] } } });
    return json(res, 404, { success: false });
  });

  const coolify = await listen((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/api/health') { res.writeHead(200); return res.end('OK'); }
    if (req.headers.authorization !== 'Bearer CLTOKEN') return json(res, 401, { message: 'Unauthenticated.' });
    if (p === '/api/v1/servers') return json(res, 200, [{ uuid: 's1', name: 'db', ip: '192.0.2.102', settings: { is_reachable: true } }]);
    if (p === '/api/v1/applications') return json(res, 200, [{ uuid: 'a1', name: 'blog', fqdn: 'https://blog.example.com', status: 'running:unhealthy', build_pack: 'nixpacks' }]);
    if (p === '/api/v1/services') return json(res, 200, [{ uuid: 'v1', name: 'umami', status: 'exited' }]);
    if (p === '/api/v1/databases') return json(res, 200, []);
    return json(res, 404, {});
  });

  const pihole = await listen((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/auth' && req.method === 'GET') return json(res, 401, { session: { valid: false } });
    if (u.pathname === '/api/auth' && req.method === 'DELETE') { res.writeHead(204); return res.end(); }
    if (u.pathname === '/api/auth' && req.method === 'POST') {
      let b = ''; req.on('data', c => { b += c; });
      return req.on('end', () => (JSON.parse(b).password === 'PHPASS' ? json(res, 200, { session: { valid: true, sid: 'SID1' } }) : json(res, 401, { session: { valid: false }, error: { message: 'password incorrect' } })));
    }
    if (req.headers['x-ftl-sid'] !== 'SID1') return json(res, 401, { error: { message: 'Unauthorized' } });
    if (u.pathname === '/api/info/version') return json(res, 200, { version: { core: { local: { version: 'v6.1' } } } });
    if (u.pathname === '/api/network/devices') return json(res, 200, { devices: state.devices });
    return json(res, 404, {});
  });

  state.decisions = [
    { id: 11, origin: 'crowdsec', scenario: 'crowdsecurity/ssh-bf', scope: 'Ip', type: 'ban', value: '198.51.100.66', duration: '3h50m', until: days(0.16) },
    { id: 12, origin: 'crowdsec', scenario: 'crowdsecurity/http-probing', scope: 'Ip', type: 'ban', value: '198.51.100.67', duration: '2h', until: days(0.08) },
    { id: 13, origin: 'CAPI', scenario: 'crowdsecurity/http-bad-user-agent', scope: 'Ip', type: 'ban', value: '198.51.100.99', duration: '100h' },
  ];
  const crowdsec = await listen((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/health') return json(res, 200, { status: 'up' });
    if (u.pathname !== '/v1/decisions') return json(res, 404, { message: 'not found' });
    if (req.headers['x-api-key'] !== 'CSKEY') return json(res, 403, { message: 'access forbidden' });
    const origins = (u.searchParams.get('origins') || '').split(',').filter(Boolean);
    const list = state.decisions.filter(d => !origins.length || origins.includes(d.origin));
    return json(res, 200, list.length ? list : null);
  });

  return { state, truenas, truenas25, truenasCore, truenasCobia, tailscale, cloudflare, coolify, pihole, crowdsec, close: () => [truenas, truenas25, truenasCore, truenasCobia, tailscale, cloudflare, coolify, pihole, crowdsec].forEach(m => m.server.close()) };
}
