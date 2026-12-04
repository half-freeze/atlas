// Dashboards: tiles you choose, arrange and remove. Also the full-screen kiosk mode for wall tablets.
import { S, node, kids, type, cat, counts, addr, can, loadState } from '../state.js';
import { api } from '../api.js';
import { CITIES, COUNTRIES, PRAYER_METHOD_FOR, findCity } from '../cities.js';
import { icon, logo } from '../icons.js';
import { esc, modal, toast, showError, confirmBox, statusDot, STATUS_LABEL, ago, bytes, pct, spark, uptimeBar, actorLabel, fieldsHtml, readForm } from '../ui.js';
import { openItem } from './items.js';

// Widget catalogue. "needs" = app or source that must be set up first.
export const WIDGETS = [
  { kind: 'clock', group: 'General', name: 'Clock & Weather', desc: 'Big clock, date and a 4-day forecast (no key needed)', size: 's', fields: [{ key: 'weather', label: 'Show weather', type: 'bool', default: true }] },
  { kind: 'note', group: 'General', name: 'Sticky note', desc: 'A short message for everyone', size: 's', fields: [{ key: 'title', label: 'Title', type: 'text', default: 'Note' }, { key: 'text', label: 'Text', type: 'textarea' }] },
  { kind: 'links', group: 'General', name: 'Link tiles', desc: 'Buttons that open your apps', size: 's', fields: [{ key: 'title', label: 'Title', type: 'text', default: 'Apps' }, { key: 'items', label: 'One per line: Name = address', type: 'textarea', placeholder: 'Jellyfin = http://192.0.2.30:8096' }] },
  { kind: 'prayer', group: 'General', name: 'Prayer times', desc: 'Five daily times for your city (Aladhan service)', size: 's', fields: [{ key: 'city', label: 'City', type: 'text', required: true, placeholder: 'Type to search, e.g. Kuala Lumpur', list: CITIES.map(c => c[0]) }, { key: 'country', label: 'Country', type: 'text', required: true, help: 'Fills in when you pick a city', list: COUNTRIES }, { key: 'method', label: 'Calculation method', type: 'select', default: 3, options: [[17, 'JAKIM (Malaysia)'], [11, 'MUIS (Singapore)'], [20, 'KEMENAG (Indonesia)'], [3, 'Muslim World League'], [2, 'ISNA (North America)'], [4, 'Umm al-Qura (Makkah)'], [5, 'Egyptian General Authority'], [1, 'Karachi'], [13, 'Diyanet (Turkey)']].map(([value, label]) => ({ value, label })) }] },
  { kind: 'status', group: 'Homelab', name: 'Status summary', desc: 'How many things are up, slow, down or off', size: 'm' },
  { kind: 'attention', group: 'Homelab', name: 'Needs a look', desc: 'Things that are down, slow or missing, and AI guesses', size: 's' },
  { kind: 'workflow', group: 'Homelab', name: 'Live workflow', desc: 'Watch a workflow run step by step', size: 'm', fields: [{ key: 'flow_id', label: 'Workflow', type: 'select', options: () => S.data.flows.map(f => ({ value: f.id, label: f.name })) }] },
  { kind: 'minimap', group: 'Homelab', name: 'Services grid', desc: 'Every service with its status dot', size: 'l', fields: [{ key: 'category_id', label: 'Only this category (optional)', type: 'select', options: () => [{ value: '', label: 'Everything' }, ...S.data.categories.map(c => ({ value: c.id, label: c.name }))] }] },
  { kind: 'services', group: 'Homelab', name: 'Category list', desc: 'One category as a list with addresses', size: 'm', fields: [{ key: 'category_id', label: 'Category', type: 'select', options: () => S.data.categories.map(c => ({ value: c.id, label: c.name })) }] },
  { kind: 'load', group: 'Homelab', name: 'Server load', desc: 'CPU and memory of a host (from Proxmox)', size: 's', fields: [{ key: 'node_id', label: 'Host', type: 'select', options: () => S.data.nodes.filter(n => n.type_id === 'host').map(n => ({ value: n.id, label: n.name })) }] },
  { kind: 'storage', group: 'Homelab', name: 'Storage', desc: 'How full each pool or disk is', size: 's' },
  { kind: 'uptime', group: 'Homelab', name: 'Uptime bars', desc: 'Last 24 hours for the main services', size: 'm' },
  { kind: 'changes', group: 'Homelab', name: 'Recent changes', desc: 'Who changed what on the map', size: 's' },
  { kind: 'guesses', group: 'Homelab', name: 'AI guesses waiting', desc: 'New things to confirm', size: 's' },
  { kind: 'custom', group: 'Any app', name: 'Custom API tile', desc: 'Show values from any app\'s API (qBittorrent, Uptime Kuma, Paperless…)', size: 's', fields: [{ key: 'title', label: 'Title', type: 'text', default: 'My app' }, { key: 'url', label: 'API address', type: 'text', placeholder: 'http://192.0.2.61:9000/api/...' }, { key: 'header_name', label: 'Key header name (if needed)', type: 'text', placeholder: 'Authorization or X-Api-Key' }, { key: 'header_prefix', label: 'Key prefix (if needed)', type: 'text', placeholder: 'Bearer ' }, { key: 'fields', label: 'Values to show - one per line: Label = path.in.json', type: 'textarea', placeholder: 'Movies = MovieCount\nSeries = SeriesCount' }, { key: 'refresh_seconds', label: 'Refresh every (seconds)', type: 'number', default: 120 }] },
  ...[
    ['jellyfin', 'Jellyfin - now playing', 'Who is watching what right now', 'film', 'http://192.0.2.30:8096', 'API key (Jellyfin → Dashboard → API Keys → +)'],
    ['immich', 'Immich - library', 'How many photos and videos, and the space they use', 'spark', 'http://192.0.2.41:2283', 'API key of an admin (Immich → Account Settings → API Keys → New API Key)'],
    ['homeassistant', 'Home Assistant', 'A few sensors, lights or locks', 'home', 'http://192.0.2.60:8123', 'Long-lived access token (your profile → Security → Create token)'],
    ['mealie', 'Mealie - today\'s meals', 'Breakfast, lunch and dinner from the meal plan', 'note', 'http://192.0.2.61:9000', 'API token (Mealie → your profile → API Tokens). Optional if the plan is public'],
    ['grocy', 'Grocy - shopping list', 'What to buy', 'list', 'http://192.0.2.62:9283', 'API key (Grocy → ⚙ → Manage API keys → Add)'],
    ['arr', 'Sonarr / Radarr - downloads', 'What is downloading now', 'download', 'http://192.0.2.32:8989', 'API key (Settings → General → Security → API Key)'],
  ].map(([kind, name, desc, ic, ph, keyHelp]) => ({ kind, group: 'Apps', name, desc, icon: ic, size: 's', secret: keyHelp, fields: [
    { key: 'title', label: 'Title', type: 'text', default: name.split(' - ')[0] },
    { key: 'url', label: 'App address', type: 'text', placeholder: ph, required: true },
    ...(kind === 'homeassistant' ? [{ key: 'entities', label: 'Entity IDs - one per line', type: 'textarea', placeholder: 'sensor.living_room_temperature\nlock.front_door' }] : []),
    { key: 'verify_tls', label: 'Verify HTTPS certificate', type: 'bool', default: false },
  ] })),
];
const APP_KINDS = ['jellyfin', 'immich', 'homeassistant', 'mealie', 'grocy', 'arr'];
const APPS_SOON = ['qBittorrent', 'Uptime Kuma', 'Paperless-ngx', 'Frigate', 'Gitea', 'Plex'];
const SIZES = [['s', 'Small'], ['m', 'Medium'], ['l', 'Large'], ['xl', 'Full width']];
const widgetDef = (k) => WIDGETS.find(w => w.kind === k) || { name: k, fields: [] };
const optsOf = (f) => typeof f.options === 'function' ? f.options() : f.options;

