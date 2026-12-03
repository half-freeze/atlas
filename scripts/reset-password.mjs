#!/usr/bin/env node
// Homelab Atlas - set a new password for ONE account when nobody can log in (forgotten password).
// Other accounts, the map, keys and settings stay as they are.
//
//   atlas-reset-password                 list the accounts
//   atlas-reset-password atlas_admin     asks for the new password twice (nothing shows while typing)
//
// Run it in the Atlas machine as root (Proxmox: pct enter <CT number>, or the container's Console).
// It restarts Atlas afterwards so the new password is used at once.
import readline from 'node:readline';
import { Writable } from 'node:stream';

const { config } = await import('../server/config.js');
const auth = await import('../server/auth.js');
auth.initAuth();

const users = auth.listUsers();
const name = process.argv[2];
if (!name) {
  console.log(users.length ? `Accounts: ${users.map(u => `${u.name} (${u.role})`).join(', ')}\nUse: atlas-reset-password <name>` : 'There are no accounts yet: open Atlas in the browser to create the owner.');
  process.exit(0);
}
const u = users.find(x => x.name.toLowerCase() === name.toLowerCase());
if (!u) { console.error(`No account called "${name}". Accounts: ${users.map(x => x.name).join(', ') || 'none'}`); process.exit(1); }

// Ask without showing what is typed (works when typed, and when the answers are piped in).
const muted = new Writable({ write(chunk, enc, cb) { if (!muted.silent) process.stdout.write(chunk, enc); cb(); } });
const rl = readline.createInterface({ input: process.stdin, output: muted, terminal: !!process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
const ask = async (q) => { muted.silent = false; process.stdout.write(q); muted.silent = true; const r = await lines.next(); process.stdout.write('\n'); return r.done ? '' : r.value; };
const p1 = await ask(`New password for ${u.name} (8+ characters): `);
const p2 = await ask('Type it again: ');
rl.close();
if (p1 !== p2) { console.error('The two passwords are not the same. Nothing changed.'); process.exit(1); }
try { auth.setPassword(u.id, p1); } catch (e) { console.error(e.message); process.exit(1); }
console.log(`Password changed for ${u.name}. ${config.configDir}/users.json updated.`);
