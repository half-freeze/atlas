// All /api routes. Permissions: read < propose < write < settings (owner).
import { route, rawRoute, ApiError, sse, send } from '../http.js';
import * as store from '../store.js';
import * as auth from '../auth.js';
import { config } from '../config.js';
import { bus } from '../events.js';
import { allLive, getLive, history, recent, getSourceState } from '../state.js';
import { ACCESS_LEVELS, LINK_KINDS, ENDPOINT_KINDS } from '../defaults.js';
import { COLLECTORS, collectorInfo, detect, runSource, testSource, scheduleSources } from '../collectors/index.js';
import { CHANNEL_KINDS } from '../notify/index.js';
import { PROVIDER_KINDS, preflight, ask, applyProposal, isLocal, listModels, fixUrl } from '../ai/index.js';
import { EVENTS, activeAlerts, alertHistory, alertHistoryPage, ackAlert, testChannel, emitEvent } from '../alerts.js';
import { getSecret, hasSecret, setSecret, deleteSecretsWithPrefix } from '../secrets.js';
import { queryLogs, onLog, components, setDebug, configureLog, recentErrors, logger, hintFor } from '../log.js';
import { queryAudit, queryAuditPage } from '../audit.js';
import { gitLog } from '../git.js';
import { newId, now, slug } from '../util.js';
import { recompute, startHealth, runProbes } from '../health.js';
import { widgetData } from '../widgets.js';
import { exportMarkdown, exportCsv, makeBackup, restoreBackup } from '../backup.js';
import { listDevices, updateDevice, removeDevice, unknownCount } from '../devices.js';
import { runCertChecks } from '../checks.js';
import { recordFlowEvent, flowRuns, discoverFlows, scheduleList, followSource } from '../flows.js';
import { recordActivity, activityJobs, forgetJob } from '../activity.js';
import { securityView, forgetSecurity } from '../security.js';
import { handleMcp } from '../mcp.js';
import { ingestReport, agentMachines, rejectedAgents, forgetRejected, AGENT_LATEST, ownSchedules } from '../agent.js';
import { listTasks, createTask, updateTask, removeTask, renameTaskField, searchTasks, exportTasks } from '../tasks.js';
import { importTasks, importItems } from '../importer.js';
import { checkForUpdate, updateInfo, requestUpdate, updateProgress } from '../updates.js';
import { createSetupCode, getSetupCode, listSetupCodes, registerWithCode, finishCode } from '../setup.js';

const log = logger('api');
const need = (cond, msg, status = 400) => { if (!cond) throw new ApiError(status, msg); };

// ---------- helpers for things that have secret fields ----------
function splitSecrets(fields, body) {
  const plain = {}, secrets = {};
  for (const f of fields) {
    if (!(f.key in body)) continue;
    if (f.type === 'secret') { if (body[f.key] !== '' && body[f.key] != null && body[f.key] !== '••••') secrets[f.key] = body[f.key]; }
    else plain[f.key] = f.type === 'number' ? (body[f.key] === '' ? null : Number(body[f.key])) : f.type === 'bool' ? !!body[f.key] : body[f.key];
  }
  return { plain, secrets };
}
function secretFlags(prefix, fields) {
  return Object.fromEntries(fields.filter(f => f.type === 'secret').map(f => [f.key, hasSecret(`${prefix}:${f.key}`)]));
}
function checkRequired(fields, rec, prefix) {
  for (const f of fields) if (f.required) {
    const ok = f.type === 'secret' ? (hasSecret(`${prefix}:${f.key}`)) : rec[f.key] !== undefined && rec[f.key] !== '';
    need(ok, `"${f.label}" is needed`);
  }
}

// ---------- state ----------
function nodeView(n) {
  const l = getLive(n.id) || {};
  return { ...n, live: { status: l.status || 'unknown', reason: l.reason || '', since: l.since, probe_ms: l.probe_ms ?? null, checked_at: l.checked_at, metrics: l.metrics || null, last_seen: l.last_seen || null, checks: l.checks || [], last_backup: l.last_backup || null, agent: l.agent ? { os: l.agent.os, platform: l.agent.platform, version: l.agent.agent_version, received: l.agent.received, users: l.agent.users, ports: l.agent.ports, containers: l.agent.containers, schedules: ownSchedules(l.agent.schedules), failed_services: l.agent.failed_services, updates: l.agent.updates, disks: l.agent.disks } : null } };
}