let editing = false;
let currentDash = null;
let lastRoot = null;

export function renderDashboard(root, id) {
  const ds = S.data.dashboards;
  const d = ds.find(x => x.id === id) || ds[0];
  if (!d) { root.innerHTML = `<div class="empty"><b>No dashboards yet</b>${can('write') ? `<button class="btn pri" id="dnew" style="margin-top:10px">${icon('plus', 15)} New dashboard</button>` : ''}</div>`; root.querySelector('#dnew')?.addEventListener('click', newDashboard); return; }
  currentDash = d; lastRoot = root;
  root.innerHTML = `
    <div class="mapbar dbar"><div class="seg">${ds.map(x => `<button class="${x.id === d.id ? 'on' : ''}" data-d="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>
      ${can('write') ? `<button class="btn sm" id="dnew">${icon('plus', 14)} New</button>` : ''}<span class="grow"></span>
      <a class="btn" href="#/kiosk/${esc(d.id)}" title="Full screen for a wall tablet">${icon('fit', 15)} Full screen</a>
      ${can('write') && editing && ds.length > 1 ? `<button class="btn danger" id="ddel" title="Delete this dashboard">${icon('trash', 15)} Delete dashboard</button>` : ''}
      ${can('write') ? `<button class="btn ${editing ? 'on' : ''}" id="dedit">${icon('edit', 15)} ${editing ? 'Done editing' : 'Edit dashboard'}</button><button class="btn pri" id="dadd">${icon('plus', 15)} Add widget</button>` : ''}</div>
    <div class="dgrid ${editing ? 'editing' : ''}" id="dg">${gridHtml(d)}</div>`;
  root.querySelector('#ddel')?.addEventListener('click', async () => {
    if (!await confirmBox(`Delete the dashboard "${d.name}" and its tiles? Kiosk links to it stop working. Other dashboards stay.`, { ok: 'Delete', danger: true })) return;
    try { await api(`/api/dashboards/${d.id}`, { method: 'DELETE' }); editing = false; await loadState(); toast('Dashboard deleted'); location.hash = `#/dashboard/${S.data.dashboards[0]?.id || ''}`; } catch (e) { showError(e); }
  });
  root.querySelector('.seg').onclick = (e) => { const b = e.target.closest('[data-d]'); if (b) location.hash = `#/dashboard/${b.dataset.d}`; };
  root.querySelector('#dnew')?.addEventListener('click', newDashboard);
  root.querySelector('#dedit')?.addEventListener('click', () => { editing = !editing; renderDashboard(root, d.id); });
  root.querySelector('#dadd')?.addEventListener('click', () => gallery(d));
  wire(root.querySelector('#dg'), d);
}

