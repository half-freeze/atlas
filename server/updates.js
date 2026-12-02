// "Is there a newer Atlas?" — asks the releases page of the repository you install from (GitHub or
// Gitea/Forgejo). Read-only, once every 12 hours at most; Atlas never updates itself.
import * as store from './store.js';
import { config } from './config.js';
import { request } from './http-client.js';
import { logger } from './log.js';

const log = logger('updates');
let last = null; // { latest, url, notes, checked_at, error }

export function updateSource() {
  return String(store.settings().system?.update_source || config.sourceUrl || '').trim().replace(/\.git$/, '').replace(/\/$/, '');
}

const newer = (a, b) => { const x = String(a).replace(/^v/, '').split('.').map(Number), y = String(b).replace(/^v/, '').split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

export function updateInfo() {
  return { current: config.version, source: updateSource(), ...(last || {}), available: !!(last?.latest && newer(last.latest, config.version)) };
}

export async function checkForUpdate({ force = false } = {}) {
  if (!force && last && Date.now() - Date.parse(last.checked_at) < 12 * 3600000) return updateInfo();
  const src = updateSource();
  const m = src.match(/^(https?:\/\/[^/]+)\/([^/]+)\/([^/]+)$/);
  if (!m) { last = { checked_at: new Date().toISOString(), error: 'Set where Atlas is installed from (your GitHub or Gitea repository) to check for updates.' }; return updateInfo(); }
  const [, host, owner, repo] = m;
  const api = /github\.com$/.test(host) ? `https://api.github.com/repos/${owner}/${repo}` : `${host}/api/v1/repos/${owner}/${repo}`;
  try {
    let rel = null;
    try { rel = (await request(`${api}/releases/latest`, { timeout: 10000, follow: true })).data; } catch (e) { if (e.status !== 404) throw e; }
    if (rel?.tag_name) last = { latest: rel.tag_name.replace(/^v/, ''), url: rel.html_url || `${src}/releases`, notes: String(rel.body || '').slice(0, 2000), checked_at: new Date().toISOString() };
    else {
      const tags = (await request(`${api}/tags`, { timeout: 10000, follow: true })).data || [];
      const best = tags.map(t => t.name).filter(n => /^v?\d+\.\d+\.\d+$/.test(n)).sort((a, b) => (newer(a, b) ? -1 : 1))[0];
      last = { latest: best ? best.replace(/^v/, '') : null, url: `${src}/tags`, checked_at: new Date().toISOString(), ...(best ? {} : { error: 'No version tags (like v0.7.0) in that repository yet.' }) };
    }
    if (last.latest && newer(last.latest, config.version)) log.info(`Atlas ${last.latest} is available (you have ${config.version})`);
  } catch (e) {
    last = { checked_at: new Date().toISOString(), error: `Could not ask ${host}: ${e.message}` };
  }
  return updateInfo();
}
