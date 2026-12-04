// Tasks: a numbered to-do list that lives next to the map. Each task can point at the items it is
// about. Tasks keep their place in the list - done tasks stay where they are, and adding a task at
// a number pushes the ones below it down by one.
import * as store from './store.js';
import { now, newId } from './util.js';

export const STATUSES = ['todo', 'doing', 'blocked', 'done'];

function ordered() {
  return store.all('tasks').sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0) || String(a.created_at).localeCompare(String(b.created_at)))
    .map((t, i) => ({ ...t, number: i + 1 }));
}

/** The list in number order, with what Atlas works out for each task:
 *  waiting_for - the tasks in blocked_by that are not done yet (with their numbers),
 *  ready       - every task it waits for is done,
 *  stale       - items the task is about that changed (or vanished) after the task was last touched. */
export function listTasks() {
  const list = ordered();
  const byId = new Map(list.map(t => [t.id, t]));
  return list.map(t => {
    const deps = (t.blocked_by || []).map(id => byId.get(id)).filter(Boolean);
    const waiting = deps.filter(d => d.status !== 'done');
    return {
      ...t,
      blocked_by: deps.map(d => d.id),
      waiting_for: waiting.map(d => ({ id: d.id, number: d.number, title: d.title, status: d.status })),
      ready: deps.length > 0 && !waiting.length && t.status !== 'done',
      stale: staleFor(t),
    };
  });
}

/** Items a task is about that changed after the task was last looked at. Done tasks are never stale. */
export function staleFor(t) {
  if (t.status === 'done') return [];
  const seen = [t.updated_at, t.checked_at].filter(Boolean).sort().pop() || t.created_at;
  const out = [];
  for (const id of t.node_ids || []) {
    const n = store.get('nodes', id);
    if (!n) { out.push({ id, name: id, what: 'removed from the map', at: null }); continue; }
    if (n.missing_since && n.missing_since > seen) out.push({ id, name: n.name, what: 'no longer found by its source', at: n.missing_since });
    else if (n.updated_at && n.updated_at > seen) out.push({ id, name: n.name, what: 'changed', by: n.updated_by || null, at: n.updated_at });
  }
  return out;
}

/** Search over title, notes, source, group and who. Every word must match (any order, any case). */
export function searchTasks(query, list = listTasks()) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter(t => {
    const hay = [t.title, t.notes, t.source, t.group, t.owner, `#${t.number}`].join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  });
}

/** A position value that puts a task at list number `at` (1-based). Missing/too big = at the end. */
function posFor(at, excludeId = null) {
  const list = ordered().filter(t => t.id !== excludeId);
  const n = Number(at);
  if (!n || n > list.length) return (list[list.length - 1]?.pos ?? 0) + 10;
  const i = Math.max(0, n - 1);
  const before = i > 0 ? list[i - 1].pos : list[0].pos - 20;
  const after = list[i].pos;
  if (after - before > 1e-6) return (before + after) / 2;
  renumber(); return posFor(at, excludeId);
}

/** Spread positions out again (10, 20, 30…) when they get too close. */
function renumber() {
  ordered().forEach((t, i) => { if (t.pos !== (i + 1) * 10) store.update('tasks', t.id, { pos: (i + 1) * 10 }, 'system:tasks', 'renumbered', { silent: true }); });
}

function clean(b) {
  const out = {};
  if (b.title !== undefined) out.title = String(b.title).trim().slice(0, 300);
  if (b.status !== undefined) out.status = STATUSES.includes(b.status) ? b.status : 'todo';
  if (b.group !== undefined) out.group = String(b.group || '').trim().slice(0, 60);
  if (b.owner !== undefined) out.owner = String(b.owner || '').slice(0, 80);
  if (b.due !== undefined) out.due = /^\d{4}-\d{2}-\d{2}$/.test(String(b.due)) ? String(b.due) : null;
  if (b.notes !== undefined) out.notes = String(b.notes || '').slice(0, 4000);
  if (b.node_ids !== undefined) out.node_ids = (Array.isArray(b.node_ids) ? b.node_ids : String(b.node_ids).split(',')).map(s => String(s).trim()).filter(id => store.get('nodes', id));
  if (b.source !== undefined) out.source = String(b.source || '').trim().slice(0, 500);
  if (b.tags !== undefined) out.tags = (Array.isArray(b.tags) ? b.tags : String(b.tags).split(',')).map(s => String(s).trim()).filter(Boolean).slice(0, 10);
  return out;
}

