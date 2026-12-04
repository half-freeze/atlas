// MCP endpoint (Model Context Protocol, "Streamable HTTP" with plain JSON answers) at /api/mcp.
// Lets AI agents - Claude, Open WebUI, your own agent - read the live map and, with a "propose"
// token, suggest new items that wait as "AI guess" until a person confirms them.
//
// Auth: an Atlas API token (Settings → Users & Access → API tokens) sent as "Authorization: Bearer atl_…".
import * as store from './store.js';
import { config } from './config.js';
import { getLive } from './state.js';
import { activeAlerts } from './alerts.js';
import { listDevices } from './devices.js';
import { flowRuns, recordFlowEvent } from './flows.js';
import { listTasks, createTask, updateTask, moveTask, resolveTask, searchTasks, exportTasks } from './tasks.js';
import { newId, now, slug } from './util.js';
import { logger } from './log.js';

const log = logger('mcp');
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

function view(n, detail = false) {
  const l = getLive(n.id) || {};
  const ep = (n.endpoints || []).find(e => e.kind === 'local') || (n.endpoints || [])[0];
  const out = {
    id: n.id, name: n.name, type: n.type_id, category: n.category_id, inside: n.parent_id || null, vmid: n.vmid || null,
    address: ep ? (ep.url || [ep.host, ep.port].filter(Boolean).join(':')) : null, access: n.access,
    status: l.status || 'unknown', reason: l.reason || '', confirmed: n.confirmed !== false,
  };
  if (!detail) return out;
  return {
    ...out, description: n.description || '', tags: n.tags || [], endpoints: (n.endpoints || []).map(e => ({ kind: e.kind, host: e.host, port: e.port, url: e.url })),
    fields: n.fields || {}, checks: (l.checks || []).map(c => ({ label: c.label, ok: c.ok, detail: c.detail, severity: c.severity })),
    metrics: l.metrics || null, last_backup: l.last_backup || null,
    contains: store.children(n.id).map(c => c.id),
    links: store.linksOf(n.id).map(k => ({ from: k.from_id, to: k.to_id, kind: k.kind })),
    workflows: store.all('flows').filter(f => (f.steps || []).some(s => s.node_id === n.id)).map(f => f.id),
    source: n.source_id || 'added by hand', created_by: n.created_by, updated_by: n.updated_by,
  };
}