function statePayload(user) {
  const kiosk = user.role === 'kiosk';
  const s = store.settings();
  const base = {
    version: config.version, update_available: updateInfo().available ? updateInfo().latest : null, source_url: config.sourceUrl, demo: config.demo, user: { name: user.name, role: user.role, perms: user.perms, dashboard_id: user.dashboard_id || null },
    settings: kiosk ? { general: s.general } : s,
    categories: store.all('categories'), types: store.all('types'), sites: store.all('sites'),
    nodes: store.all('nodes').map(nodeView), links: store.all('links'), flows: store.all('flows').map(f => ({ ...f, last_run: flowRuns(f.id, 1)[0] || null, ...jobTimes(f) })), tasks: kiosk ? [] : listTasks(),
    dashboards: kiosk && user.dashboard_id ? store.all('dashboards').filter(d => d.id === user.dashboard_id || (store.get('dashboards', user.dashboard_id)?.rotate_with || []).includes(d.id)) : store.all('dashboards'),
    alerts: activeAlerts(),
    lookups: { access: ACCESS_LEVELS, link_kinds: LINK_KINDS, endpoint_kinds: ENDPOINT_KINDS },
  };
  if (kiosk) return base;
  return {
    ...base,
    sources: store.all('sources').map(src => ({ ...src, state: getSourceState(src.id), secrets: secretFlags(`source:${src.id}`, COLLECTORS[src.kind]?.fields || []) })),
    channels: store.all('channels').map(c => ({ ...c, secrets: secretFlags(`channel:${c.id}`, CHANNEL_KINDS.find(k => k.kind === c.kind)?.fields || []) })),
    rules: store.all('rules'),
    ai_providers: store.all('ai_providers').map(p => ({ ...p, local: isLocal(p), secrets: secretFlags(`ai:${p.id}`, PROVIDER_KINDS.find(k => k.kind === p.kind)?.fields || []) })),
    ignored: store.all('ignored'),
    git_token_set: hasSecret('git:token'),
    errors_last_hour: recentErrors(60),
    devices_unknown: unknownCount(),
    jobs_failed: scheduleList().jobs.filter(j => j.failed).length,
    lookups: { ...base.lookups, collectors: collectorInfo(), channel_kinds: CHANNEL_KINDS, provider_kinds: PROVIDER_KINDS, events: EVENTS },
  };
}

// ---------- session ----------
route('GET', '/api/session', 'public', (req) => ({ user: req.user ? { name: req.user.name, role: req.user.role } : null, setup: auth.needsSetup(), demo: config.demo, version: config.version }));

route('POST', '/api/setup', 'public', (req, res) => {
  need(auth.needsSetup(), 'Atlas is already set up', 409);
  auth.createUser({ name: req.body.name || 'owner', password: req.body.password, role: 'owner' });
  const tok = auth.login(req.body.name || 'owner', req.body.password, req.ip);
  if (req.body.homelab_name) store.saveSettings({ general: { name: req.body.homelab_name } }, `user:${req.body.name || 'owner'}`);
  res.setHeader('set-cookie', cookie('atlas_session', tok));
  return { ok: true };
});

function cookie(name, val, maxAge = 30 * 86400) {
  return `${name}=${encodeURIComponent(val)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.ATLAS_SECURE_COOKIE === '1' ? '; Secure' : ''}`;
}

route('POST', '/api/login', 'public', (req, res) => {
  const tok = auth.login(req.body.name, req.body.password, req.ip, {
    onNewIp: (name, ip) => emitEvent('new_login', { title: `${name} logged in to Atlas from a new address`, message: `${ip}. If this was not you, change your password in Settings → Users & Access.`, severity: 'info' }),
  });
  if (!tok) {
    if (auth.tooManyFails(req.ip)) emitEvent('login_failed', { key: `login:${req.ip}`, title: 'Repeated failed logins to Atlas', message: `5 or more failed logins from ${req.ip} in 10 minutes.`, severity: 'warning' });
    throw new ApiError(401, 'Wrong name or password');
  }
  res.setHeader('set-cookie', cookie('atlas_session', tok));
  return { ok: true };
});

route('POST', '/api/logout', 'public', (req, res) => {
  auth.logout(auth.parseCookies(req.headers.cookie).atlas_session);
  res.setHeader('set-cookie', [cookie('atlas_session', '', 0), cookie('atlas_kiosk', '', 0)]);
  return { ok: true };
});

route('POST', '/api/kiosk-login', 'public', (req, res) => {
  res.setHeader('set-cookie', cookie('atlas_kiosk', String(req.body.token || ''), 400 * 86400));
  return { ok: true };
});

route('GET', '/api/state', 'read', (req) => statePayload(req.user));

route('GET', '/api/events', 'read', (req, res) => {
  const emit = sse(req, res);
  const fn = (e) => emit(e.type, e.data);
  bus.on('client', fn);
  req.on('close', () => bus.off('client', fn));
});

/** A workflow found from a scheduled job shows the job's next and last run, and its result. */
function jobTimes(f) {
  if (!f.job?.node_id) return {};
  const j = (getLive(f.job.node_id)?.agent?.schedules || []).find(x => String(x.name).replace(/\.timer$/, '') === f.job.name);
  return j ? { job_next: j.next && j.next !== 'n/a' ? j.next : null, job_last: j.last && j.last !== 'n/a' ? j.last : null, job_result: j.result || null } : {};
}

// ---------- nodes ----------
function nodeFromBody(b, existing = {}) {
  const out = {};
  for (const k of ['name', 'type_id', 'category_id', 'parent_id', 'site_id', 'description', 'access', 'vmid', 'expected_state', 'tags', 'fields', 'notes_md']) if (b[k] !== undefined) out[k] = b[k];
  if (b.endpoints) out.endpoints = b.endpoints.map(e => ({ id: e.id || newId('ep-'), kind: e.kind || 'local', host: e.host || null, port: e.port ? Number(e.port) : null, url: e.url || null, probe: e.probe !== false, manual: true }));
  if (out.parent_id === '') out.parent_id = null;
  if (out.parent_id && out.parent_id === existing.id) throw new ApiError(400, 'An item cannot run inside itself');
  return out;
}

