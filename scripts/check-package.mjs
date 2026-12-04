// Checks what `npm publish` would upload: only the app, never demo data you made, tests, your data
// or config folders, .env files or the personal denylist. Run: npm run check:package
import { execFileSync, execSync } from 'node:child_process';

// Run npm the same way on Windows, macOS and Linux: under `npm run`, npm tells us where its own
// script is (npm_execpath) and we start it with this Node. Otherwise go through the shell
// (on Windows "npm" is really npm.cmd, which cannot be started directly).
const ARGS = ['pack', '--dry-run', '--json', '--ignore-scripts'];
const opts = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 };
const cli = process.env.npm_execpath;
const out = cli && /\.(c?js|mjs)$/.test(cli)
  ? execFileSync(process.execPath, [cli, ...ARGS], opts)
  : execSync(`npm ${ARGS.join(' ')}`, opts);

const pack = JSON.parse(out.slice(out.indexOf('[')))[0];
const files = pack.files.map(f => f.path.replace(/\\/g, '/'));
const ALLOWED = /^(bin|server|web|agent|examples|schemas)\/|^scripts\/(install\.sh|update\.sh|proxmox-lxc\.sh|reset-password\.mjs|validate-data\.mjs)$|^(package\.json|LICENSE|README\.md|CHANGELOG\.md|SECURITY\.md)$/;
const FORBIDDEN = /(^|\/)(\.demo|data|config|test|node_modules|\.git)\/|\.personal-denylist|(^|\/)\.env|\.log$|\.before-restore-/;
const bad = files.filter(f => !ALLOWED.test(f) || (FORBIDDEN.test(f) && !f.startsWith('examples/demo-data/')));
if (bad.length) { console.error(`✗ These files would be published but should not be:\n  ${bad.join('\n  ')}`); process.exit(1); }
console.log(`✓ npm package: ${files.length} files, ${(pack.size / 1024).toFixed(0)} KB packed - only the app.`);
