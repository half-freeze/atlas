// Live activity from scripts and agents ("atlas-agent event", or POST /api/activity).
// Steps are grouped by job name into runs. When the same steps repeat (3 finished runs that
// touch the same items in the same order), Atlas suggests a workflow already filled with them.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import * as store from './store.js';
import { ensureDir, now, newId, slug } from './util.js';
import { logger } from './log.js';
import { recordFlowEvent, suggestLearned } from './flows.js';
import { findMatch } from './collectors/index.js';

const log = logger('activity');
const file = () => path.join(config.configDir, 'activity.jsonl');
const GAP_MS = 30 * 60000;        // a run with no new step for 30 minutes is finished
const NEED_RUNS = 3;              // matching runs before a workflow is suggested
const jobs = new Map();           // key -> { key, name, runs: [{ id, started, ended, status, steps: [{ node_id, message, status, at, by }] }] } newest first
let loaded = false;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    for (const line of fs.readFileSync(file(), 'utf8').trim().split('\n')) {
      if (!line) continue;
      const r = JSON.parse(line);
      const j = jobs.get(r.job) || { key: r.job, name: r.name || r.job, runs: [] };
      const i = j.runs.findIndex(x => x.id === r.id);
      if (i >= 0) j.runs[i] = r; else j.runs.unshift(r);
      j.runs = j.runs.slice(0, 20);
      jobs.set(r.job, j);
    }
  } catch { /* nothing yet */ }
}
function save(run) { try { ensureDir(config.configDir); fs.appendFileSync(file(), JSON.stringify(run) + '\n'); } catch (e) { log.warn(`Could not save activity: ${e.message}`); } }

/** Keep the file small: rewrite it with only what is kept in memory. */
export function compactActivity() {
  load();
  const all = [...jobs.values()].flatMap(j => j.runs);
  try { ensureDir(config.configDir); fs.writeFileSync(file(), all.map(r => JSON.stringify(r)).join('\n') + (all.length ? '\n' : '')); } catch { /* ignore */ }
}

function closeStale(j, at) {
  for (const r of j.runs) if (!r.ended && Date.parse(at) - Date.parse(r.steps.at(-1)?.at || r.started) > GAP_MS) { r.ended = r.steps.at(-1)?.at || r.started; r.status = 'ok'; save(r); }
}

/** Which item is the step about? An explicit item (id, name or address), else the machine that sent it. */
function nodeFor(body, user) {
  const want = String(body.item || '').trim();
  if (want) {
    const byId = store.get('nodes', want) || store.get('nodes', slug(want));
    if (byId) return byId;
    const hit = findMatch({ names: [want], ips: /^[\d.]+$/.test(want) ? [want] : [] }, null);
    if (hit) return hit;
  }
  if (user?.role === 'agent') { const own = store.find('nodes', n => n.agent_source === `agent-${user.id}`); if (own) return own; }
  const host = String(body.hostname || '').trim();
  return host ? findMatch({ names: [host], ips: [] }, null) : null;
}

const signature = (r) => r.steps.map(s => s.node_id || '?').filter((x, i, a) => x !== a[i - 1]).join('>');

export function recordActivity(body, user) {
  load();
  const name = String(body.job || body.chain || '').trim().slice(0, 80);
  if (!name) throw Object.assign(new Error('Say which job this step belongs to ("job")'), { status: 400 });
  const key = slug(name);
  const at = now();
  const status = ['running', 'done', 'failed'].includes(body.status) ? body.status : 'running';
  const node = nodeFor(body, user);
  const j = jobs.get(key) || { key, name, runs: [] };
  jobs.set(key, j);
  closeStale(j, at);
  let run = body.run_id ? j.runs.find(r => r.id === body.run_id) : j.runs.find(r => !r.ended);
  if (!run) { run = { id: body.run_id || newId('act-'), job: key, name, started: at, ended: null, status: 'running', steps: [] }; j.runs.unshift(run); j.runs = j.runs.slice(0, 20); }
  run.steps.push({ node_id: node?.id || null, message: String(body.message || '').slice(0, 300), status, at, by: user?.actor || 'unknown' });
  if (run.steps.length > 50) run.steps = run.steps.slice(-50);
  if (status === 'failed') { run.status = 'failed'; run.ended = at; }
  else if (status === 'done') { run.status = 'ok'; run.ended = at; }
  save(run);

  // A workflow made from this job (learned, or one you linked with "job") gets the live step too.
  const flow = store.get('flows', `learned-${key}`) || store.find('flows', f => f.job_key === key);
  let flowResult = null;
  if (flow) {
    const idx = Math.max(0, run.steps.length - 1);
    const steps = flow.steps || [];
    let step = node ? steps.findIndex((s, i) => i >= Math.min(idx, steps.length - 1) - 1 && s.node_id === node.id) : -1;
    if (step < 0) step = Math.min(idx, steps.length - 1);
    if (status === 'done') step = steps.length - 1;
    try { flowResult = recordFlowEvent(flow, { step, status, message: body.message, run_id: run.id }, user?.actor || 'unknown'); } catch { /* ignore */ }
  } else if (run.ended && run.status === 'ok') learn(j);
  return { ok: true, job: key, run_id: run.id, run_status: run.status, item: node?.id || null, ...(flowResult ? { workflow: flow.id } : {}) };
}

/** Same steps in 3 finished runs → suggest a workflow (shown as an AI guess). */
function learn(j) {
  const done = j.runs.filter(r => r.ended && r.status === 'ok' && r.steps.some(s => s.node_id));
  if (done.length < NEED_RUNS) return null;
  const sig = signature(done[0]);
  const same = done.filter(r => signature(r) === sig);
  if (same.length < NEED_RUNS || sig.includes('?')) return null;
  const latest = same[0];
  const steps = [];
  for (const s of latest.steps) {
    if (!s.node_id || steps.at(-1)?.node_id === s.node_id) { if (steps.length && s.message && !steps.at(-1).title) steps.at(-1).title = s.message; continue; }
    const n = store.get('nodes', s.node_id);
    steps.push({ node_id: s.node_id, title: s.message || `${n?.name || s.node_id} does its part`, caption: '' });
  }
  const f = suggestLearned(`learned-${j.key}`, j.name, steps, `learned from ${same.length} runs`, { job_key: j.key, min_steps: 1 });
  if (f) log.info(`Learned workflow "${j.name}" from ${same.length} matching runs`);
  return f;
}

/** For the Workflows page: jobs that report steps, and how close each is to a suggestion. */
export function activityJobs() {
  load();
  return [...jobs.values()].map(j => {
    const done = j.runs.filter(r => r.ended && r.status === 'ok');
    const sig = done[0] ? signature(done[0]) : '';
    const matching = sig ? done.filter(r => signature(r) === sig).length : 0;
    const flow = store.get('flows', `learned-${j.key}`) || store.find('flows', f => f.job_key === j.key);
    return { key: j.key, name: j.name, runs: j.runs.length, failed: j.runs.filter(r => r.status === 'failed').length, matching, need: NEED_RUNS, last: j.runs[0]?.steps.at(-1)?.at || j.runs[0]?.started || null, last_status: j.runs[0]?.status || null, flow_id: flow?.id || null, steps: (j.runs[0]?.steps || []).length };
  }).sort((a, b) => String(b.last).localeCompare(String(a.last)));
}

export function forgetJob(key) { load(); jobs.delete(key); compactActivity(); }

/** For tests. */
export function _resetActivity() { jobs.clear(); loaded = false; }
