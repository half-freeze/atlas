#!/usr/bin/env node
// Privacy check: stops personal homelab details and secrets from being published.
//
//   npm run check:privacy                 scan the files in this folder
//   npm run check:privacy -- --history    also scan every commit in git history
//
// Blocks:
//   - private IP addresses (10.x, 172.16-31.x, 192.168.x, 100.64-127.x Tailscale range)
//   - Tailscale machine names (*.ts.net) other than the example ones
//   - things that look like tokens or keys (Proxmox, GitHub, Gitea, Telegram, OpenAI, Anthropic, AWS, private keys)
//   - any word you list in .personal-denylist (one per line; this file is never committed)
// Allows: the documentation ranges 192.0.2.x, 198.51.100.x, 203.0.113.x, example.com/.ts.net examples,
// and 100.64.0.x as the example Tailscale range (real Tailscale addresses are picked at random).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', '.demo', 'data', 'config']);
const SKIP_FILES = new Set(['package-lock.json', 'LICENSE', '.personal-denylist']);
const BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|zip|gz|tgz|pdf)$/i;
const SELF = 'scripts/check-personal-data.mjs';

const RULES = [
  { name: 'private IP (192.168.x.x)', re: /\b192\.168\.\d{1,3}\.\d{1,3}\b/g },
  { name: 'private IP (10.x.x.x)', re: /\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g },
  { name: 'private IP (172.16-31.x.x)', re: /\b172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b/g },
  { name: 'Tailscale IP (100.64-127.x.x)', re: /\b100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/g, allow: (m) => m.startsWith('100.64.0.') },
  { name: 'Tailscale name (*.ts.net)', re: /\b[a-z0-9-]+\.ts\.net\b/gi, allow: (m) => /^(tail|your|example|demo|tailnet)[a-z0-9-]*\.ts\.net$/i.test(m) && !/^tail\d{4,}/i.test(m) },
  { name: 'Proxmox API token secret', re: /PVEAPIToken=[^\s'"`]+=[0-9a-f]{8}-[0-9a-f]{4}-/gi },
  { name: 'GitHub token', re: /\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/g },
  { name: 'OpenAI-style key', re: /\bsk-(proj-)?[A-Za-z0-9_-]{24,}\b/g },
  { name: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'Telegram bot token', re: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g },
  { name: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'private key', re: /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/g },
  { name: 'Atlas API token', re: /\batl_[A-Za-z0-9_-]{20,}\b/g },
];

function denylist() {
  const f = path.join(root, '.personal-denylist');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'));
}

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) yield* walk(path.join(dir, e.name)); }
    else if (!SKIP_FILES.has(e.name) && !BINARY.test(e.name)) yield path.join(dir, e.name);
  }
}

function scanText(text, where, words, out) {
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const r of RULES) {
      for (const m of line.matchAll(r.re)) {
        if (r.allow && r.allow(m[0])) continue;
        out.push(`${where}:${i + 1}  ${r.name}: ${m[0].slice(0, 40)}`);
      }
    }
    const low = line.toLowerCase();
    for (const w of words) if (low.includes(w.toLowerCase())) out.push(`${where}:${i + 1}  denylist word: ${w}`);
  });
}

const words = denylist();
const found = [];
let files = 0;
for (const f of walk(root)) {
  const rel = path.relative(root, f).split(path.sep).join('/');
  if (rel === SELF) continue;
  files++;
  scanText(fs.readFileSync(f, 'utf8'), rel, words, found);
}

if (process.argv.includes('--history')) {
  // Every version of every file that was ever committed, on every branch.
  try {
    const revs = execFileSync('git', ['rev-list', '--all'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
    const seen = new Set();
    for (const rev of revs) {
      const tree = execFileSync('git', ['ls-tree', '-r', rev], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').filter(Boolean);
      for (const line of tree) {
        const [, , blob, ...p] = line.split(/\s+/);
        const file = p.join(' ');
        if (seen.has(blob) || BINARY.test(file) || file === SELF || SKIP_FILES.has(path.basename(file))) continue;
        seen.add(blob);
        const text = execFileSync('git', ['cat-file', '-p', blob], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
        scanText(text, `${rev.slice(0, 8)}:${file}`, words, found);
      }
      // Commit messages and author details too.
      const msg = execFileSync('git', ['log', '-1', '--format=%an <%ae>%n%cn <%ce>%n%B', rev], { cwd: root, encoding: 'utf8' });
      scanText(msg, `${rev.slice(0, 8)}:(commit message/author)`, words, found);
    }
    console.log(`Scanned ${revs.length} commits in git history.`);
  } catch (e) {
    console.error('Could not read git history:', e.message);
    process.exit(2);
  }
}

// The denylist itself is skipped above (it is full of the very words it lists), so check on its own
// that git never had it: not tracked now, not added for the next commit, and never in any commit -
// under any name (.personal-denylist, .personal-denylist.txt…). Runs every time, not only --history.
const DENY = /(^|\/)\.?personal-denylist[^/]*$/i;
try {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
  git('rev-parse', '--git-dir');
  for (const f of git('ls-files', '--cached').split('\n').filter(f => DENY.test(f))) {
    found.push(`${f}  is tracked by git - it would be published. Run: git rm --cached "${f}"  then commit`);
  }
  const hist = new Set();
  for (const line of git('log', '--all', '--format=@%h', '--name-only').split('\n')) {
    if (line.startsWith('@')) { hist.cur = line.slice(1); continue; }
    if (DENY.test(line.trim())) hist.add(`${hist.cur}:${line.trim()}`);
  }
  for (const h of hist) found.push(`${h}  the denylist is in git history - anyone with the repository can read it. Tell your AI helper: it needs removing from history.`);
  if (git('check-ignore', '-q', '.personal-denylist') === null) { /* ignored: fine */ }
} catch (e) {
  // Not a git folder, or git not installed: nothing to check. A non-ignored denylist is caught below.
  if (e.status === 1 && /check-ignore/.test(String(e.cmd || e.message))) found.push('.personal-denylist is not in .gitignore - add the line  .personal-denylist*  to .gitignore');
}

if (!words.length) console.log('Tip: list your own names, domains and IPs in .personal-denylist (one per line) so they are checked too.');
if (found.length) {
  console.error(`\nFound ${found.length} possible personal detail(s) or secret(s):\n`);
  for (const f of [...new Set(found)]) console.error('  ' + f);
  console.error('\nRemove them (use 192.0.2.x and example.com in examples) and run this again.');
  process.exit(1);
}
console.log(`Privacy check passed: ${files} files, nothing personal or secret found.`);
