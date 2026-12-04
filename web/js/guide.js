// First-time setup guide: points at the real button on the real page, says what to fill or where to
// paste, and moves on by itself when Atlas sees the step is done. Seven steps, each can be skipped;
// "Later" keeps the place. Only the owner sees it (the steps are all in Settings).
import { S, can, counts, loadState } from './state.js';
import { api } from './api.js';
import { icon } from './icons.js';
import { esc } from './ui.js';

// A schematic of the Proxmox web page (not a screenshot): where the node and ">_ Shell" are.
const PVE_PIC = `<svg viewBox="0 0 320 150" class="gpic" role="img" aria-label="Proxmox web page: click your node in the left tree, then Shell at the top right">
  <rect x="1" y="1" width="318" height="148" rx="8" fill="var(--card2)" stroke="var(--line2)"/>
  <rect x="1" y="1" width="318" height="22" rx="8" fill="var(--sec)" opacity=".85"/><text x="10" y="16" font-size="10" fill="var(--card)">Proxmox web page</text>
  <rect x="8" y="30" width="92" height="112" rx="4" fill="var(--card)" stroke="var(--line2)"/>
  <text x="14" y="45" font-size="9" fill="var(--mut)">Datacenter</text>
  <rect x="18" y="51" width="76" height="16" rx="3" fill="none" stroke="var(--acc)" stroke-width="2"/><text x="24" y="62" font-size="9" font-weight="700" fill="var(--ink)">your node</text>
  <text x="30" y="80" font-size="8" fill="var(--mut)">100 (VM)</text><text x="30" y="93" font-size="8" fill="var(--mut)">112 (CT)</text><text x="30" y="106" font-size="8" fill="var(--mut)">local</text>
  <text x="56" y="128" font-size="11" font-weight="700" fill="var(--acc)">1</text>
  <rect x="108" y="30" width="204" height="18" rx="3" fill="var(--card)" stroke="var(--line2)"/>
  <rect x="246" y="32" width="62" height="14" rx="3" fill="none" stroke="var(--acc)" stroke-width="2"/><text x="252" y="42" font-size="9" font-weight="700" fill="var(--ink)">&gt;_ Shell</text>
  <text x="232" y="43" font-size="11" font-weight="700" fill="var(--acc)">2</text>
  <rect x="108" y="54" width="204" height="88" rx="3" fill="#10232a"/>
  <text x="116" y="72" font-size="9" fill="#9fd3c7" font-family="monospace">root@pve:~# </text><rect x="176" y="64" width="6" height="10" fill="#9fd3c7"/>
  <text x="116" y="96" font-size="9" fill="#cfe" opacity=".9">3  click here, Ctrl+Shift+V,</text><text x="128" y="110" font-size="9" fill="#cfe" opacity=".9">then press Enter</text>
</svg>`;

const has = (sel) => { const el = document.querySelector(sel); return el && el.offsetParent !== null ? el : null; };
const set = () => S.data?.settings || {};
const proxmoxOk = () => (S.data.sources || []).some(s => s.kind === 'proxmox' && s.state?.status === 'ok');

/** The steps. Each: where to go, when it is done, and hints - the LAST hint whose target is on screen wins,
 *  so the guide follows along as dialogs open, without counting clicks. */
