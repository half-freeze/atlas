// The map: "Groups" (cards per category) and "Topology" (network diagram with lines, zoom and drag).
// Both are drawn from the data - nothing is hard-coded. Hover (or tap) lights up connections,
// click opens details, and a workflow can be played step by step.
import { S, node, kids, type, cat, where, addr, related, can } from '../state.js';
import { icon } from '../icons.js';
import { esc, statusDot, STATUS_LABEL, $, $$ } from '../ui.js';
import { openItem, nodeForm, accessPill, guessPill } from './items.js';
import { grouped, flowMatches, flowWhere } from '../flowgroups.js';

let view = null; // current map view state

const LINK_KINDS = [['public', 'Public'], ['local', 'Inside the server'], ['storage', 'Storage'], ['vpn', 'VPN / Tailscale'], ['gpu', 'GPU']];

export function renderMap(root, { layout = 'groups', params = {} } = {}) {
  const prev = view;
  view = { layout, root, S: 1, TX: 0, TY: 0, show: new Set(prev?.show || ['public', 'local', 'storage', 'gpu']), hl: null, trails: [], player: null, q: prev?.q || '', pick: prev?.pick || null };
  const flows = S.data.flows;
  root.innerHTML = `
    <div class="mapbar">
      <div class="seg" role="tablist"><button data-layout="groups" class="${layout === 'groups' ? 'on' : ''}">${icon('app', 15)} Groups</button><button data-layout="topology" class="${layout === 'topology' ? 'on' : ''}">${icon('flow', 15)} Topology</button></div>
      <label class="search">${icon('search', 15)}<input id="mq" placeholder="Search name, IP, port, workflow" value="${esc(view.q)}" autocomplete="off"><div class="fpop mqf" id="mqf" hidden></div></label>
      ${layout === 'topology' ? `<span class="mut" style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;font-weight:600;margin-left:6px">Lines</span>${LINK_KINDS.map(([k, l]) => `<button class="chip ${view.show.has(k) ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}` : ''}
      <span class="grow"></span>
      ${can('write') ? `<button class="btn pri" id="madd">${icon('plus', 15)} Add item</button>` : ''}
    </div>
    ${flows.length ? `<div class="mapbar"><div class="fpickw"><button class="btn" id="fpick" aria-haspopup="true">${icon('play', 14)} Watch a workflow <span class="cnt">${flows.length}</span> ${icon('down', 13)}</button><div class="fpop" id="fpop" hidden></div></div><span class="mut" style="font-size:12px" id="fnow">Pick one to watch it step by step, or type its name in the search</span></div>` : ''}
    <div id="mapc"></div>`;
  const c = $('#mapc', root);
  if (!S.data.nodes.length) {
    c.innerHTML = `<div class="empty"><b>Your map is empty</b>Add a source in Settings → Sources (for example Proxmox) and Atlas fills the map by itself, or add things by hand with <b style="display:inline">+ Add item</b>.<div class="row" style="justify-content:center;margin-top:12px"><a class="btn pri" href="#/settings/sources">${icon('plug', 15)} Add a source</a>${can('write') ? `<button class="btn" id="madd2">${icon('plus', 15)} Add item</button>` : ''}</div></div>`;
    $('#madd2', root)?.addEventListener('click', () => nodeForm());
  } else if (layout === 'topology') renderTopology(c); else renderGroups(c);

  root.querySelector('.seg').onclick = (e) => { const b = e.target.closest('[data-layout]'); if (b) location.hash = b.dataset.layout === 'topology' ? '#/map/topology' : '#/map'; };
  $('#madd', root)?.addEventListener('click', () => nodeForm());
  $('#mq', root).oninput = (e) => { view.q = e.target.value; applySearch(); };
  root.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { const k = b.dataset.k; view.show.has(k) ? view.show.delete(k) : view.show.add(k); b.classList.toggle('on'); draw(); });
  setupFlowPicker(root);
  applySearch();
  if (params.play) setTimeout(() => startFlow(params.play), 400);
  if (params.focus) setTimeout(() => { centerOn(params.focus); focus(params.focus); }, 300);
  if (view.pick) showPickBar();
}

// ---------- Groups layout ----------
function card(n, child = false) {
  const t = type(n.type_id);
  const mt = [n.vmid, addr(n)].filter(Boolean).join(' · ') || t.name;
  return `<div class="it${child ? ' child' : ''}${n.confirmed === false ? ' guess' : ''}" data-id="${esc(n.id)}"><span class="icw">${icon(t.icon, 17)}</span><div class="tx"><div class="nm">${esc(n.name)}</div><div class="mt">${esc(mt)}</div></div>${guessPill(n)}${accessPill(n.access)}${statusDot(n.live?.status, true)}</div>`;
}

