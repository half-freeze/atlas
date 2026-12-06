// Alerts, Changes (audit log) and AI Guesses pages, plus the phone "More" page and Help.
import { S, node, cat, can, loadState } from '../state.js';
import { api } from '../api.js';
import { icon } from '../icons.js';
import { esc, toast, showError, confirmBox, ago, when, actorLabel, statusDot, modal, pager } from '../ui.js';
import { openItem, nodeForm } from './items.js';

const SEVDOT = { critical: 'down', warning: 'degraded', info: 'up' };

let alertPage = 1, histPage = 1;
const ALERTS_PER = 10;
export async function renderAlerts(root) {
  if (!root.innerHTML) root.innerHTML = '<div class="mut">Loading…</div>';
  const r = await api(`/api/alerts?page=${histPage}&per=25`);
  // the menu number follows what this page shows, even if a live update was missed
  if (S.data) { S.data.alerts = r.active; dispatchEvent(new Event('atlas:badges')); }
  const pages = Math.max(1, Math.ceil(r.active.length / ALERTS_PER));
  alertPage = Math.min(alertPage, pages);
  const shown = r.active.slice((alertPage - 1) * ALERTS_PER, alertPage * ALERTS_PER);
  const unseen = r.active.filter(a => !a.acked_by).length;
  root.innerHTML = `<div class="section-h" style="margin-top:0"><h2>Now</h2><span class="mut">${r.active.length ? `${r.active.length} open${unseen !== r.active.length ? ` · ${unseen} not seen yet` : ''}` : 'All clear'}</span><span class="grow"></span>${unseen > 1 && can('write') ? `<button class="btn sm" data-ackall>${icon('check', 13)} Mark all as seen</button>` : ''}</div>
  ${r.active.length ? `<div class="card" style="padding:0"><table class="tbl alerts">${shown.map(a => `<tr><td style="width:22px">${statusDot(SEVDOT[a.severity])}</td>
    <td><b>${esc(a.title)}</b>${a.message ? `<div class="mut" style="white-space:pre-wrap;font-size:12.5px">${esc(a.message)}</div>` : ''}</td>
    <td class="mut" style="white-space:nowrap;width:1%">${ago(a.since)}</td>
    <td style="white-space:nowrap;width:1%;text-align:right">${a.node_id && node(a.node_id) ? `<button class="btn sm" data-node="${esc(a.node_id)}">Open ${esc(node(a.node_id).name)}</button> ` : ''}${a.source_id ? `<a class="btn sm" href="#/settings/logs?component=collector">${icon('list', 13)} Log</a> ` : ''}${a.acked_by ? `<span class="mut" style="font-size:12px">seen</span>` : can('write') ? `<button class="btn sm" data-ack="${esc(a.key)}">${icon('check', 13)} Seen</button>` : ''}</td></tr>`).join('')}</table></div>
    ${pager({ page: alertPage, pages, total: r.active.length }, 'open alerts').replaceAll('data-page', 'data-apage')}`
    : `<div class="empty"><b>${icon('check')} Nothing needs you right now</b>Atlas checks everything every minute and tells you through your notification channels.</div>`}
  <div class="section-h"><h2>History</h2></div>
  <div class="card" style="padding:0;overflow:auto"><table class="tbl"><thead><tr><th>When</th><th></th><th>What</th></tr></thead><tbody>${r.history.map(a => `<tr><td class="mut" style="white-space:nowrap">${when(a.since)}</td><td>${statusDot(SEVDOT[a.severity])}</td><td><b>${esc(a.title)}</b>${a.message ? `<div class="mut">${esc(a.message.split('\n')[0])}</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="3" class="mut">Nothing yet</td></tr>'}</tbody></table></div>
  ${pager(r.history_page, 'alerts in the history').replaceAll('data-page', 'data-hpage')}`;
  root.onclick = async (e) => {
    const n = e.target.closest('[data-node]'); if (n) return openItem(n.dataset.node);
    const ap = e.target.closest('[data-apage]'); if (ap) { alertPage = Number(ap.dataset.apage); return renderAlerts(root); }
    const hp = e.target.closest('[data-hpage]'); if (hp) { histPage = Number(hp.dataset.hpage); await renderAlerts(root); return root.querySelector('.section-h:last-of-type')?.scrollIntoView({ block: 'start' }); }
    const ack = e.target.closest('[data-ack]');
    if (ack) { try { await api(`/api/alerts/${encodeURIComponent(ack.dataset.ack)}/ack`, { method: 'POST' }); toast('Marked as seen'); renderAlerts(root); } catch (err) { showError(err); } }
    if (e.target.closest('[data-ackall]')) { try { for (const a of r.active.filter(x => !x.acked_by)) await api(`/api/alerts/${encodeURIComponent(a.key)}/ack`, { method: 'POST' }); toast('All marked as seen'); renderAlerts(root); } catch (err) { showError(err); } }
  };
}

export async function renderChanges(root, params = {}) {
  root.innerHTML = `<div class="mapbar"><p class="mut" style="margin:0">Every change to the map and settings: who made it (a person, a scan, the AI or an agent), what changed, and when.</p></div>
    <div class="mapbar"><div class="seg" id="ak">${[['', 'Everyone'], ['user', 'People'], ['system', 'System'], ['ai', 'AI'], ['agent', 'Agents'], ['token', 'API tokens']].map(([k, l]) => `<button data-a="${k}" class="${(params.actor || '') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <label class="search">${icon('search', 15)}<input id="aq" placeholder="Search changes" value="${esc(params.q || '')}"></label></div><div id="al" class="mut">Loading…</div>`;
  let page = 1;
  const load = async () => {
    const actor = root.querySelector('#ak .on')?.dataset.a || '';
    const q = root.querySelector('#aq').value;
    const r = await api(`/api/audit?actor=${encodeURIComponent(actor)}&q=${encodeURIComponent(q)}&page=${page}&per=25`);
    page = r.page || 1;
    root.querySelector('#al').innerHTML = `<div class="card" style="padding:0;overflow:auto"><table class="tbl"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Changes</th></tr></thead><tbody>${r.entries.map(e => `<tr><td class="mut" style="white-space:nowrap">${when(e.at)}</td><td>${actorLabel(e.actor)}</td><td><b>${esc(e.action)}</b> ${esc(e.collection)} <b>${esc(e.name || e.id)}</b>${e.reason ? `<div class="mut">${esc(e.reason)}</div>` : ''}</td><td>${(e.changes || []).slice(0, 6).map(c => `<div class="mono" style="font-size:11.5px"><b>${esc(c.field)}</b>: <span class="mut">${esc(short(c.old))}</span> → ${esc(short(c.new))}</div>`).join('')}${(e.changes || []).length > 6 ? `<div class="mut">+${e.changes.length - 6} more</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="mut">No changes match.</td></tr>'}</tbody></table></div>
      ${pager(r, 'changes')}
      ${r.commits?.length ? `<div class="section-h"><h2>Git commits</h2></div><div class="card" style="padding:0"><table class="tbl"><tbody>${r.commits.map(c => `<tr><td class="mono mut">${esc(c.hash.slice(0, 8))}</td><td>${esc(c.subject)}</td><td>${c.actors.map(actorLabel).join(' ')}</td><td class="mut">${when(c.at)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
  };
  root.querySelector('#ak').onclick = (e) => { const b = e.target.closest('[data-a]'); if (!b) return; root.querySelectorAll('#ak button').forEach(x => x.classList.toggle('on', x === b)); page = 1; load(); };
  let t; root.querySelector('#aq').oninput = () => { clearTimeout(t); t = setTimeout(() => { page = 1; load(); }, 300); };
  root.querySelector('#al').onclick = (e) => { const b = e.target.closest('[data-page]'); if (!b || b.disabled) return; page = Number(b.dataset.page); load().then(() => root.scrollIntoView?.({ block: 'start' })).catch(showError); };
  load().catch(showError);
}
const short = (v) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s == null ? '-' : s.length > 60 ? s.slice(0, 57) + '…' : s; };

export function renderGuesses(root) {
  const days = S.data.settings.guess_policy?.auto_confirm_days || 14;
  const nodes = S.data.nodes.filter(n => n.confirmed === false);
  const cats = S.data.categories.filter(c => c.confirmed === false);
  const flows = S.data.flows.filter(f => f.confirmed === false);
  const left = (x) => Math.max(0, Math.ceil(days - (Date.now() - Date.parse(x.added_on || x.created_at)) / 86400000));
  root.innerHTML = `<div class="mapbar"><p class="mut" style="margin:0">New things Atlas found by itself (and categories the AI suggested). Confirm them, fix them, or reject them. Anything you leave is confirmed automatically after ${days} days.</p><span class="grow"></span>${(nodes.length || cats.length || flows.length) && can('write') ? `<button class="btn" id="call">${icon('check', 15)} Confirm all</button>` : ''}</div>
  ${!nodes.length && !cats.length && !flows.length ? `<div class="empty"><b>${icon('check')} Nothing to confirm</b>When a scan finds something new, it shows here.</div>` : ''}
  ${cats.length ? `<div class="section-h"><h2>Suggested categories</h2></div><div class="cards">${cats.map(c => `<div class="card"><div class="row"><span class="pill guess">AI GUESS</span><h3 class="grow">${esc(c.name)}</h3><span class="mut">${left(c)} d left</span></div><div class="mut">Suggested by ${actorLabel(c.created_by)}</div><div class="row" style="margin-top:10px"><button class="btn pri sm" data-cc="${esc(c.id)}">${icon('check', 13)} Keep</button><button class="btn sm danger" data-cx="${esc(c.id)}">Remove</button></div></div>`).join('')}</div>` : ''}
  ${flows.length ? `<div class="section-h"><h2>Workflows Atlas found (${flows.length})</h2></div><div class="cards">${flows.map(f => `<div class="card"><div class="row"><span class="pill guess">AI GUESS</span><h3 class="grow">${esc(f.name)}</h3><span class="mut">${left(f)} d left</span></div>
    <div class="mut" style="font-size:12.5px">${esc(f.trigger || '')}${f.discovered ? ` · ${esc(f.discovered)}` : ''}</div>
    <ol style="margin:8px 0;padding-left:20px;line-height:1.6;font-size:13px">${(f.steps || []).map(s => `<li>${esc(s.title)} <span class="mut">· ${esc(node(s.node_id)?.name || s.node_id)}</span></li>`).join('')}</ol>
    ${can('write') ? `<div class="row"><button class="btn pri sm" data-fc="${esc(f.id)}">${icon('check', 13)} Keep</button><a class="btn sm" href="#/map/topology?play=${esc(f.id)}">${icon('play', 13)} Play</a><button class="btn sm danger" data-fr="${esc(f.id)}">Remove</button></div>` : ''}</div>`).join('')}</div>` : ''}
  ${nodes.length ? `<div class="section-h"><h2>New items (${nodes.length})</h2></div><div class="cards">${nodes.map(n => `<div class="card"><div class="row">${statusDot(n.live?.status)}<h3 class="grow">${esc(n.name)}</h3><span class="mut">${left(n)} d left</span></div>
    <div class="mut">${esc([n.vmid, n.type_id, cat(n.category_id)?.name, n.parent_id && `in ${node(n.parent_id)?.name}`].filter(Boolean).join(' · '))}</div>
    ${n.description ? `<div class="guess-desc" style="margin-top:6px" title="${esc(n.description)}">${esc(n.description)}</div>` : ''}
    <div class="mut" style="font-size:12px;margin-top:6px">Found ${ago(n.added_on)} by ${actorLabel(n.created_by)}${n.updated_by?.startsWith('ai:') ? ` · described by ${actorLabel(n.updated_by)}` : ''}</div>
    ${can('write') ? `<div class="row" style="margin-top:10px"><button class="btn pri sm" data-c="${esc(n.id)}">${icon('check', 13)} Confirm</button><button class="btn sm" data-e="${esc(n.id)}">${icon('edit', 13)} Edit</button><button class="btn sm danger" data-r="${esc(n.id)}">Reject</button><button class="btn sm ghost" data-o="${esc(n.id)}">Details</button></div>` : ''}</div>`).join('')}</div>` : ''}`;
  root.onclick = async (e) => {
    const t = e.target.closest('[data-c],[data-e],[data-r],[data-o],[data-cc],[data-cx],[data-fc],[data-fr],#call'); if (!t) return;
    try {
      if (t.id === 'call') { if (!await confirmBox(`Confirm all ${nodes.length + cats.length + flows.length} AI guesses as they are?`, { ok: 'Confirm all' })) return; await api('/api/nodes/confirm-all', { method: 'POST' }); toast('All confirmed'); }
      if (t.dataset.c) { await api(`/api/nodes/${t.dataset.c}/confirm`, { method: 'POST' }); toast('Confirmed'); }
      if (t.dataset.e) return nodeForm(node(t.dataset.e));
      if (t.dataset.o) return openItem(t.dataset.o);
      if (t.dataset.r) { if (!await confirmBox('Remove it and don\'t add it again on the next scan?', { ok: 'Reject', danger: true })) return; await api(`/api/nodes/${t.dataset.r}/reject`, { method: 'POST' }); toast('Rejected'); }
      if (t.dataset.cc) { await api(`/api/categories/${t.dataset.cc}`, { method: 'PUT', body: { confirmed: true, confirmed_at: new Date().toISOString(), confirmed_by: `user:${S.data.user.name}` } }); toast('Kept'); }
      if (t.dataset.fc) { await api(`/api/flows/${t.dataset.fc}/confirm`, { method: 'POST' }); toast('Kept'); }
      if (t.dataset.fr) { if (!await confirmBox('Remove this workflow and don\'t suggest it again?', { ok: 'Remove', danger: true })) return; await api(`/api/flows/${t.dataset.fr}/reject`, { method: 'POST' }); toast('Removed'); }
      if (t.dataset.cx) { await api(`/api/categories/${t.dataset.cx}`, { method: 'DELETE' }); toast('Removed'); }
      await loadState(); renderGuesses(root);
    } catch (err) { showError(err); }
  };
}

export function renderMore(root) {
  const L = (h, ic, t, d) => `<a class="card row" href="${h}" style="text-decoration:none;gap:12px">${icon(ic, 22)}<div><b>${t}</b><div class="mut" style="font-size:12.5px">${d}</div></div></a>`;
  root.innerHTML = `<div class="cards">${[
    L('#/guesses', 'star', 'AI Guesses', 'New things to confirm'), L('#/tasks', 'list', 'Tasks', 'Your numbered to-do list'), L('#/jobs', 'clock', 'Scheduled Jobs', 'Cron, timers: what, when, where'), L('#/network', 'shield', 'Network & Security', 'Public apps, open ports, logins'), L('#/devices', 'wifi', 'Devices', 'Everything seen on your network'), L('#/changes', 'history', 'Changes', 'Who changed what'), L('#/settings', 'settings', 'Settings', 'Sources, alerts, AI, users, logs'),
    L('#/settings/logs', 'list', 'System Log', 'Trace errors'), L('#/help', 'info', 'Help', 'How to use Atlas'),
  ].join('')}</div>`;
}

// ---------- Devices on the network (from Pi-hole) ----------
export async function renderDevices(root, params = {}) {
  const r = await api('/api/devices');
  const all = r.devices || [];
  const show = params.show || (all.some(d => !d.known && !d.node_id) ? 'unknown' : 'all');
  const list = show === 'unknown' ? all.filter(d => !d.known && !d.node_id) : all;
  const w = can('write');
  const unknownN = all.filter(d => !d.known && !d.node_id).length;
  root.innerHTML = `<div class="row" style="margin-bottom:6px"><h2 class="grow" style="margin:0">Devices on your network</h2>
      <div class="seg"><a class="btn sm ${show === 'unknown' ? 'on' : 'ghost'}" href="#/devices?show=unknown">New / unknown (${unknownN})</a><a class="btn sm ${show === 'all' ? 'on' : 'ghost'}" href="#/devices?show=all">All (${all.length})</a></div></div>
    <p class="mut" style="margin-top:0">Every phone, TV, plug and computer that asked your Pi-hole for an address. They are not all put on the map - click <b>Add to map</b> for the ones that matter. Atlas tells you when a device it has never seen turns up.</p>
    ${!all.length ? `<div class="card"><b>No devices yet</b><p class="mut">Add your Pi-hole in <a href="#/settings/sources">Settings → Sources</a>. The first scan learns what is already there (no alerts); after that, new devices are reported.</p></div>`
    : !list.length ? `<div class="card"><b>Nothing new</b><p class="mut">Every device is known or on the map.</p></div>`
    : `<div class="card" style="padding:0;overflow:auto"><table class="tbl"><thead><tr><th>Name</th><th>Address</th><th>Maker</th><th>Last seen</th><th>On the map</th><th></th></tr></thead><tbody>
      ${list.map(d => `<tr data-id="${esc(d.id)}"><td><b>${esc(d.label || d.names[0] || 'Unnamed device')}</b>${!d.known && !d.node_id ? ' <span class="pill pub">NEW</span>' : ''}${d.names.length > 1 ? `<div class="mut" style="font-size:12px">${esc(d.names.slice(1).join(', '))}</div>` : ''}</td>
        <td class="mono" style="font-size:12.5px">${esc(d.ips.join(', '))}${d.mac ? `<div class="mut">${esc(d.mac)}</div>` : ''}</td>
        <td>${esc(d.vendor || '-')}</td><td>${d.last_seen ? ago(d.last_seen) : '-'}</td>
        <td>${d.node_id ? `<button class="chip" data-go="${esc(d.node_id)}">${esc(d.node_name || d.node_id)}</button>` : '<span class="mut">no</span>'}</td>
        <td style="white-space:nowrap">${w ? `${!d.node_id ? `<button class="btn sm" data-add>${icon('plus', 13)} Add to map</button>` : ''}${!d.known && !d.node_id ? `<button class="btn sm" data-known>${icon('check', 13)} I know it</button>` : ''}<button class="btn sm ghost" data-label title="Give it a name">${icon('edit', 13)}</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`}`;
  root.onclick = async (e) => {
    const go = e.target.closest('[data-go]'); if (go) return openItem(go.dataset.go);
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    const id = tr.dataset.id;
    try {
      if (e.target.closest('[data-known]')) { await api(`/api/devices/${encodeURIComponent(id)}`, { method: 'PATCH', body: { known: true } }); toast('Marked as known'); }
      else if (e.target.closest('[data-add]')) { const n = await api(`/api/devices/${encodeURIComponent(id)}/add`, { method: 'POST' }); toast(`${n.name} is on the map`); await loadState(); }
      else if (e.target.closest('[data-label]')) {
        const d = all.find(x => x.id === id);
        const m = modal(`<h2>Name this device</h2><form id="lf"><label class="f">Name<input class="in" name="label" value="${esc(d?.label || '')}" placeholder="e.g. Living room TV"></label><div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Save</button></div></form>`);
        m.el.querySelector('#lf').onsubmit = async (ev) => { ev.preventDefault(); try { await api(`/api/devices/${encodeURIComponent(id)}`, { method: 'PATCH', body: { label: ev.target.label.value, known: true } }); m.close(); toast('Saved'); renderDevices(root, params); } catch (err) { showError(err); } };
        return;
      } else return;
      renderDevices(root, params);
    } catch (err) { showError(err); }
  };
}

// ---------- Network & Security ----------
const leftTxt = (t) => { const ms = Date.parse(t) - Date.now(); if (!(ms > 0)) return 'ending'; const h = ms / 3600000; return h < 1 ? `${Math.max(1, Math.round(ms / 60000))} min more` : h < 48 ? `${Math.round(h)} h more` : `${Math.round(h / 24)} days more`; };
export async function renderNetwork(root) {
  const r = await api('/api/network');
  const icoStatus = (s) => statusDot(s);
  const pubNoLogin = r.public.filter(p => p.login_wall === 'none');
  const pubUnknown = r.public.filter(p => !p.login_wall);
  const openPorts = r.ports.filter(p => p.open);
  const hasSrc = (k) => (S.data.sources || []).some(x => x.kind === k && x.enabled !== false);
  const agents = S.data.nodes.filter(n => n.live?.agent).length;
  const noAgent = S.data.nodes.filter(n => ['vm', 'lxc'].includes(n.type_id) && !n.live?.agent && n.expected_state !== 'stopped').length;
  root.innerHTML = `<p class="mut" style="margin-top:0">What the internet can reach, which ports your machines have open, who is logged in, and the devices on your network. Atlas only looks - change things in the systems themselves.</p>
  <div class="cards" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));margin-bottom:16px">
    <div class="card"><div class="mut">Reachable from the internet</div><div class="big">${r.public.length}</div><div class="mut" style="font-size:12.5px">${r.public.length ? `${pubNoLogin.length} with no login page in front${pubUnknown.length ? ` · ${pubUnknown.length} not known` : ''}` : (hasSrc('cloudflare') ? 'Cloudflare publishes nothing' : '<a href="#/settings/sources">Add Cloudflare</a> (Add source by hand → Cloudflare), or <a href="#/help">mark an item Public</a>')}</div></div>
    <div class="card"><div class="mut">Open ports</div><div class="big">${openPorts.length}</div><div class="mut" style="font-size:12.5px">on ${new Set(openPorts.map(p => p.machine)).size} machine(s) · ${agents} with the agent${noAgent ? ` · ${noAgent} guests without it` : ''}</div></div>
    <div class="card"><div class="mut">Logged in now</div><div class="big">${r.logins.atlas.length + r.logins.machines.length}</div><div class="mut" style="font-size:12.5px">${r.logins.atlas.length} to Atlas · ${r.logins.machines.length} SSH / console on agent machines</div></div>
    <a class="card" href="#/devices" style="text-decoration:none"><div class="mut">Devices on the network</div><div class="big">${r.devices.total}</div><div class="mut" style="font-size:12.5px">${!hasSrc('pihole') ? 'Add Pi-hole in Settings → Sources to see them' : r.devices.unknown ? `<span class="bad-txt">${r.devices.unknown} new / unknown</span>` : 'all known'}${hasSrc('tailscale') ? ` · ${r.vpn.length} on Tailscale` : ''}</div></a>
  </div>

  <div class="section-h"><h2>${icon('globe', 18)} Reachable from the internet</h2></div>
  ${r.public.length ? `<div class="card" style="padding:0;overflow:auto"><table class="tbl"><thead><tr><th>Item</th><th>Public address</th><th>Login page in front</th><th>Certificate</th><th>Through</th></tr></thead><tbody>
    ${r.public.map(p => `<tr><td><button class="chip" data-go="${esc(p.id)}">${icoStatus(p.status)}${esc(p.name)}</button></td><td class="mono" style="font-size:12.5px">${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url.replace(/^https?:\/\//, ''))}</a>` : '<span class="mut">-</span>'}</td>
      <td>${!p.login_wall ? '<span class="mut">unknown</span>' : p.login_wall === 'none' ? '<span class="pill pub">NONE</span>' : esc(p.login_wall)}</td>
      <td>${p.cert ? (p.cert.error ? '<span class="mut">could not read</span>' : `<span class="${p.cert.days <= 14 ? 'bad-txt' : ''}">${p.cert.days} days left</span>`) : '<span class="mut">-</span>'}</td><td>${esc(p.via.join(', ') || '-')}</td></tr>`).join('')}
  </tbody></table></div>
  <p class="mut" style="font-size:12.5px">"None" means anyone on the internet reaches the app's own login (or no login at all). Apps with their own good login (Jellyfin, Immich) are usually fine; admin pages should have a login page in front (e.g. Cloudflare Access) or be VPN-only.</p>`
  : '<div class="card mut">Nothing is marked public. Items get here when you set "Who can reach it" to Public, tag them "public" in Proxmox, or Cloudflare publishes them (a tunnel hostname, or a DNS name pointing at your home).</div>'}

  <div class="section-h"><h2>${icon('plug', 18)} Open ports on your machines</h2></div>
  ${r.ports.length ? `<div class="card" style="padding:0;overflow:auto"><table class="tbl"><thead><tr><th>Machine</th><th>Port</th><th>Program</th><th>Listens on</th><th>Seen by</th></tr></thead><tbody>
    ${r.ports.sort((a, b) => (b.open - a.open) || a.machine.localeCompare(b.machine) || a.port - b.port).map(p => `<tr><td><button class="chip" data-go="${esc(p.machine_id)}">${esc(p.machine)}</button></td><td class="mono">${p.port}</td><td>${esc(p.process || '-')}</td><td>${p.open ? '<b>the whole network</b>' : `<span class="mut">only ${esc(p.address)}</span>`}</td><td class="mut" style="font-size:12.5px">${esc(p.via || 'atlas-agent')}</td></tr>`).join('')}
  </tbody></table></div>` : `<div class="card mut">Install the atlas-agent on a machine to see its open ports - <a href="#/settings/agents">Settings → Agents</a>.</div>`}

  <div class="section-h"><h2>${icon('user', 18)} Who is logged in</h2></div>
  <p class="mut" style="margin:-4px 0 8px;font-size:12.5px">Logins to Atlas, and SSH / console logins on machines with the agent. Logins inside apps (Jellyfin, Immich…) are not shown: each app keeps its own list.</p>
  <div class="card" style="padding:0;overflow:auto"><table class="tbl"><thead><tr><th>Where</th><th>Who</th><th>From</th><th>Since / last seen</th></tr></thead><tbody>
    ${r.logins.atlas.map(s => `<tr><td>Atlas</td><td><b>${esc(s.user)}</b></td><td class="mono" style="font-size:12.5px">${esc(s.ip)}</td><td>${ago(s.last_seen)}</td></tr>`).join('')}
    ${r.logins.machines.map(u => `<tr><td><button class="chip" data-go="${esc(u.machine_id)}">${esc(u.machine)}</button></td><td><b>${esc(u.name)}</b> <span class="mut">${esc(u.tty)}</span></td><td class="mono" style="font-size:12.5px">${esc(u.from || 'console')}</td><td>${esc(u.since)}</td></tr>`).join('')}
    ${!r.logins.atlas.length && !r.logins.machines.length ? '<tr><td class="mut" colspan="4">Nobody.</td></tr>' : ''}
  </tbody></table></div>

  <div class="section-h"><h2>${icon('shield', 18)} Blocked by CrowdSec</h2></div>
  ${(r.blocking?.sources || []).length ? `<p class="mut" style="margin:-4px 0 8px;font-size:12.5px">Addresses CrowdSec blocks right now because of what they did to your machines${r.blocking.sources.some(s => s.community) ? ` (plus ${r.blocking.sources.reduce((a, s) => a + s.community, 0)} from the community blocklist, not listed)` : ''}. Atlas only reads this - unblock with <span class="mono">cscli decisions delete --ip &lt;address&gt;</span>.</p>
    ${r.blocking.total ? `<div class="card" style="padding:0;overflow:auto"><table class="tbl"><thead><tr><th>Address</th><th>Why</th><th>Blocked for</th><th>From</th></tr></thead><tbody>${r.blocking.blocked.map(b => `<tr><td class="mono" style="font-size:12.5px">${esc(b.ip)}${b.scope && !/^ip$/i.test(b.scope) ? ` <span class="mut">(${esc(b.scope)})</span>` : ''}</td><td>${esc(b.reason)}${b.type && b.type !== 'ban' ? ` <span class="mut">· ${esc(b.type)}</span>` : ''}</td><td class="mut" style="font-size:12.5px">${b.until ? esc(leftTxt(b.until)) : esc(b.duration || '-')}</td><td class="mut" style="font-size:12.5px">${esc(b.source)}</td></tr>`).join('')}</tbody></table></div>${r.blocking.total > r.blocking.blocked.length ? `<p class="mut" style="font-size:12.5px">Showing ${r.blocking.blocked.length} of ${r.blocking.total}.</p>` : ''}`
    : '<div class="card mut">CrowdSec blocks nothing right now.</div>'}`
  : `<div class="card mut">Add CrowdSec in <a href="#/settings/sources">Settings → Sources</a> to see which attackers it blocks (read-only).</div>`}

  <div class="section-h"><h2>${icon('shield', 18)} Security events</h2></div>
  ${r.events.length ? `<div class="card" style="padding:0"><table class="tbl"><tbody>${r.events.map(e => `<tr><td style="width:24px">${statusDot(SEVDOT[e.severity])}</td><td><b>${esc(e.title)}</b>${e.message ? `<div class="mut" style="font-size:12.5px">${esc(e.message.split('\n')[0])}</div>` : ''}</td><td class="mut" style="white-space:nowrap">${ago(e.since)}</td></tr>`).join('')}</tbody></table></div>`
  : '<div class="card mut">No failed logins, new devices, new open ports, blocked attacks or expiring certificates.</div>'}`;
  root.onclick = (e) => { const go = e.target.closest('[data-go]'); if (go) openItem(go.dataset.go); };
}
