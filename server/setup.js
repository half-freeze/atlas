// One-command setup (like Pulse): Atlas makes a short-lived, single-use setup code.
// The person pastes one command on the Proxmox host (or any Linux / Docker machine).
// That script makes its own read-only key there and sends it back with the code,
// so nobody has to copy token IDs and secrets by hand.
//
// Safety:
// - codes are random, stored only as a hash, valid for 60 minutes and used once
// - a wrong code is counted per IP address; 10 wrong codes in 10 minutes blocks that address
// - the script only ever makes a READ-ONLY user (Proxmox role PVEAuditor, TrueNAS role
//   READONLY_ADMIN) or an agent token,
//   and Atlas still never sends commands back to the machine
import crypto from 'node:crypto';
import path from 'node:path';
import * as store from './store.js';
import * as auth from './auth.js';
import { config } from './config.js';
import { setSecret } from './secrets.js';
import { runSource, scheduleSources } from './collectors/index.js';
import { emitEvent } from './alerts.js';
import { logger } from './log.js';
import { readJson, writeJson, now, newId, slug } from './util.js';

const log = logger('setup');
const KINDS = ['proxmox', 'truenas', 'agent'];
const TTL_MIN = 60;
const file = () => path.join(config.configDir, 'setup-codes.json');
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const fails = new Map();

let codes = null;
function load() { if (!codes) codes = readJson(file(), []); return codes; }
function save() { codes = codes.filter(c => Date.now() - Date.parse(c.expires) < 7 * 86400000); writeJson(file(), codes); }

function status(c) {
  if (c.used_at && (c.max_uses || 1) <= 1) return 'done';
  if ((c.uses || 0) >= (c.max_uses || 1)) return 'done';
  if (Date.parse(c.expires) < Date.now()) return c.uses ? 'done' : 'expired';
  if (c.uses) return 'working';
  if (Date.parse(c.expires) < Date.now()) return 'expired';
  return 'waiting';
}
const publicCode = ({ hash: _h, ...c }) => ({ ...c, status: status(c) });

/** Make a new setup code. Returns the code once (it is never shown again) plus the ready-to-paste command. */
export function createSetupCode({ kind, agent = false, name = '', bulk = false }, actor, baseUrl) {
  if (!KINDS.includes(kind)) throw Object.assign(new Error(`Setup works for: ${KINDS.join(', ')}`), { status: 400 });
  const base = String(baseUrl || '').trim().replace(/\/$/, '');
  if (!/^https?:\/\/[^\s/]+$/.test(base)) throw Object.assign(new Error('The Atlas address must look like http://192.0.2.20:8080'), { status: 400 });
  if (/:8006$/.test(base)) throw Object.assign(new Error('That is the Proxmox address (port 8006). Put the address of Atlas here, e.g. http://192.0.2.20:8080'), { status: 400 });
  load();
  const raw = `${{ proxmox: 'pve', truenas: 'tns' }[kind] || 'agt'}_${crypto.randomBytes(18).toString('base64url')}`;
  const c = { id: newId('sc-'), kind, agent: kind === 'agent' ? true : kind === 'proxmox' && !!agent, name: String(name || '').slice(0, 60), max_uses: kind === 'agent' && bulk ? 60 : 1, uses: 0, machines: [], hash: hash(raw), created_at: now(), created_by: actor, expires: new Date(Date.now() + TTL_MIN * 60000).toISOString(), used_at: null, used_from: null, result: null };
  codes.push(c); save();
  log.info(`Setup code made for ${kind}${c.agent && kind === 'proxmox' ? ' (+ agent)' : ''}, valid ${TTL_MIN} minutes`);
  const script = kind === 'proxmox' ? 'proxmox.sh' : kind === 'truenas' ? 'truenas.sh' : bulk ? 'lxcs.sh' : 'agent.sh';
  // The TrueNAS Shell logs you in as an admin user, not root, so its command uses sudo.
  const command = `curl -fsSL ${base}/setup/${script} | ${kind === 'truenas' ? 'sudo ' : ''}bash -s -- ${base} ${raw}`;
  return { ...publicCode(c), code: raw, command, valid_minutes: TTL_MIN };
}

export function getSetupCode(id) {
  const c = load().find(x => x.id === id);
  if (!c) throw Object.assign(new Error('Not found'), { status: 404 });
  return publicCode(c);
}

export function listSetupCodes() { return load().map(publicCode).reverse(); }

function tooMany(ip) {
  const list = (fails.get(ip) || []).filter(t => Date.now() - t < 10 * 60000);
  fails.set(ip, list);
  return list.length >= 10;
}

