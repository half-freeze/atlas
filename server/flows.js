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
 * Step 0 (or no open run) starts a new run. The last step "done" — or status "failed" — ends it.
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
  log[actor === 'agent:demo' ? 'debug' : 'info'](`${flow.name}: step ${step + 1} ${status}${message ? ` — ${message}` : ''}`, { by: actor });
  const key = `flow:${flow.id}`;
  if (status === 'failed') {
    const what = flow.steps?.[step]?.title || `step ${step + 1}`;
    emitEvent('workflow_failed', { key, title: `Workflow "${flow.name}" failed at: ${what}`, message: message || 'No details were sent.', severity: 'critical' });
  } else if (run.status === 'ok') resolveAlert(key);
  return { ok: true, run_id: run.id, run_status: run.status };
}

// ---------- workflows Atlas finds by itself ----------

const nm = (id) => store.get('nodes', id)?.name || id;

function suggest(id, name, trigger, icon, steps, why) {
  if (store.find('ignored', i => i.source_id === 'discovery' && i.source_ref === id)) return null;
  const good = steps.filter(s => s.node_id && store.get('nodes', s.node_id));
  const old = store.get('flows', id);
  if (old) {
    // A guess nobody has kept yet follows what the source says now (new name, guests added or removed).
    if (!old.confirmed && old.source_id === 'discovery' && good.length >= 2 && (old.name !== name || JSON.stringify(old.steps.map(x => x.node_id)) !== JSON.stringify(good.map(x => x.node_id)))) {
      store.update('flows', id, { name, trigger, steps: good }, 'system:discovery', 'updated from the source', { silent: true });
    }
    return null;
  }
  if (good.length < 2) return null;
  const t = now();
  return store.create('flows', { id, name, trigger, icon, steps: good, confirmed: false, added_on: t, discovered: why, source_id: 'discovery', source_ref: id }, 'system:discovery', why);
}

/** Look at what the sources found and suggest workflows (shown as AI guesses). */
export function discoverFlows() {
  const nodes = store.all('nodes').filter(n => !n.missing_since);
  const made = [];
  // 1. Proxmox backup jobs: job → guests it covers → where it writes
  for (const job of nodes.filter(n => n.type_id === 'job' && String(n.source_ref || '').startsWith('backup/'))) {
    const host = job.parent_id;
    // Only the guests THIS job saves ("all" = every guest on the host except the excluded ones).
    const want = String(job.fields?.guests || '');
    const ids = new Set(want.split(/[,\s]+/).filter(Boolean));
    const vmidOf = (g) => String(g.vmid || '').replace(/\D/g, '');
    const guests = nodes.filter(g => g.parent_id === host && ['lxc', 'vm'].includes(g.type_id) && (want === 'all' || !want ? getLive(g.id)?.backup_covered : ids.has(vmidOf(g)))).slice(0, 12);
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
  if (made.length) {
    emitEvent('new_item', { title: `${made.length} workflow${made.length > 1 ? 's' : ''} found`, message: `${made.map(f => f.name).join(', ')}. Check them on the AI guesses page.`, severity: 'info' });
    log.info(`Suggested ${made.length} workflow(s): ${made.map(f => f.name).join(', ')}`);
  }
  return made;
}
