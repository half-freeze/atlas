// The page's copy of the map, kept fresh by live events from the server.
import { api, listen } from './api.js';

export const S = { data: null, flowLive: {}, online: true };
const subs = new Set();
let reloadTimer = null;

export const onChange = (fn) => { subs.add(fn); return () => subs.delete(fn); };
function notify(kind, detail) { for (const fn of subs) { try { fn(kind, detail); } catch (e) { console.error(e); } } }

export async function loadState() {
  S.data = await api('/api/state');
  index();
  notify('state');
  return S.data;
}

function index() {
  const d = S.data;
  d.byId = Object.fromEntries(d.nodes.map(n => [n.id, n]));
  d.kids = {};
  for (const n of d.nodes) if (n.parent_id) (d.kids[n.parent_id] ||= []).push(n);
  d.typeById = Object.fromEntries(d.types.map(t => [t.id, t]));
  d.catById = Object.fromEntries(d.categories.map(c => [c.id, c]));
}

export function startLive() {
  return listen({
    data: () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => loadState().catch(() => {}), 500); },
    live: ({ id, live }) => {
      const n = S.data?.byId?.[id];
      if (!n) return;
      n.live = { ...n.live, status: live.status, reason: live.reason, since: live.since, probe_ms: live.probe_ms, metrics: live.metrics, checked_at: live.checked_at, last_seen: live.last_seen };
      notify('live', { id, node: n });
    },
    tick: () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => loadState().catch(() => {}), 300); },
    alerts: (list) => { if (S.data) { S.data.alerts = list; notify('alerts'); } },
    source: ({ id, state }) => { const s = S.data?.sources?.find(x => x.id === id); if (s) { s.state = state; notify('source', { id }); } },
    flow: (ev) => { S.flowLive[ev.id] = ev; notify('flow', ev); },
    offline: () => { if (S.online) { S.online = false; notify('online'); } },
    online: () => { if (!S.online) { S.online = true; notify('online'); loadState().catch(() => {}); } },
  });
}

// ---------- helpers ----------
export const node = (id) => S.data.byId[id];
export const kids = (id) => S.data.kids[id] || [];
export const type = (id) => S.data.typeById[id] || { id, name: id, icon: 'box', where: 'guest' };
export const cat = (id) => S.data.catById[id];
export const can = (perm) => S.data?.user?.perms?.includes(perm);
export function where(n) { return type(n.type_id).where || 'guest'; }
export function addr(n, withKind = false) {
  const e = (n.endpoints || [])[0];
  if (!e) return '';
  const a = e.url || [e.host, e.port].filter(Boolean).join(':');
  return withKind ? `${a}` : a;
}
export function related(id) {
  const ids = new Set([id, ...kids(id).map(k => k.id)]);
  const r = new Set();
  for (const l of S.data.links) { if (ids.has(l.from_id)) r.add(l.to_id); if (ids.has(l.to_id)) r.add(l.from_id); }
  return r;
}
export function counts() {
  const n = S.data.nodes;
  const svc = n.filter(x => !['internet', 'cloud', 'vpn', 'device', 'router', 'host', 'hardware', 'job'].includes(x.type_id));
  const st = (s) => svc.filter(x => x.live?.status === s).length;
  return { total: svc.length, up: st('up'), degraded: st('degraded'), down: st('down') + st('unreachable'), stopped: st('stopped'), unknown: st('unknown'), missing: n.filter(x => x.missing_since).length, guesses: n.filter(x => x.confirmed === false).length + S.data.categories.filter(c => c.confirmed === false).length + S.data.flows.filter(f => f.confirmed === false).length, public: n.filter(x => x.access === 'public').length, vpn: n.filter(x => x.access === 'vpn').length };
}