/** Called by the setup script on the machine. Public route: the code is the only key. */
export async function registerWithCode(body, ip) {
  if (tooMany(ip)) throw Object.assign(new Error('Too many wrong setup codes from this address. Wait 10 minutes.'), { status: 429 });
  load();
  const c = codes.find(x => x.hash === hash(body?.code || ''));
  const bad = (msg, st = 400) => { fails.set(ip, [...(fails.get(ip) || []), Date.now()]); log.warn(`Setup refused from ${ip}: ${msg}`); return Object.assign(new Error(msg), { status: st }); };
  if (!c) throw bad('This setup code is not known. Make a new one in Atlas → Settings → Sources.', 403);
  if ((c.uses || (c.used_at ? 1 : 0)) >= (c.max_uses || 1)) throw bad('This setup code was already used. Make a new one in Atlas.', 403);
  if (Date.parse(c.expires) < Date.now()) throw bad('This setup code has expired (they last 60 minutes). Make a new one in Atlas.', 403);
  const hostname = String(body.hostname || '').trim().slice(0, 100);
  const out = { ok: true, kind: c.kind };

  if (c.kind === 'proxmox') {
    const url = String(body.url || '').trim();
    const tokenId = String(body.token_id || '').trim();
    const secret = String(body.token_secret || '').trim();
    if (!/^https?:\/\/[^\s/]+(:\d+)?\/?$/.test(url)) throw bad('The script did not send a usable address (like https://IP:8006).');
    if (!/^[\w.-]+@[\w.-]+![\w.-]+$/.test(tokenId)) throw bad('The script did not send a usable token ID (like atlas@pve!atlas).');
    if (!/^[\w-]{8,}$/.test(secret)) throw bad('The script did not send a usable token secret.');
    // Same Proxmox again (for example after re-running the script)? Then only the key is replaced.
    let s = store.find('sources', x => x.kind === 'proxmox' && String(x.url).replace(/\/$/, '') === url.replace(/\/$/, ''));
    if (s) {
      s = store.update('sources', s.id, { token_id: tokenId, enabled: true }, 'setup:proxmox', 'new key from the setup command');
    } else {
      const name = c.name || (hostname ? `Proxmox ${hostname}` : 'Proxmox');
      s = store.create('sources', { id: slug(name), kind: 'proxmox', name, enabled: true, url, token_id: tokenId, verify_tls: false, every_minutes: 5 }, 'setup:proxmox', 'added by the one-command setup');
    }
    setSecret(`source:${s.id}:token_secret`, secret);
    scheduleSources();
    runSource(s, { manual: true });
    out.source = { id: s.id, name: s.name };
    c.result = { source_id: s.id, name: s.name };
    emitEvent('new_item', { title: `Proxmox connected: ${s.name}`, message: 'Added with the one-command setup. Atlas is reading it now.', severity: 'info' });
  }

  if (c.kind === 'truenas') {
    const url = String(body.url || '').trim().replace(/\/$/, '');
    const key = String(body.api_key || '').trim();
    if (!/^https?:\/\/[^\s/]+(:\d+)?$/.test(url)) throw bad('The script did not send a usable address (like https://IP).');
    if (!/^[\w-]{1,10}-[\w]{20,}$/.test(key)) throw bad('The script did not send a usable API key.');
    let s = store.find('sources', x => x.kind === 'truenas' && String(x.url).replace(/\/$/, '') === url);
    if (s) s = store.update('sources', s.id, { enabled: true }, 'setup:truenas', 'new key from the setup command');
    else {
      const name = c.name || (hostname ? `TrueNAS ${hostname}` : 'TrueNAS');
      const id = store.get('sources', slug(name)) ? `${slug(name)}-${newId('').slice(0, 4)}` : slug(name);
      s = store.create('sources', { id, kind: 'truenas', name, enabled: true, url, verify_tls: false, every_minutes: 10 }, 'setup:truenas', `added by the one-command setup${body.version ? ` (${String(body.version).slice(0, 40)})` : ''}`);
    }
    setSecret(`source:${s.id}:api_key`, key);
    scheduleSources();
    runSource(s, { manual: true });
    out.source = { id: s.id, name: s.name };
    c.result = { source_id: s.id, name: s.name };
    emitEvent('new_item', { title: `TrueNAS connected: ${s.name}`, message: 'Added with the one-command setup. Atlas is reading it now.', severity: 'info' });
  }

  if (c.agent) {
    const tName = hostname || c.name || 'machine';
    const t = auth.createToken({ name: tName, role: 'agent' });
    out.agent_token = t.token;
    c.result = { ...(c.result || {}), agent_token_id: t.id, name: (c.max_uses || 1) > 1 ? `${(c.machines || []).length + 1} machine(s)` : (c.result?.name || tName) };
  }

  c.used_at = now(); c.used_from = ip; c.uses = (c.uses || 0) + 1;
  if (hostname) c.machines = [...(c.machines || []), hostname].slice(-60);
  save();
  log.info(`Setup code used from ${ip} (${c.kind}${hostname ? `, ${hostname}` : ''})`);
  return out;
}

/** The many-containers script says it is finished: the code stops working. */
export function finishCode(body) {
  load();
  const c = codes.find(x => x.hash === hash(body?.code || ''));
  if (!c) throw Object.assign(new Error('Unknown setup code'), { status: 403 });
  c.max_uses = Math.max(1, c.uses || 0); if (!c.used_at) c.used_at = now();
  c.result = { ...(c.result || {}), name: `${(c.machines || []).length} machine(s)`, machines: c.machines || [], skipped: Array.isArray(body.skipped) ? body.skipped.slice(0, 60).map(String) : [] };
  save();
  return { ok: true };
}

/** For tests. */
export function _reload() { codes = null; }
