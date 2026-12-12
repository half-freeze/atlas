// Extra checks on top of "is it answering": disk / pool space, HTTPS certificate expiry, backup age,
// and anything a collector reports (pool health, failed sync jobs, Tailscale key expiry, tunnel down…).
//
// Every check has the same shape, so the item drawer, the status dot and the alerts all use one list:
//   { id, label, ok, severity: 'warning'|'critical', detail, event }
import tls from 'node:tls';
import * as store from './store.js';
import { getLive, setLive } from './state.js';
import { emitEvent, resolveAlert, isActive, activeAlerts, updateAlert } from './alerts.js';
import { logger } from './log.js';
import { same } from './util.js';

const log = logger('checks');
const DAY = 86400000;

function settings() {
  const h = store.settings().health || {};
  return {
    diskWarn: Number(h.disk_warn_percent ?? 85),
    diskCrit: Number(h.disk_crit_percent ?? 95),
    certWarn: Number(h.cert_warn_days ?? 14),
    backupHours: Number(h.backup_max_hours ?? 48),
    certCheck: h.cert_check !== false,
  };
}

export function ageText(ms) {
  const h = Math.round(ms / 3600000);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'}`;
  return `${Math.round(h / 24)} days`;
}

/** Work out every check for one item from what is known about it. */
export function nodeChecks(node, live = getLive(node.id) || {}) {
  const s = settings();
  const out = [];
  const m = live.metrics || {};

  // Disk / pool space
  if (m.disk_max && m.disk) {
    const pct = Math.round((m.disk / m.disk_max) * 100);
    const label = node.type_id === 'storage' ? 'Space used' : 'Disk used';
    if (pct >= s.diskCrit) out.push({ id: 'disk', label, ok: false, severity: 'critical', detail: `${pct}% full`, event: 'disk_full' });
    else if (pct >= s.diskWarn) out.push({ id: 'disk', label, ok: false, severity: 'warning', detail: `${pct}% full`, event: 'disk_full' });
    else out.push({ id: 'disk', label, ok: true, detail: `${pct}% full` });
  }

  // HTTPS certificate
  const c = live.cert;
  if (c && s.certCheck) {
    if (c.error) out.push({ id: 'cert', label: 'HTTPS certificate', ok: true, detail: `Could not read: ${c.error}` });
    else if (c.days < 0) out.push({ id: 'cert', label: 'HTTPS certificate', ok: false, severity: 'critical', detail: `expired ${-c.days} days ago (${c.host})`, event: 'cert_expiring' });
    else if (c.days <= 3) out.push({ id: 'cert', label: 'HTTPS certificate', ok: false, severity: 'critical', detail: `expires in ${c.days} days (${c.host})`, event: 'cert_expiring' });
    else if (c.days <= s.certWarn) out.push({ id: 'cert', label: 'HTTPS certificate', ok: false, severity: 'warning', detail: `expires in ${c.days} days (${c.host})`, event: 'cert_expiring' });
    else out.push({ id: 'cert', label: 'HTTPS certificate', ok: true, detail: `${c.days} days left${c.self_signed ? ' · self-signed' : ''}` });
  }

  // Backup age (only for things a backup job covers, so nothing nags about guests you never back up)
  if (live.backup_covered && s.backupHours > 0 && node.expected_state !== 'stopped') {
    if (!live.last_backup && live.backup_note) out.push({ id: 'backup', label: 'Last backup', ok: true, detail: live.backup_note, help: 'Atlas could not list the backup files, so it cannot tell how old the last backup is. See Settings → System Log (collector:proxmox).' });
    else if (!live.last_backup) out.push({ id: 'backup', label: 'Last backup', ok: false, severity: 'warning', detail: 'No backup found yet', event: 'backup_old' });
    else {
      const age = Date.now() - Date.parse(live.last_backup);
      const ok = age <= s.backupHours * 3600000;
      out.push({ id: 'backup', label: 'Last backup', ok, severity: ok ? undefined : 'warning', detail: `${ageText(age)} ago`, event: ok ? undefined : 'backup_old' });
    }
  }

  // atlas-agent heartbeat
  // (not when the machine itself is stopped or its host is down - that alert already says so)
  // No separate alert when the machine itself is stopped, its host is down, or it is a machine only
  // the agent watches (that one already turns "down" when reports stop) - the check still shows.
  const quietAgent = live.source_status === 'stopped' || live.status === 'unreachable' || (node.agent_source && node.source_id === node.agent_source);
  if (live.agent_last) {
    const age = Date.now() - Date.parse(live.agent_last);
    const limit = Math.max(180000, 3 * (live.agent_interval || 60) * 1000);
    const mins = Math.round(age / 60000);
    out.push(age > limit
      ? { id: 'agent', label: 'Agent', ok: false, severity: 'critical', detail: `no report for ${mins} min`, event: quietAgent ? undefined : 'check_failed', help: 'The machine may be off, or the agent stopped. On Linux: systemctl status atlas-agent' }
      : { id: 'agent', label: 'Agent', ok: true, detail: `reported ${Math.max(1, Math.round(age / 1000))} s ago` });
  }

  // Whatever the collector reported (pool health, last job result, key expiry, tunnel health…)
  for (const x of live.checks_src || []) out.push({ ...x, event: x.ok ? undefined : (x.event || 'check_failed') });
  return out;
}