function renderGroups(c) {
  const N = S.data.nodes;
  const top = (w) => N.filter(n => where(n) === w && !n.parent_id);
  const hosts = N.filter(n => where(n) === 'host' && (!n.parent_id || where(node(n.parent_id) || {}) === 'outside'));
  const inHost = new Set();
  const collect = (id) => { for (const k of kids(id)) { inHost.add(k.id); collect(k.id); } };
  hosts.forEach(h => collect(h.id));
  const loose = N.filter(n => !n.parent_id && !['outside', 'network', 'host'].includes(where(n)));
  const groupsFor = (list) => {
    const cats = [...S.data.categories].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    return cats.map(ct => {
      const items = list.filter(n => (n.category_id || 'unsorted') === ct.id);
      if (!items.length) return '';
      const rows = items.map(n => card(n) + childRows(n)).join('');
      return `<div class="group"><div class="ghead"><span class="icw" style="width:28px;height:28px;border-radius:8px;display:grid;place-items:center;background:var(--line)">${icon(ct.icon || 'box', 16)}</span><b>${esc(ct.name)}</b>${ct.confirmed === false ? '<span class="pill guess">AI GUESS</span>' : ''}<small>${items.length}</small></div><div class="items">${rows}</div></div>`;
    }).join('') + list.filter(n => !n.category_id || !cat(n.category_id)).map(n => `<div class="group"><div class="items">${card(n)}</div></div>`).join('');
  };
  c.style.position = 'relative';
  c.innerHTML = `<svg class="topo-links" id="links"></svg>
    ${top('outside').length ? `<div class="tier"><div class="tl">Outside your home</div><div class="row-tier">${top('outside').map(n => card(n)).join('')}</div></div>` : ''}
    ${top('network').length ? `<div class="tier"><div class="tl">Network</div><div class="row-tier">${top('network').map(n => card(n)).join('')}</div></div>` : ''}
    ${hosts.map(h => {
      const hw = kids(h.id).filter(k => ['hardware'].includes(where(k)));
      const guests = kids(h.id).filter(k => where(k) !== 'hardware');
      return `<div class="hostbox"><div class="hosthead"><div class="row-tier" style="flex:0 1 320px">${card(h)}</div><div class="chips">${hw.map(k => `<button class="chip" data-id="${esc(k.id)}">${icon(type(k.type_id).icon, 14)}${esc(k.name)}</button>`).join('')}</div></div><div class="groups">${groupsFor(guests)}</div></div>`;
    }).join('')}
    ${loose.length ? `<div class="hostbox" style="border-style:dashed"><div class="tl">Not inside a host</div><div class="groups">${groupsFor(loose)}</div></div>` : ''}`;
  view.cv = c; view.svg = $('#links', c); view.scale = () => 1;
  bindHover(c);
  requestAnimationFrame(draw);
}

// Long lists of containers fold away (problems stay visible); the open/closed choice is remembered.
const FOLD_AT = 4;
let openSet = new Set();
try { openSet = new Set(JSON.parse(localStorage.getItem('atlas.map.open') || '[]')); } catch { /* private mode */ }
function childRows(n) {
  const d = descendants(n.id);
  if (d.length <= FOLD_AT) return d.map(k => card(k, true)).join('');
  const open = openSet.has(n.id);
  const bad = d.filter(k => ['down', 'unreachable', 'degraded', 'missing'].includes(k.live?.status));
  const shown = open ? d : bad;
  const hidden = d.length - shown.length;
  return shown.map(k => card(k, true)).join('') + `<button class="fold" data-fold="${esc(n.id)}"><span aria-hidden="true">${open ? '▾' : '▸'}</span> ${open ? 'Show less' : `${hidden} more inside ${esc(n.name)}${bad.length ? '' : ' - all fine'}`}</button>`;
}

/** True while a workflow plays or steps are being picked: don't redraw the map under the person then. */
export function mapBusy() { return !!(view?.player || view?.pick); }

function descendants(id) { const out = []; for (const k of kids(id)) { if (where(k) === 'hardware') continue; out.push(k, ...descendants(k.id)); } return out; }

