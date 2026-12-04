// Release check: the things that are easy to forget when a version goes out.
// Run: npm run check:release   (the release workflow runs it too, and stops if anything fails)
// What it cannot check - whether the README *explains* a new feature - is in docs/RELEASING.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const pkg = JSON.parse(read('package.json'));
const v = pkg.version, minor = v.split('.').slice(0, 2).join('.');
const readme = read('README.md'), changelog = read('CHANGELOG.md'), sw = read('web/sw.js');
const fails = [];
const check = (ok, what, fix) => { if (!ok) fails.push(`✗ ${what}\n    → ${fix}`); };

// 1. one version everywhere
check(JSON.parse(read('package-lock.json')).version === v, `package-lock.json is not ${v}`, 'run: npm install --package-lock-only');
check(readme.includes(`badge/version-${v}-`) && readme.includes(`alt="Version ${v}"`), `README version badge is not ${v}`, `README.md line ~14: change both numbers in the badge to ${v}`);
const top = (changelog.match(/^## (\S+)/m) || [])[1];
check(top === v, `CHANGELOG.md starts with ${top || 'nothing'}, not ${v}`, `add "## ${v} - <what it is about>" at the top of CHANGELOG.md`);
check(new RegExp(`\\*\\*${minor.replace('.', '\\.')} - [^*]+\\(this release\\):\\*\\*`).test(readme), `README Roadmap has no "**${minor} - … (this release):**"`, 'README.md → ## Roadmap: add a line for this version and remove "(this release)" from the one before');
check((readme.match(/\(this release\)/g) || []).length === 1, 'README Roadmap has "(this release)" more than once', 'keep it only on the newest version');

// 2. the offline app knows every script file
const js = [];
(function walk(d) { for (const f of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = `${d}/${f.name}`; if (f.isDirectory()) walk(p); else if (f.name.endsWith('.js')) js.push(p.replace(/^web/, '')); } })('web/js');
const missing = js.filter(f => !f.endsWith('/cities.js') && !sw.includes(`'${f}'`));
check(!missing.length, `web/sw.js SHELL is missing ${missing.join(', ')}`, 'add them to the SHELL list in web/sw.js (otherwise the installed app breaks offline)');

// 3. every picture the README and Help point at exists
const shots = [...readme.matchAll(/\]\((docs\/screenshots\/[^)\s]+)\)/g)].map(m => m[1]).filter(f => !fs.existsSync(path.join(root, f)));
check(!shots.length, `README points at missing screenshots: ${shots.join(', ')}`, 'take the screenshot (demo mode) or fix the path');
const help = read('web/js/views/help.js');
const imgs = [...help.matchAll(/'([a-z0-9-]+\.jpg)'/g)].map(m => m[1]).filter(f => !fs.existsSync(path.join(root, 'web/img/help', f)));
check(!imgs.length, `Help points at missing pictures: ${imgs.join(', ')}`, 'add them to web/img/help (about 1000 px wide JPG)');

// 4. house style and leftovers
// (docs/RELEASING.md is left out: it names the dashes and placeholders on purpose)
const texts = ['README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'web/js/views/help.js', 'docs/where-is-what.md', 'docs/architecture.md'].filter(f => fs.existsSync(path.join(root, f)));
for (const f of texts) {
  const t = read(f);
  check(!/[–—]/.test(t), `${f} has a long dash (– or —)`, 'use a plain hyphen "-"');
  check(!/<repo address>|github\.com\/OWNER\b|OWNER\/atlas/.test(t), `${f} still has a placeholder address`, 'use https://github.com/half-freeze/atlas');
}

if (fails.length) { console.error(`Release check for ${v}: ${fails.length} to fix\n\n${fails.join('\n')}`); process.exit(1); }
console.log(`✓ Release check for ${v}: version, badge, CHANGELOG, Roadmap, offline files, pictures and wording all match.`);
