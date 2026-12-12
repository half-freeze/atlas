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
let pending = []; let pendingTimer = null; let pendingStart = 0; // alerts waiting a moment to go out together
const file = () => path.join(config.configDir, 'alerts.json');
const histFile = () => path.join(config.configDir, 'alerts-history.jsonl');
const sentFile = () => path.join(config.configDir, 'alerts-sent.json');
const WEEK = 7 * 24 * 3600000;
// Things that stay true for days (an old backup, a failed service, a missing item): one message,
// then quiet for a week - even if the alert closes and opens again (a service that fails every night).
// If it is still open and not marked Seen after a week, one reminder.
const ONCE_A_WEEK = new Set(['backup_old', 'check_failed', 'item_missing', 'disk_full', 'cert_expiring']);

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
  for (const [k, t] of Object.entries(readJson(sentFile(), {}))) if (Date.now() - t < 2 * WEEK) lastSent.set(k, t);
}
function saveSent() { try { writeJson(sentFile(), Object.fromEntries([...lastSent].filter(([, t]) => Date.now() - t < 2 * WEEK))); } catch { /* ignore */ } }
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
export function emitEvent(event, { key, title, message = '', severity, node_id, source_id, parent_id, resolve = false } = {}) {
  const ev = EVENTS.find(e => e.id === event);
  severity = severity || ev?.severity || 'info';
  const entry = { id: newId('al-'), key: key || `${event}:${Date.now()}`, event, title, message, severity, node_id, source_id, ...(parent_id ? { parent_id } : {}), since: now() };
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

/** The open alert's words changed (a backup that was 2 days old is now 5): update it quietly. Sends nothing. */
export function updateAlert(key, { title, message }) {
  const a = active.get(key);
  if (!a) return false;
  if ((title == null || a.title === title) && (message == null || a.message === message)) return false;
  if (title != null) a.title = title;
  if (message != null) a.message = message;
  a.updated_at = now(); save(); broadcast('alerts', activeAlerts());
  return true;
}

/** Still open and not marked Seen a week after its last message: send one reminder (then again a week later). */
export function remindOpen() {
  const out = [];
  for (const a of active.values()) {
    if (!ONCE_A_WEEK.has(a.event) || a.acked_at) continue;
    const last = lastSent.get(a.key) || Date.parse(a.since);
    if (Date.now() - last < WEEK) continue;
    const days = Math.round((Date.now() - Date.parse(a.since)) / 86400000);
    out.push(a.key);
    notify(a.event, { ...a, title: `Still open after ${days} days: ${a.title}` }, { reminder: true });
  }
  return out;
}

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

export async function notify(event, entry, { force = false, reminder = false } = {}) {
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
  const gap = ONCE_A_WEEK.has(entry.event) && !reminder ? WEEK : (s.repeat_minutes || 240) * 60000;
  if (!force && lastSent.has(rk) && Date.now() - lastSent.get(rk) < gap && entry.event !== 'node_up') {
    if (gap === WEEK) log.debug(`Not sent again (already sent this week): ${entry.title}`);
    return [];
  }
  lastSent.set(rk, Date.now()); saveSent();
  // Alerts that come close together go out as one message per channel (a stopped container with
  // 20 apps inside is one message, not 21). 0 seconds = send each one at once.
  // Collect: send when no new alert has come for a minute (the burst is over), and at the latest
  // after the set time (default 3 minutes) - so a big burst that keeps coming is still one message.
  const maxWait = force ? 0 : Number(s.group_seconds ?? 180);
  if (maxWait > 0) {
    pending.push({ entry, targets: [...targets] });
    if (!pendingStart) pendingStart = Date.now();
    const settle = Math.min(60, maxWait) * 1000;
    const left = Math.max(0, pendingStart + maxWait * 1000 - Date.now());
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => { flushPending().catch(e => log.error(`Sending grouped alerts failed: ${e.message}`)); }, Math.min(settle, left));
    pendingTimer.unref?.();
    return [];
  }
  return sendTo([...targets], entry);
}