// ---------- Topology layout ----------
function tCard(n) {
  const t = type(n.type_id);
  const ch = descendants(n.id);
  const one = ch.some(k => k.name.length > 16) || ch.length <= 3;
  return `<div class="t-g${n.access === 'public' ? ' pub' : ''}${n.confirmed === false ? ' guess' : ''}" data-id="${esc(n.id)}">
    <div class="gh">${statusDot(n.live?.status, true)}<b>${esc(n.name)}</b>${n.vmid ? `<span class="pill vid">${esc(n.vmid)}</span>` : ''}<span class="badges">${guessPill(n)}${accessPill(n.access)}</span></div>
    <div class="ip">${esc(addr(n) || t.name)}</div>
    ${ch.length ? `<div class="t-dk${one ? ' one' : ''}">${ch.map(k => `<div class="t-d${k.access === 'public' ? ' pub' : ''}" data-id="${esc(k.id)}">${statusDot(k.live?.status)}<span class="nm">${esc(k.name)}</span>${k.endpoints?.[0]?.port ? `<em>${k.endpoints[0].port}</em>` : ''}</div>`).join('')}</div>` : ''}</div>`;
}

function columnsFor(list) {
  const cats = [...S.data.categories].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const groups = cats.map(ct => ({ ct, items: list.filter(n => (n.category_id || 'unsorted') === ct.id) })).filter(g => g.items.length);
  const orphans = list.filter(n => !cat(n.category_id));
  if (orphans.length) groups.push({ ct: { name: 'Other', icon: 'box' }, items: orphans });
  const ncol = Math.max(1, Math.min(5, groups.length));
  const cols = Array.from({ length: ncol }, () => ({ w: 0, html: '' }));
  for (const g of groups) {
    const weight = g.items.reduce((s, n) => s + 1.2 + descendants(n.id).length / 2.2, 1);
    const col = cols.reduce((a, b) => (b.w < a.w ? b : a));
    col.w += weight;
    col.html += `<div class="t-grp"><span class="gl">${esc(g.ct.name)}</span>${g.items.map(tCard).join('')}</div>`;
  }
  return `<div class="t-cols">${cols.map(c => `<div class="t-col">${c.html}</div>`).join('')}</div>`;
}

