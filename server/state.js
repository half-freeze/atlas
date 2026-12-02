// Live state: is each thing up right now, its load, and short history for graphs.
// This changes every minute, so it is NOT stored in the data folder or git. It lives in memory and in
// <config>/metrics.json (written every 5 minutes, hourly summaries kept for `retention_days`).
import path from 'node:path';
import { config } from './config.js';
import { readJson, writeJson, now } from './util.js';
import { broadcast } from './events.js';

const live = new Map();        // nodeId -> { status, ms, cpu, mem, ... }
const sources = new Map();     // sourceId -> { status, last_run, error, ... }
const minute = new Map();      // nodeId -> [{t, up, ms, cpu, mem}] (last 24 h)
let hourly = {};               // nodeId -> [{h, up, n, ms, cpu, mem}] (last N days)
const file = () => path.join(config.configDir, 'metrics.json');

export function initState() {
  const saved = readJson(file(), {});
  hourly = saved.hourly || {};
  for (const [id, s] of Object.entries(saved.live || {})) live.set(id, s);
}

export function saveState(retentionDays = 30) {
  const cutoff = Date.now() - retentionDays * 86400000;
  for (const id of Object.keys(hourly)) hourly[id] = hourly[id].filter(x => Date.parse(x.h) >= cutoff);
  writeJson(file(), { saved_at: now(), live: Object.fromEntries(live), hourly });
}

export function getLive(id) { return live.get(id); }
export function allLive() { return Object.fromEntries(live); }

/** Merge new facts about a node into its live state. */
export function setLive(id, patch, { quiet = false } = {}) {
  const prev = live.get(id) || {};
  const next = { ...prev, ...patch, updated_at: now() };
  live.set(id, next);
  if (!quiet) broadcast('live', { id, live: next });
  return { prev, next };
}

export function dropLive(id) { live.delete(id); minute.delete(id); delete hourly[id]; }

export function sample(id, s) {
  const t = new Date();
  const arr = minute.get(id) || [];
  arr.push({ t: t.toISOString(), ...s });
  while (arr.length > 1440) arr.shift();
  minute.set(id, arr);
  const h = new Date(t); h.setMinutes(0, 0, 0);
  const hk = h.toISOString();
  const hs = (hourly[id] ||= []);
  let last = hs[hs.length - 1];
  if (!last || last.h !== hk) { last = { h: hk, n: 0, up: 0, ms: 0, cpu: 0, mem: 0 }; hs.push(last); }
  last.n++; last.up += s.up ? 1 : 0;
  if (s.ms != null) last.ms += s.ms;
  if (s.cpu != null) last.cpu += s.cpu;
  if (s.mem != null) last.mem += s.mem;
}

/** Uptime bars: share of good checks per bucket (24 x 1 h, or 30 x 1 day). */
export function history(id, range = '24h') {
  const hs = hourly[id] || [];
  if (range === '24h') {
    const out = [];
    for (let i = 23; i >= 0; i--) {
      const h = new Date(); h.setMinutes(0, 0, 0); h.setHours(h.getHours() - i);
      const x = hs.find(e => e.h === h.toISOString());
      out.push(x ? { t: x.h, up: x.up / x.n, ms: x.ms / x.n, cpu: x.cpu / x.n, mem: x.mem / x.n } : { t: h.toISOString(), up: null });
    }
    return out;
  }
  const days = range === '7d' ? 7 : 30;
  const byDay = {};
  for (const x of hs) { const d = x.h.slice(0, 10); (byDay[d] ||= { n: 0, up: 0 }); byDay[d].n += x.n; byDay[d].up += x.up; }
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    out.push(byDay[d] ? { t: d, up: byDay[d].up / byDay[d].n } : { t: d, up: null });
  }
  return out;
}

export function recent(id) { return (minute.get(id) || []).slice(-60); }

export function setSourceState(id, patch) {
  const next = { ...(sources.get(id) || {}), ...patch };
  sources.set(id, next);
  broadcast('source', { id, state: next });
  return next;
}
export function getSourceState(id) { return sources.get(id) || { status: 'never' }; }
export function allSourceStates() { return Object.fromEntries(sources); }

/** Demo mode only: fill in past hours so uptime bars and graphs have something to show. */
export function seedHistory(id, fn, days = 30) {
  const out = [];
  const h0 = new Date(); h0.setMinutes(0, 0, 0);
  for (let i = days * 24; i >= 1; i--) {
    const h = new Date(h0.getTime() - i * 3600000);
    const s = fn(i);
    out.push({ h: h.toISOString(), n: 60, up: Math.round(60 * s.up), ms: (s.ms || 0) * 60, cpu: (s.cpu || 0) * 60, mem: (s.mem || 0) * 60 });
  }
  hourly[id] = out;
  const arr = [];
  for (let i = 60; i >= 1; i--) { const s = fn(i / 60); arr.push({ t: new Date(Date.now() - i * 60000).toISOString(), up: 1, ms: s.ms, cpu: s.cpu, mem: s.mem }); }
  minute.set(id, arr);
}
