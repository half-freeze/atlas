// Runs the collectors on their schedules and merges what they find into the map.
//
// Rules (see the design):
//  * New thing found      → added straight away, confirmed: false ("AI guess - is this okay?"), one alert.
//  * Thing gone           → marked missing_since, never deleted automatically.
//  * Value changed        → updated, unless a person locked that field by editing it.
//  * Proxmox Notes / Tags → become the description / category (Notes is the GUI editor).
import proxmox from './proxmox.js';
import { docker, portainer } from './docker.js';
import truenas from './truenas.js';
import tailscale from './tailscale.js';
import coolify from './coolify.js';
import cloudflare from './cloudflare.js';
import pihole from './pihole.js';
import crowdsec from './crowdsec.js';
import { updateSecurity } from '../security.js';
import { updateDevices } from '../devices.js';
import { discoverFlows } from '../flows.js';
import { linkShares } from '../sharelinks.js';
import * as store from '../store.js';
import { logger } from '../log.js';
import { getSecret } from '../secrets.js';
import { setLive, getLive, setSourceState, getSourceState } from '../state.js';
import { now, newId, slug, same } from '../util.js';
import { isActive, emitEvent, resolveAlert } from '../alerts.js';
import { enqueueDescribe } from '../ai/index.js';
import { knownCategory } from '../known-apps.js';
import { recompute } from '../health.js';

export const COLLECTORS = { proxmox, truenas, docker, portainer, coolify, pihole, crowdsec, tailscale, cloudflare };
const timers = new Map();
const running = new Map(); // source id -> the scan in progress

export function collectorInfo() {
  return Object.values(COLLECTORS).map(c => ({ kind: c.kind, name: c.name, description: c.description, fields: c.fields, howto: c.howto, defaultPort: c.defaultPort, no_url: !!c.noUrl }));
}

/** Paste an address → guess which kind of system it is. */
export async function detect(url) {
  let base = String(url || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) {
    const port = Number((base.split(':')[1] || '').split('/')[0]);
    base = `${port === 8006 || port === 9443 ? 'https' : port ? 'http' : 'https'}://${base}`;
  }
  const order = Object.values(COLLECTORS).filter(c => !c.noUrl).sort((a, b) => (base.includes(`:${b.defaultPort}`) ? 1 : 0) - (base.includes(`:${a.defaultPort}`) ? 1 : 0));
  const hints = [];
  for (const c of order) {
    try {
      const r = await c.detect(base);
      if (r === true) return { kind: c.kind, name: c.name, url: base.replace(/\/admin(\/.*)?$/i, '') };
      if (r?.hint) hints.push(r.hint);
    } catch { /* try next */ }
  }
  if (hints.length) return { kind: null, url: base, message: hints.join(' ') };
  return { kind: null, url: base, message: 'Could not recognise this system. It may be off, the port may be wrong, or Atlas does not have a collector for it yet. Pick the kind below and fill in the key - Test connection then says what is wrong. Or add it by hand with + Add item on the map; Atlas will check it is up.' };
}

function ctxFor(source) {
  const log = logger(`collector:${source.kind}`);
  return { source, log, secret: (k) => getSecret(`source:${source.id}:${k}`) };
}

export async function runSource(source, { manual = false } = {}) {
  const c = COLLECTORS[source.kind];
  if (!c) return setSourceState(source.id, { status: 'error', error: `No collector for "${source.kind}"` });
  // Already scanning (e.g. "Scan now" right after adding it): wait for that scan and give its result.
  if (running.has(source.id)) return running.get(source.id);
  const job = scan(c, source, manual);
  running.set(source.id, job);
  try { return await job; } finally { running.delete(source.id); }
}