const TOOLS = [
  { name: 'map_summary', perm: 'read', description: 'Overview of the homelab: how many items, what is down or needs a look, active alerts, categories.',
    inputSchema: { type: 'object', properties: {} },
    run() {
      const nodes = store.all('nodes');
      const by = {}; for (const n of nodes) { const s = getLive(n.id)?.status || 'unknown'; by[s] = (by[s] || 0) + 1; }
      const attention = nodes.filter(n => ['down', 'degraded', 'unreachable', 'missing'].includes(getLive(n.id)?.status)).map(n => view(n));
      return { homelab: store.settings().general?.name || 'Homelab', items: nodes.length, by_status: by, needs_attention: attention,
        alerts: activeAlerts().map(a => ({ title: a.title, severity: a.severity, since: a.since })),
        categories: store.all('categories').map(c => ({ id: c.id, name: c.name })), unconfirmed_guesses: nodes.filter(n => n.confirmed === false).length };
    } },
  { name: 'search_items', perm: 'read', description: 'Find items on the map by words in their name, ID, address, description or tags. Optional filters: category, status, type, access.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, category: { type: 'string' }, status: { type: 'string', description: 'up, degraded, down, unreachable, stopped, missing, unknown' }, type: { type: 'string' }, access: { type: 'string', description: 'public, vpn, lan, off' }, limit: { type: 'number' } } },
    run(a) {
      const q = String(a.query || '').toLowerCase();
      const hits = store.all('nodes').filter(n => {
        if (a.category && n.category_id !== a.category) return false;
        if (a.type && n.type_id !== a.type) return false;
        if (a.access && n.access !== a.access) return false;
        if (a.status && (getLive(n.id)?.status || 'unknown') !== a.status) return false;
        if (!q) return true;
        const hay = [n.id, n.name, n.vmid, n.description, ...(n.tags || []), ...(n.endpoints || []).map(e => `${e.host || ''}:${e.port || ''} ${e.url || ''}`), ...Object.values(n.fields || {})].join(' ').toLowerCase();
        return q.split(/\s+/).every(w => hay.includes(w));
      });
      return { count: hits.length, items: hits.slice(0, Math.min(200, Number(a.limit) || 50)).map(n => view(n)) };
    } },
  { name: 'get_item', perm: 'read', description: 'Everything Atlas knows about one item: addresses, checks (disk, certificate, backup…), what runs inside it, links, workflows, who added it.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Item ID or exact name' } }, required: ['id'] },
    run(a) {
      const n = store.get('nodes', a.id) || store.find('nodes', x => x.name.toLowerCase() === String(a.id).toLowerCase());
      if (!n) throw new Error(`No item "${a.id}". Use search_items first.`);
      return view(n, true);
    } },
  { name: 'list_alerts', perm: 'read', description: 'Active alerts (down, disk full, certificate expiring, backup too old…) and, optionally, recent history.',
    inputSchema: { type: 'object', properties: {} },
    run() { return { active: activeAlerts().map(a => ({ title: a.title, message: a.message, severity: a.severity, event: a.event, item: a.node_id || null, since: a.since })) }; } },
  { name: 'list_workflows', perm: 'read', description: 'Workflows (how work moves through the homelab), their steps and their last runs.',
    inputSchema: { type: 'object', properties: {} },
    run() { return { workflows: store.all('flows').map(f => ({ id: f.id, name: f.name, trigger: f.trigger || 'manual', confirmed: f.confirmed !== false, steps: (f.steps || []).map((s, i) => ({ step: i, item: s.node_id, what: s.title })), last_run: flowRuns(f.id, 1)[0] || null })) }; } },
  { name: 'list_devices', perm: 'read', description: 'Devices seen on the network (from Pi-hole). unknown_only=true lists only ones nobody has marked as known.',
    inputSchema: { type: 'object', properties: { unknown_only: { type: 'boolean' } } },
    run(a) { const d = listDevices().filter(x => !a.unknown_only || (!x.known && !x.node_id)); return { count: d.length, devices: d.slice(0, 300).map(x => ({ name: x.label || x.names[0] || null, ips: x.ips, mac: x.mac, maker: x.vendor, last_seen: x.last_seen, known: x.known, on_map: x.node_name })) }; } },
  { name: 'report_workflow_step', perm: 'read', description: 'Tell Atlas a step of a workflow is running, done or failed, so it lights up live on the map.',
    inputSchema: { type: 'object', properties: { workflow_id: { type: 'string' }, step: { type: 'number' }, status: { type: 'string', enum: ['running', 'done', 'failed'] }, message: { type: 'string' } }, required: ['workflow_id', 'step'] },
    run(a, user) {
      const f = store.get('flows', a.workflow_id); if (!f) throw new Error(`No workflow "${a.workflow_id}"`);
      return recordFlowEvent(f, { step: a.step, status: a.status, message: a.message }, user.actor);
    } },
  { name: 'list_tasks', perm: 'read', description: 'The numbered to-do list (Tasks). The number IS the priority: 1 = do first. status: todo, doing, blocked, done (done tasks keep their place). Use "query" to SEARCH titles, notes, source, group and who before adding a task, so you do not add a duplicate. Each task shows waiting_for (open tasks it must wait for), ready (everything it waits for is done) and stale (items it is about that changed since the task was last touched - check the task is still right). Notes are given in full.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'words to search for; every word must match (any order, any case)' }, status: { type: 'string', description: 'only this status, or "open" for everything not done' }, group: { type: 'string', description: 'only this group' }, item: { type: 'string', description: 'only tasks about this item ID' }, stale_only: { type: 'boolean', description: 'only tasks flagged stale' } } },
    run(a) {
      const t = searchTasks(a.query).filter(x => (!a.status || (a.status === 'open' ? x.status !== 'done' : x.status === a.status)) && (!a.item || (x.node_ids || []).includes(a.item)) && (!a.group || (x.group || '').toLowerCase() === String(a.group).toLowerCase()) && (!a.stale_only || x.stale.length));
      const num = (id) => listTasks().find(y => y.id === id)?.number;
      return { count: t.length, tasks: t.map(x => ({ id: x.id, number: x.number, title: x.title, status: x.status, group: x.group || null, owner: x.owner || null, due: x.due, items: x.node_ids, source: x.source || null, blocked_by: (x.blocked_by || []).map(num), waiting_for: x.waiting_for.map(w => w.number), ready: x.ready, stale: x.stale, notes: x.notes || '' })) };
    } },
  { name: 'add_task', perm: 'propose', description: 'Add a task to the to-do list. Search with list_tasks (query) first. Use "number" to put it at a position (the tasks below move down by one); leave it out to add at the end. Put the link or doc path in "source" - point at the document, do not copy it into notes. "blocked_by": numbers of tasks that must be done first.',
    inputSchema: { type: 'object', properties: { title: { type: 'string' }, group: { type: 'string', description: 'optional group, e.g. Proxmox or Media' }, number: { type: 'number' }, status: { type: 'string', enum: ['todo', 'doing', 'blocked', 'done'] }, owner: { type: 'string' }, due: { type: 'string', description: 'YYYY-MM-DD' }, items: { type: 'array', items: { type: 'string' }, description: 'item IDs it is about' }, source: { type: 'string', description: 'doc path, issue or PR link' }, blocked_by: { type: 'array', items: { type: ['number', 'string'] }, description: 'task numbers (or IDs) that must be done first' }, notes: { type: 'string' } }, required: ['title'] },
    run(a, user) { const t = createTask({ ...a, node_ids: a.items, insert_at: a.number }, user.actor, 'added over MCP'); return listTasks().find(x => x.id === t.id); } },
  { name: 'update_task', perm: 'propose', description: 'Change a task: tick it done, change its status, title, owner, due date, notes, source, blocked_by (replaces the list; [] clears it), items, or move it to another number. "checked": true clears the stale flag after you checked the task is still right.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'task ID, or its current number' }, title: { type: 'string' }, group: { type: 'string' }, status: { type: 'string', enum: ['todo', 'doing', 'blocked', 'done'] }, owner: { type: 'string' }, due: { type: 'string' }, notes: { type: 'string' }, source: { type: 'string' }, blocked_by: { type: 'array', items: { type: ['number', 'string'] } }, move_to: { type: 'number' }, checked: { type: 'boolean' }, items: { type: 'array', items: { type: 'string' } } }, required: ['id'] },
    run(a, user) {
      const id = resolveTask(a.id);
      const { id: _id, items, ...rest } = a;
      updateTask(id, { ...rest, ...(items ? { node_ids: items } : {}) }, user.actor);
      return listTasks().find(x => x.id === id);
    } },
  { name: 'move_task', perm: 'propose', description: 'Move a task to another number, up or down. The number is the priority (there are no priority levels). The tasks in between shift by one.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'task ID, or its current number' }, to: { type: 'number', description: 'the new number, 1 = top' } }, required: ['id', 'to'] },
    run(a, user) { const id = resolveTask(a.id); moveTask(id, a.to, user.actor); const t = listTasks().find(x => x.id === id); return { id, number: t.number, title: t.title }; } },
  { name: 'export_tasks', perm: 'read', description: 'The whole task list as Markdown (to read) or CSV (goes back into Atlas with Import CSV), so it can be kept outside Atlas.',
    inputSchema: { type: 'object', properties: { format: { type: 'string', enum: ['markdown', 'csv'] } } },
    run(a) { return { format: a.format || 'markdown', text: exportTasks(a.format === 'csv' ? 'csv' : 'md') }; } },
  { name: 'propose_item', perm: 'propose', description: 'Suggest a new item for the map. It is added as an "AI guess" that a person must confirm. Use search_items first to avoid duplicates.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, type: { type: 'string', description: 'e.g. lxc, vm, docker, app, device, storage, game-server' }, inside: { type: 'string', description: 'ID of the item it runs inside' }, category: { type: 'string' }, host: { type: 'string' }, port: { type: 'number' }, url: { type: 'string' }, description: { type: 'string' }, access: { type: 'string', enum: ['public', 'vpn', 'lan', 'off'] } }, required: ['name'] },
    run(a, user) {
      if (store.find('nodes', n => n.name.toLowerCase() === String(a.name).toLowerCase())) throw new Error(`"${a.name}" is already on the map`);
      const t = now();
      const n = store.create('nodes', {
        id: slug(a.name), name: a.name, type_id: store.get('types', a.type) ? a.type : 'app', category_id: store.get('categories', a.category) ? a.category : 'unsorted',
        parent_id: a.inside && store.get('nodes', a.inside) ? a.inside : null, site_id: 'home', description: a.description || '', access: a.access || 'lan', expected_state: 'running', tags: [],
        endpoints: a.host || a.url ? [{ id: newId('ep-'), kind: a.access === 'public' ? 'public' : 'local', host: a.host || null, port: a.port ? Number(a.port) : null, url: a.url || null, probe: true, manual: true }] : [],
        fields: {}, source_id: null, source_ref: null, confirmed: false, added_on: t, first_seen: t, locked_fields: [],
      }, user.actor, 'proposed over MCP');
      return { added_as_guess: view(n), note: 'A person must confirm it on the AI Guesses page.' };
    } },
  { name: 'propose_link', perm: 'propose', description: 'Suggest a line between two items (kind: public, local, storage, vpn, gpu).',
    inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, kind: { type: 'string', enum: ['public', 'local', 'storage', 'vpn', 'gpu'] }, label: { type: 'string' } }, required: ['from', 'to'] },
    run(a, user) {
      if (!store.get('nodes', a.from) || !store.get('nodes', a.to)) throw new Error('Both items must exist (use their IDs)');
      const id = `${a.from}--${a.to}--${a.kind || 'local'}`;
      if (store.get('links', id)) return { exists: true };
      store.create('links', { id, from_id: a.from, to_id: a.to, kind: a.kind || 'local', label: a.label || '', confirmed: false }, user.actor, 'proposed over MCP');
      return { added: id };
    } },
];

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const err = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