function gridHtml(d, { kiosk = false } = {}) {
  const ws = d.widgets || [];
  return ws.map(w => `<div class="w ${esc(w.size || widgetDef(w.kind).size || 's')}" data-wid="${esc(w.id)}" draggable="${editing && !kiosk}">
      ${!kiosk ? `<div class="wm"><button class="iconbtn" style="width:28px;height:28px" data-wset="${esc(w.id)}" aria-label="Widget settings">${icon('more', 15)}</button><button class="iconbtn" style="width:28px;height:28px" data-wdel="${esc(w.id)}" aria-label="Remove widget">${icon('x', 15)}</button></div>` : ''}
      ${widgetBody(w, d)}</div>`).join('') + (editing && !kiosk ? `<button class="w s" id="addtile" style="border:2px dashed var(--line2);background:transparent;align-items:center;justify-content:center;cursor:pointer;color:var(--mut);font-weight:500">${icon('plus', 26)}<span>Add widget</span></button>` : '')
    || `<div class="empty" style="grid-column:span 12"><b>This dashboard is empty</b>Click Add widget to put something on it.</div>`;
}

function wire(grid, d) {
  grid.onclick = async (e) => {
    const del = e.target.closest('[data-wdel]');
    if (del) { const ws = d.widgets.filter(x => x.id !== del.dataset.wdel); return save(d, ws); }
    const set = e.target.closest('[data-wset]');
    if (set) return widgetSettings(d, d.widgets.find(x => x.id === set.dataset.wset));
    if (e.target.closest('#addtile')) return gallery(d);
    const it = e.target.closest('[data-node]');
    if (it && !editing) return openItem(it.dataset.node);
  };
  loadAsync(grid, d);
  if (!editing) return;
  let dragId = null;
  grid.addEventListener('dragstart', (e) => { const w = e.target.closest('[data-wid]'); if (w) { dragId = w.dataset.wid; e.dataTransfer.effectAllowed = 'move'; } });
  grid.addEventListener('dragover', (e) => { const w = e.target.closest('[data-wid]'); if (w && dragId) { e.preventDefault(); grid.querySelectorAll('.dragover').forEach(x => x.classList.remove('dragover')); w.classList.add('dragover'); } });
  grid.addEventListener('drop', (e) => {
    e.preventDefault();
    const w = e.target.closest('[data-wid]'); if (!w || !dragId || w.dataset.wid === dragId) return;
    const ws = [...d.widgets]; const from = ws.findIndex(x => x.id === dragId); const [m] = ws.splice(from, 1);
    ws.splice(ws.findIndex(x => x.id === w.dataset.wid), 0, m);
    save(d, ws);
  });
}

async function save(d, widgets) {
  try {
    await api(`/api/dashboards/${d.id}`, { method: 'PUT', body: { widgets } }); d.widgets = widgets; await loadState();
    // Draw the dashboard again at once (new size, settings, added tile) - also while editing, when
    // the page does not redraw by itself.
    if (lastRoot?.isConnected && currentDash?.id === d.id) renderDashboard(lastRoot, d.id);
  } catch (e) { showError(e); }
}

function newDashboard() {
  const m = modal(`<h2>New dashboard</h2><form id="nd"><label class="f">Name<input class="in" name="name" required placeholder="e.g. Kitchen tablet"></label>
    <label class="f">Start from<select class="in" name="tpl"><option value="cool">Just looks cool - clock, status, live workflow, services</option><option value="kitchen">Kitchen - clock, note, meals (custom tile), status</option><option value="server">Server corner - status, needs a look, load, storage, uptime</option><option value="empty">Empty</option></select></label>
    <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Create</button></div></form>`);
  m.el.querySelector('#nd').onsubmit = async (e) => {
    e.preventDefault();
    const T = { cool: [['clock', 'm'], ['status', 'm'], ['workflow', 'm'], ['minimap', 'm']], kitchen: [['clock', 'm'], ['note', 's'], ['custom', 's'], ['status', 'm']], server: [['status', 'm'], ['attention', 's'], ['load', 's'], ['storage', 's'], ['uptime', 'm'], ['changes', 's']], empty: [] }[e.target.tpl.value];
    try {
      const d = await api('/api/dashboards', { method: 'POST', body: { name: e.target.name.value, rotate_seconds: 0, widgets: T.map(([kind, size], i) => ({ id: `w${i + 1}`, kind, size, ...(kind === 'workflow' ? { flow_id: S.data.flows[0]?.id } : {}), ...(kind === 'load' ? { node_id: S.data.nodes.find(n => n.type_id === 'host')?.id } : {}) })) } });
      m.close(); await loadState(); location.hash = `#/dashboard/${d.id}`;
    } catch (err) { showError(err); }
  };
}

// Widgets that make sense more than once on a dashboard (each shows something different).
// Every other widget - app tiles, clock, storage… - can be added once per dashboard.
const MULTI = new Set(['note', 'links', 'workflow', 'services', 'load', 'custom', 'minimap']);

