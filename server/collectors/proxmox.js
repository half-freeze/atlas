// Proxmox VE collector (read-only). Finds the host(s), every VM and LXC, storage and backup jobs.
// Uses an API token with the PVEAuditor role, so it can look but never change anything.
import { getJson } from '../http-client.js';

export default {
  kind: 'proxmox',
  name: 'Proxmox VE',
  description: 'Host hardware, every VM and LXC (name, ID, IP, status, Notes, Tags), storage and backup jobs.',
  defaultPort: 8006,
  fields: [
    { key: 'url', label: 'Address', type: 'text', placeholder: 'https://192.0.2.10:8006', required: true },
    { key: 'token_id', label: 'API token ID', type: 'text', placeholder: 'atlas@pve!readonly', required: true, help: 'Looks like user@realm!tokenname' },
    { key: 'token_secret', label: 'API token secret', type: 'secret', required: true },
    { key: 'verify_tls', label: 'Verify HTTPS certificate', type: 'bool', default: false, help: 'Leave off for the self-signed certificate Proxmox makes by default.' },
    { key: 'every_minutes', label: 'Scan every (minutes)', type: 'number', default: 5 },
  ],
  howto: [
    'Easier: close this and click "Connect Proxmox with one command" - Atlas then makes the user and key for you. Or do it by hand:',
    'In the Proxmox web page, click Datacenter (top of the left tree) → Permissions → Users → Add. User name: atlas, Realm: Proxmox VE authentication server → Add.',
    'Datacenter → Permissions → API Tokens → Add. User: atlas@pve, Token ID: readonly, untick "Privilege Separation" → Add. Copy the Token ID and Secret shown (the secret is shown only once).',
    'Datacenter → Permissions → Add → User Permission. Path: /, User: atlas@pve, Role: PVEAuditor → Add. PVEAuditor can only read.',
    'Paste the address, token ID and secret here and click Test connection.',
  ],

  async detect(base) {
    // Proxmox answers 401 (JSON) without a token. Many other web apps answer every path with their
    // own page, so a plain "200 OK" is not enough.
    try { const r = await getJson(`${base}/api2/json/version`, { verifyTls: false, timeout: 5000 }); return !!r?.data?.version; }
    catch (e) { return e.status === 401 && (e.body == null || e.body === '' || (typeof e.body === 'object' && 'data' in e.body)); }
  },

  async collect(ctx) {
    const base = ctx.source.url.replace(/\/+$/, '');
    const headers = { Authorization: `PVEAPIToken=${ctx.source.token_id}=${ctx.secret('token_secret')}` };
    const verifyTls = !!ctx.source.verify_tls;
    const api = (p) => getJson(`${base}/api2/json${p}`, { headers, verifyTls }).then(r => r.data);
    const tryApi = (p) => api(p).catch(e => { ctx.log.debug(`${p}: ${e.message}`); return null; });

    const [nodes, guests, storages, backups, storageCfg] = await Promise.all([
      api('/cluster/resources?type=node'), api('/cluster/resources?type=vm'),
      tryApi('/cluster/resources?type=storage'), tryApi('/cluster/backup'), tryApi('/storage'),
    ]);
    // Where each storage really lives: an NFS / SMB share on a NAS (server + export), or a local path.
    const stCfg = new Map((storageCfg || []).map(c => [c.storage, c]));
    // Any network storage, from any NAS or server (TrueNAS, Synology, QNAP, Unraid, a Windows share,
    // Proxmox Backup Server, Ceph…): which machine it is on, which folder there, and how it is reached.
    const remoteOf = (c) => {
      if (!c) return {};
      const host = c.server || String(c.portal || '').replace(/:\d+$/, '') || String(c.monhost || '').split(/[\s,;]+/)[0].replace(/:\d+$/, '');
      if (!host) return {};
      const PROTO = { nfs: 'NFS', cifs: 'SMB', glusterfs: 'GlusterFS', pbs: 'Proxmox Backup Server', iscsi: 'iSCSI', iscsidirect: 'iSCSI', zfs: 'ZFS over iSCSI', cephfs: 'CephFS', rbd: 'Ceph RBD' };
      return { server: host, export: c.export || c.share || c.volume || c.datastore || c.target || c.subdir || '', protocol: PROTO[c.type] || c.type };
    };
    const stPath = (c) => c?.path || (['nfs', 'cifs', 'glusterfs', 'cephfs'].includes(c?.type) ? `/mnt/pve/${c.storage}` : null);
    const hostIp = new URL(base).hostname;
    const items = [];

    // Backups: newest backup file per guest, which guests a job covers, and how the last run went.
    const lastBackup = new Map();
    const seenStore = new Set();
    const unreadable = [];
    for (const st of (storages || []).filter(x => String(x.content || '').includes('backup') && x.status === 'available')) {
      const key = st.shared ? st.storage : `${st.node}/${st.storage}`;
      if (seenStore.has(key)) continue;
      seenStore.add(key);
      let files = null;
      try { files = await api(`/nodes/${st.node}/storage/${encodeURIComponent(st.storage)}/content?content=backup`); }
      catch (e) { unreadable.push(`${st.storage}: ${e.message}`); ctx.log.warn(`Could not list backups on storage "${st.storage}": ${e.message}`); }
      for (const f of files || []) {
        if (!f.vmid || !f.ctime) continue;
        const t = f.ctime * 1000;
        if (!lastBackup.has(String(f.vmid)) || lastBackup.get(String(f.vmid)) < t) lastBackup.set(String(f.vmid), t);
      }
    }
    const covered = (vmid) => (backups || []).some(b => b.enabled !== 0 && (b.all
      ? !String(b.exclude || '').split(/[,\s]+/).includes(String(vmid))
      : String(b.vmid || '').split(/[,\s]+/).includes(String(vmid))));

    for (const n of nodes || []) {
      const st = await tryApi(`/nodes/${n.node}/status`);
      const tasks = (await tryApi(`/nodes/${n.node}/tasks?typefilter=vzdump&limit=20`) || []).filter(t => t.endtime);
      const lastTask = tasks.sort((a, b) => b.endtime - a.endtime)[0];
      // A read-only user (PVEAuditor) is not shown the backup FILES - Proxmox only lists those to users
      // who may make backups. But it may read the backup task logs, which say which guest finished when.
      for (const t of tasks.slice(0, 12)) {
        const at = t.endtime * 1000;
        const saw = (id) => { if (!lastBackup.has(String(id)) || lastBackup.get(String(id)) < at) lastBackup.set(String(id), at); };
        if (/^\d+$/.test(String(t.id || ''))) { if (t.status === 'OK' || /^WARN/i.test(t.status || '')) saw(t.id); continue; }
        const log = await tryApi(`/nodes/${n.node}/tasks/${encodeURIComponent(t.upid)}/log?limit=5000`);
        for (const l of log || []) { const m = /Finished Backup of VM (\d+)/.exec(l.t || ''); if (m) saw(m[1]); }
      }
      const checks = [];
      if (lastTask) {
        const ok = lastTask.status === 'OK' || /^WARNINGS?/i.test(lastTask.status || '');
        checks.push({ id: 'backup_run', label: 'Last backup run', ok, severity: ok ? undefined : 'critical', event: 'backup_failed',
          detail: `${ok ? (lastTask.status === 'OK' ? 'OK' : lastTask.status) : `failed: ${lastTask.status}`} · ${new Date(lastTask.endtime * 1000).toISOString().slice(0, 16).replace('T', ' ')}` });
      }
      items.push({
        checks,
        ref: `node/${n.node}`, type: 'host', name: n.node,
        status: n.status === 'online' ? 'running' : 'stopped',
        endpoints: nodes.length === 1 ? [{ kind: 'local', host: hostIp, port: Number(new URL(base).port || 8006), url: base }] : [],
        fields: { cpu: st?.cpuinfo?.model || '', ram: st?.memory?.total ? `${Math.round(st.memory.total / 1073741824)} GB` : '' },
        metrics: { cpu: n.cpu, mem: n.mem, mem_max: n.maxmem, uptime: n.uptime },
      });
    }

    const list = (guests || []).filter(g => !g.template);
    await pool(list, 6, async (g) => {
      const kind = g.type === 'qemu' ? 'qemu' : 'lxc';
      const cfg = await tryApi(`/nodes/${g.node}/${kind}/${g.vmid}/config`) || {};
      let ip = null;
      if (kind === 'lxc') {
        const ifs = g.status === 'running' ? await tryApi(`/nodes/${g.node}/lxc/${g.vmid}/interfaces`) : null;
        ip = firstIp(ifs?.map(i => i.inet)) || staticIp(cfg);
      } else {
        const ag = g.status === 'running' && cfg.agent ? await tryApi(`/nodes/${g.node}/qemu/${g.vmid}/agent/network-get-interfaces`) : null;
        ip = firstIp(ag?.result?.flatMap(i => (i['ip-addresses'] || []).map(a => a['ip-address']))) || staticIp(cfg);
      }
      // A VM that QEMU paused (e.g. io-error: a disk it writes to stopped answering) still has a live
      // process, so Proxmox's "status" says running. The real state is "qmpstatus".
      let qmp = null;
      if (kind === 'qemu' && g.status === 'running') qmp = (await tryApi(`/nodes/${g.node}/qemu/${g.vmid}/status/current`))?.qmpstatus || null;
      const stuck = qmp && qmp !== 'running' ? qmp : null;
      const tags = String(g.tags || cfg.tags || '').split(/[;,\s]+/).filter(Boolean);
      // Lines on the topology: which storage each disk / mount point lives on, and GPU passthrough.
      const used = new Map(); // storage -> label
      const mounts = []; // "immich_folder at /mnt/photos" - which storage is seen where inside the guest
      for (const [k, v] of Object.entries(cfg)) {
        if (!/^(rootfs|mp\d+|scsi\d+|virtio\d+|sata\d+|ide\d+|efidisk\d+|tpmstate\d+|unused\d+)$/.test(k) || /media=cdrom/.test(String(v))) continue;
        const val = String(v);
        const inside = val.match(/(?:^|,)mp=([^,]+)/)?.[1];
        const m = val.match(/^([\w.-]+):(?!\/)/); // "local-lvm:vm-101-disk-0,size=8G"
        if (m && m[1] !== 'none') { used.set(m[1], used.get(m[1]) || 'disk'); if (inside) mounts.push(`${m[1]} at ${inside}`); continue; }
        // A bind mount of a storage folder on the host: "/mnt/pve/immich_folder,mp=/mnt/photos"
        const hostPath = val.split(',')[0];
        for (const c of stCfg.values()) {
          const base = stPath(c);
          if (base && (hostPath === base || hostPath.startsWith(`${base}/`))) { used.set(c.storage, 'mount'); if (inside) mounts.push(`${c.storage} at ${inside}`); break; }
        }
      }
      const links = [...used].map(([st, label]) => ({ from_ref: `${g.node}/${g.vmid}`, to_ref: `storage/${g.node}/${st}`, kind: 'storage', label }));
      const gpu = Object.keys(cfg).some(k => /^hostpci\d+$/.test(k)) || Object.entries(cfg).some(([k, v]) => /^dev\d+$/.test(k) && /\/dev\/(dri|nvidia)/.test(String(v)));
      if (gpu) links.push({ from_ref: `node/${g.node}`, to_ref: `${g.node}/${g.vmid}`, kind: 'gpu', label: 'GPU' });
      items.push({
        links,
        ref: `${g.node}/${g.vmid}`, parent_ref: `node/${g.node}`,
        type: kind === 'qemu' ? 'vm' : 'lxc', name: g.name || `${kind}-${g.vmid}`,
        vmid: `${kind === 'qemu' ? 'VM' : 'CT'} ${g.vmid}`,
        status: g.status === 'running' && !stuck ? 'running' : 'stopped',
        ...(stuck ? { status_reason: QMP_WORDS[stuck] ? `${stuck === 'paused' ? 'paused' : `paused (${stuck})`} - ${QMP_WORDS[stuck]}` : `not running (${stuck})`, state: stuck } : {}),
        description: cleanNotes(cfg.description), tags,
        ...(mounts.length ? { fields: { mounts: mounts.join('; ') } } : {}),
        endpoints: ip ? [{ kind: 'local', host: ip }] : [],
        metrics: { cpu: g.cpu, mem: g.mem, mem_max: g.maxmem, disk: g.disk, disk_max: g.maxdisk, uptime: g.uptime, netin: g.netin, netout: g.netout },
        backup_covered: covered(g.vmid),
        last_backup: lastBackup.has(String(g.vmid)) ? new Date(lastBackup.get(String(g.vmid))).toISOString() : null,
        backup_note: !lastBackup.has(String(g.vmid)) && unreadable.length ? `Could not read the backup storage (${unreadable.join('; ')})` : null,
      });
    });

    for (const s of storages || []) {
      const up = s.status === 'available';
      // A storage that is offline (e.g. a NAS share while the NAS is down) reports no size. It is
      // still configured in Proxmox, so it stays on the map as "down" (and "is back" when it
      // answers again) - not "no longer found".
      if (up && !s.maxdisk) continue;
      items.push({
        ref: `storage/${s.node}/${s.storage}`, parent_ref: `node/${s.node}`, type: 'storage', name: s.storage,
        status: up ? 'running' : 'stopped',
        fields: { ...(s.maxdisk ? { size: `${(s.maxdisk / 1e12).toFixed(2)} TB` } : {}), kind: s.plugintype,
          ...remoteOf(stCfg.get(s.storage)) },
        ...(s.maxdisk ? { metrics: { disk: s.disk, disk_max: s.maxdisk } } : {}),
      });
    }

    const firstNode = nodes?.[0]?.node;
    for (const b of backups || []) {
      items.push({
        ref: `backup/${b.id}`, parent_ref: firstNode ? `node/${firstNode}` : null, type: 'job',
        name: `Backup job${backupWhen(b) ? ` at ${backupWhen(b)}` : ''}${b.storage ? ` to ${b.storage}` : ''}`, status: b.enabled === 0 ? 'stopped' : 'running',
        fields: { schedule: b.schedule || [b.dow, b.starttime].filter(Boolean).join(' '), storage: b.storage, guests: b.all ? 'all' : String(b.vmid || ''), exclude: b.all ? String(b.exclude || '') : '' },
      });
    }
    return { items, summary: `${(nodes || []).length} host(s), ${list.length} guests, ${(storages || []).length} storage` };
  },
};

