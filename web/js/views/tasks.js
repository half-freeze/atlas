// Tasks: a numbered to-do list next to the map. Done tasks stay in their place; adding a task at a
// number pushes the ones below it down by one.
import { S, node, can, loadState } from '../state.js';
import { api } from '../api.js';
import { icon } from '../icons.js';
import { esc, modal, toast, showError, confirmBox, ago, actorLabel } from '../ui.js';
import { openItem } from './items.js';

const ST = { todo: ['To do', ''], doing: ['Doing', 'pub'], blocked: ['Blocked', 'guess'], done: ['Done', 'vid'] };
const today = () => new Date().toISOString().slice(0, 10);
let query = ''; // the search box keeps its words while the list redraws
const LONG = 420; // notes longer than this start folded, with "Show all"
const isUrl = (v) => /^https?:\/\//i.test(v || '');
const sourceHtml = (v) => v ? `<div class="tsrc">${icon('link', 12)} ${isUrl(v) ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v)}</a>` : `<span class="mono">${esc(v)}</span>`}</div>` : '';
const hay = (t) => [t.title, t.notes, t.source, t.group, t.owner, `#${t.number}`].join(' ').toLowerCase();

export function renderTasks(root, params = {}) {
  const show = params.show || 'all';
  const item = params.item || '';
  const all = S.data.tasks || [];
  const group = params.group ?? '';
  const groups = [...new Set(all.map(t => t.group || '').filter(Boolean))].sort();
  const owners = [...new Set(all.map(t => t.owner || '').filter(Boolean))].sort();
  const list = all.filter(t => (show === 'all' || (show === 'open' ? t.status !== 'done' : t.status === show)) && (!item || (t.node_ids || []).includes(item)) && (!group || (t.group || '') === group))
    // with groups: tasks of a group stay together (in their number order); no group comes last
    .sort((a, b) => groups.length ? ((a.group || '\uffff').localeCompare(b.group || '\uffff') || a.number - b.number) : a.number - b.number);
  const w = can('write');
  const open = all.filter(t => t.status !== 'done').length;
  const cnt = (st) => all.filter(t => t.status === st).length;
  const seg = (k, l) => `<a class="btn sm ${show === k ? 'on' : 'ghost'}" href="#/tasks?show=${k}${item ? `&item=${encodeURIComponent(item)}` : ''}">${l}</a>`;
  root.innerHTML = `<div class="mapbar"><div class="seg">${seg('all', `All (${all.length})`)}${seg('open', `Open (${open})`)}${seg('doing', `Doing (${cnt('doing')})`)}${cnt('blocked') || show === 'blocked' ? seg('blocked', `Blocked (${cnt('blocked')})`) : ''}${seg('done', `Done (${cnt('done')})`)}</div>
    ${groups.length ? `<select class="in sm" id="tgrp" style="width:auto;margin:0"><option value="">All groups</option>${groups.map(g => `<option ${g === group ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>` : ''}
    ${item ? `<span class="chip">${esc(node(item)?.name || item)} <a href="#/tasks?show=${show}" aria-label="Clear">${icon('x', 12)}</a></span>` : ''}
    <label class="tsearch">${icon('search', 15)}<input class="in sm" id="tq" type="search" placeholder="Search tasks and notes" value="${esc(query)}" autocomplete="off"></label>
    <span class="grow"></span><button class="btn" id="texp">${icon('download', 15)} Export</button>${w && (groups.length || owners.length) ? `<button class="btn" id="tman">${icon('settings', 15)} Groups & People</button>` : ''}${w ? `<button class="btn" id="timp">${icon('upload', 15)} Import CSV</button><button class="btn pri" id="tnew">${icon('plus', 15)} New task</button>` : ''}</div>
  ${list.length ? `<div class="card" style="padding:0;overflow:auto"><table class="tbl tasks"><thead><tr><th style="width:44px">#</th><th style="width:30px"></th><th>Task</th><th>Status</th><th>Who</th><th>Due</th><th>About</th><th></th></tr></thead><tbody>
    ${list.map((t, i) => {
      const grp = t.group || '';
      const head = groups.length && (i === 0 || (list[i - 1].group || '') !== grp) ? `<tr class="tgroup"><td colspan="8">${icon('list', 13)} ${esc(grp || 'No group')}</td></tr>` : '';
      const late = t.due && t.status !== 'done' && t.due < today();
      const notes = t.notes || '';
      const flags = `${(t.waiting_for || []).length ? `<div class="tflag wait">${icon('clock', 12)} Waiting for ${t.waiting_for.map(x => `<button class="tlink" data-jump="${x.number}" title="${esc(x.title)}">#${x.number}</button>`).join(', ')}</div>` : ''}${t.ready ? `<div class="tflag ok">${icon('check', 12)} Ready - ${(t.blocked_by || []).length > 1 ? 'everything it waits for is' : `#${(all.find(x => x.id === t.blocked_by[0]) || {}).number} is`} done${w && t.status === 'blocked' ? ' <button class="btn sm" data-unblock>Move to To do</button>' : ''}</div>` : ''}${(t.stale || []).length ? `<div class="tflag stale">${icon('warn', 12)} Check this task: ${t.stale.map(x => `<b>${esc(x.name)}</b> ${esc(x.what)}${x.by ? ` by ${actorLabel(x.by)}` : ''}${x.at ? ` ${ago(x.at)}` : ''}`).join('; ')} - after this task was last changed.${w ? ' <button class="btn sm" data-checked>Still right</button>' : ''}</div>` : ''}`;
      return `${head}<tr data-id="${esc(t.id)}" data-num="${t.number}" data-hay="${esc(hay(t))}" class="${t.status === 'done' ? 'done' : ''}${(t.stale || []).length ? ' is-stale' : ''}">
        <td class="mono tnum">${w ? `<span class="tdrag" title="Drag to move">${icon('drag', 14)}</span>` : ''}${t.number}</td>
        <td>${w ? `<input type="checkbox" data-tick ${t.status === 'done' ? 'checked' : ''} aria-label="Done">` : (t.status === 'done' ? '✓' : '')}</td>
        <td class="tcell"><b class="ttl">${esc(t.title)}</b>${sourceHtml(t.source)}${notes ? `<div class="tnotes ${notes.length > LONG ? 'fold' : ''}">${esc(notes)}</div>${notes.length > LONG ? '<button class="tlink" data-more>Show all</button>' : ''}` : ''}${flags}</td>
        <td>${w ? `<select class="in sm" data-status>${Object.entries(ST).map(([k, [l]]) => `<option value="${k}" ${k === t.status ? 'selected' : ''}>${l}</option>`).join('')}</select>` : `<span class="pill ${ST[t.status][1]}">${ST[t.status][0]}</span>`}</td>
        <td class="twho">${esc(t.owner || '')}</td>
        <td class="tdue ${late ? 'bad-txt' : ''}">${t.due ? esc(t.due) : ''}</td>
        <td>${(t.node_ids || []).map(id => `<button class="chip" data-go="${esc(id)}">${esc(node(id)?.name || id)}</button>`).join(' ')}</td>
        <td class="tacts">${w ? `<button class="iconbtn" data-up aria-label="Move up" title="Move up">↑</button><button class="iconbtn" data-down aria-label="Move down" title="Move down">↓</button><button class="iconbtn" data-edit aria-label="Edit">${icon('edit', 14)}</button><button class="iconbtn" data-del aria-label="Remove">${icon('trash', 14)}</button>` : ''}</td></tr>`;
    }).join('')}
  </tbody></table></div>
  <div class="empty" id="tnone" style="display:none"><b>Nothing matches</b>Try fewer words.</div>
  <p class="mut" style="font-size:12.5px">The number is the order: 1 = do first. Move a task with ↑ ↓, by dragging the ${icon('drag', 12)} handle, or with <b>Move to number</b> in Edit. Done tasks stay in their place. AI agents can search, add, move and update this list over MCP (list_tasks, add_task, update_task, move_task, export_tasks).</p>`
  : `<div class="empty"><b>${all.length ? 'No tasks here' : 'No tasks yet'}</b>${all.length ? 'Try "All".' : 'Add one with New task, or import your to-do sheet as CSV.'}</div>`}`;
  root.querySelector('#tnew')?.addEventListener('click', () => taskForm(null, { node_ids: item ? [item] : [] }));
  root.querySelector('#timp')?.addEventListener('click', () => importDialog('tasks'));
  root.querySelector('#texp').addEventListener('click', exportDialog);
  const q = root.querySelector('#tq');
  const filter = () => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    root.querySelectorAll('tr[data-id]').forEach(tr => { const ok = words.every(w => tr.dataset.hay.includes(w)); tr.hidden = !ok; if (ok) shown++; });
    root.querySelectorAll('tr.tgroup').forEach(g => { let n = g.nextElementSibling, any = false; while (n && !n.classList.contains('tgroup')) { if (!n.hidden) any = true; n = n.nextElementSibling; } g.hidden = !any; });
    const none = root.querySelector('#tnone'); if (none) none.style.display = list.length && !shown ? '' : 'none';
  };
  q.oninput = () => { query = q.value; filter(); };
  if (query) { filter(); if (document.activeElement === document.body) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
  // drag a row onto another row: it takes that row's number (moving down lands after it, moving up before it)
  let dragId = null;
  // only the handle starts a drag, so text in the row can still be selected
  root.onpointerdown = (e) => { const h = e.target.closest('.tdrag'); root.querySelectorAll('tr[draggable]').forEach(r => r.removeAttribute('draggable')); if (h) h.closest('tr').setAttribute('draggable', 'true'); };
  root.ondragstart = (e) => { const tr = e.target.closest?.('tr[data-id]'); if (!tr) return; dragId = tr.dataset.id; tr.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); };
  root.ondragend = () => { dragId = null; root.querySelectorAll('tr[draggable]').forEach(r => r.removeAttribute('draggable')); root.querySelectorAll('.dragging,.dropto').forEach(x => x.classList.remove('dragging', 'dropto')); };
  root.ondragover = (e) => { const tr = e.target.closest?.('tr[data-id]'); if (!dragId || !tr || tr.dataset.id === dragId) return; e.preventDefault(); root.querySelectorAll('.dropto').forEach(x => x.classList.remove('dropto')); tr.classList.add('dropto'); };
  root.ondrop = async (e) => {
    const tr = e.target.closest?.('tr[data-id]'); if (!dragId || !tr || tr.dataset.id === dragId) return;
    e.preventDefault();
    try { await api(`/api/tasks/${dragId}`, { method: 'PUT', body: { move_to: Number(tr.dataset.num) } }); await loadState(); renderTasks(root, params); } catch (err) { showError(err); }
  };
  root.querySelector('#tman')?.addEventListener('click', () => manageDialog(all, () => renderTasks(root, params)));
  root.onclick = async (e) => {
    const go = e.target.closest('[data-go]'); if (go) return openItem(go.dataset.go);
    const jump = e.target.closest('[data-jump]');
    if (jump) { const r = root.querySelector(`tr[data-num="${jump.dataset.jump}"]`); if (r) { r.hidden = false; r.scrollIntoView({ block: 'center', behavior: 'smooth' }); r.classList.add('flash'); setTimeout(() => r.classList.remove('flash'), 1600); } return; }
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    const t = all.find(x => x.id === tr.dataset.id); if (!t) return;
    try {
      if (e.target.closest('[data-edit]')) return taskForm(t);
      if (e.target.closest('[data-more]')) { const n = tr.querySelector('.tnotes'); const open = n.classList.toggle('fold'); e.target.textContent = open ? 'Show all' : 'Show less'; return; }
      // ↑ ↓ swap with the row shown just above / below (inside a group too)
      const rows = [...root.querySelectorAll('tr[data-id]')].filter(r => !r.hidden);
      const at = rows.indexOf(tr);
      if (e.target.closest('[data-up]')) { const prev = rows[at - 1]; if (!prev) return; await api(`/api/tasks/${t.id}`, { method: 'PUT', body: { move_to: Number(prev.dataset.num) } }); }
      else if (e.target.closest('[data-down]')) { const next = rows[at + 1]; if (!next) return; await api(`/api/tasks/${t.id}`, { method: 'PUT', body: { move_to: Number(next.dataset.num) } }); }
      else if (e.target.closest('[data-checked]')) { await api(`/api/tasks/${t.id}`, { method: 'PUT', body: { checked: true } }); toast('Marked as checked'); }
      else if (e.target.closest('[data-unblock]')) await api(`/api/tasks/${t.id}`, { method: 'PUT', body: { status: 'todo' } });
      else if (e.target.closest('[data-del]')) { if (!await confirmBox(`Remove task #${t.number} "${t.title}"?`, { ok: 'Remove', danger: true })) return; await api(`/api/tasks/${t.id}`, { method: 'DELETE' }); }
      else return;
      await loadState(); renderTasks(root, params);
    } catch (err) { showError(err); }
  };
  root.onchange = async (e) => {
    if (e.target.id === 'tgrp') { location.hash = `#/tasks?show=${show}${item ? `&item=${encodeURIComponent(item)}` : ''}${e.target.value ? `&group=${encodeURIComponent(e.target.value)}` : ''}`; return; }
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    const status = e.target.matches('[data-tick]') ? (e.target.checked ? 'done' : 'todo') : e.target.matches('[data-status]') ? e.target.value : null;
    if (!status) return;
    try { await api(`/api/tasks/${tr.dataset.id}`, { method: 'PUT', body: { status } }); await loadState(); renderTasks(root, params); } catch (err) { showError(err); }
  };
}

