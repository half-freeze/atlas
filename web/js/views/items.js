// The details panel for one item, and the forms to add / edit items, links and categories.
import { S, node, kids, type, cat, related, can, loadState } from '../state.js';
import { api } from '../api.js';
import { icon, ICON_NAMES } from '../icons.js';
import { esc, openDrawer, closeDrawer, modal, toast, showError, confirmBox, statusDot, STATUS_LABEL, ago, when, actorLabel, copyBtn, uptimeBar, bytes, pct } from '../ui.js';

const ACCESS = { public: ['PUBLIC', 'pub'], vpn: ['VPN', ''], lan: ['LAN', ''], off: ['OFF', ''] };
export const accessPill = (a) => a && ACCESS[a] ? `<span class="pill ${ACCESS[a][1]}" title="${esc(S.data.lookups.access.find(x => x.id === a)?.label || a)}">${ACCESS[a][0]}</span>` : '';
export const guessPill = (n) => n.confirmed === false ? `<span class="pill guess" title="Found automatically. Confirm, edit or reject it.">AI GUESS</span>` : '';

function daysLeft(n) {
  const days = S.data.settings.guess_policy?.auto_confirm_days || 14;
  const left = Math.ceil(days - (Date.now() - Date.parse(n.added_on || n.created_at)) / 86400000);
  return Math.max(0, left);
}

// Labels for details that sources add by themselves.
const FIELD_LABELS = { mounts: 'Storage mounted inside', binds: 'Folders it uses', server: 'Share on', export: 'Folder on the NAS', read_with: 'Read with', edition: 'Edition', release: 'Release', cpus: 'CPUs',
  public_url: 'Public address', login_wall: 'Login page in front', tailscale_ip: 'Tailscale IP', tailscale_name: 'Tailscale name',
  tailscale_os: 'System', tailscale_last_seen: 'Tailscale', pihole_version: 'Pi-hole version', devices_seen: 'Devices seen',
  coolify_server: 'Coolify server', coolify_kind: 'Coolify', tunnel_status: 'Tunnel status', account: 'Cloudflare account',
  version: 'Version', model: 'Model', ram: 'Memory', cpu: 'CPU', kind: 'Kind', path: 'Path', size: 'Size', status: 'Status',
  build: 'Build', database: 'Database', repo: 'Git repository', image: 'Image', project: 'Compose project', schedule: 'Schedule', storage: 'Storage', guests: 'Guests',
};

