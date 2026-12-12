// Works with any NAS or file server - TrueNAS, Synology, QNAP, Unraid, OpenMediaVault, a Windows
// share, a Linux NFS server, Proxmox Backup Server… If that machine is not on the map yet, Atlas adds
// it as an AI guess ("File server 192.0.2.60") so the line has somewhere to go - rename or confirm it.
// Storage lines that cross sources: a Proxmox storage that is really an NFS / SMB share on a NAS,
// the guests that mount it, and the Docker apps inside a guest that use a folder of it.
//   NAS share (TrueNAS) ──NFS──> Proxmox storage "immich_folder" ──mount──> CT 102 immich
//   NAS share ──NFS mount──> a VM that mounts it itself (agent) ──folder──> the app container using it
// Atlas only reads: these lines are drawn from what the sources and agents report.
import * as store from './store.js';
import { getLive } from './state.js';
import { logger } from './log.js';

const log = logger('links');
const SRC = 'shares';
const norm = (p) => String(p || '').replace(/\/+$/, '') || '/';
const under = (path, base) => { const p = norm(path), b = norm(base); return p === b || p.startsWith(`${b}/`); };

/** Where a network mount comes from, for every kind the agent reports:
 *  NFS "192.0.2.5:/mnt/tank/photos", SMB "//nas/photos", sshfs "user@host:/path", GlusterFS "host:/vol",
 *  Ceph "192.0.2.7,192.0.2.8:/", WebDAV "https://cloud.example.com/remote.php/dav". → { host, path } */
export function parseRemote(src) {
  const s = String(src || '');
  let m = s.match(/^https?:\/\/([^/:]+)(?::\d+)?(\/.*)?$/); if (m) return { host: m[1], path: m[2] || '/' };
  m = s.match(/^(?:[^@\s/]+@)?\[?([^\]:/,\s]+)\]?(?:,[^:]*)?:(\/.*)?$/); if (m) return { host: m[1], path: m[2] || '/' };
  m = s.match(/^\/\/([^/]+)\/(.+)$/); if (m) return { host: m[1], path: m[2] };
  return null;
}

const PROTO = (t) => (/cifs|smb/i.test(t) ? 'SMB' : /nfs/i.test(t) ? 'NFS' : /sshfs/i.test(t) ? 'SSHFS' : /gluster/i.test(t) ? 'GlusterFS' : /ceph/i.test(t) ? 'CephFS' : /davfs|webdav/i.test(t) ? 'WebDAV' : /rclone/i.test(t) ? 'rclone' : t || 'share');

/** The map item for a NAS folder: the share item with that path, else the machine with that address. */
function nasTarget(nodes, host, path) {
  const shares = nodes.filter(n => n.type_id === 'storage' && /share/i.test(n.fields?.kind || '') && n.fields?.path);
  const exact = shares.find(n => norm(n.fields.path) === norm(path))
    || shares.find(n => /SMB/i.test(n.fields.kind) && norm(n.name.replace(/ \(SMB\)$/, '')) === norm(path))
    || shares.filter(n => under(path, n.fields.path)).sort((a, b) => b.fields.path.length - a.fields.path.length)[0];
  if (exact) return exact;
  const byHost = nodes.filter(n => n.type_id !== 'storage' && (n.endpoints || []).some(e => e.host === host || (e.url || '').includes(`//${host}`)));
  return byHost.find(n => !n.parent_id || !byHost.some(o => o.id === n.parent_id)) || null;
}

/** A file server Atlas knows only from a mount: put it on the map once (an AI guess the owner can rename). */
function fileServer(host, proto) {
  const ref = `fileserver/${host}`;
  const old = store.find('nodes', n => n.source_id === SRC && n.source_ref === ref);
  if (old) return old;
  if (/^(localhost|127\.|::1)/.test(host)) return null;
  const t = new Date().toISOString();
  const port = proto === 'SMB' ? 445 : proto === 'NFS' ? 2049 : proto === 'SSHFS' ? 22 : null;
  const n = store.create('nodes', {
    id: `fileserver-${host.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`, name: `File server ${host}`, type_id: 'host', category_id: 'unsorted',
    description: `Shares ${proto} folders that machines on the map mount. Found from those mounts - rename it (for example "Synology") or link it to the right item.`,
    source_id: SRC, source_ref: ref, confirmed: false, added_on: t, first_seen: t, missing_since: null, locked_fields: [], tags: [], access: 'lan', expected_state: 'running',
    endpoints: [{ id: `ep-${host}`, kind: 'local', host, ...(port ? { port } : {}), probe: !!port }], fields: { shares: proto },
  }, 'system:links', `found from a ${proto} mount`);
  log.info(`Added "${n.name}": machines mount ${proto} folders from it`);
  return n;
}