function renderTopology(c) {
  const N = S.data.nodes;
  const outside = N.filter(n => where(n) === 'outside' && !n.parent_id);
  const network = N.filter(n => where(n) === 'network' && !n.parent_id);
  const hosts = N.filter(n => where(n) === 'host' && (!n.parent_id || where(node(n.parent_id) || {}) === 'outside'));
  const loose = N.filter(n => !n.parent_id && !['outside', 'network', 'host'].includes(where(n)));
  const outCard = (n) => `<div class="tnode t-out${n.access === 'public' ? ' pub' : ''}" data-id="${esc(n.id)}"><b>${statusDot(n.live?.status)} ${esc(n.name)}</b><span>${esc(n.description ? (n.description.length > 34 ? n.description.slice(0, 32) + '…' : n.description) : type(n.type_id).name)}</span></div>`;
  c.innerHTML = `<div class="topo-wrap" id="tw">
    <div class="topo-cv" id="tcv"><svg class="topo-links" id="links"></svg>
      ${outside.length ? `<div class="t-row">${outside.map(outCard).join('')}</div>` : ''}
      ${network.length ? `<div class="t-row">${network.map(n => `<div class="tnode t-net" data-id="${esc(n.id)}"><b>${statusDot(n.live?.status)} ${esc(n.name)}</b><span>${esc(addr(n) || n.description || '')}</span></div>`).join('')}</div>` : ''}
      ${hosts.map(h => {
        const hw = kids(h.id).filter(k => where(k) === 'hardware');
        const guests = kids(h.id).filter(k => where(k) !== 'hardware');
        return `<div class="t-host"><div class="t-hh"><span class="hn" data-id="${esc(h.id)}">${statusDot(h.live?.status, true)} ${esc(h.name)}</span><span class="mono mut">${esc(addr(h))}${h.fields?.cpu ? ` · ${esc(h.fields.cpu)}` : ''}${h.fields?.ram ? ` · ${esc(h.fields.ram)}` : ''}</span>
          <div class="t-hw">${hw.map(k => `<span class="t-hwc" data-id="${esc(k.id)}">${icon(type(k.type_id).icon, 13)} ${esc(k.name)}</span>`).join('')}</div></div>${columnsFor(guests)}</div>`;
      }).join('')}
      ${loose.length ? `<div class="t-host" style="border-style:dashed"><div class="t-hh"><span class="hn" style="font-size:18px">Not inside a host</span></div>${columnsFor(loose)}</div>` : ''}
    </div>
    <div class="legend" id="legend"><h4 style="display:flex;align-items:center;cursor:pointer" id="lgh">Legend <span style="margin-left:auto">${icon('more', 14)}</span></h4>
      <div class="lr"><svg width="40" height="8"><line x1="0" y1="4" x2="40" y2="4" stroke="var(--acc-line, var(--acc))" stroke-width="2.4"/></svg>Public path</div>
      <div class="lr"><svg width="40" height="8"><line x1="0" y1="4" x2="40" y2="4" stroke="var(--sec)" stroke-width="1.8"/></svg>Inside the server</div>
      <div class="lr"><svg width="40" height="8"><line x1="0" y1="4" x2="40" y2="4" stroke="var(--sec)" stroke-width="2.6" stroke-dasharray="1.5 5" stroke-linecap="round"/></svg>Storage</div>
      <div class="lr"><svg width="40" height="8"><line x1="0" y1="4" x2="40" y2="4" stroke="var(--sec)" stroke-width="1.8" stroke-dasharray="7 6"/></svg>VPN / Tailscale</div>
      <div class="lr"><svg width="40" height="8"><line x1="0" y1="4" x2="40" y2="4" stroke="var(--off)" stroke-width="1.8" stroke-dasharray="10 4 2 4"/></svg>GPU</div>
      <div class="lr">${statusDot('up')} running ${statusDot('degraded')} slow ${statusDot('down')} down ${statusDot('stopped')} off</div></div>
    <div class="zoomctl"><button class="iconbtn" id="zi" aria-label="Zoom in">${icon('zoomin')}</button><button class="iconbtn" id="zo" aria-label="Zoom out">${icon('zoomout')}</button><button class="iconbtn" id="zf" aria-label="Fit to screen">${icon('fit')}</button></div>
  </div>`;
  const tw = $('#tw', c), cv = $('#tcv', c);
  view.cv = cv; view.svg = $('#links', c); view.wrap = tw; view.scale = () => view.S;
  if (innerWidth < 900 || innerHeight < 760) $('#legend', c).classList.add('min');
  $('#lgh', c).onclick = () => $('#legend', c).classList.toggle('min');
  const apply = () => { cv.style.transform = `translate(${view.TX}px,${view.TY}px) scale(${view.S})`; };
  view.apply = apply;
  const zoomAt = (f, cx, cy) => { const ns = Math.min(2.5, Math.max(0.2, view.S * f)); view.TX = cx - (cx - view.TX) * ns / view.S; view.TY = cy - (cy - view.TY) * ns / view.S; view.S = ns; apply(); };
  const fit = () => { const w = cv.scrollWidth, h = cv.scrollHeight; view.S = Math.min(tw.clientWidth / w, tw.clientHeight / h, 1.2) * 0.97; view.TX = (tw.clientWidth - w * view.S) / 2; view.TY = 8; apply(); };
  view.fit = fit;
  $('#zi', c).onclick = () => zoomAt(1.2, tw.clientWidth / 2, tw.clientHeight / 2);
  $('#zo', c).onclick = () => zoomAt(1 / 1.2, tw.clientWidth / 2, tw.clientHeight / 2);
  $('#zf', c).onclick = fit;
  tw.addEventListener('wheel', (e) => { e.preventDefault(); const r = tw.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  // drag with mouse or one finger; pinch with two fingers
  const pts = new Map(); let start = null, pinch = null;
  tw.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.zoomctl,.legend')) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) start = { x: e.clientX, y: e.clientY, tx: view.TX, ty: view.TY, moved: false, onNode: !!e.target.closest('[data-id]') };
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.S }; }
  });
  tw.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && pinch) {
      const [a, b] = [...pts.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); const r = tw.getBoundingClientRect();
      zoomAt((pinch.s * d / pinch.d) / view.S, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
    } else if (start) {
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) { start.moved = true; tw.classList.add('drag'); if (!tw.hasPointerCapture(e.pointerId)) tw.setPointerCapture(e.pointerId); }
      if (start.moved) { view.TX = start.tx + dx; view.TY = start.ty + dy; apply(); }
    }
  });
  const end = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) { tw.classList.remove('drag'); view.dragged = start?.moved; setTimeout(() => { view.dragged = false; }, 0); start = null; } };
  tw.addEventListener('pointerup', end); tw.addEventListener('pointercancel', end);
  bindHover(cv);
  requestAnimationFrame(() => { fit(); draw(); });
}