route('POST', '/api/nodes', 'write', (req) => {
  need(req.body.name, 'A name is needed');
  const t = now();
  const n = store.create('nodes', { id: slug(req.body.name), site_id: 'home', type_id: 'app', category_id: 'unsorted', access: 'lan', expected_state: 'running', endpoints: [], tags: [], fields: {}, ...nodeFromBody(req.body), source_id: null, source_ref: null, confirmed: true, confirmed_at: t, confirmed_by: req.user.actor, added_on: t, first_seen: t, locked_fields: [] }, req.user.actor, 'added by hand');
  setTimeout(() => runProbes(), 500);
  return nodeView(n);
});

route('PUT', '/api/nodes/:id', 'write', (req) => {
  const n = store.get('nodes', req.params.id); need(n, 'Not found', 404);
  const patch = nodeFromBody(req.body, n);
  // fields a person edits are locked so collectors never change them back; unlock with "unlock"
  const lock = Object.keys(patch).filter(k => k !== 'tags');
  let locked = store.lockFields(n, lock);
  if (req.body.unlock) locked = locked.filter(f => !req.body.unlock.includes(f));
  patch.locked_fields = locked;
  if (n.confirmed === false) Object.assign(patch, { confirmed: true, confirmed_at: now(), confirmed_by: req.user.actor });
  const out = store.update('nodes', n.id, patch, req.user.actor, 'edited by hand');
  recompute(n.id);
  return nodeView(out);
});

route('POST', '/api/nodes/:id/confirm', 'write', (req) => {
  const n = store.get('nodes', req.params.id); need(n, 'Not found', 404);
  return nodeView(store.update('nodes', n.id, { confirmed: true, confirmed_at: now(), confirmed_by: req.user.actor }, req.user.actor, 'confirmed'));
});

route('POST', '/api/nodes/confirm-all', 'write', (req) => {
  let c = 0;
  for (const n of store.filter('nodes', x => x.confirmed === false)) { store.update('nodes', n.id, { confirmed: true, confirmed_at: now(), confirmed_by: req.user.actor }, req.user.actor, 'confirmed (all)'); c++; }
  for (const col of ['categories', 'flows']) for (const k of store.filter(col, x => x.confirmed === false)) { store.update(col, k.id, { confirmed: true, confirmed_at: now(), confirmed_by: req.user.actor }, req.user.actor, 'confirmed (all)'); c++; }
  return { confirmed: c };
});

route('POST', '/api/nodes/:id/reject', 'write', (req) => {
  const n = store.get('nodes', req.params.id); need(n, 'Not found', 404);
  if (n.source_id) store.create('ignored', { id: newId('ig-'), source_id: n.source_id, source_ref: n.source_ref, name: n.name }, req.user.actor, 'rejected');
  for (const c of store.children(n.id)) {
    if (c.source_id) store.create('ignored', { id: newId('ig-'), source_id: c.source_id, source_ref: c.source_ref, name: c.name }, req.user.actor, 'parent rejected');
    store.remove('nodes', c.id, req.user.actor, 'parent rejected');
  }
  store.remove('nodes', n.id, req.user.actor, 'rejected');
  return { ok: true };
});

route('DELETE', '/api/nodes/:id', 'write', (req) => {
  const n = store.get('nodes', req.params.id); need(n, 'Not found', 404);
  store.remove('nodes', n.id, req.user.actor, req.query.reason || 'removed by hand');
  return { ok: true };
});

route('DELETE', '/api/ignored/:id', 'write', (req) => { store.remove('ignored', req.params.id, req.user.actor, 'un-ignored'); return { ok: true }; });

route('GET', '/api/nodes/:id/history', 'read', (req) => ({ h24: history(req.params.id, '24h'), d7: history(req.params.id, '7d'), d30: history(req.params.id, '30d'), recent: recent(req.params.id) }));

// ---------- links ----------
route('POST', '/api/links', 'write', (req) => {
  const { from_id, to_id, kind = 'local', label = '' } = req.body;
  need(store.get('nodes', from_id) && store.get('nodes', to_id), 'Both items must exist');
  need(from_id !== to_id, 'Pick two different items');
  need(!store.find('links', l => l.from_id === from_id && l.to_id === to_id && l.kind === kind), 'That link already exists');
  return store.create('links', { id: `${from_id}--${to_id}--${kind}`, from_id, to_id, kind, label }, req.user.actor, 'linked by hand');
});
route('DELETE', '/api/links/:id', 'write', (req) => { store.remove('links', req.params.id, req.user.actor); return { ok: true }; });

// ---------- categories, types, sites, flows, dashboards: simple CRUD ----------
for (const col of ['categories', 'types', 'sites', 'flows', 'dashboards']) {
  route('POST', `/api/${col}`, col === 'dashboards' || col === 'flows' ? 'write' : 'write', (req) => {
    need(req.body.name, 'A name is needed');
    const extra = (col === 'categories' || col === 'types') ? { confirmed: true, confirmed_at: now(), confirmed_by: req.user.actor } : {};
    return store.create(col, { ...req.body, ...extra, id: req.body.id || slug(req.body.name) }, req.user.actor, 'added by hand');
  });
  route('PUT', `/api/${col}/:id`, 'write', (req) => {
    need(store.get(col, req.params.id), 'Not found', 404);
    const { id, created_at, created_by, updated_at, updated_by, ...patch } = req.body;
    if (col === 'flows') {
      // A person changed what it does: Atlas stops following the source for it (and says when the source changes).
      const old = store.get('flows', req.params.id);
      if (old.source_id === 'discovery' && ['name', 'trigger', 'steps'].some(k => k in patch && JSON.stringify(patch[k]) !== JSON.stringify(old[k]))) patch.user_edited = true;
    }
    return store.update(col, req.params.id, patch, req.user.actor, 'edited');
  });
  route('DELETE', `/api/${col}/:id`, 'write', (req) => {
    if (col === 'categories') need(!store.find('nodes', n => n.category_id === req.params.id), 'Move the items out of this category first');
    if (col === 'types') need(!store.find('nodes', n => n.type_id === req.params.id), 'Some items still use this type');
    store.remove(col, req.params.id, req.user.actor); return { ok: true };
  });
}