async function scan(c, source, manual) {
  const ctx = ctxFor(source);
  const started = Date.now();
  try {
    const res = await c.collect(ctx);
    const merged = mergeResult(source, res.items || []);
    if (res.security) updateSecurity(source, res.security);
    if (res.devices) { const d = updateDevices(source, res.devices); if (d.new) res.summary += `, ${d.new} new device(s)`; }
    try { linkShares(); } catch (e) { ctx.log.warn(`Storage lines failed: ${e.message}`); }
    try { discoverFlows(); } catch (e) { ctx.log.warn(`Workflow discovery failed: ${e.message}`); }
    const state = setSourceState(source.id, { status: 'ok', last_run: now(), duration_ms: Date.now() - started, summary: res.summary, error: null, hint: null, ...merged });
    ctx.log.info(`Scan finished in ${Date.now() - started} ms: ${res.summary}${merged.added ? `, ${merged.added} new` : ''}${merged.missing ? `, ${merged.missing} missing` : ''}`);
    if (getSourceState(source.id).failing || isActive(`source:${source.id}`)) emitEvent('source_ok', { key: `source:${source.id}`, title: `${source.name} can be read again`, severity: 'info', resolve: true });
    setSourceState(source.id, { failing: false });
    return state;
  } catch (e) {
    const { hintFor } = await import('../log.js');
    ctx.log.error(`Scan of "${source.name}" failed: ${e.message}`, { error: e.message, status: e.status, body: e.body });
    const state = setSourceState(source.id, { status: 'error', last_run: now(), duration_ms: Date.now() - started, error: e.message, hint: hintFor(e.message), failing: true });
    if (!manual) emitEvent('source_error', { key: `source:${source.id}`, title: `Cannot read ${source.name}`, message: `${e.message}\n${hintFor(e.message)}`, severity: 'warning', source_id: source.id });
    return state;
  }
}

/** "Test connection" - read once without saving anything. */
export async function testSource(source, secrets = {}) {
  const c = COLLECTORS[source.kind];
  const ctx = { source, log: logger(`collector:${source.kind}`), secret: (k) => secrets[k] ?? getSecret(`source:${source.id}:${k}`) };
  const { hintFor } = await import('../log.js');
  try {
    const res = await c.collect(ctx);
    return { ok: true, summary: res.summary, sample: (res.items || []).slice(0, 8).map(i => `${i.name} (${i.type})`) };
  } catch (e) { return { ok: false, error: e.message, hint: hintFor(e.message) }; }
}

function categoryFor(item, parent) {
  const cats = store.all('categories');
  for (const t of item.tags || []) {
    const name = t.replace(/^cat[-_]/i, '');
    const hit = cats.find(c => c.id === slug(name) || slug(c.name) === slug(name));
    if (hit && (t.toLowerCase().startsWith('cat') || hit)) return hit.id;
  }
  const known = knownCategory(item);
  if (known && cats.some(c => c.id === known)) return known;
  if (parent?.category_id && parent.category_id !== 'unsorted') return parent.category_id;
  return (cats.find(c => c.id === 'unsorted') || cats.sort((a, b) => (b.sort_order || 0) - (a.sort_order || 0))[0])?.id || null;
}

function accessFor(item) {
  const t = (item.tags || []).map(x => x.toLowerCase());
  if (t.includes('public')) return 'public';
  if (t.includes('tailscale') || t.includes('vpn')) return 'vpn';
  if (item.status === 'stopped') return 'off';
  return 'lan';
}