const SEV_ORDER = { critical: 3, warning: 2, info: 1 };
const firstLine = (t) => String(t || '').split('\n')[0];

/** What a batch of alerts boils down to: drop what is said elsewhere, then one entry (or the one left). */
export function groupEntries(entries) {
  let list = [...entries];
  const downIds = new Set(list.filter(e => e.event === 'node_down' && e.node_id).map(e => e.node_id));
  const upIds = new Set(list.filter(e => e.event === 'node_up' && e.node_id).map(e => e.node_id));
  // went down and came back inside the same minute: one line, not two messages
  const blips = [...downIds].filter(id => upIds.has(id));
  list = list.filter(e => !(blips.includes(e.node_id) && (e.event === 'node_down' || e.event === 'node_up')));
  // something inside a machine that is down in the same batch: the machine's alert already lists it
  const parentOf = (e) => e.parent_id || (e.node_id && store.get('nodes', e.node_id)?.parent_id) || null;
  list = list.filter(e => !(e.event === 'node_down' && downIds.has(parentOf(e))) && !(e.event === 'node_up' && downIds.has(parentOf(e))));
  const blipEntries = blips.map(id => ({ event: 'blip', severity: 'info', title: `${store.get('nodes', id)?.name || id} was down for a moment and is back` }));
  const all = [...list, ...blipEntries];
  if (all.length <= 1) return all[0] ? [all[0].event === 'blip' ? { ...all[0], key: `blip:${Date.now()}`, message: '' } : all[0]] : [];
  const down = all.filter(e => e.event === 'node_down');
  const back = all.filter(e => e.event === 'node_up' || e.event === 'blip');
  const other = all.filter(e => !down.includes(e) && !back.includes(e)).sort((a, b) => SEV_ORDER[b.severity] - SEV_ORDER[a.severity]);
  const worst = all.reduce((w, e) => (SEV_ORDER[e.severity] > SEV_ORDER[w] ? e.severity : w), 'info');
  const parts = [down.length && `${down.length} down`, back.length && `${back.length} back`, other.length && `${other.length} other`].filter(Boolean);
  const MAX = 25; let shown = 0;
  const line = (e) => { if (shown >= MAX) return null; shown++; const d = String(e.message || '').split('\n').filter(Boolean); return `• ${e.title}${d[0] ? `\n   ${d[0]}` : ''}${d.find(x => /^Inside it/.test(x)) ? `\n   ${d.find(x => /^Inside it/.test(x))}` : ''}`; };
  const section = (name, items) => items.length ? `${name} (${items.length})\n${items.map(line).filter(Boolean).join('\n')}` : '';
  const body = [section('DOWN', down), section('BACK', back), section('ALSO', other)].filter(Boolean).join('\n\n');
  const more = all.length - shown;
  // phone apps cut long messages (ntfy, Telegram: about 4000 characters) - keep well under that
  let text = body; if (text.length > 3400) text = `${text.slice(0, 3400).replace(/\n[^\n]*$/, '')}\n…`;
  return [{ key: `group:${Date.now()}`, event: 'group', severity: worst, title: `Homelab: ${parts.join(', ')}`, message: `${text}${more > 0 ? `\n\n…and ${more} more - open Atlas → Alerts` : ''}`, since: now() }];
}

async function flushPending() {
  pendingTimer = null; pendingStart = 0;
  const batch = pending.splice(0);
  if (!batch.length) return;
  // one message per channel, with what that channel is meant to get
  const byChannel = new Map();
  for (const { entry, targets } of batch) for (const id of targets) { if (!byChannel.has(id)) byChannel.set(id, []); byChannel.get(id).push(entry); }
  for (const [id, entries] of byChannel) for (const e of groupEntries(entries)) await sendTo([id], e);
}

let testSender = null;
/** Tests only: catch what would be sent. */
export function __setSender(fn) { testSender = fn; }

async function sendTo(ids, entry) {
  if (testSender) return testSender(ids, entry);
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
