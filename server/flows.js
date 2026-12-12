import crypto from 'node:crypto';
// Workflow runs (reported live by scripts, agents or MCP) and workflows Atlas finds by itself.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import * as store from './store.js';
import { bus } from './events.js';
import { emitEvent, resolveAlert } from './alerts.js';
import { ensureDir, now, newId, slug } from './util.js';
import { logger } from './log.js';
import { getLive } from './state.js';
import { ownSchedules } from './agent.js';

const log = logger('flows');
const file = () => path.join(config.configDir, 'flow-runs.jsonl');
const runs = new Map(); // flowId -> [{ id, started, ended, status, steps: [{step,status,message,at,by}] }] newest first
let loaded = false;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    for (const line of fs.readFileSync(file(), 'utf8').trim().split('\n')) {
      if (!line) continue;
      const r = JSON.parse(line);
      const list = runs.get(r.flow_id) || [];
      const i = list.findIndex(x => x.id === r.id);
      if (i >= 0) list[i] = r; else list.unshift(r);
      runs.set(r.flow_id, list.slice(0, 30));
    }
  } catch { /* no runs yet */ }
}

function save(run) {
  try { ensureDir(config.configDir); fs.appendFileSync(file(), JSON.stringify(run) + '\n'); } catch (e) { log.warn(`Could not save workflow run: ${e.message}`); }
}

/** Compact the history file now and then so it does not grow forever. */
export function compactRuns() {
  load();
  const all = [...runs.values()].flat();
  try { fs.writeFileSync(file(), all.map(r => JSON.stringify(r)).join('\n') + (all.length ? '\n' : '')); } catch { /* ignore */ }
}

export function flowRuns(flowId, limit = 20) { load(); return (runs.get(flowId) || []).slice(0, limit); }

/**
 * A script, agent or MCP client reports a step: { step, status: running|done|failed, message, run_id }.
 * Step 0 (or no open run) starts a new run. The last step "done" - or status "failed" - ends it.
 */
export function recordFlowEvent(flow, body, actor, opts = {}) {
  load();
  const at = opts.at || now();
  const step = Math.max(0, Number(body.step || 0));
  const status = ['running', 'done', 'failed'].includes(body.status) ? body.status : 'running';
  const message = String(body.message || '').slice(0, 500);
  const list = runs.get(flow.id) || [];
  let run = body.run_id ? list.find(r => r.id === body.run_id) : list.find(r => !r.ended);
  if (!run || (step === 0 && status === 'running' && run.steps.length && !body.run_id)) {
    if (run && !run.ended) { run.ended = at; run.status = 'abandoned'; save(run); }
    run = { id: body.run_id || newId('run-'), flow_id: flow.id, started: at, ended: null, status: 'running', steps: [] };
    list.unshift(run);
  }
  run.steps.push({ step, status, message, at, by: actor });
  const last = (flow.steps || []).length - 1;
  if (status === 'failed') { run.status = 'failed'; run.ended = at; }
  else if (status === 'done' && step >= last) { run.status = 'ok'; run.ended = at; }
  runs.set(flow.id, list.slice(0, 30));
  save(run);
  bus.emit('client', { type: 'flow', data: { id: flow.id, step, status, message, at: now(), by: actor, run_id: run.id } });
  // The demo's endless example run would flood the System log, so it logs quietly.
  log[actor === 'agent:demo' ? 'debug' : 'info'](`${flow.name}: step ${step + 1} ${status}${message ? ` - ${message}` : ''}`, { by: actor });
  const key = `flow:${flow.id}`;
  if (status === 'failed') {
    const what = flow.steps?.[step]?.title || `step ${step + 1}`;
    emitEvent('workflow_failed', { key, title: `Workflow "${flow.name}" failed at: ${what}`, message: message || 'No details were sent.', severity: 'critical' });
  } else if (run.status === 'ok') resolveAlert(key);
  return { ok: true, run_id: run.id, run_status: run.status };
}

// ---------- workflows Atlas finds by itself ----------

