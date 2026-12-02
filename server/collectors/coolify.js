// Coolify collector (read-only): servers, applications, services and databases, with their
// health and web addresses. If a Coolify server is already on the map (e.g. found by Proxmox),
// its apps are placed inside it.
import { getJson, request } from '../http-client.js';

function mapStatus(s) {
  const v = String(s || '').toLowerCase();
  return {
    status: /^running|^healthy|^starting|^restarting/.test(v) ? 'running' : 'stopped',
    health: /unhealthy|degraded/.test(v) ? 'unhealthy' : undefined,
  };
}

function firstUrl(fqdn) {
  const u = String(fqdn || '').split(',').map(x => x.trim()).find(Boolean);
  if (!u) return null;
  return /^https?:\/\//.test(u) ? u : `https://${u}`;
}

export default {
  kind: 'coolify',
  name: 'Coolify',
  description: 'Servers, applications, services and databases deployed with Coolify, with their status and web addresses.',
  defaultPort: 8000,
  fields: [
    { key: 'url', label: 'Coolify address', type: 'text', placeholder: 'http://192.0.2.40:8000', required: true },
    { key: 'api_token', label: 'API token', type: 'secret', required: true },
    { key: 'verify_tls', label: 'Verify HTTPS certificate', type: 'bool', default: true },
    { key: 'every_minutes', label: 'Scan every (minutes)', type: 'number', default: 10 },
  ],
  howto: [
    'In Coolify, click Settings (left menu) → Advanced (or "Configuration") → make sure "API Access" is turned on.',
    'Click Keys & Tokens (left menu) → API Tokens. Description: atlas. Permissions: tick only "read" → Create New Token. Copy it — it is shown only once.',
    'Paste the Coolify address and the token here and click Test connection.',
  ],

  async detect(base) {
    try {
      const { res } = await request(`${base}/api/health`, { raw: true, verifyTls: false, timeout: 5000 });
      const text = (await res.text()).trim();
      if (res.status !== 200 || text !== 'OK') return false;
      const v = await request(`${base}/api/v1/version`, { raw: true, verifyTls: false, timeout: 5000 });
      await v.res.body?.cancel?.();
      return v.res.status === 401 || v.res.status === 200;
    } catch { return false; }
  },

  async collect(ctx) {
    const base = ctx.source.url.replace(/\/+$/, '');
    const opts = { headers: { Authorization: `Bearer ${ctx.secret('api_token')}` }, verifyTls: ctx.source.verify_tls !== false };
    const api = (p) => getJson(`${base}/api/v1${p}`, opts);
    const tryApi = (p) => api(p).catch(e => { ctx.log.debug(`${p}: ${e.message}`); return null; });

    const servers = await api('/servers');
    const [apps, services, dbs] = await Promise.all([tryApi('/applications'), tryApi('/services'), tryApi('/databases')]);
    const items = [];
    const serverRef = (uuid) => (uuid ? `server/${uuid}` : servers?.length === 1 ? `server/${servers[0].uuid}` : null);

    for (const s of servers || []) {
      const reachable = s.settings?.is_reachable !== false && s.is_reachable !== false;
      const ip = s.ip && s.ip !== 'host.docker.internal' ? s.ip : null;
      items.push({
        ref: `server/${s.uuid}`, type: 'vm', name: s.name,
        enrich: { names: [s.name], ips: [ip] },
        status: 'running', description: s.description || 'Server managed by Coolify',
        endpoints: ip ? [{ kind: 'local', host: ip, port: Number(s.port || 22) }] : [],
        fields: { coolify_server: s.name },
        checks: [{ id: 'coolify_reach', label: 'Coolify can reach it', ok: reachable, severity: reachable ? undefined : 'critical', detail: reachable ? 'yes' : 'no — Coolify cannot connect over SSH' }],
      });
    }

    const add = (x, kind, type) => {
      const { status, health } = mapStatus(x.status);
      const url = firstUrl(x.fqdn);
      items.push({
        ref: `${kind}/${x.uuid}`, parent_ref: serverRef(x.destination?.server?.uuid || x.server?.uuid || x.server_uuid),
        type, name: x.name, status, health,
        description: x.description || '',
        endpoints: url ? [{ kind: 'local', url }] : [],
        fields: { coolify_kind: kind, ...(x.build_pack ? { build: x.build_pack } : {}), ...(x.database_type ? { database: x.database_type } : {}), ...(x.git_repository ? { repo: x.git_repository } : {}) },
      });
    };
    for (const a of apps || []) add(a, 'application', 'app');
    for (const s of services || []) add(s, 'service', 'app');
    for (const d of dbs || []) add(d, 'database', 'app');
    return { items, summary: `${(servers || []).length} server(s), ${(apps || []).length} app(s), ${(services || []).length} service(s), ${(dbs || []).length} database(s)` };
  },
};