/** Handle one JSON-RPC message (or a batch). Returns the response body, or null for notifications. */
export function handleMcp(body, user) {
  if (Array.isArray(body)) { const out = body.map(b => handleMcp(b, user)).filter(Boolean); return out.length ? out : null; }
  if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string') return err(body?.id, -32600, 'Invalid request');
  const { id, method, params = {} } = body;
  const isNote = id === undefined || id === null;
  try {
    switch (method) {
      case 'initialize': {
        const v = PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0];
        log.info(`MCP client connected: ${params.clientInfo?.name || 'unknown'} (${user.actor})`);
        return ok(id, { protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'homelab-atlas', title: 'Homelab Atlas', version: config.version },
          instructions: 'Live map of a homelab. Start with map_summary or search_items, then get_item for details. Atlas is read-only toward the homelab: it never starts, stops or changes servers. propose_* tools add suggestions that a person must confirm.' });
      }
      case 'notifications/initialized': case 'notifications/cancelled': return null;
      case 'ping': return ok(id, {});
      case 'tools/list':
        return ok(id, { tools: TOOLS.filter(t => user.perms.includes(t.perm)).map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
      case 'tools/call': {
        const t = TOOLS.find(x => x.name === params.name);
        if (!t) return err(id, -32602, `Unknown tool: ${params.name}`);
        if (!user.perms.includes(t.perm)) return ok(id, { isError: true, content: [{ type: 'text', text: `This token cannot use ${t.name} (needs the "${t.perm}" role).` }] });
        try {
          const data = t.run(params.arguments || {}, user);
          return ok(id, { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }], structuredContent: data });
        } catch (e) { return ok(id, { isError: true, content: [{ type: 'text', text: e.message }] }); }
      }
      default:
        return isNote ? null : err(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) { log.error(`MCP ${method} failed: ${e.message}`, e); return isNote ? null : err(id, -32603, e.message); }
}
