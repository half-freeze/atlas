// Pi-hole collector (read-only, Pi-hole v6): every device that has used Pi-hole for DNS, with its
// IP, name, MAC maker and when it was last seen. Devices are listed on the Devices page (not all put
// on the map), and Atlas tells you when a device it has never seen before shows up.
import { request } from '../http-client.js';

export default {
  kind: 'pihole',
  name: 'Pi-hole',
  description: 'Devices on your network that use Pi-hole for DNS (IP, name, maker, last seen). Alerts you about new devices.',
  defaultPort: 80,
  fields: [
    { key: 'url', label: 'Pi-hole address', type: 'text', placeholder: 'http://192.0.2.53', required: true },
    { key: 'password', label: 'App password', type: 'secret', required: true, help: 'An app password, not your normal login password.' },
    { key: 'verify_tls', label: 'Verify HTTPS certificate', type: 'bool', default: false },
    { key: 'every_minutes', label: 'Scan every (minutes)', type: 'number', default: 15 },
  ],
  howto: [
    'Open the Pi-hole admin page and log in. Pi-hole 6 or newer is needed.',
    'Click Settings (left menu) → Web interface / API. Switch the page to "Expert" (top-right) if you don\'t see the next button.',
    'Click "Configure app password" → copy the password shown → click "Enable new app password".',
    'Paste the Pi-hole address (http://its-ip, without /admin) and the app password here and click Test connection.',
    'Pi-hole has no read-only password, so keep this one safe (Atlas stores it encrypted). Atlas only reads the device list and logs out after each scan.',
  ],

  async detect(base) {
    base = cleanBase(base);
    // Pi-hole 6: its API answers /api/auth with a "session" (even without a password).
    try {
      const { res } = await request(`${base}/api/auth`, { raw: true, verifyTls: false, timeout: 5000 });
      const body = await res.json().catch(() => null);
      if (body?.session) return true;
    } catch { /* try the web page */ }
    // The admin page says "Pi-hole" — then it is Pi-hole, even if the API sits elsewhere.
    try {
      const { res } = await request(`${base}/admin/`, { raw: true, verifyTls: false, timeout: 5000 });
      const html = await res.text().catch(() => '');
      if (/pi-hole/i.test(html)) {
        try { const v5 = await request(`${base}/admin/api.php?versions`, { verifyTls: false, timeout: 4000 }); if (v5.data?.core_current || v5.data?.FTL_current) return { hint: 'This is Pi-hole 5. Atlas needs Pi-hole 6 or newer (its new API). Update Pi-hole with: pihole -up' }; } catch { /* not v5 */ }
        return true;
      }
    } catch { /* not Pi-hole */ }
    return false;
  },

  async collect(ctx) {
    const base = cleanBase(ctx.source.url);
    const verifyTls = !!ctx.source.verify_tls;
    if (!ctx.secret('password')) throw new Error('Fill in the Pi-hole app password (see "How to make a read-only key").');
    let login;
    try { login = await request(`${base}/api/auth`, { method: 'POST', json: { password: ctx.secret('password') }, verifyTls }); }
    catch (e) {
      if (e.status === 401) throw new Error('Pi-hole refused the app password — HTTP 401. Make a new app password and paste it again.');
      if (e.status === 404) throw new Error(`No Pi-hole 6 API at ${base}/api — is this Pi-hole 6? (Pi-hole 5 is not supported; update with: pihole -up)`);
      throw e;
    }
        const sid = login.data?.session?.sid;
    if (!sid) throw new Error('Pi-hole did not accept the app password (no session) — HTTP 401');
    const headers = { 'X-FTL-SID': sid };
    try {
      const [ver, dev] = await Promise.all([
        request(`${base}/api/info/version`, { headers, verifyTls }).then(r => r.data).catch(() => null),
        request(`${base}/api/network/devices?max_devices=1000&max_addresses=5`, { headers, verifyTls }).then(r => r.data),
      ]);
      const devices = (dev?.devices || []).map(d => {
        const ips = (d.ips || []).map(i => i.ip).filter(Boolean);
        const names = (d.ips || []).map(i => i.name).filter(Boolean);
        const mac = String(d.hwaddr || '');
        return {
          key: mac && !/^ip-/.test(mac) && mac !== '00:00:00:00:00:00' ? mac.toLowerCase() : `ip:${ips[0] || d.id}`,
          mac: /^ip-/.test(mac) ? '' : mac.toLowerCase(), ips, names, vendor: d.macVendor || '',
          first_seen: d.firstSeen ? new Date(d.firstSeen * 1000).toISOString() : null,
          last_seen: d.lastQuery ? new Date(d.lastQuery * 1000).toISOString() : null,
          queries: d.numQueries || 0,
        };
      }).filter(d => d.ips.length);
      const host = new URL(base).hostname;
      const version = ver?.version?.core?.local?.version || ver?.version?.ftl?.local?.version || '';
      return {
        items: [{ ref: 'pihole', enrich: { ips: [host], names: ['pihole', 'pi-hole'] }, type: 'app', name: 'Pi-hole', status: 'running',
          endpoints: [{ kind: 'local', host, port: Number(new URL(base).port || (base.startsWith('https') ? 443 : 80)), url: `${base}/admin` }],
          fields: { pihole_version: version, devices_seen: String(devices.length) } }],
        devices,
        summary: `${devices.length} device(s) seen`,
      };
    } finally {
      request(`${base}/api/auth`, { method: 'DELETE', headers, verifyTls, raw: true }).then(r => r.res.body?.cancel?.()).catch(() => {});
    }
  },
};

/** "http://192.0.2.53/admin/" → "http://192.0.2.53" (people often copy the admin page address). */
function cleanBase(u) { return String(u || '').trim().replace(/\/+$/, '').replace(/\/admin(\/.*)?$/i, ''); }