/** Work out every such line again and keep the store in step (new lines added, stale ones removed). */
export function linkShares() {
  const nodes = store.all('nodes').filter(n => !n.missing_since);
  const want = new Map(); // id -> link
  const add = (from, to, label) => { if (from && to && from !== to) want.set(`${from}--${to}--storage`, { id: `${from}--${to}--storage`, from_id: from, to_id: to, kind: 'storage', label }); };
  // Per machine: folder inside it → the map item that holds the data.
  const mountsOf = new Map(); // node id -> [{ path, target }]
  const smbnet = [];
  const mountAt = (id, path, target) => { if (!mountsOf.has(id)) mountsOf.set(id, []); mountsOf.get(id).push({ path, target }); };

  // 1. Proxmox storage on a NAS → the share (or the NAS)
  const target = (host, path, proto) => nasTarget(nodes, host, path) || fileServer(host, proto);
  for (const st of nodes.filter(n => n.type_id === 'storage' && n.fields?.server)) {
    const proto = st.fields.protocol || PROTO(st.fields.kind);
    const t = target(st.fields.server, st.fields.export || '', proto);
    if (t) add(t.id, st.id, `${proto}${st.fields.export ? ` ${st.fields.export}` : ''}`);
  }
  // 2. Proxmox guests: "immich_folder at /mnt/photos" (the guest → storage line itself comes from Proxmox)
  for (const g of nodes.filter(n => n.fields?.mounts)) {
    for (const m of String(g.fields.mounts).matchAll(/([\w.-]+) at (\/[^;]+)/g)) {
      const st = nodes.find(n => n.type_id === 'storage' && n.name === m[1] && (n.parent_id === g.parent_id || !g.parent_id));
      if (st) mountAt(g.id, m[2].trim(), st.id);
    }
  }
  // 3. Shares a machine mounts by itself (agent): NAS → machine, and remember where
  for (const n of nodes) {
    for (const m of getLive(n.id)?.agent?.netmounts || []) {
      // smbnetfs shows every server as a folder: <mount>/<server>/<share> - the folder name is the server
      if (/smbnetfs/i.test(`${m.type} ${m.src}`)) { smbnet.push({ node: n, path: m.path }); continue; }
      const r = parseRemote(m.src); if (!r) continue;
      const proto = PROTO(m.type);
      const t = target(r.host, r.path, proto);
      if (t) { add(t.id, n.id, `${proto} ${r.path}`); mountAt(n.id, m.path, t.id); }
    }
  }
  // smbnetfs: the servers are found from the folders the apps use under it
  for (const { node: n, path } of smbnet) {
    const binds = nodes.filter(c => c.parent_id === n.id && c.fields?.binds).flatMap(c => String(c.fields.binds).split(';').map(x => x.trim()));
    for (const b of binds.filter(x => under(x, path))) {
      const [host, share] = norm(b).slice(norm(path).length + 1).split('/');
      if (!host) continue;
      const t = target(host, share || '/', 'SMB');
      if (t) { add(t.id, n.id, `SMB ${share || ''}`.trim()); mountAt(n.id, `${norm(path)}/${host}`, t.id); }
    }
  }
  // 4. Docker apps: a bind mount under one of those folders → a line to where the data really is
  for (const c of nodes.filter(n => n.type_id === 'docker' && n.fields?.binds && n.parent_id)) {
    const mine = mountsOf.get(c.parent_id) || [];
    const hit = new Set();
    for (const b of String(c.fields.binds).split(';').map(x => x.trim()).filter(Boolean)) {
      const m = mine.filter(x => under(b, x.path)).sort((a, z) => z.path.length - a.path.length)[0];
      if (m && !hit.has(m.target)) { hit.add(m.target); add(m.target, c.id, 'folder'); }
    }
  }

  // A machine whose agent has not reported since Atlas started: keep its lines as they were (no churn on restart).
  for (const n of nodes.filter(x => x.agent_source && !getLive(x.id)?.agent)) {
    const mine = new Set([n.id, ...nodes.filter(c => c.parent_id === n.id).map(c => c.id)]);
    for (const l of store.filter('links', x => x.source_id === SRC && mine.has(x.to_id))) want.set(l.id, l);
  }
  let added = 0, removed = 0;
  for (const [id, l] of want) {
    if (store.get('links', id) || store.find('links', x => x.from_id === l.from_id && x.to_id === l.to_id && x.kind === 'storage')) continue;
    store.create('links', { ...l, source_id: SRC }, 'system:links', 'storage found from mounts'); added++;
  }
  for (const l of store.filter('links', x => x.source_id === SRC && !want.has(x.id))) { store.remove('links', l.id, 'system:links', 'no longer mounted'); removed++; }
  const used = new Set([...want.values()].flatMap(l => [l.from_id, l.to_id]));
  for (const f of store.filter('nodes', n => n.source_id === SRC && n.confirmed === false && !used.has(n.id))) { store.remove('nodes', f.id, 'system:links', 'no longer mounted anywhere'); removed++; }
  if (added || removed) log.info(`Storage lines: ${added} added, ${removed} removed`);
  return { added, removed, total: want.size };
}
