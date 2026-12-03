// Logins, sessions, API tokens and kiosk tokens.
// Users, password hashes, sessions and token hashes live in <config>/ - never in the data folder or git.
import crypto from 'node:crypto';
import path from 'node:path';
import { config } from './config.js';
import { readJson, writeJson, now, newId } from './util.js';
import { logger } from './log.js';

const log = logger('auth');
const f = (n) => path.join(config.configDir, n);
let users = [];
let sessions = {};
let tokens = [];
const fails = new Map(); // ip -> [timestamps]

export const ROLES = {
  owner: ['read', 'propose', 'write', 'settings', 'activity'],
  editor: ['read', 'propose', 'write', 'activity'],
  viewer: ['read'],
  read: ['read'],
  propose: ['read', 'propose'],
  write: ['read', 'propose', 'write', 'activity'],
  kiosk: ['read', 'kiosk'],
  agent: ['agent', 'activity'],
};

export function initAuth() {
  users = readJson(f('users.json'), []);
  sessions = readJson(f('sessions.json'), {});
  tokens = readJson(f('tokens.json'), []);
  const t = Date.now();
  for (const [k, s] of Object.entries(sessions)) if (Date.parse(s.expires) < t) delete sessions[k];
}

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `scrypt:${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [, salt, h] = String(stored).split(':');
  if (!salt) return false;
  const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const needsSetup = () => !config.demo && !users.some(u => u.role === 'owner');
export const listUsers = () => users.map(({ pass_hash, ...u }) => u);

export function createUser({ name, password, role = 'viewer' }) {
  if (!name || !password || password.length < 8) throw Object.assign(new Error('Name and a password of at least 8 characters are needed'), { status: 400 });
  if (users.some(u => u.name.toLowerCase() === name.toLowerCase())) throw Object.assign(new Error('That name is already used'), { status: 400 });
  const u = { id: newId('u-'), name, role, pass_hash: hashPassword(password), created_at: now() };
  users.push(u); writeJson(f('users.json'), users);
  log.info(`User "${name}" created with role ${role}`);
  return { id: u.id, name, role };
}

export function setPassword(userId, password) {
  const u = users.find(x => x.id === userId);
  if (!u || !password || password.length < 8) throw Object.assign(new Error('A password of at least 8 characters is needed'), { status: 400 });
  u.pass_hash = hashPassword(password); writeJson(f('users.json'), users);
  for (const [k, s] of Object.entries(sessions)) if (s.user_id === userId) delete sessions[k];
  writeJson(f('sessions.json'), sessions);
}

export function deleteUser(id) {
  const u = users.find(x => x.id === id);
  if (!u || (u.role === 'owner' && users.filter(x => x.role === 'owner').length < 2)) throw Object.assign(new Error('The last owner cannot be removed'), { status: 400 });
  users = users.filter(x => x.id !== id); writeJson(f('users.json'), users);
}

export function tooManyFails(ip) {
  const list = (fails.get(ip) || []).filter(t => Date.now() - t < 10 * 60000);
  fails.set(ip, list);
  return list.length >= 5;
}

export function login(name, password, ip, { onNewIp } = {}) {
  if (tooManyFails(ip)) throw Object.assign(new Error('Too many failed logins. Wait 10 minutes.'), { status: 429 });
  const u = users.find(x => x.name.toLowerCase() === String(name || '').toLowerCase());
  if (!u || !checkPassword(String(password || ''), u.pass_hash)) {
    fails.set(ip, [...(fails.get(ip) || []), Date.now()]);
    log.warn(`Failed login for "${name}" from ${ip}`);
    return null;
  }
  fails.delete(ip);
  const known = knownIps(u.id);
  if (known.length && !known.includes(ip)) onNewIp?.(u.name, ip);
  const token = crypto.randomBytes(32).toString('base64url');
  sessions[hash(token)] = { user_id: u.id, created: now(), expires: new Date(Date.now() + 30 * 86400000).toISOString(), ip };
  writeJson(f('sessions.json'), sessions);
  log.info(`"${u.name}" logged in from ${ip}`);
  return token;
}

export function logout(token) { delete sessions[hash(token || '')]; writeJson(f('sessions.json'), sessions); }

export function createToken({ name, role, dashboard_id = null }) {
  if (!ROLES[role] || role === 'owner') throw Object.assign(new Error('Unknown role'), { status: 400 });
  const raw = `atl_${crypto.randomBytes(24).toString('base64url')}`;
  const t = { id: newId('t-'), name: name || role, role, dashboard_id, hash: hash(raw), created_at: now(), last_used: null };
  tokens.push(t); writeJson(f('tokens.json'), tokens);
  log.info(`API token "${t.name}" (${role}) created`);
  return { ...publicToken(t), token: raw };
}
const publicToken = ({ hash: _h, ...t }) => t;
export const listTokens = () => tokens.map(publicToken);
export function revokeToken(id) { tokens = tokens.filter(t => t.id !== id); writeJson(f('tokens.json'), tokens); log.info('API token revoked'); }

function parseCookies(h = '') {
  return Object.fromEntries(h.split(';').map(s => s.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}

/** Who is making this request? Returns { id, name, role, perms, actor } or null. */
export function identify(req) {
  if (config.demo) return { id: 'demo', name: 'demo', role: 'owner', perms: ROLES.owner, actor: 'user:demo' };
  const cookies = parseCookies(req.headers.cookie);
  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  const raw = bearer || cookies.atlas_kiosk;
  if (raw && raw.startsWith('atl_')) {
    const t = tokens.find(x => x.hash === hash(raw));
    if (t) {
      if (!t.last_used || Date.now() - Date.parse(t.last_used) > 3600000) { t.last_used = now(); writeJson(f('tokens.json'), tokens); }
      return { id: t.id, name: t.name, role: t.role, perms: ROLES[t.role], actor: `token:${t.name}`, dashboard_id: t.dashboard_id };
    }
  }
  const s = sessions[hash(cookies.atlas_session || '')];
  if (s && Date.parse(s.expires) > Date.now()) {
    const u = users.find(x => x.id === s.user_id);
    if (u) {
      if (!s.last_seen || Date.now() - Date.parse(s.last_seen) > 300000) { s.last_seen = now(); s.last_ip = req.ip || s.ip; writeJson(f('sessions.json'), sessions); }
      return { id: u.id, name: u.name, role: u.role, perms: ROLES[u.role], actor: `user:${u.name}` };
    }
  }
  return null;
}

/** Who is logged in to Atlas (for the Network & Security page). */
export function listSessions() {
  const t = Date.now();
  return Object.values(sessions).filter(s => Date.parse(s.expires) > t).map(s => ({
    user: users.find(u => u.id === s.user_id)?.name || '?', since: s.created, last_seen: s.last_seen || s.created, ip: s.last_ip || s.ip || '',
  })).sort((a, b) => String(b.last_seen).localeCompare(String(a.last_seen)));
}

/** Addresses each user has logged in from before (to spot a login from somewhere new). */
export function knownIps(userId) { return [...new Set(Object.values(sessions).filter(s => s.user_id === userId).map(s => s.ip))]; }

export { parseCookies };
