// What blocking tools (CrowdSec) report: kept in memory for the Network & Security page, with one
// summary message a day about new blocks - never one message per address.
import { emitEvent } from './alerts.js';
import { now } from './util.js';

const bySource = new Map(); // source id -> { name, at, blocked, community, by_reason, seen:Set, day, today:{count, reasons} }
const dayOf = (d = new Date()) => d.toISOString().slice(0, 10);

export function updateSecurity(source, sec) {
  const prev = bySource.get(source.id);
  const blocked = Array.isArray(sec.blocked) ? sec.blocked : [];
  const s = prev || { seen: null, day: dayOf(), today: { count: 0, reasons: {} } };
  // The first scan only learns what is already blocked; later scans count what is new.
  if (s.seen) for (const b of blocked) if (!s.seen.has(String(b.id ?? b.ip))) { s.today.count++; s.today.reasons[b.reason] = (s.today.reasons[b.reason] || 0) + 1; }
  s.seen = new Set(blocked.map(b => String(b.id ?? b.ip)));
  if (s.day !== dayOf()) {
    if (s.today.count) {
      const top = Object.entries(s.today.reasons).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([r, n]) => `${r} (${n})`).join(', ');
      emitEvent('attack_blocked', { key: `crowdsec:${source.id}:${s.day}`, title: `${source.name}: ${s.today.count} new address(es) blocked on ${s.day}`, message: `Most for: ${top}. Nothing to do - CrowdSec blocked them. See Network & Security for the list.`, severity: 'info', source_id: source.id });
    }
    s.day = dayOf(); s.today = { count: 0, reasons: {} };
  }
  Object.assign(s, { name: source.name, at: now(), blocked, community: Number(sec.community) || 0, by_reason: sec.by_reason || {} });
  bySource.set(source.id, s);
}

export function securityView() {
  const blocked = [];
  for (const [id, s] of bySource) for (const b of s.blocked) blocked.push({ ...b, source: s.name, source_id: id });
  blocked.sort((a, b) => String(b.until || '').localeCompare(String(a.until || '')));
  const reasons = {};
  for (const b of blocked) reasons[b.reason] = (reasons[b.reason] || 0) + 1;
  return {
    sources: [...bySource.entries()].map(([id, s]) => ({ id, name: s.name, at: s.at, blocked: s.blocked.length, community: s.community, today: s.today.count })),
    total: blocked.length, reasons, blocked: blocked.slice(0, 100),
  };
}

export function forgetSecurity(id) { bySource.delete(id); }
