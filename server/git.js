// Optional: keep the data folder in git. Each change becomes a commit whose message names the actor
// ("Atlas-Actor: system:collector:proxmox"), so the history shows who did what. Push to Gitea/GitHub is optional.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { logger } from './log.js';
import { getSecret } from './secrets.js';

const log = logger('git');
let pending = [];
let timer = null;
let getSettings = () => ({});

export function initGit(settingsGetter) { getSettings = settingsGetter; }

function git(args, extra = []) {
  return new Promise((resolve, reject) => {
    execFile('git', [...extra, ...args], { cwd: config.dataDir, timeout: 60000 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim())); else resolve(stdout.trim());
    });
  });
}

async function ensureRepo() {
  if (!fs.existsSync(path.join(config.dataDir, '.git'))) {
    await git(['init', '-q']);
    log.info('Started a git repository in the data folder');
  }
}

export function queueCommit(message, actor) {
  const s = getSettings()?.data?.git;
  if (!s?.enabled) return;
  pending.push({ message, actor });
  clearTimeout(timer);
  timer = setTimeout(commitPending, 4000);
}

async function commitPending() {
  const items = pending; pending = [];
  if (!items.length) return;
  const s = getSettings().data.git;
  try {
    await ensureRepo();
    await git(['add', '-A']);
    const status = await git(['status', '--porcelain']);
    if (!status) return;
    const actors = [...new Set(items.map(i => i.actor))];
    const subject = items.length === 1 ? `atlas: ${items[0].message}` : `atlas: ${items.length} changes`;
    const body = items.length > 1 ? items.map(i => `- ${i.message} [${i.actor}]`).join('\n') + '\n\n' : '';
    const msg = `${subject}\n\n${body}${actors.map(a => `Atlas-Actor: ${a}`).join('\n')}`;
    await git(['-c', `user.name=${s.author_name || 'Homelab Atlas'}`, '-c', 'user.email=atlas@localhost', 'commit', '-q', '-m', msg]);
    log.debug(`Committed: ${subject}`);
    if (s.push && s.remote) await push(s);
  } catch (e) {
    log.error('Saving to git failed', e);
  }
}

async function push(s) {
  try {
    const remotes = await git(['remote']);
    if (!remotes.split('\n').includes('origin')) await git(['remote', 'add', 'origin', s.remote]);
    else await git(['remote', 'set-url', 'origin', s.remote]);
    const token = getSecret('git:token');
    const extra = token ? ['-c', `http.extraHeader=Authorization: Basic ${Buffer.from(`${s.username || 'atlas'}:${token}`).toString('base64')}`] : [];
    await git(['push', '-q', 'origin', `HEAD:${s.branch || 'main'}`], extra);
    log.info('Pushed map changes to the remote repository');
  } catch (e) {
    log.error('Push to the remote repository failed (changes are kept locally and pushed next time)', e);
  }
}

export async function gitLog(limit = 50) {
  try {
    const out = await git(['log', `-${limit}`, '--pretty=format:%H%x1f%aI%x1f%s%x1f%b%x1e']);
    return out.split('\x1e').filter(Boolean).map(r => {
      const [hash, at, subject, body] = r.trim().split('\x1f');
      const actors = [...(body || '').matchAll(/Atlas-Actor: (.+)/g)].map(m => m[1]);
      return { hash, at, subject, actors };
    });
  } catch { return []; }
}

export async function flushGit() { clearTimeout(timer); await commitPending(); }
