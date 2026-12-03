// Small UI helpers: escaping, toasts, dialogs, the side drawer, forms built from field lists, formatting.
import { icon } from './icons.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let toastTimer;
export function toast(msg, err = false) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.textContent = msg; t.classList.toggle('err', err); t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), err ? 5000 : 2200);
}

export function showError(e) {
  toast(`${e.message}${e.hint ? ' - ' + e.hint : ''}`, true);
}

/** Open a dialog. `body` is HTML. Returns { el, close }. */
export function modal(body, { wide = false, onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap show';
  wrap.innerHTML = `<div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true">${body}</div>`;
  document.body.append(wrap);
  const close = () => { wrap.remove(); onClose?.(); document.removeEventListener('keydown', key); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', key);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  setTimeout(() => wrap.querySelector('input,select,textarea')?.focus(), 50);
  return { el: wrap.firstElementChild, close };
}

export function confirmBox(text, { ok = 'Yes', danger = false } = {}) {
  return new Promise((resolve) => {
    const m = modal(`<h2>Are you sure?</h2><p>${esc(text)}</p><div class="acts"><button class="btn" data-no>Cancel</button><button class="btn ${danger ? 'danger' : 'pri'}" data-yes>${esc(ok)}</button></div>`, { onClose: () => resolve(false) });
    m.el.querySelector('[data-yes]').onclick = () => { resolve(true); m.close(); };
    m.el.querySelector('[data-no]').onclick = () => m.close();
  });
}

// ---------- drawer ----------
export function openDrawer(html) {
  let d = $('#drawer'), s = $('#scrim');
  if (!d) {
    s = document.createElement('div'); s.id = 'scrim'; s.className = 'scrim';
    d = document.createElement('aside'); d.id = 'drawer'; d.className = 'drawer'; d.setAttribute('role', 'dialog');
    document.body.append(s, d);
    s.onclick = closeDrawer;
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && d.classList.contains('show')) closeDrawer(); });
  }
  d.innerHTML = html;
  d.classList.add('show'); s.classList.add('show');
  d.scrollTop = 0;
  return d;
}
export function closeDrawer() {
  $('#drawer')?.classList.remove('show'); $('#scrim')?.classList.remove('show');
  document.dispatchEvent(new CustomEvent('drawer-closed'));
}

// ---------- forms built from field lists (sources, channels, AI providers) ----------
export function fieldsHtml(fields, values = {}, secrets = {}) {
  return fields.map(f => {
    const v = values[f.key] ?? f.default ?? '';
    const help = f.help ? `<span class="h">${esc(f.help)}</span>` : '';
    if (f.type === 'bool') return `<label class="tog"><input type="checkbox" name="${f.key}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>${f.help ? `<div class="mut" style="font-size:12px;margin:2px 0 0 26px">${esc(f.help)}</div>` : ''}`;
    if (f.type === 'secret') return `<label class="f">${esc(f.label)}${f.required ? ' *' : ''}${help}<input class="in" type="password" autocomplete="new-password" name="${f.key}" placeholder="${secrets[f.key] ? '•••• saved - type to replace' : esc(f.placeholder || '')}"></label>`;
    if (f.type === 'select') return `<label class="f">${esc(f.label)}${help}<select class="in" name="${f.key}">${(f.options || []).map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`;
    if (f.type === 'textarea') return `<label class="f">${esc(f.label)}${help}<textarea class="in" name="${f.key}" placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea></label>`;
    // f.list: suggestions to pick from while typing (a searchable drop-down that still allows any value)
    const dl = f.list ? `<datalist id="dl-${f.key}">${f.list.map(o => `<option value="${esc(o)}"></option>`).join('')}</datalist>` : '';
    return `<label class="f">${esc(f.label)}${f.required ? ' *' : ''}${help}<input class="in" name="${f.key}" type="${f.type === 'number' ? 'number' : 'text'}" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}"${f.list ? ` list="dl-${f.key}" autocomplete="off"` : ''}>${dl}</label>`;
  }).join('');
}

export function readForm(root, fields) {
  const out = {};
  for (const f of fields) {
    const el = root.querySelector(`[name="${f.key}"]`);
    if (!el) continue;
    if (f.type === 'bool') out[f.key] = el.checked;
    else if (f.type === 'secret') { if (el.value) out[f.key] = el.value; }
    else out[f.key] = el.value;
  }
  return out;
}

