// TrueNAS collector (read-only): pools with health and space, SMB/NFS shares, apps, and the
// result of cloud sync, replication and snapshot jobs.
// TrueNAS 25.04 and newer: the JSON-RPC WebSocket API (wss://…/api/current) - works with a read-only key.
// Older TrueNAS SCALE and CORE: the REST API v2.0 (deprecated since 25.04, removed in TrueNAS 26).
import { getJson, request } from '../http-client.js';
import { connect } from '../truenas-rpc.js';

/** Which TrueNAS this is, from system.info's version text:
 *  "TrueNAS-13.0-U6.2" / "FreeNAS-11.3-U5" → CORE; "TrueNAS-SCALE-23.10.2" or "25.10.1" → SCALE / Community Edition.
 *  The API to use follows from it (see VERSIONS in docs/sources.md). */
export function truenasVersion(text) {
  const t = String(text || '');
  const m = t.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  const major = m ? Number(m[1]) : 0, minor = m ? Number(m[2]) : 0;
  const core = /FreeNAS|CORE/i.test(t) || (major > 0 && major <= 13 && !/SCALE/i.test(t));
  const edition = core ? 'CORE' : 'SCALE';
  const v = major * 100 + minor;
  return {
    text: t, major, minor, edition,
    label: m ? `TrueNAS ${core ? 'CORE ' : ''}${m[0]}` : (t || 'TrueNAS'),
    rpc: !core && v >= 2504,               // JSON-RPC over WebSocket: 25.04 and newer
    restGone: !core && v >= 2600,          // REST removed: 26 and newer
    apps: core ? 'jails' : v >= 2410 ? 'docker' : v >= 2012 ? 'kubernetes' : 'none',
    tested: core ? v >= 1300 && v < 1400 : v >= 2310,
  };
}