route('POST', '/api/flows/:id/event', 'read', (req) => {
  // Agents and scripts report live steps: {step: 2, status: "running"|"done"|"failed", message, run_id}
  const f = store.get('flows', req.params.id); need(f, 'Not found', 404);
  return recordFlowEvent(f, req.body || {}, req.user.actor);
});
route('GET', '/api/schedules', 'read', () => scheduleList());
// Your own words for what a job does (wins over the system's description and Atlas's guess). Empty text removes it.
route('PUT', '/api/schedules/note', 'write', (req) => {
  const key = String(req.body?.key || ''), text = String(req.body?.text || '').trim().slice(0, 300);
  if (!scheduleList().jobs.some(j => j.key === key)) throw Object.assign(new Error('No such scheduled job'), { status: 404 });
  store.saveSettings({ job_notes: { [key]: text } }, req.user.actor);
  return { ok: true, key, text };
});
route('POST', '/api/activity', 'activity', (req) => recordActivity(req.body || {}, req.user));
route('GET', '/api/activity', 'read', () => ({ jobs: activityJobs() }));
route('DELETE', '/api/activity/:key', 'write', (req) => { forgetJob(req.params.key); return { ok: true }; });
route('GET', '/api/flows/:id/runs', 'read', (req) => ({ runs: flowRuns(req.params.id, 20) }));
route('POST', '/api/flows/:id/confirm', 'write', (req) => {
  const f = store.get('flows', req.params.id); need(f, 'Not found', 404);
  return store.update('flows', f.id, { confirmed: true, confirmed_at: now(), confirmed_by: req.user.actor }, req.user.actor, 'confirmed');
});
route('POST', '/api/flows/:id/reject', 'write', (req) => {
  const f = store.get('flows', req.params.id); need(f, 'Not found', 404);
  if (f.source_id === 'discovery') store.create('ignored', { id: `discovery--${f.id}`, source_id: 'discovery', source_ref: f.id, name: f.name }, req.user.actor, 'workflow rejected');
  store.remove('flows', f.id, req.user.actor, 'rejected');
  return { ok: true };
});
route('POST', '/api/flows/:id/follow-source', 'write', (req) => {
  need(store.get('flows', req.params.id), 'Not found', 404);
  const f = followSource(req.params.id, req.user.actor);
  need(f, 'The source has no newer version');
  return f;
});
route('POST', '/api/flows/discover', 'write', () => ({ found: discoverFlows().map(f => f.name) }));

// ---------- tasks ----------
route('GET', '/api/tasks', 'read', (req) => ({ tasks: req.query?.q ? searchTasks(req.query.q) : listTasks() }));
route('GET', '/api/tasks/export.csv', 'read', (req, res) => send(res, 200, exportTasks('csv'), { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="atlas-tasks-${now().slice(0, 10)}.csv"` }));
route('GET', '/api/tasks/export.md', 'read', (req, res) => send(res, 200, exportTasks('md'), { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="atlas-tasks-${now().slice(0, 10)}.md"` }));
route('POST', '/api/tasks', 'write', (req) => createTask(req.body, req.user.actor));
route('POST', '/api/tasks/rename', 'write', (req) => renameTaskField(req.body.field, req.body.from, req.body.to, req.user.actor));
route('PUT', '/api/tasks/:id', 'write', (req) => updateTask(req.params.id, req.body, req.user.actor));
route('DELETE', '/api/tasks/:id', 'write', (req) => { removeTask(req.params.id, req.user.actor); return { ok: true }; });

// ---------- import from CSV (always preview first, then apply) ----------
route('POST', '/api/import/tasks', 'write', (req) => importTasks(req.body.csv, { apply: !!req.body.apply, actor: req.user.actor }));
route('POST', '/api/import/items', 'write', (req) => importItems(req.body.csv, { apply: !!req.body.apply, actor: req.user.actor }));

// ---------- atlas-agent ----------
route('POST', '/api/agent/report', 'agent', (req) => ingestReport(req.user, req.body, req.ip));
route('DELETE', '/api/agents/rejected/:ip', 'settings', (req) => { forgetRejected(req.params.ip); return { ok: true }; });
route('GET', '/api/agents', 'settings', () => ({ machines: agentMachines(), latest: AGENT_LATEST, rejected: rejectedAgents(), tokens: auth.listTokens().filter(t => t.role === 'agent') }));
route('POST', '/api/agents', 'settings', (req) => {
  const name = String(req.body.name || '').trim();
  need(name, 'Give the machine a name');
  return auth.createToken({ name, role: 'agent' });
});

