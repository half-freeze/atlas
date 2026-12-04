// "Is there a newer Atlas?" - asks the releases page of the repository you install from (GitHub or
// Gitea/Forgejo), once every 12 hours at most. Atlas itself never replaces its own files: on an
// install made with install.sh, "Update now" only leaves a request file with the wanted version,
// and a root systemd service (atlas-update.path → atlas-update) does the update from the
// repository root chose the first time (/etc/atlas/update-source). Atlas can pick the version,
// never the place it is downloaded from.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as store from './store.js';
import { config, fromNpm } from './config.js';
import { request } from './http-client.js';
import { logger } from './log.js';

const log = logger('updates');
let last = null; // { latest, url, notes, checked_at, error }

export function updateSource() {
  return String(store.settings().system?.update_source || config.sourceUrl || '').trim().replace(/\.git$/, '').replace(/\/$/, '');
}

const newer = (a, b) => { const x = String(a).replace(/^v/, '').split('.').map(Number), y = String(b).replace(/^v/, '').split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

const ETC = () => process.env.ATLAS_ETC_DIR || '/etc/atlas';
const UNITS = () => process.env.ATLAS_UNIT_DIR || '/etc/systemd/system';
const reqFile = () => path.join(config.configDir, 'update-request');
const logFile = () => path.join(config.configDir, 'update.log');

/** How this Atlas was installed, and the update command that fits it. */
/** On start: if the installer locked an update source and Settings has none yet, show it in Settings
 *  too (Settings → System, and the setup guide's "Easy updates" step then counts as done). */
export function adoptLockedSource() {
  try {
    const locked = fs.readFileSync(path.join(ETC(), 'update-source'), 'utf8').trim();
    if (locked && !store.settings().system?.update_source) store.saveSettings({ system: { update_source: locked } }, 'system:install');
  } catch { /* no locked source */ }
}

export function installInfo() {
  const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
  const docker = fs.existsSync('/.dockerenv') || !!process.env.ATLAS_IN_DOCKER;
  const systemd = fs.existsSync(path.join(UNITS(), 'atlas.service'));
  const locked = read(path.join(ETC(), 'update-source'));
  const button = !docker && systemd && !!locked && fs.existsSync(path.join(UNITS(), 'atlas-update.path'));
  // The Proxmox container number of this Atlas, if a Proxmox source lists a guest with one of our addresses.
  const mine = new Set(Object.values(os.networkInterfaces()).flat().filter(Boolean).map(i => i.address));
  const me = store.all('nodes').find(n => /^CT \d+$/.test(String(n.vmid || '')) && (n.endpoints || []).some(e => mine.has(e.host)));
  const ctid = me ? String(me.vmid).replace(/^CT /, '') : null;
  const src = locked || updateSource();
  const raw = rawScriptUrl(src);
  const first = raw ? `curl -fsSL ${raw} | bash -s -- ${src}` : null;
  return {
    kind: docker ? 'docker' : fromNpm ? 'npm' : systemd ? 'systemd' : 'other', button: button && !fromNpm, locked_source: locked || null, ctid,
    commands: {
      // Inside the Atlas machine (Proxmox: the container's Console).
      inside: locked ? 'atlas-update' : first,
      // From the Proxmox host Shell.
      host: (locked ? `pct exec ${ctid || '<CT number>'} -- /usr/local/bin/atlas-update` : first ? `pct exec ${ctid || '<CT number>'} -- bash -c "${first}"` : null),
      docker: 'docker compose pull && docker compose up -d',
      npm: 'npm install -g homelab-atlas@latest',
    },
  };
}

/** The raw address of scripts/update.sh in a GitHub / Gitea / Forgejo repository. */
export function rawScriptUrl(src) {
  const m = String(src || '').replace(/\.git$/, '').replace(/\/$/, '').match(/^(https?:\/\/[^/]+)\/([^/]+)\/([^/]+)$/);
  if (!m) return null;
  const [, host, owner, repo] = m;
  return /github\.com$/.test(host) ? `https://raw.githubusercontent.com/${owner}/${repo}/main/scripts/update.sh` : `${host}/${owner}/${repo}/raw/branch/main/scripts/update.sh`;
}

/** The "Update now" button: leave the request for the root update service. */
export function requestUpdate(version) {
  const inst = installInfo();
  if (!inst.button) throw Object.assign(new Error(inst.kind === 'docker' ? 'In Docker, update with: docker compose pull && docker compose up -d' : 'Run the update command once by hand first (shown under How to update); after that this button works.'), { status: 409 });
  const v = String(version || last?.latest || '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(v)) throw Object.assign(new Error('Check for a newer version first.'), { status: 400 });
  fs.writeFileSync(logFile(), `REQUESTED: ${new Date().toISOString()} ${v}\n`);
  fs.writeFileSync(reqFile(), `version=${v}\n`);
  log.warn(`Update to ${v} requested from the web page`);
  return { ok: true, version: v };
}

/** Progress of an update started with the button (the log the update service writes). */
export function updateProgress() {
  let text = '';
  try { text = fs.readFileSync(logFile(), 'utf8'); } catch { return { state: 'none' }; }
  const tail = text.split('\n').slice(-40).join('\n').replace(/\x1b\[[0-9;]*m/g, '');
  const m = text.match(/RESULT: (ok|failed)[^\n]*/);
  const waiting = fs.existsSync(reqFile());
  return { state: m ? m[1] : waiting ? 'waiting' : 'running', result: m ? m[0].replace('RESULT: ', '') : null, log: tail, version: config.version };
}

export function updateInfo() {
  return { current: config.version, source: updateSource(), ...(last || {}), available: !!(last?.latest && newer(last.latest, config.version)), install: installInfo() };
}

export async function checkForUpdate({ force = false } = {}) {
  if (!force && last && Date.now() - Date.parse(last.checked_at) < 12 * 3600000) return updateInfo();
  const src = updateSource();
  const m = src.match(/^(https?:\/\/[^/]+)\/([^/]+)\/([^/]+)$/);
  if (!m) { last = { checked_at: new Date().toISOString(), error: 'Set where Atlas is installed from (your GitHub or Gitea repository) to check for updates.' }; return updateInfo(); }
  const [, host, owner, repo] = m;
  const api = /github\.com$/.test(host) ? `https://api.github.com/repos/${owner}/${repo}` : `${host}/api/v1/repos/${owner}/${repo}`;
  try {
    // Both the newest release and the newest version tag count: a tag pushed without a release
    // page (or before one is written) is still a newer version.
    let rel = null;
    try { rel = (await request(`${api}/releases/latest`, { timeout: 10000, follow: true })).data; } catch (e) { if (e.status !== 404) throw e; }
    let tags = [];
    try { tags = (await request(`${api}/tags`, { timeout: 10000, follow: true })).data || []; } catch (e) { if (!rel?.tag_name) throw e; }
    const bestTag = (Array.isArray(tags) ? tags : []).map(t => t.name).filter(n => /^v?\d+\.\d+\.\d+$/.test(n)).sort((a, b) => (newer(a, b) ? -1 : 1))[0];
    const relV = rel?.tag_name ? rel.tag_name.replace(/^v/, '') : null;
    const tagV = bestTag ? bestTag.replace(/^v/, '') : null;
    const at = new Date().toISOString();
    if (relV && (!tagV || !newer(tagV, relV))) last = { latest: relV, url: rel.html_url || `${src}/releases`, notes: String(rel.body || '').slice(0, 2000), checked_at: at };
    else if (tagV) last = { latest: tagV, url: `${src}/releases/tag/${bestTag}`, checked_at: at };
    else last = { latest: null, url: `${src}/tags`, checked_at: at, error: 'No version tags (like v0.8.0) in that repository yet.' };
    if (last.latest && newer(last.latest, config.version)) log.info(`Atlas ${last.latest} is available (you have ${config.version})`);
  } catch (e) {
    last = { checked_at: new Date().toISOString(), error: `Could not ask ${host}: ${e.message}` };
  }
  return updateInfo();
}