export async function openItem(id, { onAsk } = {}) {
  const n = node(id);
  if (!n) return;
  const parent = n.parent_id ? node(n.parent_id) : null;
  const children = kids(id);
  const rel = [...related(id)].filter(r => !children.some(c => c.id === r)).map(node).filter(Boolean);
  const flows = S.data.flows.filter(f => (f.steps || []).some(s => s.node_id === id || children.some(c => c.id === s.node_id)));
  const t = type(n.type_id);
  const m = n.live?.metrics || {};
  const w = can('write');
  const d = openDrawer(`
    <div class="dh"><span class="it" style="border:none;background:none;padding:0"><span class="icw" style="width:46px;height:46px;border-radius:13px">${icon(t.icon, 24)}</span></span>
      <div style="min-width:0;flex:1"><h2>${esc(n.name)}</h2>
        <div class="row" style="margin-top:6px;gap:5px">${n.vmid ? `<span class="pill vid">${esc(n.vmid)}</span>` : ''}${accessPill(n.access)}<span class="pill">${esc(t.name.toUpperCase())}</span>${guessPill(n)}</div></div>
      <button class="iconbtn" data-close-drawer aria-label="Close">${icon('x')}</button></div>
    <div class="db">
      <div class="row" style="gap:8px">${statusDot(n.live?.status, true)}<b>${esc(STATUS_LABEL[n.live?.status] || 'Unknown')}</b><span class="mut">${esc(n.live?.reason || '')}</span></div>
      ${n.missing_since ? `<div class="hint err">${icon('warn')} No longer found by its source since ${when(n.missing_since)}. It stays until you remove it.</div>` : ''}
      ${n.confirmed === false ? `<div class="hint">${icon('star')}<div><b>AI guess - is this okay?</b><br>Found ${ago(n.added_on)}. Confirmed automatically in ${daysLeft(n)} days if you do nothing.${w ? `<div class="row" style="margin-top:8px"><button class="btn pri sm" data-act="confirm">${icon('check', 15)} Confirm</button><button class="btn sm" data-act="edit">Edit</button><button class="btn sm danger" data-act="reject">Reject</button></div>` : ''}</div></div>` : ''}
      <div class="sec-h">Uptime</div><div id="uptime-box" class="mut">Loading…</div>
      <div class="sec-h">Addresses</div>
      <div class="kv">${(n.endpoints || []).map(e => { const a = e.url || [e.host, e.port].filter(Boolean).join(':'); return `<div class="kvc wide"><div class="k">${esc(e.kind === 'vpn' ? 'VPN / Tailscale' : e.kind === 'public' ? 'Public' : 'Home network')}${e.probe === false ? ' · not checked' : ''}</div><div class="v row" style="gap:6px">${e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(a)}</a>` : esc(a || '-')}${a ? copyBtn(a) : ''}</div></div>`; }).join('') || '<div class="mut">No address yet. Add one with Edit so Atlas can check it is up.</div>'}</div>
      ${n.live?.probe_ms != null ? `<div class="mut" style="margin-top:6px;font-size:12.5px">Last check answered in ${n.live.probe_ms} ms · ${ago(n.live.checked_at)}</div>` : ''}
      ${m.cpu != null || m.mem_max || m.disk_max ? `<div class="sec-h">Load</div>
        ${m.cpu != null ? `<div class="mut">CPU ${Math.round(m.cpu * 100)}%</div><div class="bar"><b style="width:${Math.min(100, m.cpu * 100)}%"></b></div>` : ''}
        ${m.mem_max ? `<div class="mut">Memory ${bytes(m.mem)} of ${bytes(m.mem_max)}</div><div class="bar"><b style="width:${pct(m.mem, m.mem_max)}%"></b></div>` : ''}
        ${m.disk_max ? `<div class="mut">Disk ${bytes(m.disk)} of ${bytes(m.disk_max)}</div><div class="bar"><b class="${pct(m.disk, m.disk_max) > 85 ? 'warn' : ''}" style="width:${pct(m.disk, m.disk_max)}%"></b></div>` : ''}` : ''}
      ${(n.live?.checks || []).length ? `<div class="sec-h">Checks</div><div class="checks">${n.live.checks.map(c => `<div class="chk ${c.ok ? 'ok' : c.severity === 'critical' ? 'bad' : 'warn'}">${icon(c.ok ? 'check' : 'warn', 15)}<span class="grow"><b>${esc(c.label)}</b> <span class="mut">${esc(c.detail || '')}</span>${!c.ok && c.help ? `<div class="mut" style="font-size:12px;margin-top:2px">${esc(c.help)}</div>` : ''}</span></div>`).join('')}</div>` : ''}
      ${n.live?.agent ? agentSection(n.live.agent) : ''}
      ${(() => { const ts = (S.data.tasks || []).filter(t => (t.node_ids || []).includes(id)); const open = ts.filter(t => t.status !== 'done');
        return ts.length || w ? `<div class="sec-h">Tasks (${open.length} open)</div><div>${open.map(t => `<div class="wrow" style="color:var(--ink)"><span>#${t.number} ${esc(t.title)}</span><span class="r mut">${esc(t.status)}</span></div>`).join('') || '<span class="mut">Nothing to do</span>'}</div><div class="row" style="margin-top:6px">${w ? `<button class="btn sm" data-act="task">${icon('plus', 13)} Add task</button>` : ''}${ts.length ? `<a class="btn sm ghost" href="#/tasks?item=${esc(id)}">All tasks for this</a>` : ''}</div>` : ''; })()}
      ${parent ? `<div class="sec-h">Runs inside</div><div class="chips">${chip(parent)}</div>` : ''}
      ${children.length ? `<div class="sec-h">Contains (${children.length})</div><div class="chips">${children.map(chip).join('')}</div>` : ''}
      <div class="sec-h">Connected to (${rel.length})</div><div class="chips">${rel.map(chip).join('') || '<span class="mut">Nothing yet</span>'}${w ? `<button class="chip" data-act="link">${icon('plus', 14)} Add link</button>` : ''}</div>
      ${n.description ? `<div class="sec-h">Description</div><div>${esc(n.description).replace(/\n/g, '<br>')}</div>` : ''}
      ${Object.keys(n.fields || {}).length ? `<div class="sec-h">Details</div><div class="kv">${Object.entries(n.fields).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `<div class="kvc"><div class="k">${esc((t.fields || []).find(f => f.key === k)?.label || FIELD_LABELS[k] || k.replace(/_/g, ' '))}</div><div class="v">${esc(v)}</div></div>`).join('')}</div>` : ''}
      ${n.ports ? `<div class="mut" style="margin-top:6px">Ports: <span class="mono">${esc(n.ports)}</span></div>` : ''}
      ${flows.length ? `<div class="sec-h">Part of these workflows</div><div class="chips">${flows.map(f => `<a class="chip" href="#/map/topology?play=${esc(f.id)}">${icon('play', 13)} ${esc(f.name)}</a>`).join('')}</div>` : ''}
      <div class="sec-h">History</div>
      <div class="mut" style="font-size:12.5px;line-height:1.7">Added ${when(n.created_at)} by ${actorLabel(n.created_by)}<br>Last changed ${when(n.updated_at)} by ${actorLabel(n.updated_by)}${n.confirmed_by ? `<br>Confirmed by ${actorLabel(n.confirmed_by)}` : ''}${(n.locked_fields || []).length ? `<br>${icon('lock', 13)} Kept as you set them: ${esc(n.locked_fields.join(', '))}` : ''}${n.source_id ? `<br>Found by source: ${esc(S.data.sources?.find(s => s.id === n.source_id)?.name || n.source_id)}` : ''}</div>
      <div class="row" style="margin-top:18px">${w ? `<button class="btn pri" data-act="edit">${icon('edit', 15)} Edit</button>` : ''}<button class="btn" data-act="ask">${icon('chat', 15)} Ask Atlas about this</button>${w ? `<button class="btn danger" data-act="delete">${icon('trash', 15)} Remove</button>` : ''}</div>
    </div>`);
  d.onclick = async (e) => {
    const c = e.target.closest('[data-close-drawer]'); if (c) return closeDrawer();
    const go = e.target.closest('[data-go]'); if (go) return openItem(go.dataset.go, { onAsk });
    const a = e.target.closest('[data-act]'); if (!a) return;
    try {
      if (a.dataset.act === 'confirm') { await api(`/api/nodes/${id}/confirm`, { method: 'POST' }); toast('Confirmed'); await loadState(); openItem(id, { onAsk }); }
      if (a.dataset.act === 'reject') { if (await confirmBox(`Remove ${n.name} and don't add it again?`, { ok: 'Reject', danger: true })) { await api(`/api/nodes/${id}/reject`, { method: 'POST' }); closeDrawer(); toast('Rejected'); loadState(); } }
      if (a.dataset.act === 'edit') nodeForm(n);
      if (a.dataset.act === 'link') linkForm(id);
      if (a.dataset.act === 'task') { const { taskForm } = await import('./tasks.js'); taskForm(null, { node_ids: [id] }); }
      if (a.dataset.act === 'ask') { closeDrawer(); onAsk?.(id); document.dispatchEvent(new CustomEvent('ask-about', { detail: id })); }
      if (a.dataset.act === 'delete') { if (await confirmBox(`Remove ${n.name} from the map? ${n.source_id ? 'Its source may add it again on the next scan - use Reject to stop that.' : ''}`, { ok: 'Remove', danger: true })) { await api(`/api/nodes/${id}`, { method: 'DELETE' }); closeDrawer(); toast('Removed'); loadState(); } }
    } catch (err) { showError(err); }
  };
  try {
    const h = await api(`/api/nodes/${id}/history`);
    const box = d.querySelector('#uptime-box');
    if (box) box.innerHTML = `<div class="mut" style="font-size:12px">Last 24 hours</div>${uptimeBar(h.h24)}<div class="mut" style="font-size:12px;margin-top:6px">Last 30 days</div>${uptimeBar(h.d30)}`;
  } catch { /* ignore */ }
}

