// Cloudflare collector (read-only): Cloudflare Tunnels, their health, and every public hostname
// they publish - matched to the app on your map it points at, which is then marked "public".
// Also notes whether Cloudflare Access puts a login page in front of each hostname, and reads DNS
// records that point straight at your home (a port forward on the router instead of a tunnel).
import { getJson } from '../http-client.js';

const API = 'https://api.cloudflare.com/client/v4';
// Records pointing at a private address only work inside your network; they are not public doors.
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|fd|fe80|::1$)/i;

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
  name: 'Cloudflare',
  description: 'Tunnels and their health, every public hostname and the app it reaches, DNS names that point at your home, and which ones have a Cloudflare Access login.',
  defaultPort: 0,
  noUrl: true,
  fields: [
    { key: 'api_token', label: 'API token', type: 'secret', required: true },
    { key: 'account_id', label: 'Account ID (optional)', type: 'text', help: 'Leave empty to use every account the token can read.' },
    { key: 'dns', label: 'Also read DNS records (names pointing at your home without a tunnel)', type: 'bool', default: true },
    { key: 'home_ip', label: 'Your home\'s public IP (optional)', type: 'text', placeholder: '203.0.113.7', help: 'Only DNS names pointing at this address are shown as doors into your homelab. Leave empty to show every A/AAAA record (reject the ones that are not yours).' },
    { key: 'every_minutes', label: 'Scan every (minutes)', type: 'number', default: 15 },
  ],
  howto: [
    'Log in at dash.cloudflare.com, click the person icon (top-right) → My Profile → API Tokens (left) → Create Token → Create Custom Token (Get started).',
    'Name: atlas-readonly. Permissions - add these rows, all set to Read: Account → Cloudflare Tunnel; Account → Access: Apps and Policies; Zone → Zone; Zone → DNS.',
    'Account Resources: Include → your account. Zone Resources: Include → All zones (or the zones you use) → Continue to summary → Create Token. Copy it - it is shown only once.',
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
        if (st === 'down') checks.push({ id: 'tunnel', label: 'Tunnel', ok: false, severity: 'critical', detail: 'down - no connector is running', help: 'Check the cloudflared container or service on the machine that runs it.' });
        else if (st === 'degraded') checks.push({ id: 'tunnel', label: 'Tunnel', ok: false, severity: 'warning', detail: 'degraded - fewer connections than usual' });
        else if (st === 'healthy') checks.push({ id: 'tunnel', label: 'Tunnel', ok: true, detail: `healthy · ${(t.connections || []).length} connection(s)` });
        items.push({
          ref, type: 'cloud', name: t.name, enrich: { names: [t.name] },
          status: st === 'inactive' ? 'idle' : 'running',
          description: 'Cloudflare Tunnel - lets the internet reach chosen apps without opening ports on the router.',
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
    // DNS records: a name that points straight at an address (A / AAAA) is a door into wherever that
    // address is - usually your router's port forward. Tunnel names (CNAME to cfargotunnel.com) are above.
    let dnsN = 0;
    if (ctx.source.dns !== false) {
      const tunnelHosts = new Set(items.filter(i => i.ref.startsWith('host/')).map(i => i.name.toLowerCase()));
      const home = String(ctx.source.home_ip || '').trim();
      const zones = await tryApi('/zones?per_page=50') || [];
      const allApps = home || zones.length ? await Promise.all((accounts || []).map(a => tryApi(`/accounts/${a.id}/access/apps`))).then(x => x.flat().filter(Boolean)) : [];
      for (const z of zones) {
        const recs = await tryApi(`/zones/${z.id}/dns_records?per_page=500`) || [];
        for (const r of recs) {
          if (!['A', 'AAAA'].includes(r.type) || !r.name || tunnelHosts.has(String(r.name).toLowerCase())) continue;
          if (home ? r.content !== home : PRIVATE.test(r.content)) continue;
          dnsN++;
          const app = accessFor(r.name, allApps);
          // A wildcard record (*.example.com) is a rule for many names, not a web address: show it, never probe it.
          const wild = String(r.name).startsWith('*.');
          const url = `https://${wild ? r.name.slice(2) : r.name}`;
          items.push({
            ref: `dns/${r.name}`, type: 'app', name: r.name, access: 'public', status: 'running',
            description: `Public name in Cloudflare DNS → ${r.content}${r.proxied ? ' (through Cloudflare\'s proxy)' : ''}. If it points at your home, the router forwards it to the app.`,
            endpoints: [{ kind: 'public', url, probe: !wild }],
            fields: { public_url: wild ? `any name under ${r.name.slice(2)}` : url, dns_target: r.content, proxied: r.proxied ? 'yes' : 'no', zone: z.name, login_wall: app ? `Cloudflare Access (${app.name || 'app'})` : 'none' },
            checks: r.proxied ? [{ id: 'dns-proxy', label: 'Home address hidden', ok: true, detail: 'proxied by Cloudflare' }]
              : [{ id: 'dns-proxy', label: 'Home address hidden', ok: false, severity: home ? 'warning' : 'info', detail: `no - anyone can look up ${r.content}`, help: 'In Cloudflare → DNS, click the record and turn on "Proxy status" (orange cloud), unless the app needs a direct connection (games, VPN).' }],
          });
        }
      }
    }
    return { items, summary: `${tunnelsN} tunnel(s), ${hostsN} public hostname(s)${ctx.source.dns !== false ? `, ${dnsN} DNS name(s) pointing at ${ctx.source.home_ip ? 'your home' : 'an address'}` : ''}` };
  },
};
