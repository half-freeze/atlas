// Audit log: who changed what, from what to what, and when.
// One JSON line per change in <config>/audit.jsonl. When the data folder is a git repo,
// every commit also carries the same actor (see git.js), so both always agree.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { ensureDir, now } from './util.js';

const file = () => path.join(config.configDir, 'audit.jsonl');

export function audit(entry) {
  ensureDir(config.configDir);
  const line = { at: now(), ...entry };
  fs.appendFileSync(file(), JSON.stringify(line) + '\n');
  return line;
}

/** One page of the audit log (newest first) and how many entries match in total. */
export function queryAuditPage({ actor, collection, q, page = 1, per = 25 } = {}) {
  const all = queryAudit({ actor, collection, q, limit: 1e9 });
  const pages = Math.max(1, Math.ceil(all.length / per));
  const p = Math.min(Math.max(1, page), pages);
  return { entries: all.slice((p - 1) * per, p * per), total: all.length, page: p, pages, per };
}

export function queryAudit({ actor, collection, q, limit = 300 } = {}) {
  let lines = [];
  try { lines = fs.readFileSync(file(), 'utf8').trim().split('\n').reverse(); } catch { return []; }
  const out = [];
  const ql = (q || '').toLowerCase();
  for (const l of lines) {
    if (!l) continue;
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (actor && !e.actor.startsWith(actor)) continue;
    if (collection && e.collection !== collection) continue;
    if (ql && !JSON.stringify(e).toLowerCase().includes(ql)) continue;
    out.push(e);
    if (out.length >= limit) break;
  }
  return out;
}