function agentSection(a) {
  const open = (a.ports || []).filter(p => /^(0\.0\.0\.0|::|\*|\[::\]|)$/.test(p.address));
  return `<div class="sec-h">From the agent <span class="mut" style="text-transform:none;letter-spacing:0">· ${ago(a.received)}</span></div>
    <div class="kv">
      <div class="kvc wide"><div class="k">System</div><div class="v">${esc(a.os || '')}</div></div>
      ${(a.disks || []).map(d => `<div class="kvc"><div class="k">Disk ${esc(d.mount)}</div><div class="v">${bytes(d.used)} of ${bytes(d.total)} (${pct(d.used, d.total)}%)</div></div>`).join('')}
      <div class="kvc"><div class="k">Updates</div><div class="v">${a.updates?.count ? `${a.updates.count} waiting${a.updates.security ? ` (${a.updates.security} security)` : ''}` : 'up to date'}${a.updates?.reboot_required ? ' · restart needed' : ''}</div></div>
      <div class="kvc"><div class="k">Logged in</div><div class="v">${(a.users || []).length ? a.users.map(u => esc(`${u.name}${u.from ? ` from ${u.from}` : ''}`)).join(', ') : 'nobody'}</div></div>
      <div class="kvc wide"><div class="k">Open to the network (${open.length})</div><div class="v mono" style="font-size:12px">${open.length ? open.map(p => esc(`${p.port}${p.process ? ` ${p.process}` : ''}`)).join(' · ') : 'none'}</div></div>
      ${(a.disk_ids || []).length ? `<div class="kvc wide"><div class="k">Disks - connected since</div><div class="v" style="font-size:12.5px">${a.disk_ids.map(d => `<div class="sched${d.reconnected ? ' bad' : ''}"><b>${esc(d.dev)}</b> <span class="mut">${esc(d.id)}</span><div class="mut">${d.since ? new Date(d.since * 1000).toLocaleString() : '-'}${d.reconnected ? ' · <span class="err-t">connected again after the machine started - it dropped and came back</span>' : ''}</div></div>`).join('')}</div></div>` : ''}
      ${(a.kernel_errors || []).length ? `<div class="kvc wide"><div class="k">Kernel messages about disks, USB, memory (last 24 h, newest last)</div><div class="v"><pre class="mono uplog" style="margin:0;max-height:200px">${esc(a.kernel_errors.slice(-15).map(e => `${e.time ? String(e.time).replace('T', ' ').slice(0, 19) + '  ' : ''}${e.msg}`).join('\n'))}</pre></div></div>` : ''}
      ${(a.schedules || []).length ? `<div class="kvc wide"><div class="k">Scheduled jobs (${a.schedules.length})</div><div class="v" style="font-size:12.5px">${a.schedules.map(j => { const bad = j.result && !/^(success|0)$/i.test(j.result); const nx = j.next && j.next !== 'n/a' ? j.next : ''; return `<div class="sched${bad ? ' bad' : ''}"><b>${esc(j.name)}</b> <span class="mut">${esc(j.kind === 'timer' ? 'timer' : j.kind === 'task' ? 'task' : 'cron')} · ${esc(j.schedule || '')}${nx ? ` · next ${esc(nx)}` : ''}${bad ? ` · <span class="err-t">last run failed (${esc(j.result)})</span>` : ''}</span>${j.command ? `<div class="mono mut" style="font-size:11.5px;word-break:break-all">${esc(j.command)}</div>` : ''}</div>`; }).join('')}</div></div>` : ''}
      ${(a.containers || []).length ? `<div class="kvc wide"><div class="k">Containers (${a.containers.length})</div><div class="v" style="font-size:12.5px">${a.containers.map(c => `<span class="${c.state === 'running' ? '' : 'mut'}">${esc(c.name)}</span>`).join(' · ')}</div></div>` : ''}
    </div>`;
}

