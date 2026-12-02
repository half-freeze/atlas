// Tasks: a numbered to-do list that lives next to the map. Each task can point at the items it is
// about. Tasks keep their place in the list — done tasks stay where they are, and adding a task at
// a number pushes the ones below it down by one.
import * as store from './store.js';
import { now, newId } from './util.js';

export const STATUSES = ['todo', 'doing', 'blocked', 'done'];

export function listTasks() {
  return store.all('tasks').sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0) || String(a.created_at).localeCompare(String(b.created_at)))
    .map((t, i) => ({ ...t, number: i + 1 }));
}

/** A position value that puts a task at list number `at` (1-based). Missing/too big = at the end. */
function posFor(at, excludeId = null) {
  const list = listTasks().filter(t => t.id !== excludeId);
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
  listTasks().forEach((t, i) => { if (t.pos !== (i + 1) * 10) store.update('tasks', t.id, { pos: (i + 1) * 10 }, 'system:tasks', 'renumbered', { silent: true }); });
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
  if (b.tags !== undefined) out.tags = (Array.isArray(b.tags) ? b.tags : String(b.tags).split(',')).map(s => String(s).trim()).filter(Boolean).slice(0, 10);
  return out;
}

export function createTask(body, actor, reason = 'added') {
  const c = clean(body);
  if (!c.title) throw Object.assign(new Error('A task needs a title'), { status: 400 });
  const status = c.status || 'todo';
  return store.create('tasks', {
    id: newId('task-'), title: c.title, status, group: c.group || '', owner: c.owner || '', due: c.due || null, notes: c.notes || '',
    node_ids: c.node_ids || [], tags: c.tags || [], pos: posFor(body.insert_at ?? body.number),
    done_at: status === 'done' ? now() : null,
  }, actor, reason);
}

export function updateTask(id, body, actor) {
  const t = store.get('tasks', id);
  if (!t) throw Object.assign(new Error('Task not found'), { status: 404 });
  const patch = clean(body);
  if (patch.status && patch.status !== t.status) patch.done_at = patch.status === 'done' ? now() : null;
  if (body.number !== undefined || body.move_to !== undefined) patch.pos = posFor(body.move_to ?? body.number, id);
  return store.update('tasks', id, patch, actor, 'edited');
}

export function moveTask(id, to, actor) { return updateTask(id, { move_to: to }, actor); }

export function removeTask(id, actor) { store.remove('tasks', id, actor, 'removed'); }

export function tasksFor(nodeId) { return listTasks().filter(t => (t.node_ids || []).includes(nodeId)); }

/** Rename (or clear, with to = '') a group or a person on every task that has it. */
export function renameTaskField(field, from, to, actor) {
  if (!['group', 'owner'].includes(field)) throw Object.assign(new Error('Only groups and people can be renamed'), { status: 400 });
  const f = String(from || ''), t = String(to || '').trim().slice(0, field === 'group' ? 60 : 80);
  let n = 0;
  for (const task of store.all('tasks')) if ((task[field] || '') === f && f) { store.update('tasks', task.id, { [field]: t }, actor, t ? `${field} renamed` : `${field} removed`, { silent: n > 0 }); n++; }
  return { changed: n };
}
