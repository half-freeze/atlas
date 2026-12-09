// Homelab Atlas web app: login, the page frame (sidebar / phone bar), and moving between pages.
import { api } from './api.js';
import { S, loadState, startLive, onChange, counts, can } from './state.js';
import { icon, logo } from './icons.js';
import { esc, toast, showError, $, closeDrawer } from './ui.js';
import { renderMap, updateLive, leaveMap, mapBusy, draw as drawLinks } from './views/map.js';
import { renderDashboard, renderKiosk, leaveKiosk, tickClocks, isEditing } from './views/dashboard.js';
import { renderFlows } from './views/flows.js';
import { renderTasks } from './views/tasks.js';
import { renderJobs } from './views/jobs.js';
import { renderAlerts, renderChanges, renderGuesses, renderMore,  renderDevices, renderNetwork } from './views/pages.js';
import { renderHelp } from './views/help.js';
import { renderSettings, SECTIONS } from './views/settings.js';
import { mountGuide } from './guide.js';
import { mountAsk } from './views/ask.js';

const root = document.getElementById('root');
let route = { name: '' };

function applyTheme() {
  document.documentElement.dataset.theme = localStorage.getItem('atlas-theme') || S.data?.settings?.general?.theme || 'fog';
}

function parseHash() {
  const [path, qs] = (location.hash.slice(1) || '/map').split('?');
  const parts = path.split('/').filter(Boolean);
  return { name: parts[0] || 'map', a: parts[1] || '', params: Object.fromEntries(new URLSearchParams(qs || '')) };
}

// ---------- first visit / login ----------
function setupPage() {
  root.innerHTML = `<div class="login"><form class="card" id="sf"><div class="row" style="gap:12px;margin-bottom:12px"><div style="width:44px;height:44px;border-radius:12px;background:var(--sec);display:grid;place-items:center">${logo(28)}</div><b class="brand-name" style="font-size:24px">Homelab Atlas</b></div>
    <h2 style="font-size:18px">Welcome! Let's set up the owner account.</h2><p class="mut">This account can change everything. You can add more people later.</p>
    <label class="f">Name of your homelab<input class="in" name="homelab_name" placeholder="e.g. Home lab" value="My homelab"></label>
    <label class="f">Your user name<input class="in" name="name" value="owner" required autocomplete="username"></label>
    <label class="f">Password (8+ characters)<input class="in" type="password" name="password" minlength="8" required autocomplete="new-password"></label>
    <button class="btn pri" style="width:100%;margin-top:16px">Create and start</button></form></div>`;
  $('#sf').onsubmit = async (e) => { e.preventDefault(); const f = e.target; try { await api('/api/setup', { method: 'POST', body: { name: f.name.value, password: f.password.value, homelab_name: f.homelab_name.value } }); boot(); } catch (err) { showError(err); } };
}
function loginPage() {
  root.innerHTML = `<div class="login"><form class="card" id="lf"><div class="row" style="gap:12px;margin-bottom:16px"><div style="width:44px;height:44px;border-radius:12px;background:var(--sec);display:grid;place-items:center">${logo(28)}</div><b class="brand-name" style="font-size:24px">Homelab Atlas</b></div>
    <label class="f">User name<input class="in" name="name" required autocomplete="username"></label>
    <label class="f">Password<input class="in" type="password" name="password" required autocomplete="current-password"></label>
    <button class="btn pri" style="width:100%;margin-top:16px">Log in</button><p class="mut" style="font-size:12px;margin-bottom:0">Forgot the password? See "Reset the owner password" in the README.</p></form></div>`;
  $('#lf').onsubmit = async (e) => { e.preventDefault(); const f = e.target; try { await api('/api/login', { method: 'POST', body: { name: f.name.value, password: f.password.value } }); boot(); } catch (err) { showError(err); } };
}

