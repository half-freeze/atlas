#!/usr/bin/env node
// Homelab Atlas - command for npm / npx installs:  npx homelab-atlas  (or: npm install -g homelab-atlas)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'));
const val = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };

if (args.includes('--version') || args.includes('-v')) { console.log(pkg.version); process.exit(0); }
if (args.includes('--help') || args.includes('-h')) {
  console.log(`Homelab Atlas ${pkg.version} - a live map of your homelab

  homelab-atlas                 start Atlas on http://127.0.0.1:8080
  homelab-atlas --demo          try it with a made-up homelab (nothing is saved)
  homelab-atlas --port 9000     use another port
  homelab-atlas --lan           let other machines on your network open it (listens on 0.0.0.0)

Your map, keys and settings are kept in ${process.env.ATLAS_HOME || path.join(os.homedir(), '.homelab-atlas')}
(set ATLAS_HOME to use another folder). Updating Atlas never touches them.

For a server that runs all the time, the Proxmox script or Docker image is the better choice:
  ${pkg.homepage || 'https://github.com/half-freeze/atlas'}`);
  process.exit(0);
}
if (val('--port')) process.env.ATLAS_PORT = val('--port');
if (args.includes('--lan')) process.env.ATLAS_HOST = '0.0.0.0';
await import('../server/index.js');
