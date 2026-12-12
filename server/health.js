// Health checks ("probes") and the status dot of every item.
// A probe needs no install: HTTP(S) request to a web address, or a TCP connection to IP:port.
// (Ping/ICMP needs extra rights inside containers, so Atlas uses TCP/HTTP instead.)
import net from 'node:net';
import * as store from './store.js';
import { getLive, setLive, sample } from './state.js';
import { request } from './http-client.js';
import { emitEvent, isActive, resolveAlert } from './alerts.js';
import { logger } from './log.js';
import { inTimeRange } from './util.js';
import { nodeChecks, evaluate, worstCheck, runCertChecks } from './checks.js';

const log = logger('health');
let timer = null;
let certTimer = null;
let running = false;

export function primaryEndpoint(node) {
  const eps = (node.endpoints || []).filter(e => e.probe !== false && !/(^|\/\/)\*\./.test(e.url || e.host || '')); // never a wildcard name like *.example.com
  return eps.find(e => e.is_primary) || eps.find(e => e.url) || eps.find(e => e.port) || null;
}

/** A failed check in plain words; the code stays at the end for searching. */
function tcpWords(code, port) {
  return {
    EHOSTUNREACH: `The machine cannot be reached (port ${port}) - it is off, or the network to it is down (EHOSTUNREACH)`,
    ENETUNREACH: `No network path to the machine (port ${port}) (ENETUNREACH)`,
    ECONNREFUSED: `The machine answers, but nothing listens on port ${port} - the app is not running (ECONNREFUSED)`,
    ECONNRESET: `The connection on port ${port} was cut off (ECONNRESET)`,
    ETIMEDOUT: `No answer on port ${port} (ETIMEDOUT)`,
  }[code] || null;
}
const HTTP_WORDS = { 502: 'the proxy in front of it got no answer from the app (HTTP 502)', 503: 'the app says it is not available right now (HTTP 503)', 504: 'the proxy in front of it waited too long for the app (HTTP 504)', 521: 'Cloudflare: your server refused the connection (HTTP 521)', 522: 'Cloudflare: your server did not answer in time (HTTP 522)', 523: 'Cloudflare: your server cannot be reached (HTTP 523)', 530: 'Cloudflare could not reach your server - usually the tunnel or the machine behind it is down (HTTP 530)' };

function tcp(host, port, timeout = 6000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const s = net.connect({ host, port, timeout });
    const done = (ok, error) => { s.destroy(); resolve({ ok, ms: Date.now() - started, error }); };
    s.once('connect', () => done(true));
    s.once('timeout', () => done(false, `No answer on port ${port} within ${timeout / 1000} s`));
    s.once('error', (e) => done(false, tcpWords(e.code, port) || `${e.code || e.message} on port ${port}`));
  });
}

export async function probe(ep) {
  if (ep.url && /^https?:/.test(ep.url)) {
    try {
      const { res, ms } = await request(ep.url, { raw: true, verifyTls: false, timeout: 8000 });
      await res.body?.cancel?.();
      const ok = res.status < 500;
      return { ok, ms, code: res.status, error: ok ? null : (HTTP_WORDS[res.status] ? HTTP_WORDS[res.status][0].toUpperCase() + HTTP_WORDS[res.status].slice(1) : `HTTP ${res.status}`) };
    } catch (e) { return { ok: false, ms: null, error: e.message }; }
  }
  if (ep.host && ep.port) return tcp(ep.host, Number(ep.port));
  return null;
}

function inMaintenance(node, d = new Date()) {
  const wins = store.settings().health?.windows || [];
  return wins.some(w => (!w.days?.length || w.days.includes(d.getDay())) && inTimeRange(d, w.from, w.to)
    && (!w.node_ids?.length || w.node_ids.includes(node.id) || (node.parent_id && w.node_ids.includes(node.parent_id))));
}

function srcName(node) {
  const src = node.source_id ? store.get('sources', node.source_id) : null;
  const kind = { proxmox: 'Proxmox', truenas: 'TrueNAS', docker: 'Docker', portainer: 'Portainer', coolify: 'Coolify', tailscale: 'Tailscale' }[src?.kind];
  return kind || src?.name || 'its source';
}

const askedAt = new Map();
function askParentSource(parentId) {
  const p = store.get('nodes', parentId);
  const src = p?.source_id && store.get('sources', p.source_id);
  if (!src || src.enabled === false || src.kind === 'agent') return;
  if (Date.now() - (askedAt.get(src.id) || 0) < 60000) return; // at most once a minute per source
  askedAt.set(src.id, Date.now());
  import('./collectors/index.js').then(c => c.runSource(src)).catch(() => {});
}