// ---------- lines ----------
function box(id) {
  const e = view.cv?.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (!e || !e.offsetParent && e.getClientRects().length === 0) return null;
  const r = e.getBoundingClientRect(), c = view.cv.getBoundingClientRect(), s = view.scale();
  return { x: (r.left - c.left) / s, y: (r.top - c.top) / s, w: r.width / s, h: r.height / s };
}
function curve(a, b) {
  const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
  if (Math.abs(by - ay) > Math.abs(bx - ax) * 0.5) {
    const s = by > ay ? 1 : -1; const p1 = [ax, ay + s * a.h / 2], p2 = [bx, by - s * b.h / 2]; const k = (p2[1] - p1[1]) * 0.5;
    return `M${p1[0]} ${p1[1]}C${p1[0]} ${p1[1] + k} ${p2[0]} ${p2[1] - k} ${p2[0]} ${p2[1]}`;
  }
  const s = bx > ax ? 1 : -1; const p1 = [ax + s * a.w / 2, ay], p2 = [bx - s * b.w / 2, by]; const k = (p2[0] - p1[0]) * 0.5;
  return `M${p1[0]} ${p1[1]}C${p1[0] + k} ${p1[1]} ${p2[0] - k} ${p2[1]} ${p2[0]} ${p2[1]}`;
}

export function draw() {
  if (!view?.svg || !view.cv.isConnected) return;
  const svg = view.svg;
  svg.setAttribute('width', view.cv.scrollWidth); svg.setAttribute('height', view.cv.scrollHeight);
  const fam = view.hl ? new Set([view.hl, ...descendants(view.hl).map(n => n.id)]) : null;
  let h = '';
  const groupsLayout = view.layout === 'groups';
  for (const l of S.data.links) {
    const isHi = fam && (fam.has(l.from_id) || fam.has(l.to_id));
    if (groupsLayout && !isHi) continue; // groups view only shows lines on hover
    if (!isHi && !view.show.has(l.kind)) continue;
    const A = box(l.from_id), B = box(l.to_id);
    if (!A || !B) continue;
    h += `<path class="lk ${esc(l.kind)}${isHi ? ' hi' : ''}" d="${curve(A, B)}"/>`;
  }
  for (const [a, b] of view.trails) { const A = box(a), B = box(b); if (A && B) h += `<path class="trail" d="${curve(A, B)}"/>`; }
  h += '<path id="pp" d="" fill="none"/><circle id="pk" class="pkt" r="0"/>';
  svg.innerHTML = h;
  svg.classList.toggle('dimlinks', !!view.hl || !!view.player);
}

// ---------- hover / tap / click ----------
let tip;
const bound = new WeakSet();
// The page element is shared by every page, so these handlers only act while the map is shown.
const onMap = () => location.hash.startsWith('#/map') || location.hash === '' || location.hash === '#/';
function bindHover(root) {
  tip = tip || Object.assign(document.createElement('div'), { className: 'tip' });
  if (!tip.isConnected) document.body.append(tip);
  if (bound.has(root)) return;
  bound.add(root);
  let touchFocused = null;
  root.addEventListener('pointerover', (e) => {
    if (!onMap() || e.pointerType !== 'mouse' || view.player) return;
    const t = e.target.closest('[data-id]'); if (!t) return;
    showTip(t.dataset.id, e); focus(t.dataset.id);
  });
  root.addEventListener('pointermove', (e) => { if (onMap() && tip.style.display === 'block' && e.pointerType === 'mouse') placeTip(e); });
  root.addEventListener('pointerout', (e) => {
    if (!onMap()) return;
    const t = e.target.closest('[data-id]');
    if (t && !t.contains(e.relatedTarget)) { tip.style.display = 'none'; if (!view.player && e.pointerType === 'mouse') focus(null); }
  });
  root.addEventListener('click', (e) => {
    if (!onMap() || view.dragged) return;
    const fold = e.target.closest('[data-fold]');
    if (fold) {
      e.stopPropagation();
      const id = fold.dataset.fold;
      openSet.has(id) ? openSet.delete(id) : openSet.add(id);
      try { localStorage.setItem('atlas.map.open', JSON.stringify([...openSet])); } catch { /* private mode */ }
      return renderGroups($('#mapc', view.root));
    }
    const t = e.target.closest('[data-id]');
    if (!t) { if (touchFocused) { touchFocused = null; tip.style.display = 'none'; focus(null); } return; }
    const id = t.dataset.id;
    e.stopPropagation();
    if (view.pick) { view.pick.steps.push(id); t.animate([{ transform: 'scale(1.06)' }, { transform: 'scale(1)' }], 250); showPickBar(); return; }
    if (view.player) return;
    // On touch screens the first tap shows connections, the second opens details.
    const touch = e.pointerType === 'touch' || (e.pointerType === undefined && matchMedia('(hover: none)').matches);
    if (touch && touchFocused !== id) { touchFocused = id; focus(id); showTip(id, e); return; }
    touchFocused = null; tip.style.display = 'none';
    openItem(id);
  });
}
function showTip(id, e) {
  const n = node(id); if (!n) return;
  const par = n.parent_id ? node(n.parent_id) : null;
  tip.innerHTML = `<b>${esc(n.name)}</b>${n.vmid ? ` · ${esc(n.vmid)}` : ''}${par ? ` · in ${esc(par.name)}` : ''}<br>${esc(addr(n) || type(n.type_id).name)}<br>${esc(STATUS_LABEL[n.live?.status] || 'Unknown')}${n.live?.reason ? ` - ${esc(n.live.reason)}` : ''}<br><span style="opacity:.75">${related(id).size} connections · ${matchMedia('(hover: none)').matches ? 'tap again for details' : 'click for details'}</span>`;
  tip.style.display = 'block'; placeTip(e);
}
function placeTip(e) {
  let l = (e.clientX || 0) + 14, t = (e.clientY || 0) + 14;
  if (l + tip.offsetWidth > innerWidth - 8) l = e.clientX - tip.offsetWidth - 14;
  if (t + tip.offsetHeight > innerHeight - 8) t = e.clientY - tip.offsetHeight - 14;
  tip.style.left = `${Math.max(4, l)}px`; tip.style.top = `${Math.max(4, t)}px`;
}