/** "homelab-update" → "Homelab update"; a cron line → its script name. */
/** The command without what only sets it up: `cd dir &&`, `PATH="…"` and other VAR=value, sudo, nice… */
function mainCommand(command) {
  let c = String(command || '').trim(), prev;
  do {
    prev = c;
    c = c.replace(/^cd \S+ *(&&|;) */, '')
      .replace(/^[A-Za-z_][A-Za-z0-9_]*=("[^"]*"|'[^']*'|\S*)\s+/, '')
      .replace(/^(sudo|nice|ionice|nohup|env|flock -\w+ \S+|flock \S+|timeout \S+|\/usr\/bin\/env)\s+/, '');
  } while (c !== prev);
  return c;
}

/** What a job does, in plain words, when the system does not say: from well-known commands and the
 *  words in a script's name. A description the system gives (or the owner typed) always wins. */
const KNOWN_JOBS = [
  [/hc-ping|healthchecks|uptime.?kuma|\/ping\/|betteruptime|cronitor/i, 'Tells a health-check service this machine is alive (it warns you when the pings stop)'],
  [/pihole\s+updateGravity|gravity/i, 'Updates the Pi-hole block lists'],
  [/pihole\s+flush/i, 'Empties the Pi-hole query log'],
  [/certbot|acme\.sh|renew-?certs?|letsencrypt/i, 'Renews HTTPS certificates'],
  [/wtmpdb/i, 'Tidies the login history (a standard system job)'],
  [/logrotate/i, 'Rotates and compresses log files so they do not fill the disk'],
  [/fstrim/i, 'Tells the SSD which blocks are free (keeps it fast)'],
  [/apt-daily-upgrade/i, 'Installs security updates (Debian / Ubuntu)'],
  [/apt-daily/i, 'Downloads the list of available updates'],
  [/man-db/i, 'Refreshes the manual pages index'],
  [/zpool\s+scrub|zfs-scrub|scrub/i, 'Checks every disk block of the pool for damage (scrub)'],
  [/smartctl|smartd/i, 'Checks the health of the disks (SMART)'],
  [/vzdump/i, 'Backs up Proxmox guests'],
  [/proxmox-backup|pbs/i, 'Sends a backup to Proxmox Backup Server'],
  [/docker\s+(system|image)\s+prune/i, 'Removes unused Docker images to free space'],
  [/restic|borg|kopia|duplicati|rclone\s+(sync|copy)/i, 'Makes or copies a backup'],
  [/rsync/i, 'Copies files to another place (rsync)'],
  [/nvidia-smi\s+-pm/i, 'Keeps the NVIDIA GPU driver loaded (persistence mode)'],
  [/watchtower/i, 'Updates Docker containers'],
  [/update-lxcs?|pveam|apt(-get)?\s+(upgrade|dist-upgrade)/i, 'Updates the containers or packages'],
];
const WORDS = [[/backup|bak/i, 'Makes a backup'], [/clean|purge|prune|tidy/i, 'Cleans up old files'], [/reboot|restart/i, 'Restarts something when needed'], [/watchdog|monitor|check|health/i, 'Checks that something is still working'], [/sync/i, 'Keeps two places in sync'], [/update|upgrade/i, 'Installs updates'], [/mount/i, 'Checks a mounted share or disk'], [/report|digest|summary/i, 'Sends a report'], [/rotate/i, 'Rotates log files']];
export function describeJob(j) {
  if (j.description && j.description !== j.name) return { text: j.description, from: j.kind === 'timer' ? 'systemd' : 'comment' };
  const cmd = `${j.name} ${j.command || ''}`;
  for (const [re, text] of KNOWN_JOBS) if (re.test(cmd)) return { text, from: 'atlas' };
  const prog = (mainCommand(j.command).split(/\s+/).find(w => /[a-z]/i.test(w) && !/^(bash|sh|python3?|node|php|perl)$/.test(w.split('/').pop())) || j.name || '').split('/').pop();
  for (const [re, text] of WORDS) if (re.test(prog)) return { text: `${text} (script ${prog})`, from: 'atlas' };
  return { text: '', from: null };
}

/** Shell words, keeping "quoted parts" together and without their quotes. */
function shellWords(cmd) {
  return (String(cmd || '').match(/"[^"]*"|'[^']*'|\S+/g) || []).map(w => w.replace(/^["']|["']$/g, ''));
}