// ---------- formatting ----------
export function ago(iso) {
  if (!iso) return '-';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
export function when(iso) { return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '-'; }
export function bytes(n) {
  if (n == null) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0; let v = n;
  while (v >= 1000 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
}
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
export const STATUS_LABEL = { up: 'Running', degraded: 'Needs a look', down: 'Down', unreachable: 'Unreachable', stopped: 'Stopped on purpose', missing: 'Missing', unknown: 'Unknown' };
export function statusDot(st, pulse = false) { return `<span class="dot ${esc(st || 'unknown')}${pulse && st === 'up' ? ' pulse' : ''}" title="${esc(STATUS_LABEL[st] || st)}"></span>`; }
export function actorLabel(a) {
  if (!a) return '-';
  const [kind, ...rest] = String(a).split(':');
  const who = rest.join(':');
  const ic = { user: 'user', system: 'settings', ai: 'spark', agent: 'cpu', token: 'key', setup: 'settings' }[kind] || 'info';
  // Plain words instead of the raw "system:discovery"; the raw name stays in the tooltip.
  const SYS = { discovery: 'Atlas (found it)', demo: 'Atlas', upgrade: 'Atlas (update)', import: 'import', setup: 'one-command setup', truenas: 'TrueNAS setup', proxmox: 'Proxmox setup' };
  const txt = kind === 'user' ? who : kind === 'system' ? (SYS[who] || 'Atlas') : kind === 'ai' ? `AI${who ? ` (${who})` : ''}` : kind === 'agent' ? `agent ${who}` : kind === 'token' ? `${who} (key)` : kind === 'setup' ? (SYS[who] || 'one-command setup') : a;
  return `<span class="actor" title="${esc(a)}">${icon(ic, 13)}<span>${esc(txt)}</span></span>`;
}
/** Copy text. The modern clipboard only works on https or localhost, so on a plain http://192.168.x.x
 *  address fall back to the old way (a hidden text box + the browser's copy command). */
export async function copyText(text) {
  try { if (window.isSecureContext && navigator.clipboard) { await navigator.clipboard.writeText(text); return true; } } catch { /* try the old way */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  (document.querySelector('.modal-wrap .modal') || document.body).append(ta);
  ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}
export function copyBtn(text) { return `<button class="iconbtn" style="width:26px;height:26px" data-copy="${esc(text)}" aria-label="Copy">${icon('copy', 14)}</button>`; }
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]'); if (!b) return;
  if (await copyText(b.dataset.copy)) toast('Copied'); else toast('Could not copy. Select the text and press Ctrl+C.', true);
});

export function spark(values, w = 200, h = 42) {
  const v = values.filter(x => x != null);
  if (v.length < 2) return `<svg class="spark" viewBox="0 0 ${w} ${h}"></svg>`;
  const mx = Math.max(...v) * 1.15 || 1;
  const pts = v.map((x, i) => `${(i / (v.length - 1) * w).toFixed(1)},${(h - x / mx * (h - 2)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polygon points="0,${h} ${pts} ${w},${h}"/><polyline points="${pts}"/></svg>`;
}

export function uptimeBar(list) {
  return `<div class="uptime" title="Each bar is one hour/day: green = all checks fine">${list.map(x => `<i class="${x.up == null ? 'none' : x.up >= 0.99 ? '' : x.up >= 0.9 ? 'mid' : 'bad'}" title="${esc(x.t)}: ${x.up == null ? 'no data' : Math.round(x.up * 100) + '% up'}"></i>`).join('')}</div>`;
}

/** Page buttons: ‹ Previous · Page 2 of 7 (163) · Next ›. data-page on the buttons. */
export function pager(pg, what = 'entries') {
  if (!pg || pg.pages <= 1) return pg?.total ? `<div class="pager mut">${pg.total} ${what}</div>` : '';
  return `<div class="pager"><button class="btn sm" data-page="${pg.page - 1}" ${pg.page <= 1 ? 'disabled' : ''}>‹ Previous</button><span class="mut">Page ${pg.page} of ${pg.pages} · ${pg.total} ${what}</span><button class="btn sm" data-page="${pg.page + 1}" ${pg.page >= pg.pages ? 'disabled' : ''}>Next ›</button></div>`;
}