// ---------- one-command setup (Proxmox host, or any Linux / Docker machine) ----------
function atlasBase(req) {
  if (config.publicUrl) return config.publicUrl;
  const proto = (config.trustProxy && req.headers['x-forwarded-proto']) || 'http';
  return `${proto}://${req.headers.host}`;
}
route('POST', '/api/setup/codes', 'settings', (req) => createSetupCode({ kind: req.body.kind, agent: !!req.body.agent, name: req.body.name, bulk: !!req.body.bulk }, req.user.actor, req.body.base_url || atlasBase(req)));
route('GET', '/api/setup/codes', 'settings', () => listSetupCodes());
route('GET', '/api/setup/codes/:id', 'settings', (req) => getSetupCode(req.params.id));
route('POST', '/api/setup/register', 'public', (req) => registerWithCode(req.body, req.ip));
route('POST', '/api/setup/finish', 'public', (req) => finishCode(req.body));

// ---------- Network & Security ----------
route('GET', '/api/network', 'read', () => {
  const nodes = store.all('nodes');
  const pub = nodes.filter(n => n.type_id !== 'internet' && (n.access === 'public' || (n.endpoints || []).some(e => e.kind === 'public'))).map(n => {
    const l = getLive(n.id) || {};
    const ep = (n.endpoints || []).find(e => e.kind === 'public') || null;
    return { id: n.id, name: n.name, url: ep?.url || null, login_wall: n.fields?.login_wall || null, status: l.status || 'unknown', cert: l.cert ? { days: l.cert.days, error: l.cert.error || null } : null, via: store.linksOf(n.id).filter(k => k.to_id === n.id && k.kind === 'public').map(k => store.get('nodes', k.from_id)?.name).filter(Boolean) };
  });
  const machines = agentMachines();
  // One row per port: the same port on IPv4 and IPv6 (0.0.0.0 and ::) is one open door, not two.
  const seenPort = new Map();
  for (const m of machines) for (const p of m.ports) {
    const k = `${m.id}|${p.proto}|${p.port}`;
    const open = /^(0\.0\.0\.0|::|\*|\[::\]|)$/.test(p.address);
    const prev = seenPort.get(k);
    if (!prev) seenPort.set(k, { machine: m.name, machine_id: m.id, ...p, open });
    else { prev.open = prev.open || open; if (!prev.process && p.process) prev.process = p.process; }
  }
  // Ports that sources report for apps and containers (TrueNAS apps, Docker / Portainer, Coolify…) on
  // machines without an agent: those are known to be published too.
  const agentIds = new Set(machines.map(m => m.id));
  for (const n of nodes) {
    if (!n.source_id || n.missing_since || agentIds.has(n.parent_id) || agentIds.has(n.id)) continue;
    const list = [...String(n.ports || '').matchAll(/(\d+)\s*→/g)].map(m => Number(m[1]));
    for (const e of n.endpoints || []) if (e.port && e.kind === 'local') list.push(Number(e.port));
    const parent = n.parent_id ? store.get('nodes', n.parent_id) : null;
    const src = store.get('sources', n.source_id);
    for (const port of new Set(list)) {
      const k = `${parent?.id || n.id}|tcp|${port}`;
      if (!seenPort.has(k)) seenPort.set(k, { machine: parent?.name || n.name, machine_id: parent?.id || n.id, proto: 'tcp', port, process: n.name, address: '', open: true, via: src?.name || n.source_id });
    }
  }
  const ports = [...seenPort.values()].sort((a, b) => a.machine.localeCompare(b.machine) || a.port - b.port);
  const SEC = ['login_failed', 'new_login', 'new_device', 'new_port', 'cert_expiring', 'source_error', 'attack_blocked'];
  return {
    public: pub,
    ports,
    logins: { atlas: config.demo ? [{ user: 'demo', since: now(), last_seen: now(), ip: '192.0.2.5' }] : auth.listSessions(), machines: machines.flatMap(m => m.users.map(u => ({ machine: m.name, machine_id: m.id, ...u }))) },
    devices: (() => { const d = listDevices(); return { total: d.length, unknown: d.filter(x => !x.known && !x.node_id).length, on_map: d.filter(x => x.node_id).length }; })(),
    vpn: nodes.filter(n => n.fields?.tailscale_ip).map(n => ({ id: n.id, name: n.name, ip: n.fields.tailscale_ip, os: n.fields.tailscale_os || '' })),
    events: alertHistory(400).filter(a => SEC.includes(a.event)).slice(0, 40),
    blocking: securityView(),
  };
});

// ---------- MCP (for AI agents) ----------
route('POST', '/api/mcp', 'read', (req, res) => {
  const out = handleMcp(req.body, req.user);
  if (out === null) { res.writeHead(202); res.end(); return undefined; }
  return out;
});
route('GET', '/api/mcp', 'public', (req, res) => { res.writeHead(405, { allow: 'POST', 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'This MCP endpoint answers POST requests (Streamable HTTP, JSON answers).' })); });

// ---------- dashboards: kiosk tokens ----------
route('POST', '/api/dashboards/:id/kiosk-token', 'settings', (req) => {
  const d = store.get('dashboards', req.params.id); need(d, 'Not found', 404);
  return auth.createToken({ name: req.body.name || `Kiosk: ${d.name}`, role: 'kiosk', dashboard_id: d.id });
});

// ---------- sources ----------
route('POST', '/api/sources/detect', 'settings', async (req) => detect(req.body.url));

route('POST', '/api/sources/test', 'settings', async (req) => {
  const c = COLLECTORS[req.body.kind]; need(c, 'Unknown kind');
  const existing = req.body.id ? store.get('sources', req.body.id) : null;
  const { plain, secrets } = splitSecrets(c.fields, req.body);
  return testSource({ ...(existing || {}), id: existing?.id || 'test', kind: c.kind, name: req.body.name || c.name, ...plain }, secrets);
});

