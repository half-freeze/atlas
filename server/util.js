// Small shared helpers.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const now = () => new Date().toISOString();

export function slug(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
    .trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 48) || 'item';
}

export function newId(prefix = '') {
  return prefix + crypto.randomBytes(5).toString('hex');
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/** Write a file atomically (write to .tmp, then rename) so a crash never leaves half a file. */
export function writeFileAtomic(file, content) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function writeJson(file, data) {
  writeFileAtomic(file, JSON.stringify(data, null, 2));
}

export function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }

export function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/** Is this IP address in a private / local range? */
export function isPrivateHost(host) {
  if (!host) return false;
  const h = host.replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home.arpa') || h.endsWith('.ts.net')) return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
  }
  return h === '::1' || h.startsWith('fd') || h.startsWith('fe80');
}

export function hostOf(url) {
  try { return new URL(url).hostname; } catch { return String(url || '').split(':')[0]; }
}

/** Compare two plain values for equality (deep, JSON based). */
export function same(a, b) { return JSON.stringify(a ?? null) === JSON.stringify(b ?? null); }

/** Is time `d` (Date) inside "HH:MM"–"HH:MM" (may cross midnight)? */
export function inTimeRange(d, from, to) {
  if (!from || !to) return false;
  const mins = d.getHours() * 60 + d.getMinutes();
  const [fh, fm] = from.split(':').map(Number); const [th, tm] = to.split(':').map(Number);
  const f = fh * 60 + fm, t = th * 60 + tm;
  return f <= t ? mins >= f && mins < t : mins >= f || mins < t;
}