function gallery(d) {
  const groups = [...new Set(WIDGETS.map(w => w.group))];
  const m = modal(`<h2>Add a widget</h2><label class="search" style="margin-top:8px">${icon('search', 15)}<input id="gq" placeholder="Search widgets (e.g. clock, storage)"></label>
    <div id="gl"></div>
    <div class="sec-h">App widgets - coming in later versions</div>
    <p class="mut" style="margin-top:0">Ready-made tiles for ${APPS_SOON.join(', ')}. Until then, the <b>Custom API tile</b> can show numbers from any of these apps.</p>
    <div class="acts"><button class="btn" data-close>Close</button></div>`, { wide: true });
  const render = () => {
    const q = m.el.querySelector('#gq').value.toLowerCase();
    m.el.querySelector('#gl').innerHTML = groups.map(g => {
      const ws = WIDGETS.filter(w => w.group === g && `${w.name} ${w.desc}`.toLowerCase().includes(q));
      const dash = currentDash?.id === d.id ? currentDash : d;
      return ws.length ? `<div class="sec-h">${esc(g)}</div><div class="gallery">${ws.map(w => {
        const n = (dash.widgets || []).filter(x => x.kind === w.kind).length;
        const multi = MULTI.has(w.kind);
        const foot = n && !multi
          ? `<span class="badge-ok">${icon('check', 13)} Added</span><button class="btn sm" disabled title="Each dashboard shows this once">On this dashboard</button>`
          : `<span class="badge-ok">${icon('check', 13)} ${n ? `${n} added` : 'Ready'}</span><button class="btn pri sm" data-add="${w.kind}" title="${n ? 'Add one more' : 'Add'}">Add</button>`;
        return `<div class="gi${n && !multi ? ' added' : ''}"><b>${esc(w.name)}</b><span>${esc(w.desc)}</span><div class="row" style="margin-top:auto;justify-content:space-between">${foot}</div></div>`;
      }).join('')}</div>` : '';
    }).join('');
  };
  render();
  m.el.querySelector('#gq').oninput = render;
  m.el.querySelector('#gl').onclick = async (e) => {
    const b = e.target.closest('[data-add]'); if (!b) return;
    const def = widgetDef(b.dataset.add);
    const w = { id: `w${Date.now().toString(36)}`, kind: def.kind, size: def.size || 's' };
    for (const f of def.fields || []) if (f.default !== undefined) w[f.key] = f.default;
    if (def.kind === 'workflow') w.flow_id = S.data.flows[0]?.id;
    if (def.kind === 'load') w.node_id = S.data.nodes.find(n => n.type_id === 'host')?.id;
    const dash = currentDash?.id === d.id ? currentDash : d;
    if (!MULTI.has(def.kind) && (dash.widgets || []).some(x => x.kind === def.kind)) return;
    b.disabled = true;
    await save(dash, [...(dash.widgets || []), w]);
    if (currentDash?.id !== d.id) d.widgets = [...(d.widgets || []), w];
    render();
    if ((def.fields || []).some(f => f.required)) { m.close(); widgetSettings(currentDash || d, w); }
  };
}