/** Work out the status dot from everything known about a node. */
export function computeStatus(node) {
  const l = getLive(node.id) || {};
  const h = store.settings().health || {};
  const expectedStopped = node.expected_state === 'stopped' || node.access === 'off';
  if (node.missing_since) return { status: 'missing', reason: 'No longer found by its source' };
  const parent = node.parent_id ? store.get('nodes', node.parent_id) : null;
  const pl = parent ? getLive(parent.id) : null;
  if (pl && (pl.status === 'down' || pl.status === 'unreachable')) return { status: 'unreachable', reason: `${parent.name} is down` };
  // A machine that only an agent watches: no report for a while means it is down.
  if (node.agent_source && node.source_id === node.agent_source && l.agent_last && !l.probe_ok) {
    const age = Date.now() - Date.parse(l.agent_last);
    if (age > Math.max(180000, 3 * (l.agent_interval || 60) * 1000)) return { status: 'down', reason: `No report from its agent for ${Math.round(age / 60000)} min` };
  }
  if (l.source_status === 'idle') return { status: 'stopped', reason: 'Not connected right now' };
  if (node.expected_state === 'sometimes' && !l.probe_ok && l.source_status !== 'running') return { status: 'stopped', reason: 'Comes and goes (not checked)' };
  // A paused VM (io-error…) is down even if it is "stopped on purpose" otherwise: it was meant to run.
  if (l.source_status === 'stopped' && l.source_state) return { status: 'down', reason: l.source_reason || `Not running (${l.source_state})` };
  if (l.source_status === 'stopped') return expectedStopped ? { status: 'stopped', reason: 'Stopped on purpose' } : { status: 'down', reason: l.source_reason || `Stopped - ${srcName(node)} says it is not running` };
  if (l.probe_ok === false) {
    if ((l.fails || 0) < (h.failures_before_alert || 3)) return { status: 'degraded', reason: `Check failed (${l.fails}×): ${l.probe_error}` };
    return { status: 'down', reason: l.probe_error || 'Not answering' };
  }
  if (l.health === 'unhealthy') return { status: 'degraded', reason: 'Container reports unhealthy' };
  const bad = worstCheck(nodeChecks(node, l));
  if (bad) return { status: 'degraded', reason: `${bad.label}: ${bad.detail}` };
  if (l.probe_ms && l.probe_ms > (h.slow_ms || 2000)) return { status: 'degraded', reason: `Slow: ${l.probe_ms} ms` };
  if (l.probe_ok || l.source_status === 'running') return { status: 'up', reason: '' };
  if (expectedStopped) return { status: 'stopped', reason: 'Off / planned' };
  return { status: 'unknown', reason: 'No status source yet (add an IP:port or a source that knows it)' };
}

/** Recent kernel errors and disks that dropped and came back on the machine this item runs on. */
export function hostEvidence(node, minutes = 60) {
  const seen = new Set();
  for (let n = node; n && !seen.has(n.id); n = n.parent_id ? store.get('nodes', n.parent_id) : null) {
    seen.add(n.id);
    const a = getLive(n.id)?.agent;
    if (!a) continue;
    const since = Date.now() - minutes * 60000;
    const errs = (a.kernel_errors || []).filter(e => { const t = Date.parse(e.time); return !(t < since); }).slice(-4);
    const disks = (a.disk_ids || []).filter(d => d.reconnected);
    if (!errs.length && !disks.length) return '';
    return [`On ${n.name}${n.id === node.id ? '' : ' (the host)'}:`,
      ...errs.map(e => `• kernel: ${e.time ? `${String(e.time).slice(11, 19)} ` : ''}${e.msg}`),
      ...disks.map(d => `• disk ${d.id} (${d.dev}) was connected again at ${new Date(d.since * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} - after the machine started, so that disk (or its USB link) dropped and came back`),
    ].join('\n');
  }
  return '';
}