export function focus(id) {
  if (!view?.cv) return;
  view.hl = id;
  const cv = view.cv;
  cv.classList.toggle('dimnodes', !!id);
  cv.querySelectorAll('.hl,.rel,.par').forEach(e => e.classList.remove('hl', 'rel', 'par'));
  if (id) {
    const mark = (nid, cls) => cv.querySelectorAll(`[data-id="${CSS.escape(nid)}"]`).forEach(e => { e.classList.add(cls); e.parentElement?.closest('[data-id]')?.classList.add('par'); });
    mark(id, 'hl');
    related(id).forEach(r => mark(r, 'rel'));
    descendants(id).forEach(k => mark(k.id, 'rel'));
    if (node(id)?.parent_id) mark(node(id).parent_id, 'par');
  }
  draw();
}
document.addEventListener('drawer-closed', () => { if (view && !view.player) focus(null); });

function applySearch() {
  if (!view?.cv) return;
  const q = view.q.trim().toLowerCase();
  // Workflows whose name (or steps) match: their items stay lit, and they are offered under the search box.
  const fl = q.length >= 2 ? S.data.flows.filter(f => flowMatches(f, q)) : [];
  const inFlows = new Set(fl.flatMap(f => (f.steps || []).map(st => st.node_id)));
  view.cv.querySelectorAll('[data-id]').forEach(el => {
    const n = node(el.dataset.id); if (!n) return;
    const text = [n.name, n.vmid, addr(n), n.description, n.type_id, ...(n.endpoints || []).map(e => `${e.host} ${e.port} ${e.url}`)].join(' ').toLowerCase();
    el.classList.toggle('fade', !!q && !text.includes(q) && !inFlows.has(n.id));
  });
  const box = view.root?.querySelector('#mqf');
  if (!box) return;
  const focused = document.activeElement?.id === 'mq';
  box.hidden = !fl.length || !focused;
  box.innerHTML = fl.length ? `<div class="fph">Workflows (${fl.length})</div>${fl.slice(0, 8).map(flowRow).join('')}${fl.length > 8 ? `<div class="fpm">…and ${fl.length - 8} more - type more words</div>` : ''}` : '';
}

const flowRow = (f) => `<button class="fprow" data-play="${esc(f.id)}">${icon('play', 12)}<span class="grow">${esc(f.name)}</span><span class="mut">${esc(flowWhere(f) || (f.steps || []).length + ' steps')}</span></button>`;