/** The program a cron line really runs: skips VAR=…, sudo / env / flock…, `bash -c "…"`, options. */
function cronProgram(command, depth = 0) {
  const words = shellWords(mainCommand(String(command || '').replace(/\$\((?:command -v|which) ([^)\s]+)\)/g, '$1')));
  let i = 0;
  const shell = (w) => /^(bash|sh|zsh|dash|python3?|node|php|perl|pwsh|powershell)$/.test(String(w).split('/').pop());
  while (i < words.length) {
    const w = words[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || /^(sudo|nice|ionice|nohup|env|timeout|flock|exec|test)$/.test(w.split('/').pop())) { i++; continue; }
    if (shell(w)) {
      if (words[i + 1] === '-c' && words[i + 2] && depth < 2) return cronProgram(words[i + 2], depth + 1);
      i++; while (i < words.length && words[i].startsWith('-')) i++;
      return words[i] || w;
    }
    if (w === '[' || w === '[[') { while (i < words.length && !/^\]\]?$/.test(words[i])) i++; i++; continue; }
    if (w.startsWith('-') || /^(&&|\|\||;|\]|if|then|!)$/.test(w)) { i++; continue; }
    return w;
  }
  return '';
}

export function prettyJob(j) {
  let base = j.name;
  if (j.kind === 'cron') {
    const cmd = mainCommand(j.command);
    const url = cmd.match(/https?:\/\/([^/\s:'"]+)/);
    const prog = cronProgram(j.command);
    if (/^(curl|wget)$/.test(prog.split('/').pop()) && url) return `Web call to ${url[1]}`;
    base = prog.replace(/\$\{?[A-Za-z_]+\}?\/?/g, '').split('/').pop();
  }
  base = String(base || '').replace(/^\\+/, '').split('\\').pop().replace(/["'`$(){}<>|&;]/g, '').replace(/\.(sh|py|js|timer|service|ps1)$/, '').replace(/[-_]+/g, ' ').trim();
  // Nothing readable left (a line made of quotes or variables): say what it does instead.
  if (!/[a-z]/i.test(base)) {
    const d = describeJob(j).text;
    return d ? d.replace(/ \(script .*\)$/, '') : `${j.kind === 'cron' ? 'Cron job' : 'Scheduled job'}${j.schedule ? ` (${j.schedule})` : ''}`;
  }
  const ACR = new Set(['db', 'dns', 'nas', 'ssl', 'ssh', 'api', 's3', 'vm', 'lxc', 'zfs', 'nfs', 'smb', 'ip', 'pg']);
  base = base.split(' ').map(w => (ACR.has(w.toLowerCase()) ? w.toUpperCase() : w)).join(' ');
  return base[0].toUpperCase() + base.slice(1);
}

// Standard jobs every Linux install has. On their own they are not a workflow worth showing - only
// when their command reaches another item on the map.
const SYSTEM_JOBS = /^(wtmpdb|logrotate|fstrim|apt-daily|apt-daily-upgrade|man-db|e2scrub|e2scrub_all|systemd-tmpfiles|dpkg-db-backup|sysstat|debian-sa1|phpsessionclean|sessionclean|motd-news|fwupd-refresh|update-notifier|ua-timer|snapd|certbot|anacron|pve-daily-update|zfs-scrub|zpool-trim|plocate-updatedb|mlocate|popularity-contest|exim4-base|sa-update|apt-compat|cracklib-runtime|xfs_scrub|btrfs-scrub|lvm2-lvmpolld|raid-check)\b/i;
export function isSystemJob(j) {
  const prog = j.kind === 'cron' ? cronProgram(j.command).split('/').pop() : '';
  return SYSTEM_JOBS.test(String(j.name || '').replace(/\.(timer|service)$/, '')) || (prog && SYSTEM_JOBS.test(prog)) || /\/etc\/cron\.(daily|weekly|monthly|hourly)/.test(j.command || '') || /debian-sa1|e2scrub|zfsutils/.test(`${j.name} ${j.command || ''}`);
}

/** systemd OnCalendar / timer settings in plain words: "Sun *-*-* 07:30:00" → "every Sunday at 07:30". */
export function calendarText(expr) {
  const e = String(expr || '').trim();
  if (!e) return '';
  const named = { minutely: 'every minute', hourly: 'every hour', daily: 'every day at 00:00', weekly: 'every Monday at 00:00', monthly: 'on the 1st of every month', yearly: 'once a year', annually: 'once a year', quarterly: 'every 3 months', semiannually: 'twice a year' }[e.toLowerCase()];
  if (named) return named;
  const mono = e.match(/^(OnBootUSec|OnStartupUSec|OnActiveUSec|OnUnitActiveUSec|OnUnitInactiveUSec)\s+(\S+)$/);
  if (mono) return /Boot|Startup/.test(mono[1]) ? `${mono[2]} after the machine starts` : `every ${mono[2]}`;
  const DAY = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
  const m = e.match(/^(?:([A-Za-z.,]+)\s+)?(\*|\d{4})-(\*|\d{1,2})-(\*|\d{1,2})\s+(\d{1,2}|\*)(?::(\d{1,2}|\*|\d+\/\d+))?(?::\d{1,2})?$/);
  const every = e.match(/^\*-\*-\*\s+\*:(\d+)\/(\d+)(?::00)?$|^\*:(\d+)?\/(\d+)$|^\*:0\/(\d+)$/);
  if (every) { const n = every[2] || every[4] || every[5]; return `every ${n} minutes`; }
  if (!m) return e;
  const [, days, y, mo, d, h, mi] = m;
  if (y !== '*') return e;
  if (h === '*') return mi && /^\d+$/.test(mi) ? `every hour at :${mi.padStart(2, '0')}` : e;
  const time = `${h.padStart(2, '0')}:${(mi && /^\d+$/.test(mi) ? mi : '00').padStart(2, '0')}`;
  let when = 'every day';
  if (days) {
    const dl = days.toLowerCase();
    if (/^mon\.\.fri$/.test(dl)) when = 'on weekdays';
    else if (/^sat(,|\.\.)sun$/.test(dl)) when = 'at weekends';
    else { const list = dl.split(',').map(x => DAY[x.slice(0, 3)]).filter(Boolean); if (!list.length) return e; when = `every ${list.join(', ')}`; }
  }
  if (d !== '*' && mo === '*' && !days) when = `on day ${Number(d)} of every month`;
  else if (d !== '*' || mo !== '*') return e;
  return `${when} at ${time}`;
}

/** Every scheduled job the agents see, for the Scheduled Jobs page: what, when, where, what it reaches. */
/** One job, the same across scans: machine + kind + name + command. */
export function jobKey(nodeId, j) { return crypto.createHash('sha1').update(`${nodeId}|${j.kind}|${j.name}|${j.command || ''}`).digest('hex').slice(0, 16); }

export function scheduleList() {
  const nodes = store.all('nodes');
  const flows = store.all('flows');
  const jobs = [], noJobs = [], oldAgents = [];
  for (const n of nodes.filter(x => x.agent_source)) {
    const l = getLive(n.id) || {};
    const ver = l.agent?.agent_version || '';
    if (!l.agent) continue;
    if (!Array.isArray(l.agent.schedules) || (ver && newerVer('1.3.0', ver))) { oldAgents.push({ id: n.id, name: n.name, version: ver }); continue; }
    const mine = ownSchedules(l.agent.schedules);
    if (!mine.length) noJobs.push({ id: n.id, name: n.name });
    for (const j of mine) {
      const when = j.kind === 'cron' ? cronText(j.schedule) : j.kind === 'timer' ? calendarText(j.schedule) : j.schedule;
      // every line of one crontab has the same name ("crontab of root"), so cron jobs also match on the command
      const flow = flows.find(f => f.job?.node_id === n.id && f.job.name === j.name && (j.kind !== 'cron' || !f.job.command || f.job.command === j.command));
      jobs.push({
        node_id: n.id, node_name: n.name, kind: j.kind, name: j.name, title: prettyJob(j), user: j.user, command: j.command,
        schedule: j.schedule, when: when || j.schedule || '', next: j.next && j.next !== 'n/a' ? j.next : null, last: j.last && j.last !== 'n/a' ? j.last : null,
        result: j.result || null, failed: !!(j.result && !/^(success|0)$/i.test(j.result)),
        on: j.on === 'yes' ? true : j.on === 'no' ? false : null, key: jobKey(n.id, j),
        ...(() => { const own = (store.settings().job_notes || {})[jobKey(n.id, j)]; const d = describeJob(j); return own ? { description: own, description_from: 'you' } : { description: d.text, description_from: d.from }; })(),
        reaches: targetsOf(j.command, n, nodes).map(t => ({ id: t.id, name: t.name })), outside: outsideHosts(j.command, nodes), flow_id: flow?.id || null, flow_confirmed: !!flow?.confirmed,
      });
    }
  }
  jobs.sort((a, b) => (b.failed - a.failed) || ((a.on === false) - (b.on === false)) || a.node_name.localeCompare(b.node_name) || a.title.localeCompare(b.title));
  return { jobs, machines_without_jobs: noJobs, old_agents: oldAgents };
}
/** Web addresses a command talks to that are not items on the map (e.g. a health-check service). */
function outsideHosts(command, nodes) {
  const known = new Set(nodes.flatMap(n => (n.endpoints || []).flatMap(e => [e.host, e.url && (() => { try { return new URL(e.url).hostname; } catch { return null; } })()])).filter(Boolean).map(h => String(h).toLowerCase()));
  const hosts = [...String(command || '').matchAll(/https?:\/\/([^/\s:'"]+)/g)].map(m => m[1].toLowerCase());
  return [...new Set(hosts)].filter(h => !known.has(h)).slice(0, 3);
}
const newerVer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

/** "0 6 * * 1" → "every Monday at 06:00"; anything unusual is left as it is. */
export function cronText(expr) {
  const e = String(expr || '').trim();
  const at = { '@daily': 'every day at 00:00', '@midnight': 'every day at 00:00', '@hourly': 'every hour', '@weekly': 'every Sunday at 00:00', '@monthly': 'on the 1st of every month', '@yearly': 'once a year', '@annually': 'once a year', '@reboot': 'when the machine starts' }[e];
  if (at) return at;
  const f = e.split(/\s+/);
  if (f.length !== 5) return e;
  const [mi, h, dom, mon, dow] = f;
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const num = (x) => /^\d+$/.test(x);
  if (mon !== '*') return e;
  if (num(mi) && h === '*' && dom === '*' && dow === '*') return `every hour at :${mi.padStart(2, '0')}`;
  const step = h.match(/^\*\/(\d+)$/);
  if (num(mi) && step && dom === '*' && dow === '*') return `every ${step[1]} hours at :${mi.padStart(2, '0')}`;
  const mstep = mi.match(/^\*\/(\d+)$/);
  if (mstep && h === '*' && dom === '*' && dow === '*') return `every ${mstep[1]} minutes`;
  if (mi === '*' && h === '*' && dom === '*' && dow === '*') return 'every minute';
  if (!num(mi) || !/^\d+(,\d+)*$/.test(h)) return e;
  const time = h.split(',').map(x => `${x.padStart(2, '0')}:${mi.padStart(2, '0')}`).join(' and ');
  if (dom === '*' && dow === '*') return `every day at ${time}`;
  if (dom === '*' && /^[0-7](,[0-7])*$/.test(dow)) return `every ${dow.split(',').map(d => DAYS[Number(d)]).join(', ')} at ${time}`;
  if (dom === '*' && dow === '1-5') return `on weekdays at ${time}`;
  if (num(dom) && dow === '*') return `on day ${dom} of every month at ${time}`;
  return e;
}

/** Other items a command mentions: by address, host name or a distinctive item name. */
function targetsOf(command, self, nodes) {
  const cmd = ` ${String(command || '').toLowerCase()} `;
  if (!cmd.trim()) return [];
  const out = [];
  for (const n of nodes) {
    if (n.id === self.id || n.parent_id === self.id || ['job', 'storage'].includes(n.type_id) && !n.endpoints?.length) continue;
    const hosts = (n.endpoints || []).flatMap(e => [e.host, e.url && (() => { try { return new URL(e.url).hostname; } catch { return null; } })()]).filter(Boolean).map(h => String(h).toLowerCase());
    const byHost = hosts.some(h => new RegExp(`[^a-z0-9.-]${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9-]|\\.[a-z0-9])`).test(cmd));
    const nm = slug(n.name);
    const byName = nm.length >= 5 && new RegExp(`[^a-z0-9]${nm.replace(/-/g, '[-_ ]?')}[^a-z0-9]`).test(cmd);
    if (byHost || byName) out.push(n);
    if (out.length >= 4) break;
  }
  return out;
}

const nm = (id) => store.get('nodes', id)?.name || id;

const stepIds = (steps) => JSON.stringify((steps || []).map(x => x.node_id));
let seenNow = null; // ids discovery produced in this run (to find workflows whose source is gone)

function suggest(id, name, trigger, icon, steps, why, extra = {}) {
  if (store.find('ignored', i => i.source_id === 'discovery' && i.source_ref === id)) return null;
  seenNow?.add(id);
  const good = steps.filter(s => s.node_id && store.get('nodes', s.node_id));
  const old = store.get('flows', id);
  const { min_steps: _m, ...more } = extra;
  if (old) {
    if (old.source_id !== 'discovery' || good.length < (extra.min_steps || 2)) return null;
    const changed = old.name !== name || old.trigger !== trigger || stepIds(old.steps) !== stepIds(good);
    const patch = {};
    if (old.source_gone) patch.source_gone = null;
    if (changed && !old.user_edited) {
      // Found by Atlas and not edited by a person: it follows what the source says now - also after it
      // was confirmed (a backup job that now covers other guests, a new schedule, a new name).
      Object.assign(patch, { name, trigger, steps: good, source_changed: null, ...more });
      store.update('flows', id, patch, 'system:discovery', 'changed in the source');
      log.info(`Workflow "${name}" updated: its source changed`);
      return null;
    }
    if (changed && old.user_edited) {
      // A person edited it: keep their version, but say the source changed (Workflows page offers the new one).
      const next = { name, trigger, steps: good, at: now() };
      if (stepIds(old.source_changed?.steps) !== stepIds(good) || old.source_changed?.name !== name || old.source_changed?.trigger !== trigger) patch.source_changed = next;
    } else if (old.source_changed) patch.source_changed = null;
    if (Object.keys(patch).length) store.update('flows', id, patch, 'system:discovery', 'source checked', { silent: true });
    return null;
  }
  if (good.length < (extra.min_steps || 2)) return null;
  const t = now();
  return store.create('flows', { id, name, trigger, icon, steps: good, confirmed: false, added_on: t, discovered: why, source_id: 'discovery', source_ref: id, ...more }, 'system:discovery', why);
}

/** The new version the source has, for a workflow a person edited. */
export function followSource(id, actor) {
  const f = store.get('flows', id);
  if (!f?.source_changed) return null;
  const { name, trigger, steps } = f.source_changed;
  return store.update('flows', id, { name, trigger, steps, source_changed: null, user_edited: false }, actor, 'took the new version from the source');
}

/** A workflow learned from repeated runs (see activity.js). */
export function suggestLearned(id, name, steps, why, extra) {
  const f = suggest(id, name, 'learned from your scripts', 'spark', steps, why, extra);
  if (f) emitEvent('new_item', { title: `Workflow learned: ${name}`, message: `${why}. Check it on the AI Guesses page.`, severity: 'info' });
  return f;
}

/** Look at what the sources found and suggest workflows (shown as AI guesses). */
export function discoverFlows() {
  const nodes = store.all('nodes').filter(n => !n.missing_since);
  const made = [];
  seenNow = new Set();
  const judged = new Set(); // agent machines whose job list Atlas has now (only those can say "this job is gone")
  // 1. Proxmox backup jobs: job → guests it covers → where it writes
  for (const job of nodes.filter(n => n.type_id === 'job' && String(n.source_ref || '').startsWith('backup/'))) {
    const host = job.parent_id;
    // Only the guests THIS job saves ("all" = every guest on the host except the excluded ones).
    const want = String(job.fields?.guests || '');
    const ids = new Set(want.split(/[,\s]+/).filter(Boolean));
    const excluded = new Set(String(job.fields?.exclude || '').split(/[,\s]+/).filter(Boolean));
    const vmidOf = (g) => String(g.vmid || '').replace(/\D/g, '');
    const guests = nodes.filter(g => g.parent_id === host && ['lxc', 'vm'].includes(g.type_id) && (want === 'all' ? !excluded.has(vmidOf(g)) : !want ? getLive(g.id)?.backup_covered : ids.has(vmidOf(g)))).slice(0, 12);
    const storeNode = nodes.find(s => s.type_id === 'storage' && (s.name === job.fields?.storage || s.source_ref?.endsWith(`/${job.fields?.storage}`)));
    const f = suggest(`auto-${slug(job.id)}`, job.name.replace(/^Backup job/, 'Backup'), job.fields?.schedule ? `schedule ${job.fields.schedule}` : 'on a schedule', 'save', [
      { node_id: job.id, title: 'The backup job starts', caption: `On ${nm(host)}` },
      ...guests.map(g => ({ node_id: g.id, title: `${g.name} is saved`, caption: '' })),
      ...(storeNode ? [{ node_id: storeNode.id, title: `Written to ${storeNode.name}`, caption: '' }] : []),
    ], 'found from a Proxmox backup job');
    if (f) made.push(f);
  }
  // 2. Coolify apps built from git: git server → Coolify server → the app
  const git = nodes.find(n => /gitea|forgejo|gitlab/i.test(`${n.name} ${n.id}`));
  for (const app of nodes.filter(n => n.fields?.coolify_kind === 'application')) {
    const server = app.parent_id;
    const repoHost = String(app.fields?.repo || '');
    const src = git && (repoHost.includes(git.name) || !/github\.com|gitlab\.com|bitbucket/.test(repoHost)) ? git : null;
    const f = suggest(`auto-deploy-${slug(app.id)}`, `Deploy ${app.name}`, 'when code is pushed', 'rocket', [
      ...(src ? [{ node_id: src.id, title: 'Code is pushed', caption: repoHost }] : []),
      ...(server ? [{ node_id: server, title: 'Coolify builds the new version', caption: '' }] : []),
      { node_id: app.id, title: 'The new version runs', caption: app.endpoints?.find(e => e.url)?.url || '' },
    ], 'found from a Coolify app');
    if (f) made.push(f);
  }
  // 3. Watchtower: checks for new images and updates the containers next to it
  for (const w of nodes.filter(n => n.type_id === 'docker' && /watchtower/i.test(`${n.fields?.image || ''} ${n.name}`))) {
    const sib = nodes.filter(n => n.type_id === 'docker' && n.parent_id === w.parent_id && n.id !== w.id && n.expected_state !== 'stopped').slice(0, 6);
    const f = suggest(`auto-updates-${slug(w.id)}`, `Container updates (${nm(w.parent_id) || 'Docker'})`, 'Watchtower schedule', 'refresh', [
      { node_id: w.id, title: 'Watchtower checks for new images', caption: '' },
      ...sib.map(s => ({ node_id: s.id, title: `${s.name} updated if there is a new version`, caption: '' })),
    ], 'found from Watchtower');
    if (f) made.push(f);
  }
  // 4. Well-known app chains: if the apps are there, the everyday path through them is too.
  const app = (...names) => {
    const key = (n) => slug(String(n.fields?.image || '').replace(/^.*\//, '').replace(/:.*$/, ''));
    for (const want of names) {
      const hit = nodes.find(n => slug(n.name) === want) || nodes.find(n => key(n) === want) || nodes.find(n => slug(n.name).endsWith(`-${want}`) && !/^ts-/.test(slug(n.name)));
      if (hit) return hit;
    }
    return null;
  };
  const requester = app('seerr', 'jellyseerr', 'overseerr', 'ombi');
  const indexer = app('prowlarr', 'jackett');
  const downloader = app('qbittorrent', 'transmission', 'deluge', 'sabnzbd', 'nzbget');
  const subs = app('bazarr');
  const player = app('jellyfin', 'plex', 'emby');
  for (const [what, manager, kind] of [['movie', app('radarr'), 'film'], ['TV show', app('sonarr'), 'film']]) {
    if (!manager || !player || (!requester && !downloader)) continue;
    const steps = [
      requester && { node_id: requester.id, title: `Someone asks for a ${what}`, caption: requester.name },
      { node_id: manager.id, title: `${manager.name} adds it and looks for a release`, caption: '' },
      indexer && { node_id: indexer.id, title: `${indexer.name} searches the indexers`, caption: '' },
      downloader && { node_id: downloader.id, title: `${downloader.name} downloads it`, caption: '' },
      { node_id: manager.id, title: `${manager.name} renames it and moves it into the library`, caption: '' },
      subs && { node_id: subs.id, title: `${subs.name} fetches subtitles`, caption: '' },
      { node_id: player.id, title: `It shows up in ${player.name}`, caption: '' },
    ].filter(Boolean);
    const f = suggest(`auto-request-${slug(what)}`, `Request a ${what}`, requester ? `a request in ${requester.name}` : 'added by hand', kind, steps, 'found from well-known apps');
    if (f) made.push(f);
  }
  const chat = app('open-webui', 'openwebui', 'librechat', 'anythingllm');
  const llm = app('ollama', 'localai', 'litellm', 'vllm');
  if (chat && llm) {
    const f = suggest('auto-ai-chat', 'Ask the local AI', `a question in ${chat.name}`, 'spark', [
      { node_id: chat.id, title: `You type a question in ${chat.name}`, caption: '' },
      { node_id: llm.id, title: `${llm.name} runs the model and answers`, caption: '' },
      { node_id: chat.id, title: 'The answer shows in the chat', caption: '' },
    ], 'found from well-known apps');
    if (f) made.push(f);
  }
  // 5. Scheduled jobs the atlas-agent sees (systemd timers, cron, Windows Task Scheduler):
  //    the machine runs it on a schedule → the other items its command talks to.
  for (const n of nodes.filter(x => x.agent_source)) {
    if (Array.isArray(getLive(n.id)?.agent?.schedules)) judged.add(n.id);
    for (const j of ownSchedules(getLive(n.id)?.agent?.schedules).filter(x => x.on !== 'no')) { // a job switched off is not a workflow
      const targets = targetsOf(j.command, n, nodes);
      if (!targets.length && isSystemJob(j)) continue; // "Wtmpdb rotate" on every machine is not a workflow
      const what = j.kind === 'timer' ? 'timer' : j.kind === 'task' ? 'scheduled task' : 'cron job';
      const name = prettyJob(j);
      const plain = j.kind === 'cron' ? cronText(j.schedule) : j.kind === 'timer' ? calendarText(j.schedule) : j.schedule;
      const when = plain && plain !== j.schedule ? `${plain} (${j.schedule})` : (j.schedule || 'on a schedule');
      const f = suggest(`auto-job-${slug(n.id)}-${slug(j.name + (j.kind === 'cron' ? `-${j.command}` : '')).slice(0, 60)}`, name, `${what} · ${when}`, 'clock', [
        { node_id: n.id, title: `${n.name} runs ${j.kind === 'cron' ? `"${j.command.split(' ')[0].split('/').pop()}"` : `"${j.name}"`}`, caption: j.command.slice(0, 120) },
        ...targets.map(t => ({ node_id: t.id, title: `It reaches ${t.name}`, caption: '' })),
      ], `found from a ${what} on ${n.name}`, { min_steps: 1, job: { node_id: n.id, kind: j.kind, name: j.name, ...(j.kind === 'cron' ? { command: j.command } : {}) } });
      if (f) made.push(f);
    }
  }
  // Workflows Atlas found whose source no longer has them (a backup job deleted, a cron line removed,
  // a standard system job): removed while nobody kept them; kept but marked when a person did.
  const seen = seenNow; seenNow = null;
  for (const f of store.filter('flows', x => x.source_id === 'discovery' && !seen.has(x.id) && !/learned/i.test(x.trigger || ''))) {
    if (f.job && !judged.has(f.job.node_id) && store.get('nodes', f.job.node_id)) continue; // that machine has not reported yet
    const kept = f.user_edited || (f.confirmed && !String(f.confirmed_by || '').startsWith('system:'));
    if (!kept) { store.remove('flows', f.id, 'system:discovery', 'no longer in its source'); log.info(`Workflow "${f.name}" removed: no longer in its source`); }
    else if (!f.source_gone) store.update('flows', f.id, { source_gone: now() }, 'system:discovery', 'no longer in its source');
  }
  if (made.length) {
    emitEvent('new_item', { title: `${made.length} workflow${made.length > 1 ? 's' : ''} found`, message: `${made.map(f => f.name).join(', ')}. Check them on the AI Guesses page.`, severity: 'info' });
    log.info(`Suggested ${made.length} workflow(s): ${made.map(f => f.name).join(', ')}`);
  }
  return made;
}
