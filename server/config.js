import fs from 'node:fs';
// Runtime configuration from environment variables.
// Everything else is set from the web page (Settings) and stored in the data/config folders.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import os from 'node:os';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
// Installed with npm (npx / npm -g): the program folder is replaced on every update, so the map and
// keys live in the user's home folder instead (~/.homelab-atlas). ATLAS_HOME changes that folder.
export const fromNpm = root.split(path.sep).includes('node_modules');
const home = env.ATLAS_HOME || (fromNpm ? path.join(os.homedir(), '.homelab-atlas') : root);
const demo = env.ATLAS_DEMO === '1' || env.ATLAS_DEMO === 'true' || process.argv.includes('--demo');
const demoDir = env.ATLAS_DEMO_DIR || path.join(home, '.demo');

export const config = {
  root,
  version: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version,
  demo,
  // Docker images set ATLAS_HOST=0.0.0.0; outside Docker the default only listens on this machine.
  host: env.ATLAS_HOST || '127.0.0.1',
  port: Number(env.ATLAS_PORT || 8080),
  // data/: your homelab map (YAML, can be a private git repo). config/: secrets, logs, sessions, metrics.
  // Demo mode always uses its own throw-away folder, so it can never mix with your real data.
  dataDir: path.resolve(demo ? path.join(demoDir, 'data') : env.ATLAS_DATA_DIR || path.join(home, 'data')),
  configDir: path.resolve(demo ? path.join(demoDir, 'config') : env.ATLAS_CONFIG_DIR || path.join(home, 'config')),
  webDir: path.join(root, 'web'),
  demoDataDir: path.join(root, 'examples', 'demo-data'),
  secretKey: env.ATLAS_SECRET_KEY || '',
  trustProxy: env.ATLAS_TRUST_PROXY === '1',
  // The address other machines use to reach Atlas (used in setup commands). Empty = the address in your browser.
  publicUrl: (env.ATLAS_PUBLIC_URL || '').replace(/\/$/, ''),
  // AGPL-3.0: people who use your Atlas over the network may ask for its source. Point this at your copy.
  sourceUrl: env.ATLAS_SOURCE_URL || 'https://github.com/half-freeze/atlas',
};