function widgetSettings(d, w) {
  const def = widgetDef(w.kind);
  const fields = (def.fields || []).map(f => ({ ...f, options: f.options ? optsOf(f) : undefined }));
  const m = modal(`<h2>${esc(def.name)}</h2><form id="wf">
    <label class="f">Size<select class="in" name="size">${SIZES.map(([v, l]) => `<option value="${v}" ${v === (w.size || def.size) ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${fieldsHtml(fields, w)}
    ${w.kind === 'custom' || def.secret ? `<label class="f">${def.secret ? esc(def.secret) : 'Key value'} - kept encrypted, never shown again<input class="in" type="password" name="secret" id="wsec" placeholder="leave empty to keep"></label>` : ''}
    <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Save</button></div></form>`);
  // Prayer times: picking a city fills in its country and that country's usual calculation method.
  const city = m.el.querySelector('[name="city"]');
  if (city && m.el.querySelector('[name="country"]')) {
    let methodTouched = !!w.method;
    m.el.querySelector('[name="method"]')?.addEventListener('change', () => { methodTouched = true; });
    city.addEventListener('input', () => {
      const hit = findCity(city.value); if (!hit) return;
      m.el.querySelector('[name="country"]').value = hit[1];
      const meth = m.el.querySelector('[name="method"]');
      if (meth && !methodTouched && PRAYER_METHOD_FOR[hit[1]]) meth.value = String(PRAYER_METHOD_FOR[hit[1]]);
    });
  }
  if (w.kind === 'custom' || def.secret) api(`/api/widget-secret?dashboard_id=${d.id}&widget_id=${w.id}`).then(r => { if (r.set) m.el.querySelector('#wsec').placeholder = '•••• saved - type to replace'; }).catch(() => {});
  m.el.querySelector('#wf').onsubmit = async (e) => {
    e.preventDefault();
    const vals = readForm(e.target, fields);
    for (const f of fields) if (f.type === 'number' && vals[f.key] !== '') vals[f.key] = Number(vals[f.key]);
    const sec = e.target.secret?.value;
    if (sec) await api('/api/widget-secret', { method: 'POST', body: { dashboard_id: d.id, widget_id: w.id, value: sec } }).catch(showError);
    for (const k of [...tileCache.keys()]) if (k.startsWith(`${d.id}:${w.id}:`)) tileCache.delete(k); // show the new settings at once
    await save(d, d.widgets.map(x => x.id === w.id ? { ...x, ...vals, size: e.target.size.value } : x));
    m.close(); toast('Saved');
  };
}

// ---------- widget bodies ----------
function head(ic, title, src = '') { return `<div class="wh">${icon(ic, 14)}${esc(title)}${src ? `<span class="src">${esc(src)}</span>` : ''}</div>`; }
const svcNodes = () => S.data.nodes.filter(n => !['internet', 'cloud', 'vpn', 'device', 'router', 'host', 'hardware', 'job', 'storage'].includes(n.type_id));

function widgetBody(w, d) {
  const N = S.data.nodes;
  switch (w.kind) {
    case 'clock': {
      const now = new Date();
      return `${head('clock', 'Today', w.weather ? 'Weather' : '')}<div class="clockbig" data-clock>${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div><div class="mut" data-date>${now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</div>${w.weather ? `<div data-async="weather" class="mut" style="margin-top:8px">Loading weather…</div>` : ''}`;
    }
    case 'note': return `${head('note', w.title || 'Note')}<div style="font-size:16px;white-space:pre-wrap">${esc(w.text || 'Click ⋯ in edit mode to write something.')}</div>`;
    case 'links': {
      const items = String(w.items || '').split('\n').map(l => l.split('=').map(s => s.trim())).filter(x => x[0] && x[1]);
      return `${head('app', w.title || 'Apps')}<div class="minigrid">${items.map(([n, u]) => `<a class="mm" href="${esc(u)}" target="_blank" rel="noopener">${icon('external', 13)}<span>${esc(n)}</span></a>`).join('') || '<span class="mut">Add links in the widget settings.</span>'}</div>`;
    }
    case 'status': {
      const c = counts(); const tot = c.total || 1;
      const okShare = (c.up + c.degraded) / tot;
      const word = c.down ? 'Problems' : c.degraded ? 'Mostly fine' : 'Healthy';
      return `${head('server', 'Homelab status', 'Atlas')}<div class="row" style="gap:16px;flex-wrap:nowrap">
        <svg class="ring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="42" fill="none" stroke="var(--line)" stroke-width="10"/><circle cx="50" cy="50" r="42" fill="none" stroke="${c.down ? 'var(--bad)' : 'var(--ok)'}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${Math.round(okShare * 264)} 264" transform="rotate(-90 50 50)"/><text x="50" y="49" text-anchor="middle" font-size="22" font-weight="700" fill="currentColor">${c.up + c.degraded}</text><text x="50" y="65" text-anchor="middle" font-size="10.5" fill="currentColor" opacity=".6">of ${c.total} up</text></svg>
        <div><div class="row" style="gap:8px">${statusDot(c.down ? 'down' : c.degraded ? 'degraded' : 'up', true)}<span class="big">${word}</span></div><div class="mut">${c.down} down · ${c.degraded} slow · ${c.stopped} off on purpose${c.guesses ? ` · ${c.guesses} AI guesses` : ''}</div></div></div>
        <div class="row" style="margin-top:12px;gap:8px">${[['Public', c.public], ['VPN only', c.vpn], ['Alerts', S.data.alerts.length]].map(([l, v]) => `<div style="flex:1;background:var(--main);border-radius:10px;padding:7px 10px"><b style="font-size:18px;display:block">${v}</b><span class="mut" style="font-size:12px">${l}</span></div>`).join('')}</div>`;
    }
    case 'attention': {
      const bad = N.filter(n => ['down', 'unreachable', 'degraded', 'missing'].includes(n.live?.status)).slice(0, 6);
      const g = N.filter(n => n.confirmed === false).slice(0, 3);
      return `${head('warn', 'Needs a look', 'Atlas')}${bad.map(n => `<div class="wrow" data-node="${esc(n.id)}" style="cursor:pointer">${statusDot(n.live.status)}${esc(n.name)}<span class="r">${esc((n.live.reason || STATUS_LABEL[n.live.status]).slice(0, 28))}</span></div>`).join('')}${g.map(n => `<div class="wrow" data-node="${esc(n.id)}" style="cursor:pointer"><span class="pill guess">AI GUESS</span>${esc(n.name)}</div>`).join('')}${!bad.length && !g.length ? `<div class="mut" style="margin-top:8px">${icon('check')} Nothing needs you right now.</div>` : ''}`;
    }
    case 'workflow': {
      const f = S.data.flows.find(x => x.id === w.flow_id) || S.data.flows[0];
      if (!f) return `${head('flow', 'Live workflow')}<div class="mut">No workflows yet. Make one in Workflows.</div>`;
      const live = S.flowLive[f.id];
      const cur = live ? live.step : -1;
      const steps = (f.steps || []).slice(0, 6);
      return `${head('flow', 'Workflow', live ? 'live' : 'waiting')}<div class="row" style="gap:8px"><b style="font-size:18px">${esc(f.name)}</b><span class="pill">${esc(f.trigger || 'manual')}</span></div>
        <div class="mut" style="font-size:12.5px">${live ? `Step ${cur + 1} of ${steps.length} · ${esc(live.status)} · ${ago(live.at)}` : 'Not running right now. It lights up here when it runs.'}</div>
        <div class="fsteps"><div class="fline"><b style="width:${cur < 0 ? 0 : (cur / Math.max(1, steps.length - 1)) * 100}%"></b></div>${steps.map((s, i) => `<div class="fs ${i < cur ? 'done' : i === cur ? 'cur' : ''}"><i>${i + 1}</i>${esc((s.title || node(s.node_id)?.name || '').slice(0, 26))}</div>`).join('')}</div>
        <a class="btn sm" href="#/map/topology?play=${esc(f.id)}" style="align-self:flex-start;margin-top:auto">${icon('play', 13)} Replay on the map</a>`;
    }
    case 'minimap': {
      const list = svcNodes().filter(n => !w.category_id || n.category_id === w.category_id || node(n.parent_id)?.category_id === w.category_id).filter(n => !n.parent_id || node(n.parent_id)?.type_id === 'host');
      return `${head('app', w.category_id ? cat(w.category_id)?.name || 'Services' : 'Services', `${list.length} items`)}<div class="minigrid">${list.map(n => `<div class="mm" data-node="${esc(n.id)}">${statusDot(n.live?.status)}<span>${esc(n.name)}</span></div>`).join('')}</div>`;
    }
    case 'services': {
      const c = cat(w.category_id);
      const list = svcNodes().filter(n => n.category_id === w.category_id);
      return `${head(c?.icon || 'app', c?.name || 'Category')}${list.map(n => `<div class="wrow" data-node="${esc(n.id)}" style="cursor:pointer">${statusDot(n.live?.status)}${esc(n.name)}<span class="r mono">${esc(addr(n))}</span></div>`).join('') || '<div class="mut">Nothing in this category.</div>'}`;
    }
    case 'load': {
      const h = node(w.node_id) || N.find(n => n.type_id === 'host');
      const m = h?.live?.metrics || {};
      return `${head('gauge', 'Server load', h?.name || '')}${h ? `<div class="mut">CPU <b style="color:var(--ink)">${m.cpu != null ? Math.round(m.cpu * 100) + '%' : '-'}</b></div><div data-async="spark" data-node-id="${esc(h.id)}"></div>
        <div class="mut">Memory <b style="color:var(--ink)">${m.mem_max ? `${bytes(m.mem)} / ${bytes(m.mem_max)}` : '-'}</b></div><div class="bar"><b style="width:${pct(m.mem, m.mem_max)}%"></b></div>
        <div class="mut">Up for ${m.uptime ? Math.round(m.uptime / 86400) + ' days' : '-'}</div>` : '<div class="mut">Add a Proxmox source to see load.</div>'}`;
    }
    case 'storage': {
      const list = N.filter(n => n.type_id === 'storage').slice(0, 6);
      return `${head('disk', 'Storage')}${list.map(n => { const m = n.live?.metrics || {}; const p = pct(m.disk, m.disk_max); return `<div class="mut row" style="justify-content:space-between"><span>${esc(n.name)}</span><span>${m.disk_max ? `${p}% of ${bytes(m.disk_max)}` : esc(n.fields?.size || '')}</span></div><div class="bar"><b class="${p > 85 ? 'warn' : ''}" style="width:${p}%"></b></div>`; }).join('') || '<div class="mut">No storage found yet.</div>'}`;
    }
    case 'uptime': {
      const list = svcNodes().filter(n => n.parent_id && node(n.parent_id)?.type_id === 'host' && n.expected_state !== 'stopped').slice(0, 7);
      return `${head('history', 'Uptime - last 24 hours')}${list.map(n => `<div style="margin-bottom:7px" data-node="${esc(n.id)}"><div class="row" style="font-size:12.5px;justify-content:space-between"><span>${statusDot(n.live?.status)} ${esc(n.name)}</span></div><div data-async="uptime" data-node-id="${esc(n.id)}"></div></div>`).join('')}`;
    }
    case 'changes': return `${head('history', 'Recent changes')}<div data-async="changes" class="mut">Loading…</div>`;
    case 'guesses': {
      const g = N.filter(n => n.confirmed === false);
      return `${head('star', 'AI guesses waiting')}<div class="big">${g.length}</div><div class="mut">${g.length ? 'New things found by themselves. Confirm, edit or reject them.' : 'Nothing to confirm.'}</div>${g.slice(0, 3).map(n => `<div class="wrow" data-node="${esc(n.id)}" style="cursor:pointer">${esc(n.name)}<span class="r">${ago(n.added_on)}</span></div>`).join('')}${g.length ? `<a class="btn sm" href="#/guesses" style="align-self:flex-start;margin-top:auto">Review</a>` : ''}`;
    }
    case 'prayer': return `${head('moonstar', 'Prayer times', w.city || '')}<div data-async="prayer" class="mut">Loading…</div>`;
    case 'custom': return `${head('plug', w.title || 'Custom', 'API')}<div data-async="custom" class="mut">Loading…</div>`;
    case 'jellyfin': case 'immich': case 'homeassistant': case 'mealie': case 'grocy': case 'arr': {
      const def = widgetDef(w.kind);
      return `${head(def.icon, w.title || def.name, '')}<div data-async="${w.kind}" class="mut">Loading…</div>`;
    }
    default: return `${head('box', w.kind)}<div class="mut">Unknown widget</div>`;
  }
}

const WX = (c) => c == null ? 'weather' : c <= 1 ? 'sun' : c <= 3 ? 'weather' : c >= 51 ? 'rain' : 'cloud';

async function loadAsync(grid, d) {
  // Load every async tile at the same time, so one slow app never holds up the rest.
  await Promise.all([...grid.querySelectorAll('[data-async]')].map((el) => loadOne(el, d)));
}

// Async tiles keep their last result, so live redraws (every few seconds) do not
// flicker or call outside APIs again. Each kind is fetched again only when stale.
const tileCache = new Map();
const TTL = { weather: 600, prayer: 3600, uptime: 60, spark: 15, changes: 30, jellyfin: 30, immich: 300, homeassistant: 30, mealie: 600, grocy: 120, arr: 30 };

async function loadOne(el, d) {
  {
    const wEl = el.closest('[data-wid]'); const wid = wEl?.dataset.wid;
    const w = (d.widgets || []).find(x => x.id === wid);
    const kind = el.dataset.async;
    const key = `${d.id}:${wid}:${kind}:${el.dataset.nodeId || ''}`;
    const hit = tileCache.get(key);
    if (hit) {
      el.innerHTML = hit.html; el.classList.remove('mut');
      const ttl = (kind === 'custom' ? Number(w?.refresh_seconds) || 120 : TTL[kind] || 60) * 1000;
      if (Date.now() - hit.at < ttl) return;
    }
    try {
      if (kind === 'weather') {
        const r = await api(`/api/widgets/weather?dash=${d.id}&wid=${wid}`);
        el.innerHTML = r.error ? `<span>${esc(r.error)}</span>` : `<div class="row" style="gap:8px;color:var(--ink)">${icon(WX(r.now.code), 22)}<b style="font-size:20px">${Math.round(r.now.temp)}°</b><span class="mut">${esc(r.place || '')}</span></div><div class="wx">${r.days.slice(1, 5).map(x => `<div>${new Date(x.date).toLocaleDateString(undefined, { weekday: 'short' })}<b>${Math.round(x.max)}°</b></div>`).join('')}</div>`;
      } else if (kind === 'prayer') {
        const r = await api(`/api/widgets/prayer?dash=${d.id}&wid=${wid}`);
        if (r.error) throw Object.assign(new Error(r.error), { unreachable: r.unreachable, needs_key: r.needs_key, bad_answer: r.bad_answer });
        const nowM = new Date().getHours() * 60 + new Date().getMinutes();
        const entries = Object.entries(r.times); const next = entries.find(([, t]) => { const [h, m] = t.split(':').map(Number); return h * 60 + m > nowM; });
        el.innerHTML = entries.map(([k, t]) => `<div class="wrow" style="${next?.[0] === k ? 'color:var(--acc);font-weight:700' : ''}">${esc(k)}${next?.[0] === k ? ' · next' : ''}<span class="r mono" style="${next?.[0] === k ? 'color:var(--acc)' : ''}">${esc(t)}</span></div>`).join('') + `<div class="mut" style="font-size:11px;margin-top:4px">${esc(r.method)}</div>`;
      } else if (kind === 'custom') {
        const r = await api(`/api/widgets/custom?dash=${d.id}&wid=${wid}`);
        if (r.error) throw Object.assign(new Error(r.error), { unreachable: r.unreachable, needs_key: r.needs_key, bad_answer: r.bad_answer });
        el.innerHTML = (r.rows || []).map(x => `<div class="wrow" style="color:var(--ink)">${esc(x.label)}<span class="r" style="color:var(--ink);font-weight:600">${esc(x.value ?? '-')}</span></div>`).join('') || 'Set the values to show in the widget settings.';
      } else if (APP_KINDS.includes(kind)) {
        const r = await api(`/api/widgets/${kind}?dash=${d.id}&wid=${wid}`);
        if (r.error) throw Object.assign(new Error(r.error), { unreachable: r.unreachable, needs_key: r.needs_key, bad_answer: r.bad_answer });
        el.innerHTML = APP_RENDER[kind](r);
      } else if (kind === 'spark' || kind === 'uptime') {
        const h = await api(`/api/nodes/${el.dataset.nodeId}/history`);
        el.innerHTML = kind === 'spark' ? spark(h.recent.map(x => x.cpu)) : uptimeBar(h.h24);
      } else if (kind === 'changes') {
        const r = await api('/api/audit?limit=6');
        el.innerHTML = r.entries.map(e => `<div class="wrow" style="color:var(--ink)"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.action)} ${esc(e.name || e.id)}</span><span class="r">${ago(e.at)}</span></div>`).join('') || 'No changes yet.';
      }
      tileCache.set(key, { html: el.innerHTML, at: Date.now() });
    } catch (e) {
      // The app answered but wants a key (or a better address): say so plainly, no "not reachable".
      // The app answered but wants a key (or a better address): say so plainly, with a button that opens this tile's settings.
      if (e.needs_key || e.bad_answer) {
        el.innerHTML = `<div class="hint">${icon(e.needs_key ? 'key' : 'warn')}<div>${esc(e.message)}${can('write') ? `<div style="margin-top:8px"><button class="btn sm pri" data-wset="${esc(wid)}">${icon(e.needs_key ? 'key' : 'edit', 13)} ${e.needs_key ? 'Add the key' : 'Change settings'}</button></div>` : ''}</div></div>`;
        return;
      }
      // The app is down: keep the tile and its last data; show "not reachable" and retry.
      if (wEl) { wEl.classList.add('down-w'); el.classList.add('wbody'); }
      el.insertAdjacentHTML('afterend', `<div class="downbar"><i></i>${esc(w?.title || 'App')} not reachable since ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · retrying</div>`);
      if (!el.textContent.trim() || el.textContent.includes('Loading')) el.textContent = e.message;
    }
  }
}

const row = (l, r, strong = true) => `<div class="wrow" style="color:var(--ink)"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${l}</span><span class="r" style="color:var(--ink);${strong ? 'font-weight:600' : ''}">${r}</span></div>`;
const APP_RENDER = {
  jellyfin: (r) => r.playing.length ? r.playing.map(p => `<div style="padding:5px 0;border-bottom:1px solid var(--line)"><div style="color:var(--ink);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${p.paused ? '⏸' : '▶'} ${esc(p.title)}</div><div class="mut" style="font-size:12px">${esc(`${p.user}${p.device ? ` · ${p.device}` : ''}`)}</div></div>`).join('') : `<div class="mut">Nothing playing · ${r.sessions} device(s) connected</div>`,
  immich: (r) => `<div class="big">${Number(r.photos).toLocaleString()}</div><div class="mut">photos · ${Number(r.videos).toLocaleString()} videos · ${bytes(r.usage)}</div>`,
  homeassistant: (r) => r.entities.map(e => row(esc(e.name), esc(e.value))).join(''),
  mealie: (r) => r.meals.length ? r.meals.map(m => row(esc(m.type ? m.type[0].toUpperCase() + m.type.slice(1) : 'Meal'), esc(m.name))).join('') : '<div class="mut">Nothing planned for today</div>',
  grocy: (r) => r.items.length ? `${r.items.slice(0, 6).map(i => row(esc(i.name), i.amount > 1 ? `× ${i.amount}` : '', false)).join('')}${r.total > 6 ? `<div class="mut">and ${r.total - 6} more</div>` : ''}` : '<div class="mut">Shopping list is empty</div>',
  arr: (r) => r.items.length ? r.items.slice(0, 5).map(i => `${row(esc(i.title), `${i.progress}%`)}<div class="bar" style="margin:-2px 0 6px"><b style="width:${i.progress}%"></b></div>`).join('') : '<div class="mut">Nothing downloading</div>',
};

export function tickClocks() {
  const now = new Date();
  document.querySelectorAll('[data-clock]').forEach(e => { e.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); });
}

// ---------- kiosk (full screen, for wall tablets) ----------
let kTimer = null, kIdx = 0, kLeft = 0;
export function renderKiosk(root, id) {
  clearInterval(kTimer);
  const first = S.data.dashboards.find(x => x.id === id) || S.data.dashboards[0];
  if (!first) { root.innerHTML = '<div class="empty">No dashboard</div>'; return; }
  const ring = [first, ...(first.rotate_with || []).map(x => S.data.dashboards.find(d => d.id === x)).filter(Boolean)];
  const lite = localStorage.getItem('atlas-lite') === '1' || ((navigator.deviceMemory || 8) <= 2 && (navigator.hardwareConcurrency || 8) <= 4);
  document.body.classList.toggle('lite', lite);
  const draw = () => {
    const d = ring[kIdx % ring.length];
    const night = first.night?.enabled && inRange(first.night.from, first.night.to);
    document.documentElement.dataset.theme = night ? 'dark' : (localStorage.getItem('atlas-theme') || S.data.settings.general?.theme || 'fog');
    root.innerHTML = `<div class="kiosk"><div class="khead"><div class="tile">${logo(26)}</div><b class="brand-name" style="font-size:22px">${esc(S.data.settings.general?.name || 'Homelab Atlas')}</b><span class="mut" style="padding-left:10px;border-left:1px solid var(--line)">${esc(d.name)}</span><span class="grow"></span><b class="clockbig" style="font-size:30px" data-clock></b></div>
      <div class="dgrid">${gridHtml(d, { kiosk: true })}</div>
      <div class="kfoot">${ring.length > 1 ? ring.map((x, i) => `<button class="kdot ${i === kIdx % ring.length ? 'on' : ''}" data-k="${i}" aria-label="${esc(x.name)}"></button>`).join('') + `<span id="kleft"></span>` : ''}<span class="grow"></span><button class="btn sm ghost" id="klite">${lite ? 'Lite mode on' : 'Lite mode off'}</button><a class="btn sm ghost" href="#/dashboard/${esc(first.id)}">Exit</a></div></div>`;
    tickClocks();
    root.querySelector('.dgrid').onclick = (e) => { const it = e.target.closest('[data-node]'); if (it) openItem(it.dataset.node); };
    root.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { kIdx = Number(b.dataset.k); kLeft = first.rotate_seconds || 0; draw(); });
    root.querySelector('#klite').onclick = () => { localStorage.setItem('atlas-lite', lite ? '0' : '1'); renderKiosk(root, id); };
    loadAsync(root.querySelector('.dgrid'), d);
  };
  kLeft = first.rotate_seconds || 0;
  draw();
  kTimer = setInterval(() => {
    tickClocks();
    if (ring.length > 1 && first.rotate_seconds) { kLeft--; const el = document.getElementById('kleft'); if (el) el.textContent = `next in ${kLeft} s`; if (kLeft <= 0) { kIdx++; kLeft = first.rotate_seconds; draw(); } }
  }, 1000);
  renderKiosk.redraw = draw;
}
export function leaveKiosk() { clearInterval(kTimer); document.body.classList.remove('lite'); }
function inRange(from, to) { const d = new Date(); const m = d.getHours() * 60 + d.getMinutes(); const [a, b] = [from, to].map(t => { const [h, mm] = String(t || '0:0').split(':').map(Number); return h * 60 + mm; }); return a <= b ? m >= a && m < b : m >= a || m < b; }
export function isEditing() { return editing; }
