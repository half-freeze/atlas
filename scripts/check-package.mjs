// Checks what `npm publish` would upload: only the app, never demo data you made, tests, your data
// or config folders, .env files or the personal denylist. Run: npm run check:package
import { execFileSync } from 'node:child_process';

const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const files = JSON.parse(out)[0].files.map(f => f.path);
const ALLOWED = /^(bin|server|web|agent|examples|schemas)\/|^scripts\/(install\.sh|update\.sh|proxmox-lxc\.sh|reset-password\.mjs|validate-data\.mjs)$|^(package\.json|LICENSE|README\.md|CHANGELOG\.md|SECURITY\.md)$/;
const FORBIDDEN = /(^|\/)(\.demo|data|config|test|node_modules|\.git)\/|\.personal-denylist|(^|\/)\.env|\.log$|\.before-restore-/;
const bad = files.filter(f => !ALLOWED.test(f) || (FORBIDDEN.test(f) && !f.startsWith('examples/demo-data/')));
const size = JSON.parse(out)[0].size;
if (bad.length) { console.error(`✗ These files would be published but should not be:\n  ${bad.join('\n  ')}`); process.exit(1); }
console.log(`✓ npm package: ${files.length} files, ${(size / 1024).toFixed(0)} KB packed - only the app.`);
