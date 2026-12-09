// System log: what Atlas did and what went wrong, so any error can be traced from Settings → System Log.
// Lines are JSON, one file per day in <config>/logs, kept for `retentionDays`. Secrets are always masked.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { ensureDir, now } from './util.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const dir = path.join(config.configDir, 'logs');
const ring = [];            // last lines in memory, for the live view
const RING_MAX = 3000;
const listeners = new Set();
const secretValues = new Set();
let buffer = [];
let flushTimer = null;
let minLevel = 'info';
const debugUntil = new Map(); // component -> timestamp (debug switched on for 1 hour)
let retentionDays = 14;
let maxBytes = 50 * 1024 * 1024;

export const HINTS = [
  [/\bntfy:/i, 'Notification apps check who may send: the login (or token) and the topic must both be right. The message above says which one is wrong.'],
  [/TrueNAS[^]*(403|forbidden)/i, 'TrueNAS 25.04 and newer refuse read-only keys on their old REST API. Atlas 0.9.2 and newer use the new API, which accepts them - update Atlas (Settings → System → Update now).'],
  [/revoke/i, 'TrueNAS throws away a key that was sent over plain http. In TrueNAS: Credentials → Users → atlas → API Keys → Reset, then paste the new key in Atlas with an https:// address.'],
  [/401|unauthori[sz]ed|authentication/i, 'The key or password was refused. It may be wrong, expired or revoked. Open Settings → Sources (or the channel/provider) and use Replace key.'],
  [/403|forbidden|permission/i, 'Logged in, but this login or key is not allowed to do this. Give it the rights it needs (for Proxmox: the role PVEAuditor) and try again.'],
  [/ECONNREFUSED/i, 'Nothing is listening at that address and port. Check the port number and that the app is running.'],
  [/EAI_AGAIN|DNS lookup failed/i, 'A short DNS hiccup: this machine could not look up the name just now. It is tried again on the next scan. If it keeps happening, check this machine\'s DNS server (e.g. Pi-hole).'],
  [/ENOTFOUND/i, 'The name could not be found. Check the address for typos, or use the IP address instead.'],
  [/ETIMEDOUT|timeout|aborted/i, 'No answer in time. The machine may be off, asleep, or a firewall is blocking it.'],
  [/certificate|self[- ]signed|UNABLE_TO_VERIFY|CERT_/i, 'The HTTPS certificate is self-signed or not trusted. Turn off "Verify HTTPS certificate" for this source, or install a proper certificate.'],
  [/ECONNRESET|socket hang up/i, 'The connection was cut. Check if the address should be http:// or https://.'],
];

export function hintFor(text) {
  for (const [re, hint] of HINTS) if (re.test(text || '')) return hint;
  return '';
}

export function configureLog({ level, retention, maxMb } = {}) {
  if (level && LEVELS[level]) minLevel = level;
  if (retention) retentionDays = Number(retention);
  if (maxMb) maxBytes = Number(maxMb) * 1024 * 1024;
}

export function setDebug(component, minutes = 60) {
  debugUntil.set(component, Date.now() + minutes * 60000);
}

/** Tell the log about a secret value so it is never written out. */
export function registerSecret(v) {
  if (v && String(v).length >= 6) secretValues.add(String(v));
}

const SECRET_KEYS = /pass(word)?|secret|token|api[_-]?key|authorization|cookie|private/i;

export function redact(value, depth = 0) {
  if (value == null || depth > 6) return value;
  if (typeof value === 'string') {
    let s = value;
    for (const v of secretValues) if (s.includes(v)) s = s.split(v).join('••••');
    s = s.replace(/(PVEAPIToken=[^=\s]+=)[\w-]+/g, '$1••••').replace(/(Bearer\s+)[\w.\-~+/=]+/gi, '$1••••');
    return s;
  }
  if (Array.isArray(value)) return value.map(v => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEYS.test(k) && v ? '••••' : redact(v, depth + 1);
    return out;
  }
  return value;
}

function enabled(level, component) {
  if (LEVELS[level] >= LEVELS[minLevel]) return true;
  const until = debugUntil.get(component);
  if (until && until > Date.now()) return true;
  if (until) debugUntil.delete(component);
  return false;
}

