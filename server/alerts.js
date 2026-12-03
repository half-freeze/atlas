// Alerts: what needs attention now, plus sending messages through the chosen channels.
import path from 'node:path';
import fs from 'node:fs';
import { config } from './config.js';
import { readJson, writeJson, now, newId, inTimeRange, ensureDir } from './util.js';
import * as store from './store.js';
import { broadcast } from './events.js';
import { logger } from './log.js';
import { deliver } from './notify/index.js';
import { config as appConfig } from './config.js';

const log = logger('alerts');
const active = new Map(); // key -> alert
const lastSent = new Map();
const held = [];
const file = () => path.join(config.configDir, 'alerts.json');
const histFile = () => path.join(config.configDir, 'alerts-history.jsonl');

export const EVENTS = [
  { id: 'node_down', label: 'Something is down', severity: 'critical' },
  { id: 'node_up', label: 'Something is back up', severity: 'info' },
  { id: 'new_item', label: 'New item found', severity: 'info' },
  { id: 'item_missing', label: 'Item no longer found', severity: 'warning' },
  { id: 'guess_reminder', label: '"AI guess" reminder (day 7)', severity: 'info' },
  { id: 'source_error', label: 'A source cannot be read', severity: 'warning' },
  { id: 'source_ok', label: 'A source can be read again', severity: 'info' },
  { id: 'login_failed', label: 'Repeated failed logins to Atlas', severity: 'warning' },
  { id: 'disk_full', label: 'Disk or pool almost full', severity: 'warning' },
  { id: 'cert_expiring', label: 'HTTPS certificate expiring', severity: 'warning' },
  { id: 'backup_old', label: 'Backup is too old', severity: 'warning' },
  { id: 'backup_failed', label: 'Backup or sync job failed', severity: 'critical' },
  { id: 'check_failed', label: 'Other check failed (pool health, key expiry, tunnel…)', severity: 'warning' },
  { id: 'new_device', label: 'New device on the network', severity: 'info' },
  { id: 'workflow_failed', label: 'A workflow failed', severity: 'critical' },
  { id: 'new_port', label: 'New open port on a machine (agent)', severity: 'warning' },
  { id: 'new_login', label: 'Atlas login from a new address', severity: 'info' },
  { id: 'disk_reconnected', label: 'A disk dropped and came back (USB / cable)', severity: 'warning' },
  { id: 'disk_gone', label: 'A disk is gone', severity: 'critical' },
  { id: 'attack_blocked', label: 'CrowdSec blocked new addresses (one summary a day)', severity: 'info' },
  { id: 'test', label: 'Test message', severity: 'info' },
];
const SEV = { info: 1, warning: 2, critical: 3 };
const PERSISTENT = new Set(['disk_gone', 'node_down', 'source_error', 'item_missing', 'login_failed', 'disk_full', 'cert_expiring', 'backup_old', 'backup_failed', 'check_failed', 'workflow_failed']);

export function initAlerts() {
  for (const a of readJson(file(), [])) active.set(a.key, a);
}
function save() { writeJson(file(), [...active.values()]); }

export function activeAlerts() { return [...active.values()].sort((a, b) => (SEV[b.severity] - SEV[a.severity]) || b.since.localeCompare(a.since)); }

export function alertHistoryPage({ page = 1, per = 25 } = {}) {
  const all = alertHistory(1e9);
  const pages = Math.max(1, Math.ceil(all.length / per));
  const p = Math.min(Math.max(1, page), pages);
  return { entries: all.slice((p - 1) * per, p * per), total: all.length, page: p, pages, per };
}

export function alertHistory(limit = 200) {
  try { return fs.readFileSync(histFile(), 'utf8').trim().split('\n').reverse().slice(0, limit).map(l => JSON.parse(l)); } catch { return []; }
}

export function ackAlert(key, actor) {
  const a = active.get(key); if (!a) return null;
  a.acked_by = actor; a.acked_at = now(); save(); broadcast('alerts', activeAlerts()); return a;
}

/**
 * Something happened. Persistent events (down, errors) become active alerts until resolved;
 * all events may be sent to notification channels according to the rules.
 */