const STEPS = [
  { id: 'general', title: 'Name your homelab', route: '#/settings/general',
    done: () => !!set().general?.location?.name,
    intro: 'Give your homelab a name and your city (for the weather and the time of day).',
    hints: [
      ['#gf input[name=name]', 'Type a name for your homelab in <b>Homelab name</b>. Then type your city in <b>Location</b> and click <b>Find</b>.'],
      ['#cities .chip', 'Click your city in the list.'],
      ['#cities .chip.on', 'Now click <b>Save</b> at the bottom of the box.', '#gf .btn.pri'],
    ] },
  { id: 'proxmox', title: 'Connect Proxmox', route: '#/settings/sources', skipLabel: 'I don\'t use Proxmox',
    done: proxmoxOk,
    intro: 'Atlas reads Proxmox to draw your VMs and containers. It only gets a read-only key.',
    hints: [
      ['#spve', 'Click <b>Connect Proxmox with one command</b>.'],
      ['#sf1 .btn.pri', 'Leave the address as it is. Tick <b>Also install the atlas-agent on the Proxmox host</b> (recommended). Then click <b>Make the command</b>.'],
      ['#sres [data-copy]', `Click this <b>copy</b> button. Then open your Proxmox web page in another tab:<ol><li>click your <b>node name</b> in the left tree (under Datacenter)</li><li>click <b>&gt;_ Shell</b> at the top right</li><li>click inside the black window, press <b>Ctrl+Shift+V</b>, then <b>Enter</b></li></ol>${PVE_PIC}Come back here - this turns green by itself.`],
    ] },
  { id: 'agents', title: 'Put the agent in your machines', route: '#/settings/agents',
    done: () => (S.data.nodes || []).some(n => n.agent_source && n.type_id !== 'host'),
    intro: 'The agent is a small script that reports disks, failed services, Docker containers, open ports and scheduled jobs. It only reports - Atlas never sends it commands.',
    hints: () => [
      [proxmoxOk() ? '#abulk' : '#aone', proxmoxOk() ? 'Click <b>All containers on a Proxmox host</b> - one command puts the agent in every container.' : 'Click <b>One Linux machine</b> to put the agent on a Docker host, VM or Raspberry Pi.'],
      ['#sf1 .btn.pri', 'Click <b>Make the command</b>.'],
      ['#sres [data-copy]', proxmoxOk() ? `Click <b>copy</b>, then paste it in the <b>same Proxmox Shell</b> as before and press <b>Enter</b>.${PVE_PIC}` : 'Click <b>copy</b>, open a terminal on that machine as root, paste it and press <b>Enter</b>.'],
    ] },
  { id: 'guesses', title: 'Check what Atlas found', route: '#/guesses',
    done: () => counts().guesses === 0,
    intro: 'Everything Atlas found by itself is an <b>AI guess</b> until you confirm it. Guesses you leave alone are confirmed after 14 days.',
    hints: [
      ['#call', 'Have a quick look. If it looks right, click <b>Confirm all</b>. You can still edit any item later.'],
      ['.modal-wrap.show [data-yes]', 'Click <b>Confirm all</b>.'],
    ] },
  { id: 'alerts', title: 'Get alerts on your phone', route: '#/settings/notifications', manual: true,
    done: () => (S.data.channels || []).length > 0,
    intro: 'When something goes down, Atlas tells you. Pick the app you already use.',
    hints: [
      ['#cadd', 'Click <b>Add channel</b>.'],
      ['#ck', 'Pick <b>ntfy</b> (a free phone app) or <b>Telegram</b>. Follow the steps in the box, fill the fields, then click <b>Save</b>.'],
      ['[data-test]', 'Click <b>Send test message</b> and check your phone. When it arrives, click <b>It arrived</b> below.'],
    ] },
  { id: 'updates', title: 'Easy updates', route: '#/settings/system',
    done: () => !!set().system?.update_source,
    intro: 'Atlas checks for new versions and can update itself with one button.',
    hints: [
      ['#usf input[name=src]', 'In <b>Where Atlas is installed from</b>, type <span class="mono">https://github.com/half-freeze/atlas</span> (or your own copy), then click <b>Save</b>.'],
    ] },
  { id: 'finish', title: 'All set', route: '#/map', last: true,
    done: () => false,
    intro: 'Your map fills in by itself from now on. Extras, when you want them:',
    hints: [] },
];
const EXTRAS = [['#/settings/sources', 'TrueNAS', 'one command, like Proxmox'], ['#/settings/sources', 'Cloudflare, Tailscale, Pi-hole, CrowdSec', 'Add source by hand'], ['#/settings/ai', 'AI', 'answers questions and describes new things'], ['#/settings/dashboards', 'A wall tablet', 'kiosk link, night mode'], ['#/help', 'Help', 'search any question']];

let box = null, ring = null, timer = null, shownKey = '', g = null, busy = false;

const state = () => ({ state: 'off', step: 0, skipped: [], ...(set().guide || {}) });
async function save(patch) {
  g = { ...state(), ...patch };
  S.data.settings.guide = g; // show at once; the server copy follows
  try { await api('/api/settings', { method: 'PUT', body: { guide: g } }); } catch { /* the guide is a helper - never block on it */ }
}

