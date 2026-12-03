// CrowdSec collector (read-only): which addresses CrowdSec blocks right now and why. Atlas reads the
// local API (LAPI) with a "bouncer" key - the same kind of key a firewall bouncer uses to READ
// decisions. It never adds, removes or changes a decision: blocking stays with CrowdSec.
import { request } from '../http-client.js';

// Only decisions made on your own machines. The community blocklist (origin CAPI / lists) can hold
// tens of thousands of addresses that never touched your homelab, so it is only counted.
const LOCAL_ORIGINS = 'crowdsec,cscli,appsec,console';

const shortScenario = (s) => String(s || '').replace(/^crowdsecurity\//, '').replace(/^.*\//, '') || 'manual';

export default {
  kind: 'crowdsec',
  name: 'CrowdSec',
  description: 'Addresses CrowdSec blocks right now and why (brute force, scans, bad bots). Read-only: Atlas never changes a decision.',
  defaultPort: 8080,
  fields: [
    { key: 'url', label: 'CrowdSec local API address', type: 'text', placeholder: 'http://192.0.2.40:8080', required: true },
    { key: 'api_key', label: 'Bouncer key', type: 'secret', required: true },
    { key: 'verify_tls', label: 'Verify HTTPS certificate', type: 'bool', default: false },
    { key: 'parent_node_id', label: 'CrowdSec runs inside', type: 'node', help: 'Optional: the machine or container that runs CrowdSec, so it shows inside it.' },
    { key: 'every_minutes', label: 'Scan every (minutes)', type: 'number', default: 10 },
  ],
  howto: [
    'Open a terminal on the machine that runs CrowdSec (Proxmox container: click it → Console).',
    'Make a key for Atlas: cscli bouncers add atlas   (in Docker: docker exec crowdsec cscli bouncers add atlas). Copy the key it prints - it is shown only once.',
    'A bouncer key can only READ decisions. Atlas uses it like a firewall bouncer would, but blocks nothing itself.',
    'The local API listens on port 8080 by default, and often only on 127.0.0.1. If Atlas runs elsewhere, set listen_uri: 0.0.0.0:8080 under api.server in /etc/crowdsec/config.yaml and restart CrowdSec (keep that port closed to the internet).',
    'Paste the address (http://its-ip:8080) and the key here and click Test connection.',
  ],

  async detect(base) {
    try {
      const { res } = await request(`${base}/health`, { raw: true, verifyTls: false, timeout: 4000 });
      const b = await res.json().catch(() => null);
      if (b?.status === 'up') {
        // /health alone could be anything; the decisions endpoint without a key must refuse like CrowdSec does.
        const { res: r2 } = await request(`${base}/v1/decisions`, { raw: true, verifyTls: false, timeout: 4000 });
        const b2 = await r2.json().catch(() => null);
        if (r2.status === 403 && /access forbidden/i.test(String(b2?.message || ''))) return true;
      }
    } catch { /* not CrowdSec */ }
    try {
      const { res } = await request(`${base}/v1/decisions`, { raw: true, verifyTls: false, timeout: 4000 });
      const b = await res.json().catch(() => null);
      if (res.status === 403 && /access forbidden/i.test(String(b?.message || ''))) return true;
    } catch { /* not CrowdSec */ }
    return false;
  },

  async collect(ctx) {
    const base = String(ctx.source.url || '').replace(/\/+$/, '');
    const key = ctx.secret('api_key');
    if (!key) throw new Error('Fill in the bouncer key (see "How to make a read-only key").');
    const opts = { headers: { 'X-Api-Key': key }, verifyTls: !!ctx.source.verify_tls, timeout: 20000 };
    let local;
    try { local = (await request(`${base}/v1/decisions?origins=${LOCAL_ORIGINS}`, opts)).data || []; }
    catch (e) {
      if (e.status === 403) throw new Error('CrowdSec refused the key (HTTP 403). Make a new one with: cscli bouncers add atlas');
      throw e;
    }
    if (!Array.isArray(local)) local = [];
    // Older CrowdSec ignores "origins": drop the community list here too.
    const community = local.filter(d => /^(CAPI|lists)$/i.test(d.origin)).length;
    local = local.filter(d => !/^(CAPI|lists)$/i.test(d.origin));
    const blocked = local.slice(0, 500).map(d => ({
      id: d.id, ip: String(d.value || ''), scope: String(d.scope || 'Ip'), type: String(d.type || 'ban'),
      reason: shortScenario(d.scenario), origin: String(d.origin || ''), until: d.until || null, duration: String(d.duration || ''),
    }));
    const byReason = {};
    for (const b of blocked) byReason[b.reason] = (byReason[b.reason] || 0) + 1;
    const top = Object.entries(byReason).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([r, n]) => `${r} ${n}`).join(', ');
    const u = new URL(base);
    return {
      items: [{
        ref: 'lapi', type: 'app', name: 'CrowdSec', parent_id: ctx.source.parent_node_id || null, status: 'running',
        description: 'CrowdSec - spots attacks in your logs and blocks the addresses they come from.',
        endpoints: [{ kind: 'local', host: u.hostname, port: Number(u.port || (u.protocol === 'https:' ? 443 : 80)) }],
        checks: [{ id: 'crowdsec', label: 'Blocked now', ok: true, detail: blocked.length ? `${blocked.length} address(es)${top ? ` · ${top}` : ''}` : 'nothing blocked right now' }],
      }],
      security: { blocked, community, by_reason: byReason },
      summary: `${blocked.length} address(es) blocked by your CrowdSec${community ? `, ${community} from the community list` : ''}`,
    };
  },
};