export function log(level, component, message, details) {
  if (!enabled(level, component)) return;
  const entry = { t: now(), level, component, msg: redact(String(message)) };
  if (details !== undefined) entry.details = redact(details instanceof Error ? { error: details.message, stack: details.stack } : details);
  if (level === 'error' || level === 'warn') {
    const hint = hintFor(`${message} ${JSON.stringify(entry.details || '')}`);
    if (hint) entry.hint = hint;
  }
  ring.push(entry);
  if (ring.length > RING_MAX) ring.splice(0, ring.length - RING_MAX);
  buffer.push(entry);
  // Written in batches to spare the disk; errors are written straight away.
  if (level === 'error') flush(); else if (!flushTimer) flushTimer = setTimeout(flush, 5000);
  for (const fn of listeners) { try { fn(entry); } catch { /* ignore */ } }
  if (process.env.ATLAS_LOG_STDOUT !== '0') {
    const line = `${entry.t} ${level.toUpperCase().padEnd(5)} [${component}] ${entry.msg}`;
    (level === 'error' ? console.error : console.log)(line);
  }
}

export const logger = (component) => ({
  debug: (m, d) => log('debug', component, m, d),
  info: (m, d) => log('info', component, m, d),
  warn: (m, d) => log('warn', component, m, d),
  error: (m, d) => log('error', component, m, d),
});

function fileFor(date) { return path.join(dir, `atlas-${date}.log`); }

export function flush() {
  clearTimeout(flushTimer); flushTimer = null;
  if (!buffer.length) return;
  try {
    ensureDir(dir);
    const byDay = {};
    for (const e of buffer) (byDay[e.t.slice(0, 10)] ||= []).push(JSON.stringify(e));
    for (const [day, lines] of Object.entries(byDay)) {
      const f = fileFor(day);
      let size = 0; try { size = fs.statSync(f).size; } catch { /* new file */ }
      if (size < maxBytes) fs.appendFileSync(f, lines.join('\n') + '\n');
    }
  } catch (e) { console.error('log write failed', e.message); }
  buffer = [];
}

export function cleanupLogs() {
  try {
    ensureDir(dir);
    const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString().slice(0, 10);
    for (const f of fs.readdirSync(dir)) {
      const m = f.match(/^atlas-(\d{4}-\d{2}-\d{2})\.log$/);
      if (m && m[1] < cutoff) fs.unlinkSync(path.join(dir, f));
    }
  } catch { /* ignore */ }
}

/** Read log lines with filters, newest first. */
export function queryLogs({ level, component, q, from, to, limit = 500 } = {}) {
  flush();
  const minL = LEVELS[level] || 0;
  const out = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.log')).sort().reverse(); } catch { /* none */ }
  const ql = q ? q.toLowerCase() : '';
  const okAfter = new Map();
  for (const f of files) {
    const day = f.slice(6, 16);
    if (from && day < from.slice(0, 10)) break;
    if (to && day > to.slice(0, 10)) continue;
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').reverse();
    for (const line of lines) {
      if (!line) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      // Newest first: remember the earliest success seen so far per part, so an error can say
      // "working again at …" when the same part worked after it.
      if (isSuccess(e)) okAfter.set(e.component, e.t);
      else if (e.level === 'error' && okAfter.has(e.component)) e = { ...e, fixed_at: okAfter.get(e.component) };
      if (LEVELS[e.level] < minL) continue;
      if (component && !e.component.startsWith(component)) continue;
      if (from && e.t < from) continue;
      if (to && e.t > to) continue;
      if (ql && !(`${e.msg} ${e.component} ${JSON.stringify(e.details || '')}`.toLowerCase().includes(ql))) continue;
      out.push(e);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** A line that says a part worked: an info line that is not about a failure. */
function isSuccess(e) { return e.level === 'info' && !/\b(fail|error|refused|cannot|could not)/i.test(e.msg || ''); }

/** Errors of the last hour that are still a problem: the same part has not worked since. */
export function recentErrors(minutes = 60) {
  const since = new Date(Date.now() - minutes * 60000).toISOString();
  const lastOk = new Map();
  for (const e of ring) if (isSuccess(e)) lastOk.set(e.component, e.t);
  return ring.filter(e => e.level === 'error' && e.t >= since && !(lastOk.get(e.component) > e.t)).length;
}

export function onLog(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function components() {
  return [...new Set(ring.map(e => e.component))].sort();
}
