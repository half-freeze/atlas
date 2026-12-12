// Homelab Atlas - start here.
import { checkForUpdate, adoptLockedSource } from './updates.js';
import { compactRuns } from './flows.js';
import { compactActivity } from './activity.js';
import { config } from './config.js';
import { ensureDir } from './util.js';
import { logger, configureLog, cleanupLogs, flush } from './log.js';
import { initSecrets } from './secrets.js';
import * as store from './store.js';
import { initGit, flushGit } from './git.js';
import { initState, saveState } from './state.js';
import { initAuth, identify } from './auth.js';
import { initAlerts, releaseHeld, remindOpen } from './alerts.js';
import { createServer } from './http.js';
import './api/routes.js';
import { scheduleSources, stopSources } from './collectors/index.js';
import { startHealth, stopHealth } from './health.js';
import { reconcileAlerts } from './reconcile.js';
import { runGuessPolicy } from './policy.js';

const log = logger('system');

ensureDir(config.dataDir);
ensureDir(config.configDir);
initSecrets();
initGit(store.settings);
store.loadStore();
const s = store.settings();
configureLog({ level: s.logs?.level, retention: s.logs?.retention_days, maxMb: s.logs?.max_mb });
initState();
initAuth();
initAlerts();

const server = createServer({ identify });
server.listen(config.port, config.host, () => {
  log.info(`Homelab Atlas ${config.version} is running on http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}${config.demo ? ' (DEMO MODE - made-up data)' : ''}`);
  log.info(`Data folder: ${config.dataDir} · Config folder: ${config.configDir}`);
});

if (config.demo) {
  const { startDemo } = await import('./demo.js');
  startDemo();
} else {
  scheduleSources();
  startHealth();
}

const hourly = setInterval(() => { runGuessPolicy(); cleanupLogs(); releaseHeld(); remindOpen(); compactRuns(); compactActivity(); if (!config.demo) checkForUpdate().catch(() => {}); }, 3600000);
if (!config.demo) { adoptLockedSource(); setTimeout(() => checkForUpdate().catch(() => {}), 60000).unref(); }
setTimeout(() => { runGuessPolicy(); cleanupLogs(); }, 10000);
const saver = setInterval(() => saveState(store.settings().metrics?.retention_days), 5 * 60000);
const quiet = setInterval(releaseHeld, 5 * 60000);
// open alerts whose problem is gone are closed - first a minute after start, then every minute
const tidy = setInterval(() => { try { reconcileAlerts(); } catch (e) { console.error(e); } }, 60000);

async function shutdown(sig) {
  log.info(`Stopping (${sig})`);
  clearInterval(hourly); clearInterval(saver); clearInterval(quiet); clearInterval(tidy);
  stopSources(); stopHealth();
  try { saveState(store.settings().metrics?.retention_days); await flushGit(); } catch { /* ignore */ }
  flush();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (e) => log.error(`Unexpected error: ${e?.message || e}`, e));