export function taskForm(t = null, preset = {}) {
  const v = t || { title: '', status: 'todo', owner: '', due: '', notes: '', node_ids: [], ...preset };
  const n = (S.data.tasks || []).length;
  const nodes = [...S.data.nodes].sort((a, b) => a.name.localeCompare(b.name));
  const others = (S.data.tasks || []).filter(x => !t || x.id !== t.id);
  const m = modal(`<h2>${t ? `Task #${t.number}` : 'New task'}</h2><form id="tf">
    <label class="f">What needs doing *<input class="in" name="title" required value="${esc(v.title)}" placeholder="e.g. Update Immich to the new version"></label>
    <label class="f">Group <span class="mut">(optional - e.g. Proxmox, Media, Network; pick one or type a new one)</span><input class="in" name="group" list="tgroups" autocomplete="off" value="${esc(v.group || '')}"><datalist id="tgroups">${[...new Set((S.data.tasks || []).map(x => x.group).filter(Boolean))].map(g => `<option value="${esc(g)}"></option>`).join('')}</datalist></label>
    <div class="row"><label class="f grow">Status<select class="in" name="status">${Object.entries(ST).map(([k, [l]]) => `<option value="${k}" ${k === v.status ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f grow">Who<input class="in" name="owner" list="towners" autocomplete="off" value="${esc(v.owner || '')}" placeholder="me, an AI agent…"><datalist id="towners">${[...new Set((S.data.tasks || []).map(x => x.owner).filter(Boolean))].map(o => `<option value="${esc(o)}"></option>`).join('')}</datalist></label>
      <label class="f grow">Due<input class="in" type="date" name="due" value="${esc(v.due || '')}"></label></div>
    <label class="f">${t ? 'Move to number' : 'Put it at number'} <span class="mut">(1 = top · empty = ${t ? 'keep its place' : 'the end'})</span><input class="in" type="number" min="1" max="${n + 1}" name="number" placeholder="${t ? t.number : n + 1}"></label>
    <label class="f">About these items <span class="mut">(hold Ctrl / ⌘ to pick several)</span><select class="in" name="node_ids" multiple size="6">${nodes.map(x => `<option value="${esc(x.id)}" ${(v.node_ids || []).includes(x.id) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label class="f">Source <span class="mut">(optional - a doc path, issue or PR link. Point at the document; don't copy it into Notes)</span><input class="in" name="source" value="${esc(v.source || '')}" placeholder="e.g. docs/truenas-PLAN.md or https://git.example.com/me/app/issues/12"></label>
    <label class="f">Must be done first <span class="mut">(this task waits for these · hold Ctrl / ⌘ to pick several)</span><select class="in" name="blocked_by" multiple size="5">${others.map(x => `<option value="${esc(x.id)}" ${(v.blocked_by || []).includes(x.id) ? 'selected' : ''}>#${x.number} ${esc(x.title)}${x.status === 'done' ? ' (done)' : ''}</option>`).join('')}</select></label>
    <label class="f">Notes<textarea class="in" name="notes" rows="7">${esc(v.notes || '')}</textarea></label>
    ${t ? `<div class="mut" style="font-size:12px">Added ${ago(t.created_at)} by ${actorLabel(t.created_by)} · changed ${ago(t.updated_at)} by ${actorLabel(t.updated_by)}</div>` : ''}
    <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">${icon('save', 15)} Save</button></div></form>`, { wide: true });
  m.el.querySelector('#tf').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = { title: f.title.value, group: f.group.value, status: f.status.value, owner: f.owner.value, due: f.due.value || null, notes: f.notes.value, source: f.source.value, blocked_by: [...f.blocked_by.selectedOptions].map(o => o.value), node_ids: [...f.node_ids.selectedOptions].map(o => o.value) };
    if (f.number.value) body[t ? 'move_to' : 'insert_at'] = Number(f.number.value);
    try { t ? await api(`/api/tasks/${t.id}`, { method: 'PUT', body }) : await api('/api/tasks', { method: 'POST', body }); m.close(); toast('Saved'); await loadState(); if (location.hash.startsWith('#/tasks')) dispatchEvent(new HashChangeEvent('hashchange')); }
    catch (err) { showError(err); }
  };
}

/** Download the list: Markdown to read anywhere, CSV that goes back in with Import CSV. */
function exportDialog() {
  modal(`<h2>Export tasks</h2>
    <p class="mut" style="margin-top:0">A copy of the whole list you can read without Atlas - number, status, group, who, due, what each task waits for, source, items and notes.</p>
    <div class="cards" style="grid-template-columns:1fr 1fr">
      <a class="card set-tile row" href="/api/tasks/export.md" download>${icon('note', 22)}<div><b>Markdown</b><div class="mut" style="font-size:12.5px">Easy to read; open in any text editor, Gitea or GitHub</div></div></a>
      <a class="card set-tile row" href="/api/tasks/export.csv" download>${icon('list', 22)}<div><b>CSV</b><div class="mut" style="font-size:12.5px">Opens in Excel or Google Sheets; goes back into Atlas with Import CSV</div></div></a>
    </div>
    <div class="acts" style="justify-content:flex-end"><button class="btn" data-close>Close</button></div>`, { wide: true });
}

/** Import tasks or items from a CSV file: preview first, then apply. */
export function importDialog(kind) {
  const what = kind === 'tasks' ? 'tasks' : 'items';
  const m = modal(`<h2>Import ${what} from a spreadsheet</h2>
    <p class="mut" style="margin-top:0">Save the sheet as CSV - Excel: <b>File → Save As → CSV</b>; Google Sheets: <b>File → Download → Comma-separated values</b>. Then pick the file. ${kind === 'tasks'
      ? 'Atlas looks for columns named like <b>#</b>, <b>Task</b> (or Title), <b>Status</b> (or Done), <b>Group</b>, <b>Owner</b>, <b>Due</b>, <b>Blocked by</b> (numbers from the # column), <b>Source</b>, <b>Notes</b>. A file from <b>Export → CSV</b> goes straight back in.'
      : 'Atlas looks for columns named like <b>Name</b>, <b>Type</b>, <b>ID</b> (VMID), <b>IP</b>, <b>Port</b>, <b>URL</b>, <b>Category</b>, <b>Inside</b> (parent), <b>Access</b>, <b>Description</b>.'} Rows already in Atlas (same ${kind === 'tasks' ? 'title' : 'name'}) are skipped.</p>
    <input type="file" accept=".csv,text/csv" id="impf" class="in">
    <div id="impr" style="margin-top:12px"></div>
    <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri" id="impgo" disabled>${icon('check', 15)} Import</button></div>`, { wide: true });
  let csv = '';
  m.el.querySelector('#impf').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    csv = await file.text();
    try {
      const r = await api(`/api/import/${kind}`, { method: 'POST', body: { csv } });
      if (r.error) { m.el.querySelector('#impr').innerHTML = `<div class="hint err">${esc(r.error)}</div>`; return; }
      const cols = Object.entries(r.columns).filter(([, v]) => v).map(([k, v]) => `${k} ← <b>${esc(v)}</b>`).join(' · ');
      m.el.querySelector('#impr').innerHTML = `<div class="hint">${icon('info')}<div><b>${r.add} to add</b>, ${r.skip} already there. Columns used: ${cols}${r.new_categories?.length ? `<br>New categories: ${esc(r.new_categories.join(', '))}` : ''}</div></div>
        <ol style="font-size:13px;line-height:1.6">${r.sample.map(x => `<li>${esc(kind === 'tasks' ? `${x.title}${x.status !== 'todo' ? ` - ${x.status}` : ''}` : `${x.name} (${x.type_id}${x.host ? `, ${x.host}${x.port ? `:${x.port}` : ''}` : ''})`)}</li>`).join('')}</ol>${r.add > r.sample.length ? `<div class="mut">…and ${r.add - r.sample.length} more</div>` : ''}`;
      m.el.querySelector('#impgo').disabled = !r.add;
    } catch (err) { showError(err); }
  };
  m.el.querySelector('#impgo').onclick = async () => {
    try { const r = await api(`/api/import/${kind}`, { method: 'POST', body: { csv, apply: true } }); m.close(); toast(`Imported ${r.add} ${what}`); await loadState(); dispatchEvent(new HashChangeEvent('hashchange')); }
    catch (err) { showError(err); }
  };
}

/** Rename or remove a task group or a person, on every task at once. */
function manageDialog(all, done) {
  const list = (field) => [...new Set(all.map(t => t[field] || '').filter(Boolean))].sort().map(v => ({ v, n: all.filter(t => t[field] === v).length }));
  const block = (field, label, none) => `<div class="sec-h">${label}</div>${list(field).length ? `<div class="card" style="padding:0"><table class="tbl">${list(field).map(({ v, n }) => `<tr><td><b>${esc(v)}</b> <span class="mut">· ${n} task${n > 1 ? 's' : ''}</span></td><td class="tacts"><button class="btn sm" data-ren="${field}" data-v="${esc(v)}">${icon('edit', 13)} Rename</button><button class="btn sm danger" data-rm="${field}" data-v="${esc(v)}">${icon('trash', 13)} Remove</button></td></tr>`).join('')}</table></div>` : `<p class="mut">${none}</p>`}`;
  const m = modal(`<h2>Groups & People</h2><p class="mut" style="margin-top:0">Renaming changes every task that has it. Removing only takes it off the tasks - the tasks stay.</p>
    <div id="mg">${block('group', 'Groups', 'No groups yet.')}${block('owner', 'People (Who)', 'Nobody named yet.')}</div>
    <div class="acts" style="justify-content:flex-end"><button class="btn pri" data-close>Done</button></div>`, { wide: true, onClose: done });
  m.el.onclick = async (e) => {
    const r = e.target.closest('[data-ren]'), x = e.target.closest('[data-rm]');
    if (!r && !x) return;
    const b = r || x, field = b.dataset.ren || b.dataset.rm, from = b.dataset.v;
    let to = '';
    if (r) {
      to = await new Promise((res) => {
        const q = modal(`<h2>Rename "${esc(from)}"</h2><form id="rnf"><label class="f">New name<input class="in" name="to" required value="${esc(from)}"></label><div class="acts" style="justify-content:flex-end"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">${icon('save', 15)} Rename</button></div></form>`, { onClose: () => res(null) });
        q.el.querySelector('#rnf').onsubmit = (ev) => { ev.preventDefault(); const val = ev.target.to.value.trim(); res(val); q.close(); };
      });
      if (!to || to === from) return;
    }
    else if (!await confirmBox(`Take "${from}" off its tasks? The tasks stay.`, { ok: 'Remove', danger: true })) return;
    try { await api('/api/tasks/rename', { method: 'POST', body: { field, from, to } }); await loadState(); all = S.data.tasks || []; m.el.querySelector('#mg').innerHTML = block('group', 'Groups', 'No groups yet.') + block('owner', 'People (Who)', 'Nobody named yet.'); toast(r ? 'Renamed' : 'Removed'); } catch (err) { showError(err); }
  };
}
