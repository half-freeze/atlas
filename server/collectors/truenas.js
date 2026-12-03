// TrueNAS collector (read-only): pools with health and space, SMB/NFS shares, apps, and the
// result of cloud sync, replication and snapshot jobs. Works with TrueNAS SCALE and CORE (REST API v2.0).
import { getJson, request } from '../http-client.js';

const parentField = { key: 'parent_node_id', label: 'TrueNAS runs inside', type: 'node', help: 'Optional: pick the VM that runs TrueNAS, so its pools and shares show inside it.' };

function jobCheck(id, label, job) {
  if (!job?.state) return null;
  const state = String(job.state).toUpperCase();
  if (state === 'RUNNING' || state === 'WAITING') return { id, label, ok: true, detail: 'running now' };
  const at = job.time_finished?.$date ? new Date(job.time_finished.$date).toISOString().slice(0, 16).replace('T', ' ') : '';
  const ok = state === 'SUCCESS';
  return { id, label, ok, severity: ok ? undefined : 'critical', event: 'backup_failed', detail: `${ok ? 'OK' : `failed${job.error ? `: ${String(job.error).split('\n')[0].slice(0, 120)}` : ''}`}${at ? ` · ${at}` : ''}` };
}

export default {
  kind: 'truenas',
  name: 'TrueNAS',
  description: 'Pools (health and space), SMB and NFS shares, apps, and how the last cloud sync / replication / snapshot jobs went.',
  defaultPort: 443,
  fields: [
    { key: 'url', label: 'Address', type: 'text', placeholder: 'https://192.0.2.30', required: true },
    { key: 'api_key', label: 'API key', type: 'secret', required: true },
    { key: 'verify_tls', label: 'Verify HTTPS certificate', type: 'bool', default: false, help: 'Leave off for the self-signed certificate TrueNAS makes by default.' },
    parentField,
    { key: 'every_minutes', label: 'Scan every (minutes)', type: 'number', default: 10 },
  ],
  howto: [
    'Best: a read-only user. In TrueNAS click Credentials → Users → Add. Username: atlas, set a password, Shell: nologin → Save. Then give it the "Read-Only Administrator" privilege (Credentials → Groups → Privileges, or the user\'s Roles box - the place depends on the TrueNAS version).',
    'Make the key: on newer versions Credentials → Users → click atlas → API Keys → Add; on older versions the user icon (top-right) → API Keys → Add. Name: atlas → Save. Copy the key - it is shown only once.',
    'Paste the TrueNAS address (https://its-ip) and the key here and click Test connection.',
    'TrueNAS 25.04 and newer still accept these requests but mark the REST API as "deprecated"; Atlas will move to the new API in a later version.',
  ],

  async detect(base) {
    // The TrueNAS web page names itself; the API needs a key, so look at the page.
    try {
      let { res } = await request(`${base}/`, { raw: true, verifyTls: false, timeout: 5000 });
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) { await res.body?.cancel?.(); ({ res } = await request(new URL(loc, `${base}/`).href, { raw: true, verifyTls: false, timeout: 5000 })); }
      const text = (await res.text()).slice(0, 20000);
      return /truenas|freenas|ixsystems/i.test(text);
    } catch { return false; }
  },

  async collect(ctx) {
    const base = ctx.source.url.replace(/\/+$/, '');
    const opts = { headers: { Authorization: `Bearer ${ctx.secret('api_key')}` }, verifyTls: !!ctx.source.verify_tls };
    const api = (p) => getJson(`${base}/api/v2.0${p}`, opts);
    const tryApi = (p) => api(p).catch(e => { ctx.log.debug(`${p}: ${e.message}`); return null; });

    const info = await api('/system/info');
    const [pools, smb, nfs, apps, charts, cloud, repl, snaps] = await Promise.all([
      tryApi('/pool'), tryApi('/sharing/smb'), tryApi('/sharing/nfs'), tryApi('/app'), tryApi('/chart/release'),
      tryApi('/cloudsync'), tryApi('/replication'), tryApi('/pool/snapshottask'),
    ]);
    const host = new URL(base).hostname;
    const root = 'system';
    const items = [];

    const sysChecks = [];
    for (const t of cloud || []) { const c = jobCheck(`cloudsync-${t.id}`, `Cloud sync "${t.description || t.id}"`, t.job); if (c && t.enabled !== false) sysChecks.push(c); }
    for (const t of repl || []) { const c = jobCheck(`replication-${t.id}`, `Replication "${t.name || t.id}"`, t.job); if (c && t.enabled !== false) sysChecks.push(c); }
    for (const t of snaps || []) {
      const st = String(t.state?.state || '').toUpperCase();
      if (t.enabled === false || !st || st === 'PENDING' || st === 'RUNNING') continue;
      sysChecks.push({ id: `snapshot-${t.id}`, label: `Snapshots of ${t.dataset}`, ok: st === 'FINISHED', severity: st === 'FINISHED' ? undefined : 'warning', event: 'backup_failed', detail: st === 'FINISHED' ? 'OK' : `${st.toLowerCase()}${t.state?.error ? `: ${String(t.state.error).slice(0, 100)}` : ''}` });
    }

    items.push({
      ref: root, type: 'hardware', name: info.hostname || 'truenas', parent_id: ctx.source.parent_node_id || null,
      status: 'running', description: `TrueNAS ${info.version || ''}`.trim(),
      endpoints: [{ kind: 'local', host, port: Number(new URL(base).port || (base.startsWith('https') ? 443 : 80)), url: base }],
      fields: { model: info.model || '', ram: info.physmem ? `${Math.round(info.physmem / 1073741824)} GB` : '', version: info.version || '' },
      metrics: { uptime: info.uptime_seconds || null },
      checks: sysChecks,
    });

    for (const p of pools || []) {
      const size = Number(p.size || 0), used = Number(p.allocated || 0);
      const healthy = p.healthy !== false && (!p.status || p.status === 'ONLINE');
      items.push({
        ref: `pool/${p.name}`, parent_ref: root, type: 'storage', name: p.name,
        status: p.status === 'OFFLINE' ? 'stopped' : 'running',
        fields: { size: size ? `${(size / 1e12).toFixed(2)} TB` : '', kind: 'ZFS pool', status: p.status || '' },
        metrics: size ? { disk: used, disk_max: size } : null,
        checks: [{ id: 'pool_health', label: 'Pool health', ok: healthy, severity: healthy ? undefined : (p.status === 'DEGRADED' ? 'warning' : 'critical'), detail: healthy ? 'Healthy' : `${p.status || 'Unhealthy'} - open TrueNAS → Storage to see which disk`, event: 'check_failed' }],
      });
    }

    for (const s of smb || []) {
      if (s.enabled === false) continue;
      items.push({ ref: `smb/${s.id}`, parent_ref: root, type: 'storage', name: `${s.name} (SMB)`, status: 'running', fields: { kind: 'SMB share', path: s.path || '' }, endpoints: [{ kind: 'local', host, port: 445 }] });
    }
    for (const s of nfs || []) {
      if (s.enabled === false) continue;
      const path = s.path || (s.paths || [])[0] || '';
      items.push({ ref: `nfs/${s.id}`, parent_ref: root, type: 'storage', name: `${path.split('/').pop() || `nfs-${s.id}`} (NFS)`, status: 'running', fields: { kind: 'NFS share', path }, endpoints: [] });
    }
    const appList = apps || (charts || []).map(c => ({ name: c.name, state: c.status, version: c.human_version || c.chart_metadata?.version }));
    for (const a of appList || []) {
      const all = [...new Set((a.active_workloads?.used_ports || []).flatMap(u => (u.host_ports || []).map(h => `${h.host_port}→${u.container_port}`)))];
      const port = a.active_workloads?.used_ports?.[0]?.host_ports?.[0]?.host_port || null;
      items.push({
        ports: all.join(', ') || undefined,
        ref: `app/${a.name || a.id}`, parent_ref: root, type: 'app', name: a.name || a.id,
        status: /running|active|deployed/i.test(a.state || '') ? 'running' : 'stopped',
        fields: { version: a.version || a.human_version || '' },
        endpoints: port ? [{ kind: 'local', host, port }] : [],
      });
    }
    const failing = sysChecks.filter(c => !c.ok).length;
    return { items, summary: `${(pools || []).length} pool(s), ${(smb || []).length + (nfs || []).length} share(s), ${(appList || []).length} app(s)${failing ? `, ${failing} job(s) failing` : ''}` };
  },
};
