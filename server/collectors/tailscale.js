// Tailscale collector (read-only): every device in your tailnet, its 100.x address, whether it is
// connected, and when its key expires. A device that is already on the map (same name or IP) gets
// its Tailscale details added instead of a second copy.
import { getJson, request } from '../http-client.js';

const API = 'https://api.tailscale.com/api/v2';
const DAY = 86400000;

export default {
  kind: 'tailscale',
  name: 'Tailscale',
  description: 'Devices in your tailnet: 100.x addresses, connected or not, key expiry, updates available.',
  defaultPort: 0,
  noUrl: true,
  fields: [
    { key: 'tailnet', label: 'Tailnet', type: 'text', placeholder: '-', default: '-', help: 'Leave "-" for the tailnet your key belongs to.' },
    { key: 'client_id', label: 'OAuth client ID', type: 'text', help: 'Recommended: an OAuth client with only "Devices: Core - Read" is truly read-only.' },
    { key: 'client_secret', label: 'OAuth client secret', type: 'secret', help: 'Starts with tskey-client-' },
    { key: 'api_key', label: '…or an API access token', type: 'secret', help: 'Starts with tskey-api-. Simpler, but it can do everything you can in the admin console, and it expires after at most 90 days.' },
    { key: 'key_warn_days', label: 'Warn when a device key expires within (days)', type: 'number', default: 14 },
    { key: 'every_minutes', label: 'Scan every (minutes)', type: 'number', default: 10 },
  ],
  howto: [
    'Open login.tailscale.com/admin in a browser and log in.',
    'Click Settings (top menu) → OAuth clients (left menu) → Generate OAuth client….',
    'Description: atlas. Under Scopes, find Devices → Core and tick Read only (nothing else) → Generate client.',
    'Copy the Client ID and the Client secret (the secret is shown only once) and paste them here. Leave Tailnet as "-" and click Test connection.',
    'An OAuth client never expires and can only read your device list - Atlas never changes anything in Tailscale.',
  ],

  async detect() { return false; },

  async collect(ctx) {
    const base = ctx.source.api_base || API;
    const tailnet = encodeURIComponent(ctx.source.tailnet || '-');
    let token = ctx.secret('api_key');
    if (ctx.source.client_id && ctx.secret('client_secret')) {
      // OAuth client → short-lived access token (read-only if the client only has devices:core:read)
      const t = await request(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: ctx.source.client_id, client_secret: ctx.secret('client_secret') }).toString() });
      token = t.data?.access_token;
      if (!token) throw new Error('Tailscale did not return an access token for this OAuth client - HTTP 401');
    }
    if (!token) throw new Error('Fill in the OAuth client ID and secret (or an API access token)');
    const r = await getJson(`${base}/tailnet/${tailnet}/devices?fields=all`, { headers: { Authorization: `Bearer ${token}` } });
    const devices = r.devices || [];
    const warn = Number(ctx.source.key_warn_days || 14);
    const items = [];
    for (const d of devices) {
      const ip4 = (d.addresses || []).find(a => /^\d+\.\d+\.\d+\.\d+$/.test(a)) || '';
      const fqdn = d.name || '';
      const short = fqdn.split('.')[0] || d.hostname;
      const online = d.connectedToControl ?? (d.lastSeen ? Date.now() - Date.parse(d.lastSeen) < 5 * 60000 : false);
      const checks = [];
      if (d.expires && !d.keyExpiryDisabled && !String(d.expires).startsWith('0001')) {
        const days = Math.floor((Date.parse(d.expires) - Date.now()) / DAY);
        const bad = days <= warn;
        checks.push({ id: 'ts_key', label: 'Tailscale key', ok: !bad, severity: !bad ? undefined : days <= 2 ? 'critical' : 'warning',
          detail: days < 0 ? `expired ${-days} days ago - reconnect it in Tailscale` : `expires in ${days} days`,
          help: 'Open the Tailscale admin console → Machines → this device → ⋯ → Disable key expiry (for servers), or log in again on the device.' });
      }
      if (d.updateAvailable) checks.push({ id: 'ts_update', label: 'Tailscale version', ok: true, detail: 'update available' });
      items.push({
        ref: `device/${d.id || d.nodeId}`,
        enrich: { names: [short, d.hostname], ips: [ip4] },
        type: 'device', name: short || d.hostname,
        status: online ? 'running' : 'idle',
        tags: (d.tags || []).map(t => t.replace(/^tag:/, '')),
        description: d.os ? `${d.os} device in Tailscale` : '',
        endpoints: ip4 ? [{ kind: 'vpn', host: ip4 }] : [],
        fields: { tailscale_ip: ip4, tailscale_name: fqdn, tailscale_os: d.os || '', tailscale_last_seen: online ? 'connected' : (d.lastSeen || '') },
        checks,
      });
    }
    const on = items.filter(i => i.status === 'running').length;
    return { items, summary: `${devices.length} device(s), ${on} connected` };
  },
};