// ---------- workflow picker (one button, grouped list with its own search - stays tidy with 100 workflows) ----------
let pq = ''; const shut = new Set(); // search words and closed groups survive redraws
function setupFlowPicker(root) {
  const btn = root.querySelector('#fpick'), pop = root.querySelector('#fpop');
  const mq = root.querySelector('#mq'), mqf = root.querySelector('#mqf');
  const pick = (e) => { const b = e.target.closest('[data-play]'); if (!b) return false; e.preventDefault(); pop && (pop.hidden = true); mqf.hidden = true; startFlow(b.dataset.play); return true; };
  mqf.addEventListener('mousedown', pick);
  mq.addEventListener('focus', applySearch);
  mq.addEventListener('blur', () => setTimeout(() => { mqf.hidden = true; }, 150));
  if (!btn) return;
  const fill = () => {
    const list = S.data.flows.filter(f => !pq || flowMatches(f, pq));
    const groups = grouped(list);
    pop.querySelector('.fpl').innerHTML = groups.length ? groups.map(([id, label, fs]) => {
      const closed = shut.has(id) && !pq;
      return `<div class="fpg"><button class="fph" data-g="${id}">${icon(closed ? 'right' : 'down', 12)} ${esc(label)} <span class="mut">${fs.length}</span></button>${closed ? '' : fs.map(flowRow).join('')}</div>`;
    }).join('') : '<div class="fpm">Nothing matches</div>';
  };
  pop.innerHTML = `<label class="search">${icon('search', 14)}<input id="fpq" placeholder="Find a workflow" value="${esc(pq)}" autocomplete="off"></label><div class="fpl"></div><a class="fpm" href="#/flows">Open the Workflows page</a>`;
  const inp = pop.querySelector('#fpq');
  inp.oninput = () => { pq = inp.value; fill(); };
  btn.onclick = () => { pop.hidden = !pop.hidden; if (!pop.hidden) { fill(); inp.focus(); } };
  pop.addEventListener('click', (e) => {
    const g = e.target.closest('[data-g]'); if (g) { shut.has(g.dataset.g) ? shut.delete(g.dataset.g) : shut.add(g.dataset.g); return fill(); }
    pick(e);
  });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Escape') { pop.hidden = true; btn.focus(); } if (e.key === 'Enter') { const first = pop.querySelector('[data-play]'); if (first) { pop.hidden = true; startFlow(first.dataset.play); } } });
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !e.target.closest('.fpickw')) pop.hidden = true; });
}

/** Live status changed: update dots in place (no re-render, zoom stays). */
export function updateLive(id) {
  const n = node(id); if (!n || !view?.cv) return;
  view.cv.querySelectorAll(`[data-id="${CSS.escape(id)}"]`).forEach(el => {
    const d = el.querySelector(':scope > .dot, :scope > .gh > .dot, :scope > b > .dot') || (el.classList.contains('hn') ? el.querySelector('.dot') : null);
    if (d) d.className = `dot ${n.live?.status || 'unknown'}${n.live?.status === 'up' ? ' pulse' : ''}`;
  });
}

