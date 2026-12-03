// The map's data: plain YAML files in the data folder (no database server).
//
//   data/
//     settings.yaml        non-secret settings
//     categories.yaml      groups on the map (editable)
//     types.yaml           kinds of thing, each with its own custom fields (editable)
//     sites.yaml           places (home, a VPS, ...)
//     nodes/<id>.yaml      one file per thing (with its endpoints and custom field values)
//     links.yaml           relationships between nodes (from_id, to_id, kind)
//     flows/<id>.yaml      workflows (steps point at node ids)
//     dashboards.yaml      dashboards and their widgets
//     sources.yaml         systems Atlas reads (keys live in the encrypted secrets store)
//     notify-channels.yaml, notify-rules.yaml, ai-providers.yaml, ignored.yaml
//
// Every record has id + created_at/created_by + updated_at/updated_by. Records point at each other by id only.
// Atlas is the only writer: every change goes through create/update/remove, which also writes the audit log
// and (if enabled) a git commit with the actor.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { config } from './config.js';
import { now, slug, writeFileAtomic, ensureDir, clone, same } from './util.js';
import { audit } from './audit.js';
import { broadcast } from './events.js';
import { logger } from './log.js';
import { DEFAULT_TYPES, DEFAULT_CATEGORIES, DEFAULT_SETTINGS, DEFAULT_DASHBOARDS } from './defaults.js';
import { queueCommit } from './git.js';

const log = logger('store');

export const COLLECTIONS = {
  categories: { file: 'categories.yaml', label: 'category' },
  types: { file: 'types.yaml', label: 'type' },
  sites: { file: 'sites.yaml', label: 'site' },
  nodes: { dir: 'nodes', label: 'item' },
  links: { file: 'links.yaml', label: 'link' },
  flows: { dir: 'flows', label: 'workflow' },
  dashboards: { file: 'dashboards.yaml', label: 'dashboard' },
  sources: { file: 'sources.yaml', label: 'source' },
  channels: { file: 'notify-channels.yaml', label: 'notification channel' },
  rules: { file: 'notify-rules.yaml', label: 'notification rule' },
  ai_providers: { file: 'ai-providers.yaml', label: 'AI provider' },
  ignored: { file: 'ignored.yaml', label: 'ignored item' },
  tasks: { file: 'tasks.yaml', label: 'task' },
};

const db = { settings: {} };
for (const c of Object.keys(COLLECTIONS)) db[c] = new Map();

const AUDIT_FIELDS = ['created_at', 'created_by', 'updated_at', 'updated_by'];

function readYaml(file, fallback) {
  try { return YAML.parse(fs.readFileSync(file, 'utf8')) ?? fallback; } catch (e) {
    if (e.code !== 'ENOENT') log.error(`Could not read ${path.basename(file)}`, e);
    return fallback;
  }
}

function deepMerge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over ?? base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) out[k] = (v && typeof v === 'object' && !Array.isArray(v)) ? deepMerge(base[k] || {}, v) : v;
  return out;
}

export function loadStore() {
  ensureDir(config.dataDir);
  const fresh = !fs.existsSync(path.join(config.dataDir, 'settings.yaml'));
  if (fresh && config.demo) copyDemoData();
  db.settings = deepMerge(DEFAULT_SETTINGS, readYaml(path.join(config.dataDir, 'settings.yaml'), {}));
  for (const [name, c] of Object.entries(COLLECTIONS)) {
    db[name].clear();
    if (c.file) {
      for (const r of readYaml(path.join(config.dataDir, c.file), []) || []) if (r && r.id) db[name].set(r.id, r);
    } else {
      const dir = path.join(config.dataDir, c.dir);
      ensureDir(dir);
      for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.yaml'))) {
        const r = readYaml(path.join(dir, f), null);
        if (r && r.id) db[name].set(r.id, r);
      }
    }
  }
  if (fresh && !config.demo) seedDefaults();
  // 0.8.1: the built-in category names are written in title case ("Edge & Network"). Rename the
  // ones still called by their old built-in name; names you changed yourself are left alone.
  const OLD = { 'Edge & network': 'Edge & Network', 'Storage & photos': 'Storage & Photos', 'AI & agents': 'AI & Agents', 'Home & other': 'Home & Other', 'Build & deploy': 'Build & Deploy' };
  for (const c of all('categories')) if (OLD[c.name]) { try { update('categories', c.id, { name: OLD[c.name] }, 'system:upgrade', 'built-in name in title case'); } catch { /* ignore */ } }
  log.info(`Loaded map data: ${db.nodes.size} items, ${db.links.size} links, ${db.flows.size} workflows`);
}

function copyDemoData() {
  const src = config.demoDataDir;
  const copy = (from, to) => {
    for (const f of fs.readdirSync(from)) {
      const a = path.join(from, f), b = path.join(to, f);
      if (fs.statSync(a).isDirectory()) { ensureDir(b); copy(a, b); } else fs.copyFileSync(a, b);
    }
  };
  copy(src, config.dataDir);
  log.info('Demo mode: copied demo data into the data folder');
}

function seedDefaults() {
  const actor = 'system:setup';
  saveSettings({}, actor);
  for (const t of DEFAULT_TYPES) create('types', t, actor, 'default types');
  for (const c of DEFAULT_CATEGORIES) create('categories', c, actor, 'default categories');
  for (const d of DEFAULT_DASHBOARDS) create('dashboards', d, actor, 'default dashboard');
  create('sites', { id: 'home', name: 'Home' }, actor, 'default site');
  create('rules', { id: 'all', name: 'Everything to every channel', events: ['*'], min_severity: 'info', channel_ids: ['*'] }, actor, 'default rule');
}