/** Start (or continue) the guide. from = 0 restarts from step 1. */
export async function startGuide(from = null) {
  if (!can('settings')) return;
  await save({ state: 'active', ...(from !== null ? { step: from, skipped: [] } : {}) });
  shownKey = ''; go(true);
}

/** Called once after login: a fresh install starts the guide by itself; one paused with Later shows a small button. */
export function mountGuide() {
  if (!can('settings') || S.data.demo) return;
  const st = state();
  const fresh = !set().guide && !(S.data.sources || []).length && !(S.data.nodes || []).some(n => n.agent_source);
  if (fresh) return startGuide(0);
  if (st.state === 'active' || st.state === 'later') go(st.state === 'active');
}

function stepDone(i) { try { return STEPS[i].done(); } catch { return false; } }
function hintsOf(s) { return typeof s.hints === 'function' ? s.hints() : s.hints; }

function go(navigate) {
  g = state();
  clearInterval(timer);
  if (g.state === 'later') return drawPill();
  if (g.state !== 'active') return stop();
  // already-done steps are passed over (with a tick in the list)
  let i = g.step || 0;
  while (i < STEPS.length - 1 && !STEPS[i].manual && stepDone(i)) i++;
  if (i !== g.step) save({ step: i });
  if (navigate && !location.hash.startsWith(STEPS[i].route)) location.hash = STEPS[i].route;
  tick(); timer = setInterval(tick, 600);
}

function stop() { clearInterval(timer); box?.remove(); ring?.remove(); document.getElementById('gpill')?.remove(); box = ring = null; shownKey = ''; }

function drawPill() {
  stop();
  const i = state().step || 0;
  const p = document.createElement('button');
  p.id = 'gpill'; p.className = 'gpill';
  p.innerHTML = `${icon('rocket', 15)}<span>Continue setup · ${i + 1} of ${STEPS.length}</span>`;
  p.onclick = () => startGuide();
  document.body.append(p);
}

function tick() {
  if (busy || !S.data) return;
  g = state();
  const i = Math.min(g.step || 0, STEPS.length - 1), s = STEPS[i];
  // done by itself → next step (a short "Done" first, so it does not jump away under the mouse)
  if (!s.manual && !s.last && stepDone(i)) { busy = true; flashDone(s); setTimeout(() => { busy = false; document.querySelectorAll('.modal-wrap [data-close]').forEach(b => b.click()); save({ step: i + 1 }).then(() => go(true)); }, 1400); return; }
  const onPage = location.hash.startsWith(s.route);
  let hint = null, target = null;
  if (onPage) for (const h of hintsOf(s)) { const el = has(h[0]); if (el) { hint = h; target = h[2] ? has(h[2]) || el : el; } }
  const key = `${i}|${onPage}|${hint ? hint[0] : ''}|${s.manual && stepDone(i)}`;
  if (key !== shownKey) { shownKey = key; drawCard(i, onPage, hint); }
  placeRing(target);
}