export function emitEvent(event, { key, title, message = '', severity, node_id, source_id, resolve = false } = {}) {
  const ev = EVENTS.find(e => e.id === event);
  severity = severity || ev?.severity || 'info';
  const entry = { id: newId('al-'), key: key || `${event}:${Date.now()}`, event, title, message, severity, node_id, source_id, since: now() };
  if (resolve && key && active.has(key)) { active.delete(key); save(); }
  if (PERSISTENT.has(event) && !resolve) {
    if (active.has(entry.key)) return; // already known
    active.set(entry.key, entry); save();
  }
  try { ensureDir(config.configDir); fs.appendFileSync(histFile(), JSON.stringify(entry) + '\n'); } catch { /* ignore */ }
  broadcast('alerts', activeAlerts());
  log[severity === 'critical' ? 'warn' : 'info'](`${title}${message ? ` - ${message.split('\n')[0]}` : ''}`);
  notify(event, entry);
}

/** A check is fine again: drop its alert quietly (no message is sent). */
export function resolveAlert(key) {
  if (!active.has(key)) return false;
  active.delete(key); save(); broadcast('alerts', activeAlerts());
  return true;
}

export function isActive(key) { return active.has(key); }

/** Add what was learned later (e.g. the host's kernel errors) to an open alert. Sends nothing. */
export function addEvidence(key, text) {
  const a = active.get(key);
  if (!a || !text || String(a.message || '').includes(text)) return false;
  const base = String(a.message || '').split('\n\nOn ')[0];
  a.message = `${base}\n\n${text}`;
  save(); broadcast('alerts', activeAlerts());
  return true;
}

function matches(rule, event, severity) {
  if (rule.enabled === false) return false;
  const evOk = !rule.events?.length || rule.events.includes('*') || rule.events.includes(event);
  return evOk && SEV[severity] >= SEV[rule.min_severity || 'info'];
}

export async function notify(event, entry, { force = false } = {}) {
  const s = store.settings().notifications || {};
  const channels = store.all('channels').filter(c => c.enabled !== false);
  if (!channels.length) return [];
  const targets = new Set();
  for (const r of store.all('rules')) {
    if (!matches(r, event, entry.severity)) continue;
    for (const cid of r.channel_ids || []) {
      if (cid === '*') channels.forEach(c => targets.add(c.id)); else targets.add(cid);
    }
  }
  if (force) channels.forEach(c => targets.add(c.id));
  if (!targets.size) return [];
  // quiet hours hold everything except critical
  if (!force && s.quiet?.enabled && entry.severity !== 'critical' && inTimeRange(new Date(), s.quiet.from, s.quiet.to)) {
    held.push({ event, entry, targets: [...targets] });
    return [];
  }
  // don't repeat the same alert too often
  const rk = `${entry.key}`;
  if (!force && lastSent.has(rk) && Date.now() - lastSent.get(rk) < (s.repeat_minutes || 240) * 60000 && entry.event !== 'node_up') return [];
  lastSent.set(rk, Date.now());
  return sendTo([...targets], entry);
}

async function sendTo(ids, entry) {
  const results = [];
  if (appConfig.demo) { log.info(`Demo mode: would send "${entry.title}" to ${ids.length} channel(s)`); return ids.map(id => ({ id, ok: true, demo: true })); }
  for (const id of ids) {
    const ch = store.get('channels', id);
    if (!ch) continue;
    try { await deliver(ch, entry); results.push({ id, ok: true }); log.debug(`Sent "${entry.title}" via ${ch.name}`); }
    catch (e) { results.push({ id, ok: false, error: e.message }); logger(`notify:${ch.kind}`).error(`Sending via "${ch.name}" failed: ${e.message}`, { error: e.message, body: e.body }); }
  }
  return results;
}

export async function releaseHeld() {
  const s = store.settings().notifications || {};
  if (!held.length || (s.quiet?.enabled && inTimeRange(new Date(), s.quiet.from, s.quiet.to))) return;
  const items = held.splice(0);
  const summary = { key: `held:${Date.now()}`, title: `${items.length} message${items.length > 1 ? 's' : ''} from quiet hours`, message: items.map(i => `• ${i.entry.title}`).join('\n'), severity: 'info' };
  await sendTo([...new Set(items.flatMap(i => i.targets))], summary);
}

export async function testChannel(ch) {
  await deliver(ch, { title: 'Homelab Atlas test message', message: 'If you can read this, the channel works.', severity: 'info', event: 'test', since: now() });
}