export function mergeResult(source, items) {
  const actor = `system:collector:${source.kind}`;
  const mine = store.filter('nodes', n => n.source_id === source.id);
  const byRef = new Map(mine.map(n => [n.source_ref, n]));
  const ignored = new Set(store.all('ignored').filter(i => i.source_id === source.id).map(i => i.source_ref));
  const seen = new Set();
  const added = [];
  // Items that describe something already on the map (a Tailscale device that is also a Proxmox
  // guest, a public hostname that points at an app) add details to it instead of making a copy.
  const enriched = new Map(); // ref -> node id
  for (const it of items.filter(i => i.enrich)) {
    const target = findMatch(it.enrich, source.id);
    if (!target) continue;
    enriched.set(it.ref, target.id);
    enrichNode(target, it, actor, source);
    if (it.checks || it.metrics) setLive(target.id, { ...(it.checks ? { checks_src: mergeChecks(getLive(target.id)?.checks_src, it.checks, source.id) } : {}) }, { quiet: true });
  }
  // parents first
  const sorted = [...items].filter(i => !enriched.has(i.ref)).sort((a, b) => (a.parent_ref ? 1 : 0) - (b.parent_ref ? 1 : 0));
  for (const it of sorted) {
    if (!it.ref || ignored.has(it.ref)) continue;
    seen.add(it.ref);
    const parentId = it.parent_ref ? (byRef.get(it.parent_ref)?.id ?? enriched.get(it.parent_ref) ?? null) : (it.parent_id ?? null);
    const parent = parentId ? store.get('nodes', parentId) : null;
    let node = byRef.get(it.ref);
    if (!node) {
      node = store.create('nodes', {
        id: slug(it.name), name: it.name, type_id: it.type, category_id: categoryFor(it, parent), parent_id: parentId,
        site_id: parent?.site_id || 'home', source_id: source.id, source_ref: it.ref,
        vmid: it.vmid || null, description: it.description || '', tags: it.tags || [],
        access: it.access || (parent && it.type === 'docker' ? 'lan' : accessFor(it)),
        expected_state: it.status === 'stopped' ? 'stopped' : it.status === 'idle' ? 'sometimes' : 'running',
        endpoints: (it.endpoints || []).map(e => ({ id: newId('ep-'), probe: true, ...e })),
        fields: it.fields || {}, ports: it.ports || undefined,
        confirmed: false, added_on: now(), first_seen: now(), missing_since: null, locked_fields: [],
      }, actor, `found by ${source.name}`);
      byRef.set(it.ref, node);
      added.push(node);
    } else {
      const locked = new Set(node.locked_fields || []);
      const patch = {};
      const setIf = (k, v) => { if (!locked.has(k) && v !== undefined && !same(node[k], v)) patch[k] = v; };
      setIf('name', it.name);
      setIf('vmid', it.vmid || null);
      setIf('parent_id', parentId);
      if (it.description) setIf('description', it.description);
      setIf('tags', it.tags || []);
      if (it.fields && !locked.has('fields')) { const f = { ...(node.fields || {}), ...it.fields }; if (!same(f, node.fields)) patch.fields = f; }
      if (it.ports !== undefined) setIf('ports', it.ports);
      if (!locked.has('category_id') && (it.tags || []).some(t => /^cat[-_]/i.test(t))) setIf('category_id', categoryFor(it, parent));
      // Still in "New / unsorted" and never sorted by a person: try the list of well-known apps.
      else if (!locked.has('category_id') && node.category_id === 'unsorted' && node.confirmed === false) { const k = categoryFor(it, parent); if (k !== 'unsorted') setIf('category_id', k); }
      if (!locked.has('endpoints')) {
        const fromSrc = it.endpoints?.[0];
        const eps = [...(node.endpoints || [])];
        const i = eps.findIndex(e => e.kind === 'local' && !e.manual);
        if (fromSrc) {
          if (i < 0) eps.unshift({ id: newId('ep-'), probe: true, ...fromSrc });
          else if (eps[i].host !== fromSrc.host || (fromSrc.port && eps[i].port !== fromSrc.port)) eps[i] = { ...eps[i], host: fromSrc.host, port: fromSrc.port ?? eps[i].port };
        }
        if (!same(eps, node.endpoints)) patch.endpoints = eps;
      }
      if (node.missing_since) patch.missing_since = null;
      // Found again: its "no longer found" alert is over.
      resolveAlert(`missing:${node.id}`);
      if (Object.keys(patch).length) node = store.update('nodes', node.id, patch, actor, `changed in ${source.name}`);
    }
    setLive(node.id, {
      source_status: it.status, source_reason: it.status_reason || null, source_state: it.state || null, metrics: it.metrics || null, health: it.health || null, last_seen: now(),
      checks_src: mergeChecks(getLive(node.id)?.checks_src, it.checks || [], source.id),
      ...(it.backup_covered !== undefined ? { last_backup: it.last_backup ?? null, backup_covered: !!it.backup_covered, backup_note: it.backup_note ?? null } : {}),
    }, { quiet: true });
  }
  // Lines between things (e.g. a tunnel → the app it makes public)
  for (const l of res_links(items)) {
    const from = l.from_id || byRef.get(l.from_ref)?.id || enriched.get(l.from_ref);
    const to = l.to_id || byRef.get(l.to_ref)?.id || enriched.get(l.to_ref);
    if (!from || !to || from === to) continue;
    const id = `${from}--${to}--${l.kind || 'local'}`;
    if (!store.get('links', id) && !store.find('links', x => x.from_id === from && x.to_id === to && x.kind === (l.kind || 'local'))) {
      store.create('links', { id, from_id: from, to_id: to, kind: l.kind || 'local', label: l.label || '', source_id: source.id }, actor, `found by ${source.name}`);
    }
  }
  let missing = 0;
  for (const n of mine) {
    if (!seen.has(n.source_ref) && !n.missing_since) {
      store.update('nodes', n.id, { missing_since: now() }, actor, `no longer found in ${source.name}`);
      emitEvent('item_missing', { key: `missing:${n.id}`, title: `${n.name} is no longer found`, message: `${source.name} no longer lists ${n.name}. It stays on the map, marked "missing", until you remove it.`, severity: 'warning', node_id: n.id });
      missing++;
    }
  }
  if (added.length) {
    const names = added.slice(0, 6).map(n => n.name).join(', ') + (added.length > 6 ? ` and ${added.length - 6} more` : '');
    emitEvent('new_item', { title: `${added.length} new item${added.length > 1 ? 's' : ''} found`, message: `${source.name} found: ${names}. They are on the map as "AI guess - is this okay?". Confirm, edit or reject them in AI guesses.`, severity: 'info' });
    for (const n of added) enqueueDescribe(n.id);
  }
  for (const n of store.filter('nodes', x => x.source_id === source.id)) recompute(n.id);
  for (const id of new Set(enriched.values())) recompute(id);
  return { added: added.length, missing };
}