function chip(n) { return `<button class="chip" data-go="${esc(n.id)}">${statusDot(n.live?.status)}${esc(n.name)}</button>`; }

// ---------- forms ----------
function options(list, value, empty) {
  return `${empty !== undefined ? `<option value="">${esc(empty)}</option>` : ''}${list.map(o => `<option value="${esc(o.id)}" ${o.id === value ? 'selected' : ''}>${esc(o.name || o.label || o.id)}</option>`).join('')}`;
}

export function nodeForm(n = null, defaults = {}) {
  const v = n || { type_id: 'lxc', category_id: 'unsorted', access: 'lan', expected_state: 'running', endpoints: [], fields: {}, ...defaults };
  const types = S.data.types;
  const parents = S.data.nodes.filter(x => x.id !== v.id && ['host', 'vm', 'lxc', 'app', 'game-server'].includes(x.type_id)).sort((a, b) => a.name.localeCompare(b.name));
  const eps = (v.endpoints || []).length ? v.endpoints : [{ kind: 'local', host: '', port: '', url: '', probe: true }];
  const m = modal(`
    <h2>${n ? `Edit ${esc(n.name)}` : 'Add an item'}</h2>
    <p class="mut" style="margin:4px 0 0">Anything in your homelab: a VM, container, app, disk, device or service.${n?.source_id ? ' Fields you change here are kept as you set them, even when the automatic scan sees something else.' : ''}</p>
    <form id="nf">
      <label class="f">Name *<input class="in" name="name" required value="${esc(v.name || '')}" placeholder="e.g. Minecraft server"></label>
      <div class="row"><label class="f grow">Type<select class="in" name="type_id">${options(types, v.type_id)}</select></label>
        <label class="f grow">Category<select class="in" name="category_id">${options(S.data.categories, v.category_id)}<option value="__new">+ New category…</option></select></label></div>
      <label class="f hide" id="newcat">New category name<input class="in" name="new_category" placeholder="e.g. Gaming"></label>
      <div class="row"><label class="f grow">Runs inside<span class="h">The VM, LXC or host this lives in.</span><select class="in" name="parent_id">${options(parents, v.parent_id, '- nothing (top level) -')}</select></label>
        <label class="f grow">ID (optional)<span class="h">e.g. CT 150 or VM 100</span><input class="in" name="vmid" value="${esc(v.vmid || '')}"></label></div>
      <div class="row"><label class="f grow">Who can reach it<select class="in" name="access">${options(S.data.lookups.access, v.access)}</select></label>
        <label class="f grow">Normally<select class="in" name="expected_state"><option value="running" ${v.expected_state !== 'stopped' ? 'selected' : ''}>Running</option><option value="stopped" ${v.expected_state === 'stopped' ? 'selected' : ''}>Stopped (don't alert)</option></select></label></div>
      <div class="sec-h">Addresses <span class="mut" style="text-transform:none;letter-spacing:0;font-weight:400">- Atlas checks the first one every minute</span></div>
      <div id="eps">${eps.map(epRow).join('')}</div>
      <button type="button" class="btn sm" id="addep" style="margin-top:8px">${icon('plus', 14)} Another address</button>
      <div id="cf"></div>
      <label class="f">Description<textarea class="in" name="description" placeholder="What is it for? Anything someone taking over should know.">${esc(v.description || '')}</textarea></label>
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri" type="submit">${icon('save', 15)} Save</button></div>
    </form>`, { wide: true });
  const f = m.el.querySelector('#nf');
  const renderCustom = () => {
    const t = S.data.typeById[f.type_id.value];
    m.el.querySelector('#cf').innerHTML = (t?.fields || []).length ? `<div class="sec-h">${esc(t.name)} details</div><div class="row">${t.fields.map(x => `<label class="f grow">${esc(x.label)}<input class="in" name="cf_${esc(x.key)}" type="${x.data_type === 'number' ? 'number' : 'text'}" value="${esc(v.fields?.[x.key] ?? '')}"></label>`).join('')}</div>` : '';
  };
  renderCustom();
  f.type_id.onchange = renderCustom;
  f.category_id.onchange = () => m.el.querySelector('#newcat').classList.toggle('hide', f.category_id.value !== '__new');
  m.el.querySelector('#addep').onclick = () => m.el.querySelector('#eps').insertAdjacentHTML('beforeend', epRow({ kind: 'local', probe: true }));
  m.el.querySelector('#eps').onclick = (e) => { if (e.target.closest('[data-rm]')) e.target.closest('.ep').remove(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      let category_id = f.category_id.value;
      if (category_id === '__new') {
        if (!f.new_category.value.trim()) throw new Error('Type a name for the new category');
        category_id = (await api('/api/categories', { method: 'POST', body: { name: f.new_category.value.trim(), icon: 'box', colour: '#0F5560', sort_order: 70 } })).id;
      }
      const t = S.data.typeById[f.type_id.value];
      const fields = { ...(v.fields || {}) };
      for (const x of t?.fields || []) { const el = f[`cf_${x.key}`]; if (el) fields[x.key] = x.data_type === 'number' && el.value !== '' ? Number(el.value) : el.value; }
      const body = { name: f.name.value.trim(), type_id: f.type_id.value, category_id, parent_id: f.parent_id.value || null, vmid: f.vmid.value || null, access: f.access.value, expected_state: f.expected_state.value, description: f.description.value, fields,
        endpoints: [...m.el.querySelectorAll('.ep')].map(r => ({ id: r.dataset.id || undefined, kind: r.querySelector('[name=kind]').value, host: r.querySelector('[name=host]').value.trim() || null, port: r.querySelector('[name=port]').value || null, url: r.querySelector('[name=url]').value.trim() || null, probe: r.querySelector('[name=probe]').checked })).filter(x => x.host || x.url) };
      const out = n ? await api(`/api/nodes/${n.id}`, { method: 'PUT', body }) : await api('/api/nodes', { method: 'POST', body });
      m.close(); toast(n ? 'Saved' : 'Added - it shows on the map'); await loadState(); openItem(out.id);
    } catch (err) { showError(err); }
  };
}