const isLocal = (h) => /^(127\.|localhost$|\[?::1\]?$)/i.test(h);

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
    'Use https:// in the address. TrueNAS 25.04 and newer throw away (revoke) an API key that is sent over plain http, and the key then has to be reset.',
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
    const key = ctx.secret('api_key');
    const verifyTls = !!ctx.source.verify_tls;
    if (base.startsWith('http:') && !isLocal(new URL(base).hostname)) {
      throw new Error(`Change the address to https://${base.slice(7)} - TrueNAS 25.04 and newer revoke an API key that is sent over plain http (it then has to be reset in TrueNAS: Credentials → Users → atlas → API Keys → Reset).`);
    }

    // New API first; a TrueNAS without it (older than 25.04) answers the old REST way.
    let rpc = null;
    try { rpc = await connect(base, key, { verifyTls }); } catch (e) { if (!e.notFound) throw e; ctx.log.debug(`No JSON-RPC API on ${base} - using REST v2.0`); }
    let info, pools, smb, nfs, apps, charts, jails, vms, cloud, repl, snaps;
    if (rpc) {
      try {
        const q = (m) => rpc.call(m).catch(e => { ctx.log.debug(`${m}: ${e.message}`); return null; });
        info = await rpc.call('system.info');
        let instances;
        [pools, smb, nfs, apps, vms, instances, cloud, repl, snaps] = await Promise.all([
          q('pool.query'), q('sharing.smb.query'), q('sharing.nfs.query'), q('app.query'),
          q('vm.query'), q('virt.instance.query'), // 25.04 calls VMs and containers "instances"
          q('cloudsync.query'), q('replication.query'), q('pool.snapshottask.query'),
        ]);
        vms = [...(vms || []), ...(instances || []).filter(i => !(vms || []).some(v => v.name === i.name))];
      } finally { rpc.close(); }
    } else {
      const opts = { headers: { Authorization: `Bearer ${key}` }, verifyTls };
      const api = (p) => getJson(`${base}/api/v2.0${p}`, opts);
      const tryApi = (p) => api(p).catch(e => { ctx.log.debug(`${p}: ${e.message}`); return null; });
      try { info = await api('/system/info'); } catch (e) {
        if (e.status === 404) throw Object.assign(new Error('This TrueNAS answered neither the new API (WebSocket) nor the old REST API. TrueNAS 26 and newer only have the new one - is there a reverse proxy in between that blocks WebSockets? Point Atlas straight at https://<truenas-ip>.'), { status: 404 });
        if (e.status === 403) throw Object.assign(new Error('TrueNAS refused the key (HTTP 403). Give the atlas user the "Read-Only Administrator" privilege (Credentials → Groups / Privileges).'), { status: 403 });
        throw e;
      }
      // Ask only what this version has: Docker apps (24.10+), Kubernetes chart releases (21.x-24.04),
      // jails (CORE). Older endpoints that a version lacks would only fill the log with 404s.
      const ver = truenasVersion(info.version);
      [pools, smb, nfs, apps, charts, jails, vms, cloud, repl, snaps] = await Promise.all([
        tryApi('/pool'), tryApi('/sharing/smb'), tryApi('/sharing/nfs'),
        ver.apps === 'docker' ? tryApi('/app') : null, ver.apps === 'kubernetes' ? tryApi('/chart/release') : null, ver.apps === 'jails' ? tryApi('/jail') : null,
        tryApi('/vm'), tryApi('/cloudsync'), tryApi('/replication'), tryApi('/pool/snapshottask'),
      ]);
    }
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

    const ver = truenasVersion(info.version);
    const via = rpc ? 'new API (JSON-RPC)' : 'REST API v2.0';
    if (!rpc && ver.rpc) sysChecks.push({ id: 'api', label: 'TrueNAS API', ok: false, severity: 'warning', detail: `${ver.label} is read through the old REST API because the new one (WebSocket) did not open - a reverse proxy in between that blocks WebSockets? The REST API is removed in TrueNAS 26.`, help: 'Point Atlas straight at TrueNAS (https://its-ip), or allow WebSockets on the proxy.' });
    if (!ver.tested && ver.major) sysChecks.push({ id: 'version', label: 'TrueNAS version', ok: true, detail: `${ver.label} has not been tested with Atlas - if something is missing, please report it` });
    items.push({
      ref: root, type: 'hardware', name: info.hostname || 'truenas', parent_id: ctx.source.parent_node_id || null,
      status: 'running', description: `${ver.label} (${ver.edition})`,
      endpoints: [{ kind: 'local', host, port: Number(new URL(base).port || (base.startsWith('https') ? 443 : 80)), url: base }],
      fields: { model: info.model || '', ram: info.physmem ? `${Math.round(info.physmem / 1073741824)} GB` : '', version: info.version || '', edition: ver.edition, read_with: via },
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
    for (const j of jails || []) {
      const name = j.host_hostname || j.id || j.name; if (!name) continue;
      items.push({ ref: `jail/${name}`, parent_ref: root, type: 'app', name, status: String(j.state).toLowerCase() === 'up' ? 'running' : 'stopped', fields: { kind: j.plugin_name && j.plugin_name !== 'none' ? `plugin (${j.plugin_name})` : 'jail', release: j.release || '' }, endpoints: [] });
    }
    for (const v of vms || []) {
      const st = String(v.status?.state || v.status || '').toUpperCase();
      if (!v.name) continue;
      items.push({ ref: `vm/${v.name}`, parent_ref: root, type: v.type === 'CONTAINER' ? 'lxc' : 'vm', name: v.name, status: st === 'RUNNING' ? 'running' : 'stopped', fields: { kind: v.type === 'CONTAINER' ? 'container (TrueNAS)' : 'VM (TrueNAS)', cpus: v.vcpus || v.cpu || '', memory: v.memory ? `${Math.round(Number(v.memory) / (Number(v.memory) > 1e6 ? 1073741824 : 1024))} GB` : '' }, endpoints: [] });
    }
    const failing = sysChecks.filter(c => !c.ok).length;
    const appCount = (appList || []).length + (jails || []).length;
    return { items, summary: `${ver.label} via the ${via}: ${(pools || []).length} pool(s), ${(smb || []).length + (nfs || []).length} share(s), ${appCount} app(s)${(vms || []).length ? `, ${vms.length} VM(s)` : ''}${failing ? `, ${failing} check(s) failing` : ''}` };
  },
};