// ---------- frame ----------
// The dashboards in the left menu (only when there is more than one). Redrawn by itself when one is
// added, renamed or removed - no page reload needed.
const dashNav = () => { const dash = S.data.dashboards || []; return dash.length > 1 ? `<div class="navsec">Dashboards</div>${dash.map(d => `<a href="#/dashboard/${d.id}" data-nav="d:${d.id}">${icon('grid', 18)}${esc(d.name)}</a>`).join('')}` : ''; };
let lastDashNav = '';
function markNav() {
  const route = parseHash();
  const key = route.name === 'settings' ? (route.a === 'sources' ? 'settings:sources' : 'settings') : route.name === 'dashboard' && S.data.dashboards.length > 1 ? `d:${route.a || S.data.dashboards[0]?.id}` : route.name;
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.closest('.bottom') ? a.dataset.nav === route.name : a.dataset.nav === key));
}
function frame() {
  const c = counts();
  const alerts = S.data.alerts.length;
  const dash = S.data.dashboards;
  const navA = (href, ic, label, n, key, soft) => `<a href="${href}" data-nav="${key}">${icon(ic, 18)}${label}${n ? `<span class="cnt${soft ? ' soft' : ''}">${n}</span>` : ''}</a>`;
  root.innerHTML = `<div class="app">
    <aside class="side"><div class="brand"><div class="tile">${logo(25)}</div><div style="min-width:0"><b>Homelab Atlas</b><a class="ver" href="#/settings/system" title="Version - click for updates">v${esc(S.data.version || '')}${S.data.update_available ? ` · <span class="upd">${esc(S.data.update_available)} available</span>` : ''}</a></div></div>
      <nav class="nav">
        ${navA(`#/dashboard/${dash[0]?.id || ''}`, 'grid', 'Dashboard', 0, 'dashboard')}
        ${navA('#/map', 'map', 'Map', 0, 'map')}
        ${navA('#/flows', 'flow', 'Workflows', S.data.flows.length, 'flows', true)}
        ${navA('#/jobs', 'clock', 'Scheduled Jobs', S.data.jobs_failed || 0, 'jobs')}
        ${navA('#/tasks', 'list', 'Tasks', (S.data.tasks || []).filter(t => t.status !== 'done').length, 'tasks', true)}
        ${navA('#/alerts', 'bell', 'Alerts', alerts, 'alerts')}
        ${navA('#/changes', 'history', 'Changes', 0, 'changes')}
        ${navA('#/guesses', 'star', 'AI Guesses', c.guesses, 'guesses')}
        ${navA('#/network', 'shield', 'Network & Security', 0, 'network')}
        ${S.data.devices_unknown !== undefined && (S.data.sources || []).some(x => x.kind === 'pihole') ? navA('#/devices', 'wifi', 'Devices', S.data.devices_unknown, 'devices') : ''}
        <div id="navdash">${dashNav()}</div>
        ${can('settings') ? `<div class="navsec">Setup</div>${navA('#/settings', 'settings', 'Settings', S.data.errors_last_hour, 'settings')}` : ''}
        ${navA('#/help', 'info', 'Help', 0, 'help')}
      </nav>
      <div class="side-foot">${icon('user', 15)} ${esc(S.data.user.name)}<button id="theme" title="Change theme" aria-label="Change theme">${icon('sun', 16)}</button>${S.data.demo ? '' : `<button id="logout" title="Log out" aria-label="Log out">${icon('logout', 16)}</button>`}</div></aside>
    <main>
      <div class="mtop"><div style="width:30px;height:30px;border-radius:8px;background:rgba(255,255,255,.14);display:grid;place-items:center">${logo(20)}</div><b>Homelab Atlas</b><span class="grow"></span><button class="iconbtn" id="theme2" style="background:transparent;color:#fff;border-color:rgba(255,255,255,.3)" aria-label="Change theme">${icon('sun', 16)}</button></div>
      ${S.data.demo ? `<div class="banner">${icon('info', 15)} Demo mode - made-up homelab with moving numbers. Nothing is sent anywhere. To use your own homelab, start Atlas normally (npm start, or ATLAS_DEMO=0).</div>` : ''}
      ${!S.online ? `<div class="banner">${icon('warn', 15)} Can't reach the Atlas server - showing the last known map. Reconnecting…</div>` : ''}
      <div class="top"><h1 id="ptitle"></h1><span class="grow"></span><span id="ptools"></span></div>
      <div class="content" id="page"></div>
    </main>
    <nav class="bottom">
      <a href="#/map" data-nav="map">${icon('map', 20)}Map</a>
      <a href="#/dashboard/${dash[0]?.id || ''}" data-nav="dashboard">${icon('grid', 20)}Dashboard</a>
      <a href="#/flows" data-nav="flows">${icon('flow', 20)}Flows</a>
      <a href="#/alerts" data-nav="alerts">${icon('bell', 20)}Alerts${alerts ? `<span class="cnt">${alerts}</span>` : ''}</a>
      <a href="#/more" data-nav="more">${icon('menu', 20)}More${c.guesses ? `<span class="cnt">${c.guesses}</span>` : ''}</a>
    </nav></div>`;
  const cycle = () => { const order = ['fog', 'cream', 'lavender', 'dark']; const cur = document.documentElement.dataset.theme || 'fog'; const next = order[(order.indexOf(cur) + 1) % order.length]; localStorage.setItem('atlas-theme', next); applyTheme(); toast(`Theme: ${next}`); drawLinks(); };
  $('#theme').onclick = cycle; $('#theme2').onclick = cycle;
  $('#logout')?.addEventListener('click', async () => { await api('/api/logout', { method: 'POST' }); location.hash = ''; boot(); });
  lastDashNav = dashNav();
  mountAsk();
  mountGuide();
}

const TITLES = { map: 'Map', dashboard: 'Dashboard', flows: 'Workflows', jobs: 'Scheduled Jobs', alerts: 'Alerts', changes: 'Changes', guesses: 'AI Guesses', devices: 'Devices', tasks: 'Tasks', network: 'Network & Security', settings: 'Settings', more: 'More', help: 'Help' };

let lastHash;
let lastMapSig = '';
const mapSig = () => JSON.stringify([S.data.nodes.map(n => [n.id, n.name, n.category_id, n.parent_id, n.confirmed, n.access, n.type_id, n.vmid, (n.endpoints || [])[0]?.host]), S.data.categories.map(c => [c.id, c.name, c.sort_order]), S.data.flows.map(f => [f.id, f.name]), S.data.links.length]);

function show() {
  if (parseHash().name === 'map') lastMapSig = mapSig();
  const prev = route;
  route = parseHash();
  // Going to another page closes an open item panel (a live refresh of the same page keeps it).
  if (lastHash !== undefined && location.hash !== lastHash) closeDrawer();
  lastHash = location.hash;
  if (prev.name === 'map' && route.name !== 'map') leaveMap();
  if (prev.name === 'kiosk' && route.name !== 'kiosk') { leaveKiosk(); applyTheme(); frame(); }
  if (route.name === 'kiosk') { leaveMap(); document.getElementById('askfab')?.remove(); document.getElementById('ask')?.remove(); return renderKiosk(root, route.a); }
  if (!document.getElementById('page')) frame();
  const page = document.getElementById('page');
  updateBadges(); markNav();
  const sec = SECTIONS.find(s => s[0] === route.a);
  document.getElementById('ptitle').textContent = route.name === 'settings' && sec ? `Settings · ${sec[1]}` : TITLES[route.name] || 'Atlas';
  document.title = `${TITLES[route.name] || 'Atlas'} · Homelab Atlas`;
  try {
    switch (route.name) {
      case 'map': return renderMap(page, { layout: route.a === 'topology' ? 'topology' : 'groups', params: route.params });
      case 'dashboard': return renderDashboard(page, route.a);
      case 'flows': return renderFlows(page);
      case 'jobs': return renderJobs(page).catch(showError);
      case 'alerts': return renderAlerts(page).catch(showError);
      case 'changes': return renderChanges(page, route.params);
      case 'guesses': return renderGuesses(page);
      case 'devices': return renderDevices(page, route.params).catch(showError);
      case 'network': return renderNetwork(page).catch(showError);
      case 'tasks': return renderTasks(page, route.params);
      case 'settings': return renderSettings(page, route.a, route.params);
      case 'more': return renderMore(page);
      case 'help': return renderHelp(page);
      default: location.hash = '#/map';
    }
  } catch (e) { console.error(e); page.innerHTML = `<div class="hint err">${esc(e.message)}</div>`; }
}

let liveStarted = false;
let refreshTimer = null;
async function boot() {
  try {
    const hash = parseHash();
    if (hash.name === 'kiosk' && hash.params.t) {
      await api('/api/kiosk-login', { method: 'POST', body: { token: hash.params.t } });
      history.replaceState(null, '', `#/kiosk/${hash.a}`);
    }
    const s = await api('/api/session');
    if (s.setup) return setupPage();
    if (!s.user) return loginPage();
    await loadState();
    applyTheme();
    root.innerHTML = '';
    if (!liveStarted) {
      liveStarted = true;
      startLive();
      onChange((kind, detail) => {
        if (kind === 'live' && route.name === 'map') return updateLive(detail.id);
        if (kind === 'online') { if (route.name !== 'kiosk') { frame(); show(); } return; }
        if (['state', 'alerts', 'flow', 'source'].includes(kind) || kind === 'live') {
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(() => {
            // The map only redraws when what it shows changed (an edit, a new item) - not for every live tick.
            if (route.name === 'map' && !document.querySelector('.modal-wrap') && !mapBusy()) {
              const sig = mapSig();
              if (sig !== lastMapSig) { lastMapSig = sig; const sc = [document.scrollingElement.scrollTop, document.getElementById('page')?.scrollTop || 0]; show(); requestAnimationFrame(() => { document.scrollingElement.scrollTop = sc[0]; const pg = document.getElementById('page'); if (pg) pg.scrollTop = sc[1]; }); }
              updateBadges(); return;
            }
            if (['map', 'devices', 'network', 'tasks', 'help', 'jobs'].includes(route.name) || document.querySelector('.modal-wrap') || (route.name === 'settings' && ['logs', 'general', 'health', 'notifications', 'ai', 'data', 'system', 'users', 'backup', 'categories', 'dashboards'].includes(route.a))) { updateBadges(); return; }
            if (route.name === 'dashboard' && isEditing()) return;
            if (route.name === 'kiosk') return renderKiosk.redraw?.();
            updateBadges(); show();
          }, kind === 'flow' ? 50 : 800);
        }
      });
      addEventListener('hashchange', show);
      addEventListener('atlas:badges', updateBadges); // a page that loaded fresher data (e.g. Alerts) asks the menu to follow
      // back to a tab that slept in the background: catch up on anything a sleeping tab missed
      document.addEventListener('visibilitychange', () => { if (!document.hidden) loadState().then(updateBadges).catch(() => {}); });
      setInterval(tickClocks, 15000);
    }
    show();
  } catch (e) {
    if (e.status === 401) return loginPage();
    root.innerHTML = `<div class="login"><div class="card"><h2>Atlas could not start</h2><p class="mut">${esc(e.message)}</p><button class="btn pri" onclick="location.reload()">Try again</button></div></div>`;
  }
}