function epRow(e) {
  return `<div class="ep row" data-id="${esc(e.id || '')}" style="align-items:flex-end;border:1px solid var(--line);border-radius:12px;padding:6px 10px 10px;margin-top:8px">
    <label class="f" style="width:150px">Reached from<select class="in" name="kind">${S.data.lookups.endpoint_kinds.map(k => `<option value="${k.id}" ${k.id === e.kind ? 'selected' : ''}>${esc(k.label)}</option>`).join('')}</select></label>
    <label class="f grow">IP or name<input class="in" name="host" value="${esc(e.host || '')}" placeholder="192.0.2.15"></label>
    <label class="f" style="width:100px">Port<input class="in" name="port" type="number" value="${esc(e.port || '')}" placeholder="8080"></label>
    <label class="f grow">Web address (optional)<input class="in" name="url" value="${esc(e.url || '')}" placeholder="https://…"></label>
    <label class="tog" style="margin-bottom:9px"><input type="checkbox" name="probe" ${e.probe !== false ? 'checked' : ''}> Check</label>
    <button type="button" class="iconbtn" data-rm aria-label="Remove address">${icon('trash', 16)}</button></div>`;
}

export function linkForm(fromId) {
  const list = [...S.data.nodes].sort((a, b) => a.name.localeCompare(b.name));
  const m = modal(`<h2>Add a link</h2><p class="mut">Show that two things are connected, e.g. "Jellyfin reads from the media pool".</p>
    <form id="lf"><label class="f">From<select class="in" name="from_id">${options(list, fromId)}</select></label>
    <label class="f">To<select class="in" name="to_id">${options(list.filter(x => x.id !== fromId), '')}</select></label>
    <label class="f">Kind of link<select class="in" name="kind">${options(S.data.lookups.link_kinds, 'local')}</select></label>
    <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri" type="submit">Add link</button></div></form>`);
  m.el.querySelector('#lf').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try { await api('/api/links', { method: 'POST', body: { from_id: f.from_id.value, to_id: f.to_id.value, kind: f.kind.value } }); m.close(); toast('Linked'); await loadState(); openItem(fromId); } catch (err) { showError(err); }
  };
}