function res_links(items) { return items.flatMap(i => i.links || []); }

function norm(x) { return slug(String(x || '').split('.')[0]); }

/** Find a node from another source (or added by hand) that is the same thing. */
export function findMatch(m, sourceId) {
  const names = (m.names || []).map(norm).filter(Boolean);
  const ips = new Set((m.ips || []).filter(Boolean));
  const hostPorts = m.host_port ? [m.host_port] : [];
  const nodes = store.all('nodes').filter(n => n.source_id !== sourceId && !n.missing_since);
  return nodes.find(n => hostPorts.some(hp => (n.endpoints || []).some(e => e.host === hp.host && (!hp.port || !e.port || Number(e.port) === Number(hp.port)))))
    || nodes.find(n => (n.endpoints || []).some(e => ips.has(e.host)))
    || nodes.find(n => names.includes(norm(n.name)) || names.includes(norm(n.id)));
}

export function mergeChecks(prev = [], next = [], sourceId) {
  const keep = (prev || []).filter(c => c.source_id !== sourceId);
  return [...keep, ...next.map(c => ({ ...c, source_id: sourceId }))];
}

function enrichNode(node, it, actor, source) {
  const locked = new Set(node.locked_fields || []);
  const patch = {};
  if (!locked.has('endpoints') && it.endpoints?.length) {
    const eps = [...(node.endpoints || [])];
    for (const e of it.endpoints) {
      const dup = eps.some(x => x.kind === e.kind && ((e.url && x.url === e.url) || (!e.url && x.host === e.host && (x.port ?? null) === (e.port ?? null))));
      if (!dup) eps.push({ id: newId('ep-'), probe: false, from_source: source.id, ...e });
    }
    if (!same(eps, node.endpoints)) patch.endpoints = eps;
  }
  if (it.fields && !locked.has('fields')) { const f = { ...(node.fields || {}), ...it.fields }; if (!same(f, node.fields)) patch.fields = f; }
  if (it.access === 'public' && !locked.has('access') && node.access !== 'public') patch.access = 'public';
  if (Object.keys(patch).length) store.update('nodes', node.id, patch, actor, `details from ${source.name}`);
}

export function scheduleSources() {
  for (const t of timers.values()) clearInterval(t);
  timers.clear();
  for (const s of store.all('sources')) {
    if (s.enabled === false || !COLLECTORS[s.kind]) continue;
    const every = Math.max(1, Number(s.every_minutes || 5)) * 60000;
    timers.set(s.id, setInterval(() => runSource(s), every).unref());
    setTimeout(() => runSource(store.get('sources', s.id) || s), 1500 + Math.random() * 3000).unref();
  }
}

export function stopSources() { for (const t of timers.values()) clearInterval(t); timers.clear(); }