/** Turn "12", 12, "#12" or a task ID into a task ID. Unknown ones are an error, so an agent learns at once. */
export function resolveTask(ref, list = ordered()) {
  const r = String(ref ?? '').trim().replace(/^#/, '');
  const t = list.find(x => x.id === r) || list.find(x => String(x.number) === r);
  if (!t) throw Object.assign(new Error(`No task "${ref}"`), { status: 400 });
  return t.id;
}

/** blocked_by: the tasks that must be done first. No task may wait for itself, even through others. */
function cleanBlockers(raw, selfId) {
  const list = ordered();
  const refs = Array.isArray(raw) ? raw : String(raw ?? '').split(/[,;\s]+/);
  const ids = [...new Set(refs.filter(x => String(x).trim() !== '').map(x => resolveTask(x, list)))];
  if (selfId && ids.includes(selfId)) throw Object.assign(new Error('A task cannot wait for itself'), { status: 400 });
  if (selfId) {
    const deps = new Map(list.map(t => [t.id, t.blocked_by || []]));
    deps.set(selfId, ids);
    const seen = new Set(); const stack = [...ids];
    while (stack.length) {
      const id = stack.pop(); if (id === selfId) {
        const n = list.find(t => t.id === selfId)?.number;
        throw Object.assign(new Error(`That would make a loop: task #${n} would end up waiting for itself`), { status: 400 });
      }
      if (seen.has(id)) continue; seen.add(id); stack.push(...(deps.get(id) || []));
    }
  }
  return ids;
}

export function createTask(body, actor, reason = 'added') {
  const c = clean(body);
  if (body.blocked_by !== undefined) c.blocked_by = cleanBlockers(body.blocked_by, null);
  if (!c.title) throw Object.assign(new Error('A task needs a title'), { status: 400 });
  const status = c.status || 'todo';
  return store.create('tasks', {
    id: newId('task-'), title: c.title, status, group: c.group || '', owner: c.owner || '', due: c.due || null, notes: c.notes || '',
    node_ids: c.node_ids || [], tags: c.tags || [], source: c.source || '', blocked_by: c.blocked_by || [], pos: posFor(body.insert_at ?? body.number),
    done_at: status === 'done' ? now() : null,
  }, actor, reason);
}

export function updateTask(id, body, actor) {
  const t = store.get('tasks', id);
  if (!t) throw Object.assign(new Error('Task not found'), { status: 404 });
  const patch = clean(body);
  if (body.blocked_by !== undefined) patch.blocked_by = cleanBlockers(body.blocked_by, id);
  if (body.checked) patch.checked_at = now();
  if (patch.status && patch.status !== t.status) patch.done_at = patch.status === 'done' ? now() : null;
  if (body.number !== undefined || body.move_to !== undefined) patch.pos = posFor(body.move_to ?? body.number, id);
  return store.update('tasks', id, patch, actor, 'edited');
}

export function moveTask(id, to, actor) { return updateTask(id, { move_to: to }, actor); }

export function removeTask(id, actor) {
  store.remove('tasks', id, actor, 'removed');
  // nobody waits for a task that is gone
  for (const t of store.all('tasks')) if ((t.blocked_by || []).includes(id)) store.update('tasks', t.id, { blocked_by: t.blocked_by.filter(x => x !== id) }, actor, 'waited-for task removed', { silent: true });
}

// ---------- export: readable without Atlas, and CSV goes back in with Import ----------
const CSV_COLS = ['#', 'Task', 'Status', 'Group', 'Who', 'Due', 'Blocked by', 'Source', 'Items', 'Notes'];
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function exportTasks(format = 'csv') {
  const list = listTasks();
  const num = (id) => list.find(t => t.id === id)?.number;
  if (format === 'md' || format === 'markdown') {
    const names = (ids) => ids.map(id => store.get('nodes', id)?.name || id).join(', ');
    const out = [`# Tasks`, '', `Exported from Homelab Atlas on ${now().slice(0, 16).replace('T', ' ')} UTC. The number is the order (1 = do first). ${list.filter(t => t.status !== 'done').length} open, ${list.filter(t => t.status === 'done').length} done.`, ''];
    for (const t of list) {
      const box = t.status === 'done' ? '[x]' : '[ ]';
      const meta = [t.status !== 'done' && t.status !== 'todo' ? t.status : '', t.group && `group: ${t.group}`, t.owner && `who: ${t.owner}`, t.due && `due: ${t.due}`,
        (t.blocked_by || []).length && `after: ${t.blocked_by.map(id => `#${num(id)}`).join(', ')}`, (t.node_ids || []).length && `about: ${names(t.node_ids)}`].filter(Boolean).join(' · ');
      out.push(`${t.number}. ${box} **${t.title}**${meta ? ` - ${meta}` : ''}`);
      if (t.source) out.push(`   Source: ${t.source}`);
      if (t.notes) out.push(...String(t.notes).split('\n').map(l => `   > ${l}`));
    }
    return out.join('\n') + '\n';
  }
  const rows = list.map(t => [t.number, t.title, t.status, t.group, t.owner, t.due || '', (t.blocked_by || []).map(num).join(' '), t.source || '', (t.node_ids || []).join(' '), t.notes || '']);
  return [CSV_COLS, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function tasksFor(nodeId) { return listTasks().filter(t => (t.node_ids || []).includes(nodeId)); }

/** Rename (or clear, with to = '') a group or a person on every task that has it. */
export function renameTaskField(field, from, to, actor) {
  if (!['group', 'owner'].includes(field)) throw Object.assign(new Error('Only groups and people can be renamed'), { status: 400 });
  const f = String(from || ''), t = String(to || '').trim().slice(0, field === 'group' ? 60 : 80);
  let n = 0;
  for (const task of store.all('tasks')) if ((task[field] || '') === f && f) { store.update('tasks', task.id, { [field]: t }, actor, t ? `${field} renamed` : `${field} removed`, { silent: n > 0 }); n++; }
  return { changed: n };
}