route('POST', '/api/sources', 'settings', async (req) => {
  const c = COLLECTORS[req.body.kind]; need(c, 'Unknown kind');
  const { plain, secrets } = splitSecrets(c.fields, req.body);
  for (const f of c.fields) if (f.required) need(f.type === 'secret' ? secrets[f.key] : plain[f.key], `"${f.label}" is needed`);
  const s = store.create('sources', { id: slug(req.body.name || c.name), kind: c.kind, name: req.body.name || c.name, enabled: true, ...plain }, req.user.actor, 'source added');
  for (const [k, v] of Object.entries(secrets)) setSecret(`source:${s.id}:${k}`, v);
  scheduleSources();
  runSource(s, { manual: true });
  return s;
});

route('PUT', '/api/sources/:id', 'settings', (req) => {
  const s = store.get('sources', req.params.id); need(s, 'Not found', 404);
  const c = COLLECTORS[s.kind];
  const { plain, secrets } = splitSecrets(c.fields, req.body);
  for (const [k, v] of Object.entries(secrets)) setSecret(`source:${s.id}:${k}`, v);
  const out = store.update('sources', s.id, { ...plain, ...(req.body.name ? { name: req.body.name } : {}), ...(req.body.enabled !== undefined ? { enabled: !!req.body.enabled } : {}) }, req.user.actor, 'source changed');
  scheduleSources();
  return out;
});

route('DELETE', '/api/sources/:id', 'settings', (req) => {
  const s = store.get('sources', req.params.id); need(s, 'Not found', 404);
  if (req.query.remove_items === '1') for (const n of store.filter('nodes', n => n.source_id === s.id)) store.remove('nodes', n.id, req.user.actor, 'source removed');
  else for (const n of store.filter('nodes', n => n.source_id === s.id)) store.update('nodes', n.id, { source_id: null, source_ref: null }, req.user.actor, 'source removed; kept as manual item');
  store.remove('sources', s.id, req.user.actor);
  forgetSecurity(s.id);
  deleteSecretsWithPrefix(`source:${s.id}:`);
  scheduleSources();
  return { ok: true };
});

route('POST', '/api/sources/:id/run', 'settings', async (req) => {
  const s = store.get('sources', req.params.id); need(s, 'Not found', 404);
  return runSource(s, { manual: true });
});

// ---------- notifications ----------
route('POST', '/api/channels', 'settings', (req) => {
  const k = CHANNEL_KINDS.find(x => x.kind === req.body.kind); need(k, 'Unknown kind');
  const { plain, secrets } = splitSecrets(k.fields, req.body);
  const c = store.create('channels', { id: slug(req.body.name || k.name), kind: k.kind, name: req.body.name || k.name, enabled: true, ...plain }, req.user.actor, 'channel added');
  for (const [key, v] of Object.entries(secrets)) setSecret(`channel:${c.id}:${key}`, v);
  return c;
});
route('PUT', '/api/channels/:id', 'settings', (req) => {
  const c = store.get('channels', req.params.id); need(c, 'Not found', 404);
  const k = CHANNEL_KINDS.find(x => x.kind === c.kind);
  const { plain, secrets } = splitSecrets(k.fields, req.body);
  for (const [key, v] of Object.entries(secrets)) setSecret(`channel:${c.id}:${key}`, v);
  return store.update('channels', c.id, { ...plain, ...(req.body.name ? { name: req.body.name } : {}), ...(req.body.enabled !== undefined ? { enabled: !!req.body.enabled } : {}) }, req.user.actor, 'channel changed');
});
route('DELETE', '/api/channels/:id', 'settings', (req) => { store.remove('channels', req.params.id, req.user.actor); deleteSecretsWithPrefix(`channel:${req.params.id}:`); return { ok: true }; });
route('POST', '/api/channels/:id/test', 'settings', async (req) => {
  const c = store.get('channels', req.params.id); need(c, 'Not found', 404);
  try { await testChannel(c); logger(`notify:${c.kind}`).info(`Test message sent via "${c.name}"`); return { ok: true }; }
  catch (e) { logger(`notify:${c.kind}`).error(`Test via "${c.name}" failed: ${e.message}`, { error: e.message, body: e.body }); return { ok: false, error: e.message, hint: hintFor(e.message) }; }
});
route('POST', '/api/rules', 'settings', (req) => store.create('rules', { id: newId('r-'), name: req.body.name || 'Rule', events: req.body.events || ['*'], min_severity: req.body.min_severity || 'info', channel_ids: req.body.channel_ids || ['*'], enabled: true }, req.user.actor));
route('PUT', '/api/rules/:id', 'settings', (req) => { const { id, ...p } = req.body; return store.update('rules', req.params.id, p, req.user.actor); });
route('DELETE', '/api/rules/:id', 'settings', (req) => { store.remove('rules', req.params.id, req.user.actor); return { ok: true }; });

