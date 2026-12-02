// Encrypted secrets store: API keys, bot tokens, passwords.
// Kept only in <config>/secrets.enc (AES-256-GCM). Never written to the data folder, git, logs or exports.
// The web page only ever learns whether a secret is set, never its value.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { writeFileAtomic, ensureDir } from './util.js';
import { registerSecret } from './log.js';

const file = () => path.join(config.configDir, 'secrets.enc');
const keyFile = () => path.join(config.configDir, 'secret.key');
let key = null;
let cache = {};

function loadKey() {
  if (config.secretKey) return crypto.createHash('sha256').update(config.secretKey).digest();
  ensureDir(config.configDir);
  if (!fs.existsSync(keyFile())) {
    fs.writeFileSync(keyFile(), crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
  }
  return Buffer.from(fs.readFileSync(keyFile(), 'utf8').trim(), 'base64');
}

export function initSecrets() {
  key = loadKey();
  cache = {};
  if (fs.existsSync(file())) {
    const raw = fs.readFileSync(file());
    const iv = raw.subarray(0, 12), tag = raw.subarray(12, 28), data = raw.subarray(28);
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    cache = JSON.parse(Buffer.concat([d.update(data), d.final()]).toString('utf8'));
  }
  for (const v of Object.values(cache)) registerSecret(v);
}

function save() {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(JSON.stringify(cache), 'utf8'), c.final()]);
  writeFileAtomic(file(), Buffer.concat([iv, c.getAuthTag(), data]));
  try { fs.chmodSync(file(), 0o600); } catch { /* windows */ }
}

export function getSecret(ref) { return ref ? cache[ref] : undefined; }
export function hasSecret(ref) { return !!(ref && cache[ref]); }

export function setSecret(ref, value) {
  if (value === undefined) return;
  if (value === null || value === '') delete cache[ref];
  else { cache[ref] = String(value); registerSecret(value); }
  save();
}

export function deleteSecretsWithPrefix(prefix) {
  let changed = false;
  for (const k of Object.keys(cache)) if (k.startsWith(prefix)) { delete cache[k]; changed = true; }
  if (changed) save();
}

/** Export all secrets encrypted with a passphrase (for backups). */
export function exportSecrets(passphrase) {
  const salt = crypto.randomBytes(16);
  const k = crypto.scryptSync(passphrase, salt, 32);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const data = Buffer.concat([c.update(JSON.stringify(cache), 'utf8'), c.final()]);
  return Buffer.concat([Buffer.from('ATLS1'), salt, iv, c.getAuthTag(), data]);
}

export function importSecrets(buf, passphrase) {
  if (buf.subarray(0, 5).toString() !== 'ATLS1') throw new Error('Not an Atlas secrets backup');
  const salt = buf.subarray(5, 21), iv = buf.subarray(21, 33), tag = buf.subarray(33, 49), data = buf.subarray(49);
  const k = crypto.scryptSync(passphrase, salt, 32);
  const d = crypto.createDecipheriv('aes-256-gcm', k, iv);
  d.setAuthTag(tag);
  cache = JSON.parse(Buffer.concat([d.update(data), d.final()]).toString('utf8'));
  for (const v of Object.values(cache)) registerSecret(v);
  save();
}
