// Devices seen on the network (from Pi-hole and, later, other sources). These are NOT all put on the
// map - a home has dozens of phones, TVs and plugs. They are listed on the Devices page, matched to
// map items by IP, and Atlas tells you when one it has never seen before turns up.
//
// Kept in <config>/devices.json because it changes all the time and says a lot about the household.
import path from 'node:path';
import { config } from './config.js';
import { readJson, writeJson, now } from './util.js';
import * as store from './store.js';
import { emitEvent } from './alerts.js';
import { broadcast } from './events.js';

const file = () => path.join(config.configDir, 'devices.json');
let db = null;

function load() {
  if (!db) db = readJson(file(), { devices: {}, baseline: {} });
  return db;
}
function save() { writeJson(file(), db); }

function nodeFor(ips) {
  const set = new Set(ips);
  return store.all('nodes').find(n => (n.endpoints || []).some(e => set.has(e.host)));
}

/** Merge one scan. The very first scan of a source only learns what is there (no alerts). */
export function updateDevices(source, list) {
  load();
  const first = !db.baseline[source.id];
  const fresh = [];
  for (const d of list) {
    const prev = db.devices[d.key];
    const node = nodeFor(d.ips);
    const rec = {
      ...(prev || { id: d.key, first_seen: d.first_seen || now(), known: first, label: '' }),
      mac: d.mac || prev?.mac || '', ips: d.ips, names: [...new Set([...(d.names || []), ...(prev?.names || [])])].slice(0, 5),
      vendor: d.vendor || prev?.vendor || '', last_seen: d.last_seen || prev?.last_seen || null, queries: d.queries ?? prev?.queries ?? 0,
      source_id: source.id, node_id: node?.id || prev?.node_id || null,
    };
    if (!prev && !first && !rec.node_id) fresh.push(rec);
    db.devices[d.key] = rec;
  }
  db.baseline[source.id] = true;
  save();
  for (const d of fresh.slice(0, 10)) {
    emitEvent('new_device', {
      key: `device:${d.id}`, severity: 'info',
      title: `New device on your network: ${d.names[0] || d.ips[0]}`,
      message: `${d.ips.join(', ')}${d.vendor ? ` · made by ${d.vendor}` : ''}${d.mac ? ` · ${d.mac}` : ''}. If you don't know it, check your router. Mark it as known on the Devices page.`,
    });
  }
  if (fresh.length > 10) emitEvent('new_device', { key: `device:batch:${Date.now()}`, title: `${fresh.length - 10} more new devices on your network`, message: 'See the Devices page.', severity: 'info' });
  if (fresh.length) broadcast('devices', { changed: true });
  return { total: list.length, new: fresh.length };
}

export function listDevices() {
  load();
  const nodes = new Map(store.all('nodes').map(n => [n.id, n]));
  return Object.values(db.devices)
    .map(d => ({ ...d, node_name: d.node_id ? nodes.get(d.node_id)?.name || null : null }))
    .sort((a, b) => (a.known === b.known ? 0 : a.known ? 1 : -1) || String(b.last_seen || '').localeCompare(String(a.last_seen || '')));
}

export function unknownCount() {
  load();
  return Object.values(db.devices).filter(d => !d.known && !d.node_id).length;
}

export function updateDevice(id, patch) {
  load();
  const d = db.devices[id];
  if (!d) return null;
  if (patch.known !== undefined) d.known = !!patch.known;
  if (patch.label !== undefined) d.label = String(patch.label).slice(0, 80);
  if (patch.node_id !== undefined) d.node_id = patch.node_id;
  save();
  broadcast('devices', { changed: true });
  return d;
}

export function removeDevice(id) { load(); delete db.devices[id]; save(); }

/** For tests and demo mode. */
export function resetDevices(data) { db = data || { devices: {}, baseline: {} }; save(); }