// ---------- AI ----------
route('POST', '/api/ai/providers', 'settings', (req) => {
  const k = PROVIDER_KINDS.find(x => x.kind === req.body.kind); need(k, 'Unknown kind');
  const { plain, secrets } = splitSecrets(k.fields, req.body);
  if (plain.base_url) plain.base_url = fixUrl(plain.base_url);
  const p = store.create('ai_providers', { id: slug(req.body.name || k.kind), kind: k.kind, name: req.body.name || k.name, enabled: true, ...plain }, req.user.actor, 'AI provider added');
  for (const [key, v] of Object.entries(secrets)) setSecret(`ai:${p.id}:${key}`, v);
  return p;
});
route('PUT', '/api/ai/providers/:id', 'settings', (req) => {
  const p = store.get('ai_providers', req.params.id); need(p, 'Not found', 404);
  const k = PROVIDER_KINDS.find(x => x.kind === p.kind);
  const { plain, secrets } = splitSecrets(k.fields, req.body);
  if (plain.base_url) plain.base_url = fixUrl(plain.base_url);
  for (const [key, v] of Object.entries(secrets)) setSecret(`ai:${p.id}:${key}`, v);
  return store.update('ai_providers', p.id, { ...plain, ...(req.body.name ? { name: req.body.name } : {}), ...(req.body.enabled !== undefined ? { enabled: !!req.body.enabled } : {}) }, req.user.actor, 'AI provider changed');
});
route('DELETE', '/api/ai/providers/:id', 'settings', (req) => { store.remove('ai_providers', req.params.id, req.user.actor); deleteSecretsWithPrefix(`ai:${req.params.id}:`); return { ok: true }; });
// List models from what is typed in the form, before saving (uses the saved key when the box is left empty).
route('POST', '/api/ai/models', 'settings', async (req) => {
  const k = PROVIDER_KINDS.find(x => x.kind === req.body.kind); need(k, 'Unknown kind');
  const saved = req.body.id ? store.get('ai_providers', req.body.id) : null;
  const tmp = { ...(saved || {}), kind: k.kind, id: saved?.id || '__new', base_url: req.body.base_url || saved?.base_url, _secrets: req.body.api_key ? { api_key: req.body.api_key } : undefined };
  try { return { models: await listModels(tmp) }; } catch (e) { return { models: [], error: e.message, hint: hintFor(e.message) }; }
});
route('POST', '/api/ai/providers/:id/preflight', 'settings', async (req) => { const p = store.get('ai_providers', req.params.id); need(p, 'Not found', 404); return preflight(p); });
route('POST', '/api/ai/providers/:id/models', 'settings', async (req) => { const p = store.get('ai_providers', req.params.id); need(p, 'Not found', 404); try { return { models: await listModels(p) }; } catch (e) { return { models: [], error: e.message }; } });

route('POST', '/api/ask', 'propose', async (req) => {
  need(Array.isArray(req.body.messages) && req.body.messages.length, 'Ask something');
  try { return await ask(req.body.messages, req.body.focus_id); }
  catch (e) { logger('ai').error(`Ask Atlas failed: ${e.message}`, { error: e.message }); throw Object.assign(new ApiError(502, `The AI did not answer: ${e.message}`), { hint: hintFor(e.message) }); }
});
route('POST', '/api/ask/apply', 'write', (req) => {
  const out = applyProposal(req.body.proposal, req.body.actor || 'ai:unknown', req.user.actor);
  return { ok: true, result: out };
});

// ---------- alerts ----------
// ---------- devices on the network ----------
route('GET', '/api/devices', 'read', () => ({ devices: listDevices() }));
route('PATCH', '/api/devices/:id', 'write', (req) => {
  const d = updateDevice(req.params.id, { known: req.body.known, label: req.body.label });
  need(d, 'Device not found', 404);
  return d;
});
route('DELETE', '/api/devices/:id', 'write', (req) => { removeDevice(req.params.id); return { ok: true }; });
route('POST', '/api/devices/:id/add', 'write', (req) => {
  const { user } = req;
  const d = listDevices().find(x => x.id === req.params.id);
  need(d, 'Device not found', 404);
  need(!d.node_id, 'This device is already on the map');
  const name = d.label || d.names[0]?.split('.')[0] || `device-${d.ips[0]}`;
  const n = store.create('nodes', {
    id: slug(name), name, type_id: 'device', category_id: store.get('categories', 'unsorted') ? 'unsorted' : null, site_id: 'home',
    access: 'lan', expected_state: 'sometimes', confirmed: true, confirmed_at: now(), confirmed_by: user.actor, added_on: now(), first_seen: now(), tags: [],
    description: [d.vendor && `Made by ${d.vendor}`, d.mac && `MAC ${d.mac}`].filter(Boolean).join(' · '),
    endpoints: [{ id: newId('ep-'), kind: 'local', host: d.ips[0], probe: false }], fields: {}, locked_fields: [],
  }, user.actor, 'added from the Devices page');
  updateDevice(d.id, { node_id: n.id, known: true });
  return n;
});
route('POST', '/api/checks/certificates', 'write', async () => { await runCertChecks({ force: true }); for (const n of store.all('nodes')) recompute(n.id); return { ok: true }; });

route('GET', '/api/alerts', 'read', (req) => { const h = alertHistoryPage({ page: Number(req.query.page) || 1, per: Math.min(100, Number(req.query.per) || 25) }); return { active: activeAlerts(), history: h.entries, history_page: h }; });
route('POST', '/api/alerts/:key/ack', 'write', (req) => ackAlert(req.params.key, req.user.actor));

// ---------- settings ----------
route('PUT', '/api/settings', 'settings', (req) => {
  const out = store.saveSettings(req.body, req.user.actor);
  if (req.body.logs) configureLog({ level: out.logs.level, retention: out.logs.retention_days, maxMb: out.logs.max_mb });
  if (req.body.health) startHealth();
  if (req.body.git_token !== undefined) setSecret('git:token', req.body.git_token || null);
  return out;
});
route('POST', '/api/settings/git-token', 'settings', (req) => { setSecret('git:token', req.body.token || null); return { ok: true }; });