// ---------- reading ----------
export const settings = () => db.settings;
export const all = (col) => [...db[col].values()];
export const get = (col, id) => db[col].get(id);
export const find = (col, pred) => all(col).find(pred);
export const filter = (col, pred) => all(col).filter(pred);

// ---------- writing ----------
function persist(col, rec, removed = false) {
  const c = COLLECTIONS[col];
  if (c.dir) {
    const f = path.join(config.dataDir, c.dir, `${rec.id}.yaml`);
    if (removed) { try { fs.unlinkSync(f); } catch { /* already gone */ } }
    else writeFileAtomic(f, YAML.stringify(rec, { lineWidth: 0 }));
  } else {
    writeFileAtomic(path.join(config.dataDir, c.file), YAML.stringify(all(col), { lineWidth: 0 }));
  }
}

function uniqueId(col, base) {
  let id = slug(base), i = 2;
  while (db[col].has(id)) id = `${slug(base)}-${i++}`;
  return id;
}

function diff(before, after) {
  const changes = [];
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const k of keys) {
    if (AUDIT_FIELDS.includes(k)) continue;
    if (!same(before?.[k], after?.[k])) changes.push({ field: k, old: before?.[k] ?? null, new: after?.[k] ?? null });
  }
  return changes;
}

function nameOf(rec) { return rec?.name || rec?.title || rec?.id; }

export function create(col, rec, actor, reason = '') {
  const r = clone(rec);
  r.id = r.id && !db[col].has(r.id) ? r.id : uniqueId(col, r.id || r.name || col);
  const t = now();
  r.created_at = t; r.created_by = actor; r.updated_at = t; r.updated_by = actor;
  db[col].set(r.id, r);
  persist(col, r);
  audit({ actor, action: 'create', collection: col, id: r.id, name: nameOf(r), reason });
  queueCommit(`add ${COLLECTIONS[col].label} ${nameOf(r)}${reason ? ` (${reason})` : ''}`, actor);
  broadcast('data', { col, id: r.id, action: 'create' });
  return r;
}

/** Change some fields. Returns the record (unchanged if nothing differed). */
export function update(col, id, patch, actor, reason = '', { silent = false } = {}) {
  const before = db[col].get(id);
  if (!before) throw Object.assign(new Error(`No ${COLLECTIONS[col].label} with id ${id}`), { status: 404 });
  const after = { ...clone(before), ...clone(patch), id };
  for (const f of AUDIT_FIELDS) after[f] = before[f];
  for (const [k, v] of Object.entries(after)) if (v === undefined) delete after[k];
  const changes = diff(before, after);
  if (!changes.length) return before;
  if (!silent) { after.updated_at = now(); after.updated_by = actor; }
  db[col].set(id, after);
  persist(col, after);
  if (silent) return after;
  audit({ actor, action: 'update', collection: col, id, name: nameOf(after), changes, reason });
  queueCommit(`update ${COLLECTIONS[col].label} ${nameOf(after)}: ${changes.map(c => c.field).join(', ')}${reason ? ` (${reason})` : ''}`, actor);
  broadcast('data', { col, id, action: 'update' });
  return after;
}

export function remove(col, id, actor, reason = '') {
  const before = db[col].get(id);
  if (!before) return false;
  db[col].delete(id);
  persist(col, before, true);
  audit({ actor, action: 'delete', collection: col, id, name: nameOf(before), reason });
  queueCommit(`remove ${COLLECTIONS[col].label} ${nameOf(before)}${reason ? ` (${reason})` : ''}`, actor);
  broadcast('data', { col, id, action: 'delete' });
  // keep references tidy
  if (col === 'nodes') {
    for (const l of all('links')) if (l.from_id === id || l.to_id === id) remove('links', l.id, actor, 'item removed');
    for (const n of all('nodes')) if (n.parent_id === id) update('nodes', n.id, { parent_id: null }, actor, 'parent removed');
  }
  return true;
}

export function saveSettings(patch, actor) {
  const before = clone(db.settings);
  db.settings = deepMerge(db.settings, patch);
  const changes = diff({ s: before }, { s: db.settings }).length ? flatDiff(before, db.settings) : [];
  writeFileAtomic(path.join(config.dataDir, 'settings.yaml'), YAML.stringify(db.settings, { lineWidth: 0 }));
  if (changes.length || actor === 'system:setup') {
    audit({ actor, action: 'update', collection: 'settings', id: 'settings', name: 'Settings', changes });
    queueCommit(`update settings: ${changes.map(c => c.field).join(', ') || 'initial'}`, actor);
    broadcast('data', { col: 'settings', action: 'update' });
  }
  return db.settings;
}

function flatDiff(a, b, prefix = '') {
  const out = [];
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    const p = prefix ? `${prefix}.${k}` : k;
    const x = a?.[k], y = b?.[k];
    if (x && y && typeof x === 'object' && typeof y === 'object' && !Array.isArray(x)) out.push(...flatDiff(x, y, p));
    else if (!same(x, y)) out.push({ field: p, old: x ?? null, new: y ?? null });
  }
  return out;
}

// ---------- helpers on nodes ----------
export const children = (id) => filter('nodes', n => n.parent_id === id);
export function linksOf(id) { return filter('links', l => l.from_id === id || l.to_id === id); }

/** Lock fields a person typed by hand, so collectors and AI never overwrite them. */
export function lockFields(node, fields) {
  return [...new Set([...(node.locked_fields || []), ...fields])];
}
