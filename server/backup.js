import { listTasks } from './tasks.js';
// Exports (homelab-map.md, inventory.csv) and full backup / restore.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as tar from 'tar';
import * as store from './store.js';
import { config } from './config.js';
import { getLive } from './state.js';
import { exportSecrets, importSecrets } from './secrets.js';
import { ApiError } from './http.js';
import { logger } from './log.js';
import { ensureDir } from './util.js';

const log = logger('backup');

function addr(n) {
  return (n.endpoints || []).map(e => e.url || [e.host, e.port].filter(Boolean).join(':')).filter(Boolean).join(', ');
}

/** A readable Markdown map, e.g. for an AI assistant's instructions or for someone taking over. */
export function exportMarkdown() {
  const s = store.settings();
  const cats = Object.fromEntries(store.all('categories').map(c => [c.id, c.name]));
  const out = [`# ${s.general?.name || 'Homelab'} - map`, '', `Exported by Homelab Atlas on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. No passwords or keys are included.`, ''];
  const line = (n, depth) => {
    const bits = [n.vmid, n.type_id, addr(n) && `address: ${addr(n)}`, n.access && `reach: ${n.access}`, cats[n.category_id] && !n.parent_id && `category: ${cats[n.category_id]}`, getLive(n.id)?.status && `status: ${getLive(n.id).status}`].filter(Boolean).join('; ');
    out.push(`${'  '.repeat(depth)}- **${n.name}** (${bits})${n.description ? `. ${n.description.replace(/\s+/g, ' ')}` : ''}`);
    for (const c of store.children(n.id)) line(c, depth + 1);
  };
  out.push('## Machines and services', '');
  for (const n of store.all('nodes').filter(n => !n.parent_id)) line(n, 0);
  const pub = store.all('nodes').filter(n => n.access === 'public');
  if (pub.length) { out.push('', '## Reachable from the internet', ''); for (const n of pub) out.push(`- ${n.name}: ${addr(n) || 'address not recorded'}`); }
  const links = store.all('links');
  if (links.length) { out.push('', '## Connections', ''); for (const l of links) out.push(`- ${store.get('nodes', l.from_id)?.name || l.from_id} → ${store.get('nodes', l.to_id)?.name || l.to_id} (${l.kind})`); }
  const flows = store.all('flows');
  if (flows.length) { out.push('', '## Workflows', ''); for (const f of flows) out.push(`- **${f.name}** (${f.trigger || 'manual'}): ${(f.steps || []).map(st => st.title || store.get('nodes', st.node_id)?.name).join(' → ')}`); }
  const tasks = listTasks();
  if (tasks.length) { out.push('', '## Tasks', ''); for (const t of tasks) out.push(`${t.number}. [${t.status === 'done' ? 'x' : ' '}] ${t.title}${t.status === 'doing' || t.status === 'blocked' ? ` (${t.status})` : ''}${t.owner ? ` - ${t.owner}` : ''}${t.due ? ` - due ${t.due}` : ''}`); }
  return out.join('\n') + '\n';
}

export function exportCsv() {
  const cats = Object.fromEntries(store.all('categories').map(c => [c.id, c.name]));
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['name', 'type', 'id', 'category', 'runs inside', 'address', 'reach', 'status', 'description', 'created_by', 'updated_at', 'updated_by']];
  for (const n of store.all('nodes')) rows.push([n.name, n.type_id, n.vmid, cats[n.category_id], store.get('nodes', n.parent_id)?.name, addr(n), n.access, getLive(n.id)?.status, n.description, n.created_by, n.updated_at, n.updated_by]);
  return rows.map(r => r.map(esc).join(',')).join('\n') + '\n';
}

/** tar.gz with the data folder, and (if a passphrase is given) the secrets encrypted with it. */
export async function makeBackup(passphrase) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-bk-'));
  try {
    fs.cpSync(config.dataDir, path.join(tmp, 'data'), { recursive: true, filter: (p) => !p.includes(`${path.sep}.git${path.sep}`) && !p.endsWith(`${path.sep}.git`) });
    if (passphrase) fs.writeFileSync(path.join(tmp, 'secrets.atlasbak'), exportSecrets(passphrase));
    fs.writeFileSync(path.join(tmp, 'atlas-backup.json'), JSON.stringify({ version: config.version, made_at: new Date().toISOString(), secrets: !!passphrase }));
    const file = path.join(tmp, 'out.tar.gz');
    await tar.c({ gzip: true, cwd: tmp, file }, ['atlas-backup.json', 'data', ...(passphrase ? ['secrets.atlasbak'] : [])]);
    log.info(`Backup made${passphrase ? ' (with encrypted keys)' : ' (without keys)'}`);
    return fs.readFileSync(file);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

export async function restoreBackup(buf, passphrase, actor) {
  if (!buf?.length) throw new ApiError(400, 'Choose a backup file');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-rs-'));
  try {
    const file = path.join(tmp, 'in.tar.gz');
    fs.writeFileSync(file, buf);
    await tar.x({ file, cwd: tmp });
    if (!fs.existsSync(path.join(tmp, 'atlas-backup.json')) || !fs.existsSync(path.join(tmp, 'data', 'settings.yaml'))) throw new ApiError(400, 'This is not an Atlas backup');
    const keep = `${config.dataDir}.before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    ensureDir(path.dirname(keep));
    fs.cpSync(config.dataDir, keep, { recursive: true });
    for (const f of fs.readdirSync(config.dataDir)) if (f !== '.git') fs.rmSync(path.join(config.dataDir, f), { recursive: true, force: true });
    fs.cpSync(path.join(tmp, 'data'), config.dataDir, { recursive: true });
    if (fs.existsSync(path.join(tmp, 'secrets.atlasbak'))) {
      if (!passphrase) throw new ApiError(400, 'This backup contains keys. Enter its passphrase.');
      importSecrets(fs.readFileSync(path.join(tmp, 'secrets.atlasbak')), passphrase);
    }
    store.loadStore();
    log.warn(`Restored from backup by ${actor}. The previous data was kept in ${keep}`);
    return { ok: true, kept: keep };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