export function categoryForm(c = null) {
  const v = c || { name: '', icon: 'box', sort_order: 70 };
  const m = modal(`<h2>${c ? 'Edit category' : 'New category'}</h2><p class="mut">Categories are the groups on the map, e.g. Media, Gaming or Building.</p>
    <form id="cf"><label class="f">Name *<input class="in" name="name" value="${esc(v.name)}" required></label>
    <label class="f">Order (smaller comes first)<input class="in" name="sort_order" type="number" value="${esc(v.sort_order ?? 70)}"></label>
    <div class="f">Icon</div><div class="chips" id="icons" style="margin-top:6px">${['box', 'film', 'disk', 'spark', 'home', 'rocket', 'router', 'game', 'shield', 'cloud', 'server', 'chip', 'app', 'globe', 'note', 'wifi', 'gauge', 'inbox'].map(i => `<button type="button" class="chip ${i === v.icon ? 'on' : ''}" data-icon="${i}">${icon(i, 16)}</button>`).join('')}</div>
    <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri" type="submit">Save</button></div></form>`);
  let ic = v.icon;
  m.el.querySelector('#icons').onclick = (e) => { const b = e.target.closest('[data-icon]'); if (!b) return; ic = b.dataset.icon; m.el.querySelectorAll('[data-icon]').forEach(x => x.classList.toggle('on', x === b)); };
  m.el.querySelector('#cf').onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: e.target.name.value.trim(), sort_order: Number(e.target.sort_order.value || 70), icon: ic, colour: '#0F5560' };
    try { c ? await api(`/api/categories/${c.id}`, { method: 'PUT', body }) : await api('/api/categories', { method: 'POST', body }); m.close(); toast('Saved'); loadState(); } catch (err) { showError(err); }
  };
}

export { ICON_NAMES, cat };