function firstIp(list) {
  for (const a of list || []) {
    const ip = String(a || '').split('/')[0];
    if (/^\d+\.\d+\.\d+\.\d+$/.test(ip) && !ip.startsWith('127.') && !ip.startsWith('169.254.')) return ip;
  }
  return null;
}

function staticIp(cfg) {
  for (const [k, v] of Object.entries(cfg)) {
    if (!/^net\d+$/.test(k) && !/^ipconfig\d+$/.test(k)) continue;
    const m = String(v).match(/ip=(\d+\.\d+\.\d+\.\d+)/);
    if (m) return m[1];
  }
  return null;
}

async function pool(items, size, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}

/** Proxmox Notes are Markdown, but helper scripts put an HTML banner there. Keep only readable text. */
// What a QEMU state means, in plain words (shown in the alert and on the item).
const QMP_WORDS = {
  'io-error': 'a disk it writes to stopped answering (look at the host: USB / disk / controller)',
  paused: 'paused by someone or by Proxmox',
  prelaunch: 'stuck before starting',
  suspended: 'suspended (sleeping)',
  'guest-panicked': 'the guest operating system crashed',
  'internal-error': 'QEMU hit an internal error',
  watchdog: 'its watchdog fired',
  shutdown: 'shut down inside, the VM process is still there',
  inmigrate: 'being migrated', postmigrate: 'just migrated away', 'finish-migrate': 'being migrated',
  'save-vm': 'saving its state', 'restore-vm': 'restoring its state', debug: 'stopped in the debugger',
};

export function cleanNotes(raw) {
  let t = String(raw || '').trim();
  if (!/<[a-z][\s\S]*>/i.test(t)) return t;
  const title = (t.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i) || [])[1];
  if (/community-scripts|tteck/i.test(t)) return title ? `${decode(strip(title))} - installed with a Proxmox VE Helper-Script` : 'Installed with a Proxmox VE Helper-Script';
  return decode(strip(t)).replace(/\s+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim().slice(0, 1000);
}
const strip = (h) => h.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h\d|li)>/gi, '\n').replace(/<[^>]+>/g, ' ');
const decode = (x) => x.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(x?)([0-9a-f]+);/gi, (_, h, n) => { try { return String.fromCodePoint(parseInt(n, h ? 16 : 10)); } catch { return ''; } }).trim();
/** "03:00" from a schedule like "03:00" or "sun 01:30", else the raw schedule. */
function backupWhen(b) { return String(b.schedule || b.starttime || '').trim(); }