// ---------- logs & audit ----------
route('GET', '/api/logs', 'settings', (req) => ({ entries: queryLogs({ level: req.query.level, component: req.query.component, q: req.query.q, from: req.query.from, to: req.query.to, limit: Number(req.query.limit || 500) }), components: components() }));
route('GET', '/api/logs/stream', 'settings', (req, res) => {
  const emit = sse(req, res);
  const off = onLog((e) => emit('log', e));
  req.on('close', off);
});
route('GET', '/api/logs/download', 'settings', (req, res) => {
  const lines = queryLogs({ level: req.query.level, component: req.query.component, q: req.query.q, limit: 20000 }).reverse()
    .map(e => `${e.t} ${e.level.toUpperCase().padEnd(5)} [${e.component}] ${e.msg}${e.details ? ' ' + JSON.stringify(e.details) : ''}${e.hint ? `  (hint: ${e.hint})` : ''}`);
  send(res, 200, lines.join('\n') + '\n', { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': `attachment; filename="atlas-log-${now().slice(0, 10)}.txt"` });
});
route('POST', '/api/logs/debug', 'settings', (req) => { setDebug(req.body.component, Number(req.body.minutes || 60)); log.info(`Debug logging on for "${req.body.component}" for ${req.body.minutes || 60} minutes`); return { ok: true }; });
route('GET', '/api/audit', 'read', async (req) => ({ ...(req.query.page ? queryAuditPage({ actor: req.query.actor, collection: req.query.collection, q: req.query.q, page: Number(req.query.page) || 1, per: Math.min(100, Number(req.query.per) || 25) }) : { entries: queryAudit({ actor: req.query.actor, collection: req.query.collection, q: req.query.q, limit: Number(req.query.limit || 300) }) }), commits: store.settings().data?.git?.enabled ? await gitLog(30) : [] }));

// ---------- users & tokens ----------
route('GET', '/api/users', 'settings', () => ({ users: auth.listUsers(), tokens: auth.listTokens() }));
route('POST', '/api/users', 'settings', (req) => auth.createUser(req.body));
route('DELETE', '/api/users/:id', 'settings', (req) => { auth.deleteUser(req.params.id); return { ok: true }; });
route('POST', '/api/users/:id/password', 'settings', (req) => { auth.setPassword(req.params.id, req.body.password); return { ok: true }; });
route('POST', '/api/me/password', 'read', (req) => { need(!config.demo, 'Not in demo mode'); auth.setPassword(req.user.id, req.body.password); return { ok: true }; });
route('POST', '/api/tokens', 'settings', (req) => auth.createToken(req.body));
route('DELETE', '/api/tokens/:id', 'settings', (req) => { auth.revokeToken(req.params.id); return { ok: true }; });

// ---------- widgets, export, backup, system ----------
route('GET', '/api/widgets/:kind', 'read', (req) => widgetData(req.params.kind, req.query));
route('GET', '/api/export/map.md', 'read', (req, res) => send(res, 200, exportMarkdown(), { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': 'attachment; filename="homelab-map.md"' }));
route('GET', '/api/export/inventory.csv', 'read', (req, res) => send(res, 200, exportCsv(), { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="inventory.csv"' }));
route('POST', '/api/backup', 'settings', async (req, res) => {
  const buf = await makeBackup(req.body.passphrase || '');
  send(res, 200, buf, { 'content-type': 'application/gzip', 'content-disposition': `attachment; filename="atlas-backup-${now().slice(0, 10)}.tar.gz"` });
});
rawRoute('POST', '/api/restore', 'settings', async (req) => restoreBackup(req.raw, req.query.passphrase || '', req.user.actor));
route('GET', '/api/system', 'settings', () => {
  const mu = process.memoryUsage();
  return { version: config.version, node: process.version, uptime_s: Math.round(process.uptime()), memory_mb: Math.round(mu.rss / 1048576), data_dir: config.dataDir, config_dir: config.configDir, demo: config.demo, items: store.all('nodes').length, sources: store.all('sources').map(s => ({ id: s.id, name: s.name, ...getSourceState(s.id) })), live: Object.keys(allLive()).length };
});
route('GET', '/api/system/update', 'settings', async (req) => (req.query.check ? checkForUpdate({ force: req.query.check === 'force' }) : updateInfo()));
route('POST', '/api/system/update', 'settings', (req) => requestUpdate((req.body || {}).version));
route('GET', '/api/system/update/progress', 'settings', () => updateProgress());
route('POST', '/api/system/restart', 'settings', () => { log.warn('Restart requested from the web page'); setTimeout(() => process.exit(0), 500); return { ok: true, message: 'Atlas is restarting. It comes back by itself in a few seconds (Docker and the LXC install both restart it).' }; });
route('POST', '/api/widget-secret', 'write', (req) => { need(req.body.dashboard_id && req.body.widget_id, 'Missing widget'); setSecret(`widget:${req.body.dashboard_id}:${req.body.widget_id}`, req.body.value || null); return { ok: true }; });
route('GET', '/api/widget-secret', 'read', (req) => ({ set: hasSecret(`widget:${req.query.dashboard_id}:${req.query.widget_id}`) }));