function updateBadges() {
  const c = counts();
  const nd = document.getElementById('navdash'); const html = dashNav();
  if (nd && html !== lastDashNav) { nd.innerHTML = html; lastDashNav = html; markNav(); }
  const set = (sel, n) => document.querySelectorAll(sel).forEach(a => { let b = a.querySelector('.cnt'); if (!n) { b?.remove(); return; } if (!b) { b = document.createElement('span'); b.className = 'cnt'; a.append(b); } b.textContent = n; });
  // Alerts: only the ones nobody has marked as seen (open ones that were seen stay on the Alerts page).
  const unseen = (S.data.alerts || []).filter(x => !x.acked_by);
  set('.nav [data-nav=alerts], .bottom [data-nav=alerts]', unseen.length);
  document.querySelectorAll('.nav [data-nav=alerts] .cnt, .bottom [data-nav=alerts] .cnt').forEach(b => b.classList.toggle('crit', unseen.some(x => x.severity === 'critical')));
  set('.nav [data-nav=guesses], .bottom [data-nav=more]', c.guesses);
  set('.nav [data-nav=devices]', S.data.devices_unknown || 0);
  set('.nav [data-nav=settings]', S.data.errors_last_hour || 0); // errors that are still a problem
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // After an update the new service worker takes over; reload once so the new version shows.
  let reloading = false; const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloading) { reloading = true; location.reload(); } });
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(reg => {
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('New version - reload the page to use it'); }); });
  }).catch(() => {});
}
boot();