/** Store the checks on the item and raise or quietly clear their alerts. */
export function evaluate(node) {
  const live = getLive(node.id) || {};
  const checks = nodeChecks(node, live);
  if (!same(checks, live.checks)) setLive(node.id, { checks }, { quiet: true });
  for (const c of checks) {
    const base = `check:${c.id}:${node.id}`;
    for (const sev of ['warning', 'critical']) {
      const key = `${base}:${sev}`;
      if (!c.ok && c.severity === sev && c.event) { // a failing check without an event shows, but alerts nobody
        const title = `${node.name} - ${c.label}: ${c.detail}`;
        if (!isActive(key)) emitEvent(c.event, { key, title, message: c.help || '', severity: sev, node_id: node.id });
        else updateAlert(key, { title, message: c.help || '' }); // keep the words current ("5 days ago", not "2")
      } else resolveAlert(key);
    }
  }
  // A check that is gone altogether (e.g. a source no longer reports it) is not failing any more.
  const now = new Set(checks.map(c => `check:${c.id}:${node.id}:`));
  for (const a of activeAlerts()) {
    if (a.node_id !== node.id || !String(a.key).startsWith('check:')) continue;
    const base = String(a.key).replace(/(warning|critical)$/, '');
    if (!now.has(base)) resolveAlert(a.key);
  }
  return checks;
}

/** The first failing check decides the status reason ("degraded: certificate expires in 5 days"). */
export function worstCheck(checks = []) {
  const bad = checks.filter(c => !c.ok);
  return bad.find(c => c.severity === 'critical') || bad[0] || null;
}

// ---------- HTTPS certificate reader ----------

function readCert(host, port, servername) {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port, servername: /^\d+\.\d+\.\d+\.\d+$/.test(servername) ? undefined : servername, rejectUnauthorized: false, timeout: 8000 }, () => {
      const cert = sock.getPeerCertificate();
      sock.end();
      if (!cert?.valid_to) return resolve({ error: 'no certificate' });
      const expires = new Date(cert.valid_to);
      const issuer = cert.issuer?.O || cert.issuer?.CN || '';
      const selfSigned = !!cert.issuer && !!cert.subject && JSON.stringify(cert.issuer) === JSON.stringify(cert.subject);
      resolve({ host: servername, expires: expires.toISOString(), days: Math.floor((expires - Date.now()) / DAY), issuer, self_signed: selfSigned, authorized: sock.authorized });
    });
    sock.once('timeout', () => { sock.destroy(); resolve({ error: 'timed out' }); });
    sock.once('error', (e) => resolve({ error: e.code || e.message }));
  });
}

/** Read the certificate of every https:// address about twice a day. */
export async function runCertChecks({ force = false } = {}) {
  if (!settings().certCheck) return;
  const nodes = store.all('nodes').filter(n => !n.missing_since);
  for (const n of nodes) {
    const ep = (n.endpoints || []).find(e => e.probe !== false && /^https:\/\//i.test(e.url || ''));
    if (!ep) continue;
    const prev = getLive(n.id)?.cert;
    if (!force && prev?.checked_at && Date.now() - Date.parse(prev.checked_at) < 12 * 3600000) continue;
    let u;
    try { u = new URL(ep.url); } catch { continue; }
    const r = await readCert(u.hostname, Number(u.port || 443), u.hostname);
    setLive(n.id, { cert: { ...r, host: u.hostname, checked_at: new Date().toISOString() } }, { quiet: true });
    if (r.error) log.debug(`${n.name}: could not read certificate of ${u.hostname}: ${r.error}`);
  }
}
