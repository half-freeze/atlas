// Cloudflare collector (read-only): Cloudflare Tunnels, their health, and every public hostname
// they publish — matched to the app on your map it points at, which is then marked "public".
// Also notes whether Cloudflare Access puts a login page in front of each hostname.
import { getJson } from '../http-client.js';

const API = 'https://api.cloudflare.com/client/v4';

function parseService(svc) {
  try {
    const u = new URL(svc);
    return { host: u.hostname, port: Number(u.port || (u.protocol === 'https:' ? 443 : 80)) };
  } catch { return null; }
}

function accessFor(hostname, apps) {
  return (apps || []).find(a => {
    const d = String(a.domain || '').toLowerCase().split('/')[0];
    if (!d) return false;
    if (d.startsWith('*.')) return hostname.endsWith(d.slice(1));
    return d === hostname.toLowerCase();
  });
}

export default {
  kind: 'cloudflare',
  name: 'Cloudflare Tunnel',
  description: 'Tunnels and their health, every public hostname and the app it reaches, and which ones have a Cloudflare Access login.',
  defaultPort: 0,
  noUrl: true,
  fields: [
    { key: 'api_token', label: 'API token', type: 'secret', required: true },
    { key: 'account_id', label: 'Account ID (optional)', type: 'text', help: 'Leave empty to use every account the token can read.' },
    { key: 'every_minutes', label: 'Scan every (minutes)', type: 'number', default: 15 },
  ],
  howto: [
    'Log in at dash.cloudflare.com, click the person icon (top-right) → My Profile → API Tokens (left) → Create Token → Create Custom Token (Get started).',
    'Name: atlas-readonly. Permissions — add these rows, all set to Read: Account → Cloudflare Tunnel; Account → Access: Apps and Policies; Zone → Zone; Zone → DNS.',
    'Account Resources: Include → your account. Zone Resources: Include → All zones (or the zones you use) → Continue to summary → Create Token. Copy it — it is shown only once.',
    'Paste the token here and click Test connection.',
    'Only tunnels managed from the Cloudflare dashboard show their hostnames. A tunnel run from a local config file shows up, but its hostnames must be added by hand.',
  ],

  async detect() { return false; },

  async collect(ctx) {
    const opts = { headers: { Authorization: `Bearer ${ctx.secret('api_token')}` } };
    const api = (p) => getJson(`${ctx.source.api_base || API}${p}`, opts).then(r => r.result);
    const tryApi = (p) => api(p).catch(e => { ctx.log.debug(`${p}: ${e.message}`); return null; });

    const accounts = ctx.source.account_id ? [{ id: ctx.source.account_id, name: ctx.source.account_id }] : await api('/accounts');
    const items = [];
    let tunnelsN = 0, hostsN = 0;
    for (const acc of accounts || []) {
      const tunnels = await api(`/accounts/${acc.id}/cfd_tunnel?is_deleted=false`);
      const apps = await tryApi(`/accounts/${acc.id}/access/apps`);
      for (const t of tunnels || []) {
        tunnelsN++;
        const ref = `tunnel/${t.id}`;
        const st = String(t.status || '').toLowerCase();
        const checks = [];
        if (st === 'down') checks.push({ id: 'tunnel', label: 'Tunnel', ok: false, severity: 'critical', detail: 'down — no connector is running', help: 'Check the cloudflared container or service on the machine that runs it.' });
        else if (st === 'degraded') checks.push({ id: 'tunnel', label: 'Tunnel', ok: false, severity: 'warning', detail: 'degraded — fewer connections than usual' });
        else if (st === 'healthy') checks.push({ id: 'tunnel', label: 'Tunnel', ok: true, detail: `healthy · ${(t.connections || []).length} connection(s)` });
        items.push({
          ref, type: 'cloud', name: t.name, enrich: { names: [t.name] },
          status: st === 'inactive' ? 'idle' : 'running',
          description: 'Cloudflare Tunnel — lets the internet reach chosen apps without opening ports on the router.',
          fields: { tunnel_status: st, account: acc.name || acc.id },
          checks,
        });
        const cfg = await tryApi(`/accounts/${acc.id}/cfd_tunnel/${t.id}/configurations`);
        for (const rule of cfg?.config?.ingress || []) {
          if (!rule.hostname || !rule.service || /^http_status:/.test(rule.service)) continue;
          hostsN++;
          const target = parseService(rule.service);
          const app = accessFor(rule.hostname, apps);
          const url = `https://${rule.hostname}${rule.path ? `/${String(rule.path).replace(/^\^?\/?/, '').replace(/\$$/, '')}` : ''}`;
          items.push({
            ref: `host/${rule.hostname}${rule.path || ''}`,
            enrich: target ? { host_port: target, names: [target.host] } : null,
            type: 'app', name: rule.hostname, access: 'public',
            status: 'running',
            description: `Public address through the "${t.name}" tunnel → ${rule.service}`,
            endpoints: [{ kind: 'public', url }],
            fields: { public_url: url, login_wall: app ? `Cloudflare Access (${app.name || 'app'})` : 'none' },
            links: [{ from_ref: ref, to_ref: `host/${rule.hostname}${rule.path || ''}`, kind: 'public' }],
          });
        }
      }
    }
    return { items, summary: `${tunnelsN} tunnel(s), ${hostsN} public hostname(s)` };
  },
};
