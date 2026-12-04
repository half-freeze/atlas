// Import from a spreadsheet: save your inventory or to-do sheet as CSV (Excel: File → Save As →
// CSV; Google Sheets: File → Download → CSV) and Atlas reads the columns it recognises.
// Always two steps: a preview of what would change, then "apply".
import * as store from './store.js';
import { createTask, updateTask } from './tasks.js';
import { newId, now, slug } from './util.js';

/** Small CSV parser: quotes, "" inside quotes, commas / semicolons / tabs, Windows line ends. */
export function parseCsv(text) {
  const src = String(text || '').replace(/^﻿/, '');
  const first = src.split(/\r?\n/)[0] || '';
  const sep = [',', ';', '\t'].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const clean = rows.filter(r => r.some(c => String(c).trim() !== ''));
  if (!clean.length) return { headers: [], rows: [] };
  const headers = clean[0].map(h => String(h).trim());
  return { headers, rows: clean.slice(1).map(r => Object.fromEntries(headers.map((h, i) => [h, String(r[i] ?? '').trim()]))) };
}

const norm = (h) => String(h).toLowerCase().replace(/[^a-z0-9#]/g, '');
function col(headers, names) {
  const n = names.map(norm);
  return headers.find(h => n.includes(norm(h))) || headers.find(h => n.some(x => norm(h).startsWith(x))) || null;
}

// ---------- tasks ----------
const DONE = /^(done|yes|y|true|x|✓|✔|completed|complete|finished|selesai|1)$/i;
const DOING = /^(doing|in progress|ongoing|started|wip|sedang)$/i;
const BLOCKED = /^(blocked|waiting|on hold|stuck)$/i;

export function importTasks(csv, { apply = false, actor } = {}) {
  const { headers, rows } = parseCsv(csv);
  const c = {
    num: col(headers, ['#', 'no', 'number', 'num', 'bil', 'step', 'pos']),
    title: col(headers, ['task', 'title', 'job', 'todo', 'to do', 'item', 'description', 'tugas', 'name']),
    status: col(headers, ['status', 'done', 'state', 'complete', 'completed', 'progress']),
    owner: col(headers, ['owner', 'who', 'assignee', 'assigned', 'by']),
    group: col(headers, ['group', 'section', 'area', 'phase', 'project', 'category', 'kumpulan']),
    due: col(headers, ['due', 'due date', 'deadline', 'date', 'target']),
    notes: col(headers, ['notes', 'note', 'remarks', 'remark', 'comment', 'details', 'catatan']),
    items: col(headers, ['items', 'item ids', 'nodes', 'related', 'for']),
    blocked: col(headers, ['blocked by', 'blocked_by', 'after', 'depends on', 'waits for', 'waiting for']),
    source: col(headers, ['source', 'link', 'doc', 'url', 'issue', 'reference', 'ref']),
  };
  if (!c.title) return { error: `No task column found. Name one column "Task" or "Title". Columns seen: ${headers.join(', ') || 'none'}` };
  let list = rows.map((r, i) => {
    const st = String(r[c.status] || '').trim();
    const due = String(r[c.due] || '').trim();
    const isoDue = /^\d{4}-\d{2}-\d{2}/.test(due) ? due.slice(0, 10) : (() => { const m = due.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; })();
    return {
      row: i + 2, order: Number(String(r[c.num] || '').replace(/[^0-9.]/g, '')) || i + 1,
      title: String(r[c.title] || '').trim(), status: DONE.test(st) ? 'done' : DOING.test(st) ? 'doing' : BLOCKED.test(st) ? 'blocked' : 'todo',
      owner: c.owner ? r[c.owner] : '', group: c.group ? String(r[c.group] || '').trim() : '', due: isoDue, notes: c.notes ? r[c.notes] : '',
      node_ids: c.items ? String(r[c.items] || '').split(/[,;\s]+/).filter(id => store.get('nodes', id)) : [],
      source: c.source ? String(r[c.source] || '').trim() : '',
      after: c.blocked ? String(r[c.blocked] || '').split(/[,;\s]+/).map(x => x.replace(/^#/, '')).filter(Boolean) : [],
    };
  }).filter(t => t.title);
  list = list.sort((a, b) => a.order - b.order);
  const existing = new Set(store.all('tasks').map(t => t.title.toLowerCase()));
  const add = list.filter(t => !existing.has(t.title.toLowerCase()));
  const skip = list.length - add.length;
  if (apply) {
    // "Blocked by" holds numbers from the sheet's own # column: link them once every task exists.
    const idByOrder = new Map();
    const byTitle = new Map(store.all('tasks').map(t => [t.title.toLowerCase(), t.id]));
    for (const t of list) if (byTitle.has(t.title.toLowerCase())) idByOrder.set(String(t.order), byTitle.get(t.title.toLowerCase()));
    for (const t of add) { const { after, ...rest } = t; const made = createTask(rest, actor, 'imported from CSV'); idByOrder.set(String(t.order), made.id); }
    for (const t of add) {
      const ids = t.after.map(n => idByOrder.get(String(n))).filter(Boolean);
      if (ids.length) try { updateTask(idByOrder.get(String(t.order)), { blocked_by: ids }, actor); } catch { /* a loop in the sheet: leave that link out */ }
    }
  }
  return { columns: c, total: list.length, add: add.length, skip, sample: add.slice(0, 12), applied: apply };
}

// ---------- items (inventory) ----------
export function importItems(csv, { apply = false, actor } = {}) {
  const { headers, rows } = parseCsv(csv);
  const c = {
    name: col(headers, ['name', 'hostname', 'item', 'service', 'app', 'container', 'vm', 'guest']),
    type: col(headers, ['type', 'kind']),
    vmid: col(headers, ['vmid', 'id', 'ctid', 'ct', 'vm id', 'container id']),
    host: col(headers, ['ip', 'ip address', 'address', 'host', 'lan ip']),
    port: col(headers, ['port', 'ports']),
    url: col(headers, ['url', 'link', 'web', 'web address', 'domain']),
    category: col(headers, ['category', 'group', 'area']),
    inside: col(headers, ['inside', 'parent', 'runs inside', 'host node', 'on']),
    access: col(headers, ['access', 'exposure', 'reach']),
    description: col(headers, ['description', 'notes', 'note', 'purpose', 'what', 'remarks']),
  };
  if (!c.name) return { error: `No name column found. Name one column "Name". Columns seen: ${headers.join(', ') || 'none'}` };
  const types = store.all('types'); const cats = store.all('categories');
  const pickType = (v) => {
    const s = String(v || '').toLowerCase();
    return types.find(t => t.id === s || t.name.toLowerCase() === s)?.id
      || (/\blxc|\bct\b|container/.test(s) ? 'lxc' : /\bvm\b|virtual/.test(s) ? 'vm' : /docker/.test(s) ? 'docker' : /host|server|node/.test(s) ? 'host' : /disk|pool|share|nas|storage/.test(s) ? 'storage' : /phone|laptop|pc|device|tv/.test(s) ? 'device' : 'app');
  };
  const pickCat = (v) => { const s = String(v || '').trim(); if (!s) return 'unsorted'; return cats.find(k => k.id === slug(s) || k.name.toLowerCase() === s.toLowerCase())?.id || slug(s); };
  const rowsOut = rows.map((r, i) => {
    const name = String(r[c.name] || '').trim();
    const vm = String(r[c.vmid] || '').trim();
    const vmid = /^\d+$/.test(vm) ? `${pickType(r[c.type]) === 'vm' ? 'VM' : 'CT'} ${vm}` : vm || null;
    const port = Number(String(r[c.port] || '').split(/[,;/ ]/)[0]) || null;
    const host = String(r[c.host] || '').trim().split(/[\s,;/]/)[0] || null;
    const url = String(r[c.url] || '').trim();
    const access = String(r[c.access] || '').toLowerCase();
    return {
      row: i + 2, name, type_id: pickType(r[c.type]), vmid, host, port, url: url ? (/^https?:\/\//.test(url) ? url : `https://${url}`) : null,
      category_id: pickCat(r[c.category]), inside: String(r[c.inside] || '').trim(),
      access: /public|internet/.test(access) ? 'public' : /vpn|tailscale/.test(access) ? 'vpn' : /off|stopped/.test(access) ? 'off' : 'lan',
      description: c.description ? String(r[c.description] || '') : '',
    };
  }).filter(r => r.name);
  const existing = new Set(store.all('nodes').flatMap(n => [n.name.toLowerCase(), n.id]));
  const add = rowsOut.filter(r => !existing.has(r.name.toLowerCase()) && !existing.has(slug(r.name)));
  const newCats = [...new Set(add.map(r => r.category_id))].filter(id => !store.get('categories', id));
  if (apply) {
    for (const id of newCats) store.create('categories', { id, name: id.replace(/-/g, ' ').replace(/\b\w/g, m => m.toUpperCase()), icon: 'box', colour: '#0F5560', sort_order: 80, confirmed: true, confirmed_by: actor, confirmed_at: now() }, actor, 'imported from CSV');
    const t = now();
    const made = [];
    for (const r of add) {
      made.push(store.create('nodes', {
        id: slug(r.name), name: r.name, type_id: r.type_id, category_id: r.category_id, parent_id: null, site_id: 'home', vmid: r.vmid,
        access: r.access, expected_state: r.access === 'off' ? 'stopped' : 'running', description: r.description, tags: [],
        endpoints: r.host || r.url ? [{ id: newId('ep-'), kind: r.access === 'public' && r.url ? 'public' : 'local', host: r.host, port: r.port, url: r.url, probe: true, manual: true }] : [],
        fields: {}, source_id: null, source_ref: null, confirmed: true, confirmed_by: actor, confirmed_at: t, added_on: t, first_seen: t, locked_fields: [],
      }, actor, 'imported from CSV'));
    }
    // second pass: "inside" can point at a row in the same file
    for (const r of add) {
      if (!r.inside) continue;
      const parent = store.find('nodes', n => n.name.toLowerCase() === r.inside.toLowerCase() || n.id === slug(r.inside) || n.vmid === r.inside);
      if (parent) store.update('nodes', slug(r.name), { parent_id: parent.id }, actor, 'imported from CSV', { silent: true });
    }
  }
  return { columns: c, total: rowsOut.length, add: add.length, skip: rowsOut.length - add.length, new_categories: newCats, sample: add.slice(0, 12), applied: apply };
}