/** Recalculate one node's status and raise/resolve alerts when it changes. */
export function recompute(id) {
  const node = store.get('nodes', id);
  if (!node) return;
  evaluate(node);
  const prev = getLive(id) || {};
  const { status, reason } = computeStatus(node);
  if (prev.status === status && prev.reason === reason) return;
  setLive(id, { status, reason, since: prev.status === status ? prev.since : new Date().toISOString() });
  const key = `down:${id}`;
  if (status === 'down' && !inMaintenance(node)) {
    // Say what is wrong in the title ("TrueNAS (VM 100) - paused (io-error)"), and add what the
    // host's agent saw around that time, so a person or the AI can tell why.
    const l = getLive(id) || {};
    const what = l.source_state ? (l.source_state === 'paused' ? 'paused' : `paused (${l.source_state})`) : 'is down';
    const title = `${node.name}${node.vmid ? ` (${node.vmid})` : ''}${l.source_state ? ` - ${what}` : ' is down'}`;
    const ev = hostEvidence(node);
    const inside = store.children(id).filter(c => c.expected_state !== 'stopped');
    const where = node.parent_id ? store.get('nodes', node.parent_id) : null;
    const lines = [reason,
      where ? `Runs on: ${where.name}` : '',
      inside.length ? `Inside it (cannot be reached until it runs again): ${inside.slice(0, 12).map(c => c.name).join(', ')}${inside.length > 12 ? ` and ${inside.length - 12} more` : ''}` : '',
      ev].filter(Boolean);
    emitEvent('node_down', { key, title, message: lines.join('\n'), severity: 'critical', node_id: id, parent_id: node.parent_id || null });
  } else if (status === 'unreachable') {
    // Its machine is down: that one alert says so (and lists what is inside). Close this one quietly -
    // it is not "back".
    resolveAlert(key);
  } else if (status === 'unknown' && (node.endpoints || []).length && !primaryEndpoint(node)) {
    // Nothing is checked on it any more (a wildcard name): it is not "back", the alert just no longer applies.
    resolveAlert(key);
  } else if (status !== 'down' && (prev.status === 'down' || isActive(key))) { // also an alert left from before a restart
    emitEvent('node_up', { key, title: `${node.name} is back`, message: status === 'up' ? 'Answering again.' : reason, severity: 'info', node_id: id, resolve: true });
  }
  if (status !== prev.status) for (const c of store.children(id)) recompute(c.id);
}

export async function runProbes() {
  if (running) return;
  running = true;
  try {
    const nodes = store.all('nodes').filter(n => !n.missing_since);
    const queue = [...nodes];
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (queue.length) {
        const n = queue.shift();
        const ep = primaryEndpoint(n);
        const l = getLive(n.id) || {};
        // Nothing to check any more (e.g. a wildcard name like *.example.com): forget the old result,
        // so an old "not answering" does not keep it down for ever.
        if (!ep && (l.probe_ok != null || l.fails)) setLive(n.id, { probe_ok: null, probe_ms: null, probe_error: null, probe_code: null, fails: 0 }, { quiet: true });
        if (ep && !(l.source_status === 'stopped')) {
          const r = await probe(ep);
          if (r) {
            const fails = r.ok ? 0 : (l.fails || 0) + 1;
            setLive(n.id, { probe_ok: r.ok, probe_ms: r.ms, probe_error: r.error || null, probe_code: r.code ?? null, fails, checked_at: new Date().toISOString() }, { quiet: true });
            if (!r.ok && fails === 1) log.debug(`${n.name}: ${r.error}`);
            // The first failed check of something inside a machine: ask that machine's source (e.g. Proxmox)
            // right away whether the machine itself stopped, so one alert names the machine - before the
            // apps inside it reach their own alert.
            if (!r.ok && fails === 1 && n.parent_id) askParentSource(n.parent_id);
          }
        }
        const l2 = getLive(n.id) || {};
        const m = l2.metrics || {};
        sample(n.id, { up: l2.status === 'up' || l2.status === 'degraded' ? 1 : 0, ms: l2.probe_ms ?? null, cpu: m.cpu ?? null, mem: m.mem_max ? m.mem / m.mem_max : null });
        recompute(n.id);
      }
    }));
  } catch (e) { log.error('Health checks failed', e); } finally { running = false; }
}

export function startHealth() {
  clearInterval(timer);
  const every = Math.max(15, Number(store.settings().health?.interval_seconds || 60)) * 1000;
  timer = setInterval(runProbes, every);
  setTimeout(runProbes, 3000);
  clearInterval(certTimer);
  certTimer = setInterval(() => runCertChecks().catch(e => log.error('Certificate checks failed', e)), 30 * 60000);
  setTimeout(() => runCertChecks().catch(e => log.error('Certificate checks failed', e)), 10000);
}
export function stopHealth() { clearInterval(timer); clearInterval(certTimer); }