function drawCard(i, onPage, hint) {
  const s = STEPS[i];
  if (!box) { box = document.createElement('div'); box.id = 'guide'; box.className = 'guide'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Setup guide'); document.body.append(box); }
  const dots = STEPS.map((x, j) => `<span class="gdot ${j < i ? (g.skipped?.includes(x.id) ? 'skip' : 'ok') : j === i ? 'now' : ''}" title="${esc(x.title)}"></span>`).join('');
  const body = s.last
    ? `<ul class="gextras">${EXTRAS.map(([h, a, b]) => `<li><a href="${h}">${esc(a)}</a> <span class="mut">- ${esc(b)}</span></li>`).join('')}</ul><p class="mut" style="margin:6px 0 0">This guide is always in <b>Help → Setup guide</b>.</p>`
    : !onPage ? `<p>${s.intro}</p>`
    : hint ? `<p class="gintro mut">${s.intro}</p><div class="gdo">${hint[1]}</div>`
    : `<p>${s.intro}</p><p class="mut">Waiting for the page…</p>`;
  const manualDone = s.manual && stepDone(i);
  box.innerHTML = `<div class="gh">${icon('rocket', 15)}<b>Setup guide</b><span class="mut">Step ${i + 1} of ${STEPS.length}</span><button class="iconbtn" data-g="later" aria-label="Later" title="Later - keep my place">${icon('minus', 14)}</button></div>
    <div class="gdots">${dots}</div>
    <h3>${esc(s.title)}</h3>${body}
    <div class="gacts">
      ${i > 0 && !s.last ? `<button class="btn sm ghost" data-g="back">Back</button>` : ''}<span class="grow"></span>
      ${s.last ? `<button class="btn sm" data-g="restart">Start again</button><button class="btn pri sm" data-g="finish">Open the map</button>`
        : `${!onPage ? `<button class="btn pri sm" data-g="goto">Take me there</button>` : ''}${manualDone ? `<button class="btn pri sm" data-g="next">${icon('check', 13)} It arrived</button>` : `<button class="btn sm" data-g="skip">${esc(s.skipLabel || 'Skip this step')}</button>`}`}
    </div>
    ${s.last ? '' : `<button class="glink" data-g="off">Close the guide - I'll set things up myself</button>`}`;
  box.onclick = onClick;
}

async function onClick(e) {
  const b = e.target.closest('[data-g]'); if (!b) return;
  const i = state().step || 0, s = STEPS[i];
  switch (b.dataset.g) {
    case 'later': await save({ state: 'later' }); return go(false);
    case 'off': await save({ state: 'off' }); return stop();
    case 'goto': location.hash = s.route; return;
    case 'back': await save({ step: Math.max(0, i - 1) }); shownKey = ''; location.hash = STEPS[Math.max(0, i - 1)].route; return;
    case 'skip': await save({ step: i + 1, skipped: [...new Set([...(state().skipped || []), s.id])] }); shownKey = ''; return go(true);
    case 'next': await save({ step: i + 1 }); shownKey = ''; return go(true);
    case 'restart': return startGuide(0);
    case 'finish': await save({ state: 'done' }); stop(); location.hash = '#/map'; await loadState(); return;
  }
}

function flashDone(s) {
  placeRing(null);
  if (!box) return;
  box.querySelector('.gacts')?.remove(); box.querySelector('.glink')?.remove();
  box.querySelector('h3')?.insertAdjacentHTML('afterend', `<div class="gdone">${icon('check', 16)} Done - ${esc(s.title)}</div>`);
}

function placeRing(el) {
  if (!el) { ring?.classList.remove('on'); position(null); return; }
  if (!ring) { ring = document.createElement('div'); ring.className = 'gring'; document.body.append(ring); }
  const r = el.getBoundingClientRect();
  if (r.bottom < 0 || r.top > innerHeight) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  Object.assign(ring.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
  ring.classList.add('on');
  position(r);
}

/** The card sits beside the highlighted button (below if there is room, else above); on a phone it docks at the bottom. */
function position(r) {
  if (!box) return;
  if (innerWidth < 700) { box.classList.add('dock'); box.style.cssText = ''; return; }
  if (!r) { box.classList.remove('dock'); box.style.cssText = ''; return; } // bottom-left corner
  box.classList.remove('dock');
  const gap = 14;
  // inside a dialog: sit beside the dialog so its own text stays readable
  const dlg = document.querySelector('.modal-wrap .modal');
  if (dlg) {
    const d = dlg.getBoundingClientRect();
    const right = innerWidth - d.right - gap * 2, left = d.left - gap * 2;
    const room = Math.max(right, left);
    if (room >= 250) {
      const w = Math.min(360, room);
      box.style.cssText = `width:${w}px;bottom:auto;top:${Math.max(10, Math.min(r.top - 40, innerHeight - box.offsetHeight - 10))}px;left:${right >= left ? d.right + gap : d.left - gap - w}px`;
      return;
    }
    box.classList.add('dock'); box.style.cssText = ''; return;
  }
  box.style.width = '';
  const w = box.offsetWidth, h = box.offsetHeight;
  let top = r.bottom + gap; if (top + h > innerHeight - 10) top = Math.max(10, r.top - gap - h);
  let left = Math.min(Math.max(10, r.left), innerWidth - w - 10);
  // never cover the button itself
  if (top < r.bottom && top + h > r.top) { left = r.right + gap + w < innerWidth ? r.right + gap : Math.max(10, r.left - gap - w); top = Math.min(Math.max(10, r.top), innerHeight - h - 10); }
  box.style.bottom = 'auto'; box.style.left = `${left}px`; box.style.top = `${top}px`;
}

addEventListener('resize', () => { shownKey = ''; });