function centerOn(id) {
  const b = box(id); if (!b) return;
  if (view.layout === 'topology' && view.wrap) {
    view.S = Math.max(view.S, 0.85);
    view.TX = view.wrap.clientWidth / 2 - (b.x + b.w / 2) * view.S;
    view.TY = view.wrap.clientHeight / 2 - (b.y + b.h / 2) * view.S;
    view.cv.style.transition = 'transform .5s'; view.apply();
    setTimeout(() => { if (view.cv) view.cv.style.transition = ''; }, 520);
  } else view.cv.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// ---------- workflow player ----------
export function startFlow(fid) {
  const f = S.data.flows.find(x => x.id === fid);
  if (!f || !(f.steps || []).length) return;
  stopFlow();
  view.player = { f, i: 0, play: true, t: null, anim: null };
  let cap = document.getElementById('caption');
  if (!cap) { cap = document.createElement('div'); cap.id = 'caption'; cap.className = 'caption'; document.body.append(cap); }
  cap.innerHTML = `<span class="n" id="capn"></span><div class="t"><b id="capt"></b><span id="capd"></span></div><div class="ctl"><button class="iconbtn" id="cpv" aria-label="Back">${icon('prev', 16)}</button><button class="iconbtn" id="cpp" aria-label="Pause" style="background:var(--acc);color:var(--on-acc);border-color:var(--acc)">${icon('pause', 16)}</button><button class="iconbtn" id="cnx" aria-label="Next">${icon('next', 16)}</button><button class="iconbtn" id="cpx" aria-label="Stop">${icon('x', 16)}</button></div>`;
  cap.style.display = 'flex'; document.body.classList.add('flowplay');
  const setPlayIcon = () => { $('#cpp').innerHTML = icon(view.player.play ? 'pause' : 'play', 16); };
  $('#cpv').onclick = () => { view.player.play = false; setPlayIcon(); step(view.player.i - 1); };
  $('#cnx').onclick = () => { view.player.play = false; setPlayIcon(); step(view.player.i + 1); };
  $('#cpp').onclick = () => { const p = view.player; p.play = !p.play; setPlayIcon(); if (p.play) step(p.i >= p.f.steps.length - 1 ? 0 : p.i + 1); else clearTimeout(p.t); };
  $('#cpx').onclick = stopFlow;
  document.querySelectorAll('[data-play]').forEach(c => c.classList.toggle('on', c.dataset.play === fid));
  step(0);
}

function step(i) {
  const p = view.player; if (!p) return;
  const s = p.f.steps;
  if (i < 0 || i >= s.length) return;
  clearTimeout(p.t); cancelAnimationFrame(p.anim);
  const prevI = p.i; p.i = i;
  view.trails = [];
  for (let k = 1; k <= i; k++) if (s[k - 1].node_id !== s[k].node_id) view.trails.push([s[k - 1].node_id, s[k].node_id]);
  const cv = view.cv;
  cv.classList.add('dimnodes');
  cv.querySelectorAll('.hl,.rel,.par').forEach(e => e.classList.remove('hl', 'rel', 'par'));
  for (let k = 0; k <= i; k++) cv.querySelectorAll(`[data-id="${CSS.escape(s[k].node_id)}"]`).forEach(e => { e.classList.add(k === i ? 'hl' : 'rel'); e.parentElement?.closest('[data-id]')?.classList.add('par'); });
  view.hl = null;
  draw();
  centerOn(s[i].node_id);
  $('#capn').textContent = `${i + 1} / ${s.length}`;
  $('#capt').textContent = s[i].title || node(s[i].node_id)?.name || s[i].node_id;
  $('#capd').textContent = s[i].caption || node(s[i].node_id)?.name || '';
  if (i > 0 && s[i - 1].node_id !== s[i].node_id && (i === prevI + 1 || prevI === i)) {
    setTimeout(() => {
      const A = box(s[i - 1].node_id), B = box(s[i].node_id), pp = $('#pp'), pk = $('#pk');
      if (!A || !B || !pp) return;
      pp.setAttribute('d', curve(A, B));
      const L = pp.getTotalLength(), t0 = performance.now();
      const f = (t) => { const x = Math.min(1, (t - t0) / 900), e = x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2, pt = pp.getPointAtLength(L * e); pk.setAttribute('cx', pt.x); pk.setAttribute('cy', pt.y); pk.setAttribute('r', x < 1 ? 7 : 0); if (x < 1) p.anim = requestAnimationFrame(f); };
      p.anim = requestAnimationFrame(f);
    }, view.layout === 'topology' ? 520 : 50);
  }
  if (p.play) p.t = setTimeout(() => { if (p.i < s.length - 1) step(p.i + 1); else { p.play = false; $('#cpp').innerHTML = icon('refresh', 16); } }, 2800);
}

export function stopFlow() {
  if (!view?.player) { document.getElementById('caption')?.remove(); document.body.classList.remove('flowplay'); return; }
  clearTimeout(view.player.t); cancelAnimationFrame(view.player.anim);
  view.player = null; view.trails = [];
  document.getElementById('caption')?.remove(); document.body.classList.remove('flowplay');
  document.querySelectorAll('[data-play]').forEach(c => c.classList.remove('on'));
  focus(null);
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && view?.player) stopFlow(); });
addEventListener('resize', () => draw());

// ---------- "Pick from map" (used by the workflow editor) ----------
export function startPick(onDone) {
  view = view || {};
  view.pick = { steps: [], onDone };
  location.hash = '#/map/topology';
}
function showPickBar() {
  let b = document.getElementById('pickbar');
  if (!b) { b = document.createElement('div'); b.id = 'pickbar'; b.className = 'pickbar'; document.body.append(b); }
  b.innerHTML = `${icon('flow', 16)} Click the boxes in the order the work happens · <b>${view.pick.steps.length} step${view.pick.steps.length === 1 ? '' : 's'}</b> <button class="btn sm" id="pkdone">${icon('check', 14)} Done</button><button class="btn sm ghost" id="pkx" style="color:inherit">Cancel</button>`;
  $('#pkdone').onclick = () => { const p = view.pick; view.pick = null; b.remove(); p.onDone(p.steps); };
  $('#pkx').onclick = () => { view.pick = null; b.remove(); history.back(); };
}

export function leaveMap() { stopFlow(); tip && (tip.style.display = 'none'); document.getElementById('pickbar')?.remove(); if (view) view.cv = null; }
