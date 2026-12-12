// Settings: everything is set here - sources and their keys, notifications, AI providers, users, logs, backups.
import { S, can, loadState } from '../state.js';
import { api } from '../api.js';
import { icon, ICON_NAMES } from '../icons.js';
import { esc, modal, toast, showError, confirmBox, fieldsHtml, readForm, ago, when, actorLabel, copyBtn, $ } from '../ui.js';
import { categoryForm } from './items.js';

export const SECTIONS = [
  ['general', 'General', 'settings'], ['sources', 'Sources', 'plug'], ['agents', 'Agents', 'cpu'], ['health', 'Health Checks', 'gauge'], ['notifications', 'Notifications', 'bell'],
  ['ai', 'AI Providers & Models', 'spark'], ['categories', 'Categories & Types', 'layers'], ['dashboards', 'Dashboards & Widgets', 'grid'],
  ['data', 'Data & Git', 'save'], ['users', 'Users & Access', 'user'], ['logs', 'System Log', 'list'], ['backup', 'Backup & Restore', 'download'], ['system', 'System', 'cpu'],
];

const ok = (t = 'Healthy') => `<span class="badge-ok">${icon('check', 13)} ${t}</span>`;
const bad = (t = 'Error') => `<span class="badge-err">${icon('warn', 13)} ${t}</span>`;
const set = () => S.data.settings;
async function saveSettings(patch) { try { await api('/api/settings', { method: 'PUT', body: patch }); toast('Saved'); await loadState(); } catch (e) { showError(e); } }

export function renderSettings(root, section = '', params = {}) {
  if (!can('settings')) { root.innerHTML = '<div class="empty"><b>Only the owner can change settings</b></div>'; return; }
  if (section === 'guesses') { location.replace('#/settings/ai'); return; }
  const sec = SECTIONS.find(s => s.at === section || s[0] === section) ? section : '';
  root.innerHTML = `<div style="display:grid;grid-template-columns:${sec ? '220px 1fr' : '1fr'};gap:18px" class="setgrid">
    <nav class="${sec ? 'setnav' : ''}" style="${sec ? '' : 'display:none'}">${SECTIONS.map(([k, l, ic]) => `<a class="btn ghost ${k === sec ? 'on' : ''}" style="width:100%;justify-content:flex-start;margin-bottom:2px" href="#/settings/${k}">${icon(ic, 16)} ${l}${k === 'logs' && S.data.errors_last_hour ? `<span class="pill pub" style="margin-left:auto">${S.data.errors_last_hour}</span>` : ''}</a>`).join('')}</nav>
    <div id="sv"></div></div>
    <style>@media (max-width: 899px){ .setgrid{grid-template-columns:1fr!important} .setnav{display:none!important} }</style>`;
  const v = $('#sv', root);
  if (!sec) {
    v.innerHTML = `<div class="cards">${SECTIONS.map(([k, l, ic]) => `<a class="card row set-tile" href="#/settings/${k}">${icon(ic, 22)}<div style="min-width:0"><b>${l}</b><div class="mut" style="font-size:12.5px">${DESC[k]}</div></div>${k === 'logs' && S.data.errors_last_hour ? `<span class="pill pub" style="margin-left:auto">${S.data.errors_last_hour} errors</span>` : ''}</a>`).join('')}</div>`;
    return;
  }
  ({ general, sources, agents, health, notifications, ai, categories, dashboards, data, users, logs, audit, backup, system })[sec](v, params);
}
const DESC = { agents: 'Machines with no API (VMs, Windows PCs, a Pi) report their health', general: 'Name, theme, location, time zone', sources: 'Proxmox, TrueNAS, Docker, Coolify, Tailscale, Cloudflare, Pi-hole…', health: 'How often to check, disks, certificates, backups, quiet windows', notifications: 'ntfy, Telegram, Discord, email, webhooks, Apprise', ai: 'Ollama, OpenAI-compatible, Anthropic, Gemini - or off, and what happens to AI guesses', categories: 'Groups on the map and kinds of things', dashboards: 'Rotation, night mode, kiosk links for tablets', data: 'Data folder, git history, export and import', users: 'Accounts, API tokens, kiosk tokens', logs: 'What happened and what went wrong', audit: 'Who changed what', backup: 'Download or restore everything', system: 'Version, health of Atlas itself, restart' };
const title = (t, d) => `<h2 style="font-size:20px">${t}</h2>${d ? `<p class="mut" style="margin:4px 0 14px">${d}</p>` : ''}`;

// ---------- General ----------
function general(v) {
  const g = set().general || {};
  v.innerHTML = `${title('General')}<form class="card set-card" id="gf">
    <label class="f">Homelab name<input class="in" name="name" value="${esc(g.name || '')}"></label>
    <label class="f">Theme<span class="h">Each theme follows the 60 / 30 / 10 colour rule. You can also switch from the sidebar.</span><select class="in" name="theme">${[['fog', 'Fog grey · Ocean teal · Coral (default)'], ['cream', 'Cream · Navy · Orange'], ['lavender', 'Lavender mist · Indigo · Aqua'], ['dark', 'Dark']].map(([k, l]) => `<option value="${k}" ${g.theme === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="f">Language<select class="in" name="language"><option value="en">English</option><option value="ms" disabled>Bahasa Melayu (coming soon)</option></select></label>
    <label class="f">Time zone<span class="h">e.g. Europe/London, America/New_York, Asia/Tokyo. Used for quiet hours and schedules.</span><input class="in" name="timezone" value="${esc(g.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)}"></label>
    <label class="f">Location for the weather widget<span class="h">Type a city and pick it from the list.</span><div class="row"><input class="in grow" id="city" value="${esc(g.location?.name || '')}" placeholder="e.g. Kuala Lumpur"><button type="button" class="btn" id="find">Find</button></div></label>
    <div id="cities" class="chips" style="margin-top:8px"></div>
    <div class="acts" style="justify-content:flex-start"><button class="btn pri">${icon('save', 15)} Save</button></div></form>`;
  let loc = g.location || {};
  v.querySelector('#find').onclick = async () => {
    try { const r = await api(`/api/widgets/geocode?name=${encodeURIComponent(v.querySelector('#city').value)}`); v.querySelector('#cities').innerHTML = (r.results || []).map((x, i) => `<button type="button" class="chip" data-i="${i}">${esc(x.name)}</button>`).join('') || '<span class="mut">No match</span>'; v.querySelector('#cities').onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; loc = r.results[b.dataset.i]; v.querySelector('#city').value = loc.name; v.querySelectorAll('#cities .chip').forEach(x => x.classList.toggle('on', x === b)); }; } catch (e) { showError(e); }
  };
  v.querySelector('#gf').onsubmit = (e) => { e.preventDefault(); const f = e.target; localStorage.removeItem('atlas-theme'); saveSettings({ general: { name: f.name.value, theme: f.theme.value, language: f.language.value, timezone: f.timezone.value, location: loc } }).then(() => { document.documentElement.dataset.theme = f.theme.value; }); };
}

// ---------- Sources ----------
// ---------- one-command setup (Pulse-style) ----------
const isLoopback = (u) => /^https?:\/\/(localhost|127\.|\[::1\])/i.test(u);
export function setupDialog(kind, { onDone, bulk = false } = {}) {
  const pve = kind === 'proxmox', tns = kind === 'truenas';
  const m = modal(`<h2>${pve ? 'Connect Proxmox with one command' : tns ? 'Connect TrueNAS with one command' : bulk ? 'Put the agent in all containers at once' : 'Set up a Linux machine with one command'}</h2>
    <p class="mut" style="margin-top:0">${tns
      ? 'For <b>TrueNAS SCALE 24.10 or newer</b>. Atlas makes a one-time command. You paste it once in the TrueNAS <b>Shell</b>. It makes a user <b>atlas</b> that cannot log in, gives it the built-in <b>read-only</b> role (READONLY_ADMIN), makes its API key and sends it back here. TrueNAS CORE or older SCALE: use <b>Add source by hand</b>.'
      : pve
      ? 'Atlas makes a one-time command. You paste it once in the Proxmox host <b>Shell</b>. It makes a <b>read-only</b> user and key there by itself (role PVEAuditor) and sends them back here. No copying token IDs or secrets.'
      : bulk ? 'One command in the <b>Proxmox host Shell</b> installs the atlas-agent in <b>every running container (LXC)</b> on that host. Each then reports its open ports, disks, logins and Docker containers. Containers without systemd/curl are skipped and listed. VMs are not touched - use the single-machine command in a VM\'s console. An agent that is already there is replaced cleanly.'
      : 'For a Docker host, VM, LXC, Raspberry Pi or VPS running Linux. The command installs the atlas-agent (an old one already there is removed first). Its Docker containers then show on the map under that machine, with their ports. The agent only reports: Atlas never sends it commands.'}</p>
    <form id="sf1">
      <label class="f">Atlas address that ${pve ? 'Proxmox' : tns ? 'TrueNAS' : 'the machine'} can open<input class="in mono" name="base" required autocomplete="off" value="${esc(location.origin)}"></label>
      <div id="lbwarn"></div>
      ${pve ? '<label class="f row" style="gap:8px;align-items:center"><input type="checkbox" name="agent"> Also install the atlas-agent on the Proxmox host (disks, failed services, updates, open ports, logins)</label>' : ''}
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Make the command</button></div>
    </form><div id="sres"></div>`, { wide: true, onClose: () => clearInterval(timer) });
  let timer = null;
  const f = m.el.querySelector('#sf1');
  const warn = () => {
    const v = f.base.value.trim().replace(/\/$/, '');
    let msg = '';
    if (isLoopback(v)) msg = 'This address only works on this computer. Type the address other machines use, like <span class="mono">http://192.168.x.x:8080</span>.';
    else if (/:8006$/.test(v)) msg = 'This looks like the <b>Proxmox</b> address (port 8006). Put the address of <b>Atlas</b> here - the one in your browser\'s address bar now.';
    else if (v && v !== location.origin) msg = `This is not the address you opened Atlas on (<span class="mono">${esc(location.origin)}</span>). Only change it if ${pve ? 'Proxmox' : 'the machine'} reaches Atlas another way.`;
    m.el.querySelector('#lbwarn').innerHTML = msg ? `<div class="hint err">${icon('warn')}<div>${msg}</div></div>` : '';
  };
  f.base.oninput = warn; warn();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      const r = await api('/api/setup/codes', { method: 'POST', body: { kind, bulk, agent: pve ? f.agent.checked : true, base_url: f.base.value.trim().replace(/\/$/, '') } });
      f.remove();
      const where = tns
        ? 'In the TrueNAS web page, click <b>System</b> in the left menu → <b>Shell</b> → click inside the black window → paste (<b>Ctrl+Shift+V</b>) → press <b>Enter</b>. It asks for your TrueNAS admin password once (that is <b>sudo</b>).'
        : pve || bulk
        ? 'In the Proxmox web page, click your <b>node name</b> in the left tree (under Datacenter) → click <b>&gt;_ Shell</b> at the top right → click inside the black window → paste (<b>Ctrl+Shift+V</b>) → press <b>Enter</b>.'
        : 'Open a terminal on that machine as root (Proxmox guest: click it → <b>Console</b>; over SSH: run <span class="mono">sudo -i</span> first) → paste → press <b>Enter</b>.';
      m.el.querySelector('#sres').innerHTML = `<div class="hint">${icon('key')}<div>This command works ${bulk ? 'for one run on one Proxmox host' : '<b>once</b>'} and only for the next <b>${r.valid_minutes} minutes</b>. It is shown only now.</div></div>
        <p style="margin:10px 0 6px">${where}</p>
        <div class="kv"><div class="kvc wide"><div class="v row" style="gap:6px;align-items:flex-start"><span class="mono" style="font-size:12px;word-break:break-all">${esc(r.command)}</span>${copyBtn(r.command)}</div></div></div>
        <div id="swait" class="hint" style="margin-top:10px">${icon('refresh')}<div>Waiting for the command to run…</div></div>
        <div class="acts"><button class="btn" data-close>Close</button></div>`;
      const box = m.el.querySelector('#swait');
      timer = setInterval(async () => {
        try {
          const st = await api(`/api/setup/codes/${r.id}`);
          if (st.status === 'working') { box.innerHTML = `${icon('refresh')}<div>Working… ${esc(String(st.uses || 0))} machine(s) set up so far${(st.machines || []).length ? `: ${esc(st.machines.join(', '))}` : ''}</div>`; return; }
          if (st.status === 'done') {
            clearInterval(timer);
            box.innerHTML = `${icon('check')}<div><b>${bulk ? `Agent set up in ${esc(String((st.machines || []).length))} container(s)` : `Connected${st.result?.name ? `: ${esc(st.result.name)}` : ''}`}.</b> ${pve || tns ? `Atlas is reading ${pve ? 'Proxmox' : 'TrueNAS'} now; new items show as AI guesses.` : bulk ? `${esc((st.machines || []).join(', '))}${(st.result?.skipped || []).length ? `<br>Skipped: ${esc(st.result.skipped.join('; '))}` : ''}` : 'The machine shows on the map within a minute.'}</div>`;
            await loadState(); onDone?.();
          } else if (st.status === 'expired') {
            clearInterval(timer);
            box.className = 'hint err'; box.innerHTML = `${icon('warn')}<div>The command expired. Close this and make a new one.</div>`;
          }
        } catch { /* keep waiting */ }
      }, 3000);
    } catch (err) { showError(err); }
  };
}

// ---------- Agents ----------
async function agents(v) {
  let r;
  try { r = await api('/api/agents'); } catch (e) { return showError(e); }
  const origin = location.origin;
  v.innerHTML = `${title('Agents', 'A small script for machines that have no API - a VM, an LXC, a Windows PC, a Raspberry Pi, a VPS. Every minute it reports CPU, memory, disks, failed services, containers, updates, who is logged in and which ports are open. It only reports: Atlas can never send it commands.')}
    <div class="row" style="margin-bottom:8px;gap:8px"><button class="btn pri" id="aone">${icon('plus', 15)} One Linux machine</button><button class="btn pri" id="abulk">${icon('plus', 15)} All containers on a Proxmox host</button><button class="btn" id="aadd">${icon('key', 15)} By hand (Windows too)</button></div>
    <label class="tog" style="margin:4px 0 6px;font-size:13px"><input type="checkbox" id="acont" ${(S.data.settings?.agents || {}).containers === false ? '' : 'checked'}> Show each Docker container the agent sees as its own item on the map</label>
    <label class="tog" style="margin:0;font-size:13px"><input type="checkbox" id="aauto" ${(S.data.settings?.agents || {}).auto_update ? 'checked' : ''}> Let Linux agents update themselves when a newer one comes with Atlas</label>
    <p class="mut" style="margin:2px 0 14px 30px;font-size:12.5px">Agent 1.3.0 or newer. Each download is checked against Atlas's checksum, and the machine keeps its key. To keep one machine as it is, put <span class="mono">ATLAS_AUTO_UPDATE=0</span> in its <span class="mono">/etc/atlas-agent.env</span>.</p>
    ${(r.rejected || []).length ? `<div class="hint err" style="margin-bottom:14px">${icon('warn')}<div><b>${r.rejected.length} machine(s) still report with a key Atlas does not know</b> - Atlas was reinstalled, or the key was revoked:
      <ul style="margin:6px 0">${r.rejected.map(x => `<li><b>${esc(x.name || x.ip)}</b> <span class="mono">${esc(x.ip)}</span> · ${x.count} time(s), last ${ago(x.last)} <button class="btn sm" data-rforget="${esc(x.ip)}">Hide</button></li>`).join('')}</ul>
      Fix: click <b>One Linux machine</b> (or <b>All containers</b>) and run the command on it. It removes the old agent and puts in a new one with a new key.</div></div>` : ''}
    ${r.machines.some(m => m.outdated) ? `<div class="hint" style="margin-bottom:14px">${icon('refresh')}<div><b>A newer agent (${esc(r.latest)}) is available</b> for ${r.machines.filter(m => m.outdated).map(m => esc(m.name)).join(', ')}.${(S.data.settings?.agents || {}).auto_update ? ' Agents 1.3.0 and newer update themselves (you allowed it above). Older ones need this once' : ' Tick <b>Let Linux agents update themselves</b> above, or run this once'} on each machine, as root (it keeps its key):
      <div class="kv" style="margin-top:6px"><div class="kvc wide"><div class="v row" style="gap:6px"><span class="mono" style="font-size:12px;word-break:break-all">curl -fsSL ${esc(origin)}/agent/install.sh | bash -s update</span>${copyBtn(`curl -fsSL ${origin}/agent/install.sh | bash -s update`)}</div></div></div>
      <span class="mut" style="font-size:12.5px">From the Proxmox host Shell for a container: <span class="mono">pct exec 104 -- bash -c "curl -fsSL ${esc(origin)}/agent/install.sh | bash -s update"</span> (use its number).</span></div></div>` : ''}
    ${r.machines.length ? `<div class="cards">${r.machines.map(m => { const age = m.last ? (Date.now() - Date.parse(m.last)) / 1000 : Infinity; const late = age > Math.max(180, 3 * m.interval);
      return `<div class="card"><div class="row"><h3 class="grow">${esc(m.name)}</h3>${late ? bad(m.last ? 'No report' : 'Never reported') : ok('Reporting')}</div>
      <div class="mut" style="font-size:12.5px">${esc(m.os || '')}${m.version ? ` · agent ${esc(m.version)}${m.outdated ? ` <span class="pill guess">UPDATE ${esc(m.latest)}</span>` : ''}` : ''}</div>
      <div class="mut" style="font-size:12.5px">Last report ${m.last ? ago(m.last) : 'never'} · ${m.ports.length} open port(s) · ${m.users.length} logged in${m.updates?.count ? ` · ${m.updates.count} update(s)` : ''}</div>
      <div class="row" style="margin-top:8px"><button class="btn sm" data-go="${esc(m.id)}">${icon('eye', 13)} Open on the map</button></div></div>`; }).join('')}</div>` : '<div class="card mut">No machines report yet. Click <b>One Linux machine</b> or <b>All containers on a Proxmox host</b> above.</div>'}
    ${r.tokens.length ? `<div class="section-h"><h2>Agent keys</h2></div><div class="card" style="padding:0"><table class="tbl"><tbody>${r.tokens.map(t => `<tr><td><b>${esc(t.name)}</b><div class="mut" style="font-size:12px">last used ${t.last_used ? ago(t.last_used) : 'never'}</div></td><td class="tacts"><button class="btn sm danger" data-arev="${esc(t.id)}">${icon('trash', 13)} Revoke</button></td></tr>`).join('')}</tbody></table></div>
    <p class="mut" style="font-size:12.5px">Revoking a key stops that machine's reports. The machine stays on the map.</p>` : ''}`;
  v.onclick = async (e) => {
    const go = e.target.closest('[data-go]'); if (go) { const { openItem } = await import('./items.js'); return openItem(go.dataset.go); }
    const rf = e.target.closest('[data-rforget]'); if (rf) { await api(`/api/agents/rejected/${encodeURIComponent(rf.dataset.rforget)}`, { method: 'DELETE' }).catch(showError); return agents(v); }
    const rv = e.target.closest('[data-arev]');
    if (rv && await confirmBox('Revoke this agent key? That machine stops reporting.', { ok: 'Revoke', danger: true })) { try { await api(`/api/tokens/${rv.dataset.arev}`, { method: 'DELETE' }); toast('Revoked'); agents(v); } catch (err) { showError(err); } }
  };
  v.querySelector('#aone').onclick = () => setupDialog('agent', { onDone: () => agents(v) });
  v.querySelector('#abulk').onclick = () => setupDialog('agent', { bulk: true, onDone: () => agents(v) });
  v.querySelector('#aauto').onchange = async (e) => { try { await api('/api/settings', { method: 'PUT', body: { agents: { auto_update: e.target.checked } } }); await loadState(); toast(e.target.checked ? 'Agents update themselves (within a minute of their next report)' : 'Agents stay as they are'); } catch (err) { showError(err); } };
  v.querySelector('#acont').onchange = async (e) => { try { await api('/api/settings', { method: 'PUT', body: { agents: { containers: e.target.checked } } }); await loadState(); toast(e.target.checked ? 'Containers will show as items' : 'Containers stay inside the machine'); } catch (err) { showError(err); } };
  v.querySelector('#aadd').onclick = () => {
    const m = modal(`<h2>Add a machine</h2><form id="af"><label class="f">Machine name (just for you)<input class="in" name="name" required placeholder="e.g. coolify-vm, gaming-pc"></label>
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Make the install command</button></div></form><div id="ares"></div>`, { wide: true });
    m.el.querySelector('#af').onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        const t = await api('/api/agents', { method: 'POST', body: { name: ev.target.name.value } });
        const lin = `curl -fsSL ${origin}/agent/install.sh | sudo ATLAS_URL=${origin} ATLAS_TOKEN=${t.token} bash`;
        const win = `$env:ATLAS_URL='${origin}'; $env:ATLAS_TOKEN='${t.token}'; irm ${origin}/agent/install.ps1 | iex`;
        ev.target.remove();
        m.el.querySelector('#ares').innerHTML = `<div class="hint">${icon('key')}<div>This command holds the machine's key. It is shown <b>only now</b> - copy it before closing.</div></div>
          <div class="sec-h">Linux (Debian, Ubuntu, Proxmox guests, Raspberry Pi)</div>
          <p class="mut" style="margin:0 0 6px">Open a terminal on that machine (Proxmox: click the guest → Console) and paste:</p>
          <div class="kv"><div class="kvc wide"><div class="v row" style="gap:6px;align-items:flex-start"><span class="mono" style="font-size:12px;word-break:break-all">${esc(lin)}</span>${copyBtn(lin)}</div></div></div>
          <div class="sec-h">Windows 10 / 11</div>
          <p class="mut" style="margin:0 0 6px">Start menu → type <b>PowerShell</b> → right-click it → <b>Run as administrator</b> → paste:</p>
          <div class="kv"><div class="kvc wide"><div class="v row" style="gap:6px;align-items:flex-start"><span class="mono" style="font-size:12px;word-break:break-all">${esc(win)}</span>${copyBtn(win)}</div></div></div>
          <p class="mut" style="font-size:12.5px">Within a minute the machine shows on the map - as an AI guess if Atlas did not know it yet, or with its details added if it did (same name or IP).</p>
          <div class="acts"><button class="btn pri" data-close>Done</button></div>`;
        agents(v);
      } catch (err) { showError(err); }
    };
  };
}

function sources(v) {
  const list = S.data.sources || [];
  v.innerHTML = `${title('Sources', 'Systems Atlas reads to fill the map by itself. Every key is read-only: Atlas can look, never change.')}
    <div class="row" style="margin-bottom:14px;flex-wrap:wrap;gap:8px"><button class="btn pri" id="spve">${icon('plus', 15)} Connect Proxmox with one command</button><button class="btn pri" id="stns">${icon('plus', 15)} Connect TrueNAS with one command</button><button class="btn" id="sadd">${icon('plus', 15)} Add source by hand</button></div>
    ${list.length ? `<div class="cards">${list.map(s => { const st = s.state || {}; return `<div class="card"><div class="row"><h3 class="grow">${esc(s.name)}</h3>${s.enabled === false ? '<span class="pill">OFF</span>' : st.status === 'ok' ? ok() : st.status === 'error' ? bad() : '<span class="mut">Not run yet</span>'}<button class="iconbtn danger-i" style="width:30px;height:30px;margin-left:4px" data-del="${esc(s.id)}" aria-label="Remove source" title="Remove source">${icon('trash', 14)}</button></div>
      <div class="mut mono" style="font-size:12px">${esc(s.kind)}${s.url ? ` · ${esc(s.url)}` : ''}</div>
      <div class="mut" style="font-size:12.5px;margin-top:6px">${st.last_run ? `Last scan ${ago(st.last_run)} (${st.duration_ms} ms)${st.summary ? ` · ${esc(st.summary)}` : ''}` : ''}</div>
      ${st.status === 'error' ? `<div class="hint err">${icon('warn')}<div>${esc(st.error)}${st.hint ? `<br><b>${esc(st.hint)}</b>` : ''}</div></div>` : ''}
      <div class="row" style="margin-top:10px"><button class="btn sm" data-run="${esc(s.id)}">${icon('refresh', 13)} Scan now</button><button class="btn sm" data-edit="${esc(s.id)}">${icon('edit', 13)} Edit</button><a class="btn sm" href="#/settings/logs?component=collector:${esc(s.kind)}">${icon('list', 13)} View log</a></div></div>`; }).join('')}</div>`
    : `<div class="empty"><b>No sources yet</b>Add Proxmox first: Atlas then finds every VM and container by itself.</div>`}`;
  v.querySelector('#sadd').onclick = () => sourceWizard();
  v.querySelector('#spve').onclick = () => setupDialog('proxmox', { onDone: () => sources(v) });
  v.querySelector('#stns').onclick = () => setupDialog('truenas', { onDone: () => sources(v) });
  v.onclick = async (e) => {
    const r = e.target.closest('[data-run]'), ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
    try {
      if (r) { r.disabled = true; r.textContent = 'Scanning…'; const st = await api(`/api/sources/${r.dataset.run}/run`, { method: 'POST' }); toast(st.status === 'ok' ? `Done: ${st.summary}` : st.error, st.status !== 'ok'); await loadState(); sources(v); }
      if (ed) sourceWizard(S.data.sources.find(x => x.id === ed.dataset.edit));
      if (del) { const s = S.data.sources.find(x => x.id === del.dataset.del); if (await confirmBox(`Remove the source "${s.name}"? The items it found stay on the map as hand-made items.`, { ok: 'Remove', danger: true })) { await api(`/api/sources/${s.id}`, { method: 'DELETE' }); toast('Removed'); await loadState(); sources(v); } }
    } catch (err) { showError(err); }
  };
}

function sourceWizard(existing = null) {
  const kinds = S.data.lookups.collectors;
  const m = modal(`<h2>${existing ? `Edit ${esc(existing.name)}` : 'Add a source'}</h2>
    ${existing ? '' : `<p class="mut">Paste the address of the system and click Detect. Atlas works out what it is.</p><div class="row"><input class="in grow" id="durl" placeholder="e.g. 192.0.2.10:8006 or https://192.0.2.20:9443"><button class="btn sec" id="det" style="margin-top:5px">${icon('search', 15)} Detect</button></div><div id="dres"></div>
    <label class="f">…or choose the kind yourself<select class="in" id="kind"><option value="">-</option>${kinds.map(k => `<option value="${k.kind}">${esc(k.name)}</option>`).join('')}</select></label>`}
    <form id="sf"></form>`, { wide: true });
  const showForm = (kind, url) => {
    const k = kinds.find(x => x.kind === kind); if (!k) { m.el.querySelector('#sf').innerHTML = ''; return; }
    const parents = S.data.nodes.filter(n => ['vm', 'lxc', 'host'].includes(n.type_id)).sort((a, b) => a.name.localeCompare(b.name));
    const fields = k.fields.map(f => f.type === 'node' ? { ...f, type: 'select', options: [{ value: '', label: '- not inside anything -' }, ...parents.map(p => ({ value: p.id, label: `${p.name}${p.vmid ? ` (${p.vmid})` : ''}` }))] } : f);
    const vals = existing || { url, name: k.name };
    m.el.querySelector('#sf').innerHTML = `<div class="hint">${icon('info')}<div><b>How to make a read-only key</b><ol style="margin:6px 0 0;padding-left:18px">${(k.howto || []).map(h => `<li>${esc(h)}</li>`).join('')}</ol></div></div>
      <label class="f">Name<input class="in" name="name" value="${esc(vals.name || k.name)}"></label>${fieldsHtml(fields, vals, existing?.secrets || {})}
      <div id="tres"></div>
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn" id="test">${icon('plug', 15)} Test connection</button><button class="btn pri">${icon('save', 15)} Save</button></div>`;
    const f = m.el.querySelector('#sf');
    const body = () => ({ kind, id: existing?.id, name: f.name.value, ...readForm(f, fields) });
    m.el.querySelector('#test').onclick = async () => {
      const t = m.el.querySelector('#tres'); t.innerHTML = '<div class="hint">Testing…</div>';
      try { const r = await api('/api/sources/test', { method: 'POST', body: body() }); t.innerHTML = r.ok ? `<div class="hint">${icon('check')}<div><b>Connected.</b> Found ${esc(r.summary)}.<br><span class="mut">${esc((r.sample || []).join(', '))}</span></div></div>` : `<div class="hint err">${icon('warn')}<div>${esc(r.error)}${r.hint ? `<br><b>${esc(r.hint)}</b>` : ''}</div></div>`; } catch (e) { t.innerHTML = `<div class="hint err">${esc(e.message)}</div>`; }
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { existing ? await api(`/api/sources/${existing.id}`, { method: 'PUT', body: body() }) : await api('/api/sources', { method: 'POST', body: body() }); m.close(); toast(existing ? 'Saved' : 'Added - the first scan is running'); await loadState(); location.hash = '#/settings/sources'; renderSettings(document.getElementById('page'), 'sources'); } catch (err) { showError(err); }
    };
  };
  if (existing) return showForm(existing.kind);
  m.el.querySelector('#kind').onchange = (e) => showForm(e.target.value, m.el.querySelector('#durl').value);
  m.el.querySelector('#det').onclick = async () => {
    const r0 = m.el.querySelector('#dres'); r0.innerHTML = '<div class="hint">Looking…</div>';
    try { const r = await api('/api/sources/detect', { method: 'POST', body: { url: m.el.querySelector('#durl').value } }); if (r.kind) { r0.innerHTML = `<div class="hint">${icon('check')} This is <b>${esc(r.name)}</b>.</div>`; m.el.querySelector('#kind').value = r.kind; showForm(r.kind, r.url); } else r0.innerHTML = `<div class="hint err">${icon('warn')} ${esc(r.message)}</div>`; } catch (e) { r0.innerHTML = `<div class="hint err">${esc(e.message)}</div>`; }
  };
}

// ---------- Health ----------
function health(v) {
  const h = set().health || {};
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let wins = [...(h.windows || [])];
  const drawWins = () => v.querySelector('#wins').innerHTML = wins.map((w, i) => `<div class="card" style="padding:10px;margin-top:8px" data-w="${i}"><div class="row"><input class="in grow" data-k="name" value="${esc(w.name || '')}" placeholder="e.g. Weekly updates"><input class="in" style="width:110px" type="time" data-k="from" value="${esc(w.from || '05:00')}"><span>to</span><input class="in" style="width:110px" type="time" data-k="to" value="${esc(w.to || '06:00')}"><button type="button" class="iconbtn" data-rm>${icon('trash', 15)}</button></div><div class="chips" style="margin-top:8px">${days.map((d, j) => `<label class="chip"><input type="checkbox" data-day="${j}" ${(w.days || []).includes(j) ? 'checked' : ''}> ${d}</label>`).join('')}</div></div>`).join('') || '<div class="mut">No quiet windows.</div>';
  v.innerHTML = `${title('Health Checks', 'Atlas checks every address with a TCP or web request (no install needed). These settings decide when something counts as a problem.')}
    <form class="card" id="hf" style="max-width:720px">
      <div class="row"><label class="f grow">Check every (seconds)<input class="in" type="number" min="15" name="interval_seconds" value="${h.interval_seconds ?? 60}"></label><label class="f grow">Failed checks before an alert<input class="in" type="number" min="1" name="failures_before_alert" value="${h.failures_before_alert ?? 3}"></label></div>
      <div class="row"><label class="f grow">"Slow" above (ms)<input class="in" type="number" name="slow_ms" value="${h.slow_ms ?? 2000}"></label></div>
      <div class="sec-h">Disks and pools</div>
      <div class="row"><label class="f grow">Warn when this full (%)<input class="in" type="number" min="1" max="100" name="disk_warn_percent" value="${h.disk_warn_percent ?? 85}"></label><label class="f grow">Critical when this full (%)<input class="in" type="number" min="1" max="100" name="disk_crit_percent" value="${h.disk_crit_percent ?? 95}"></label></div>
      <div class="sec-h">HTTPS certificates</div>
      <label class="tog"><input type="checkbox" name="cert_check" ${h.cert_check !== false ? 'checked' : ''}> Check the certificate of every https:// address (twice a day)</label>
      <div class="form-row"><label class="f grow">Warn this many days before it expires<input class="in" type="number" min="1" name="cert_warn_days" value="${h.cert_warn_days ?? 14}"></label><button type="button" class="btn" id="certnow">${icon('refresh', 15)} Check certificates now</button></div>
      <div class="sec-h">Backups</div>
      <p class="mut" style="margin:0">For every VM and container that a Proxmox backup job includes. 0 = don't check.</p>
      <div class="row"><label class="f grow">Warn when the newest backup is older than (hours)<input class="in" type="number" min="0" name="backup_max_hours" value="${h.backup_max_hours ?? 48}"></label></div>
      <div class="sec-h">Expected downtime</div><p class="mut" style="margin:0">Times when things restart on purpose (e.g. weekly updates). Nothing goes down as an alert then.</p>
      <div id="wins"></div><button type="button" class="btn sm" id="wadd" style="margin-top:8px">${icon('plus', 14)} Add a window</button>
      <div class="acts" style="justify-content:flex-start"><button class="btn pri">${icon('save', 15)} Save</button></div></form>`;
  drawWins();
  const syncWins = () => v.querySelectorAll('[data-w]').forEach(r => { const w = wins[r.dataset.w]; r.querySelectorAll('[data-k]').forEach(i => { w[i.dataset.k] = i.value; }); w.days = [...r.querySelectorAll('[data-day]')].filter(c => c.checked).map(c => Number(c.dataset.day)); });
  v.querySelector('#wadd').onclick = () => { syncWins(); wins.push({ name: '', days: [0], from: '05:00', to: '06:00' }); drawWins(); };
  v.querySelector('#wins').onclick = (e) => { if (e.target.closest('[data-rm]')) { syncWins(); wins.splice(Number(e.target.closest('[data-w]').dataset.w), 1); drawWins(); } };
  v.querySelector('#hf').onsubmit = (e) => { e.preventDefault(); syncWins(); const f = e.target; saveSettings({ health: { interval_seconds: Number(f.interval_seconds.value), failures_before_alert: Number(f.failures_before_alert.value), slow_ms: Number(f.slow_ms.value), disk_warn_percent: Number(f.disk_warn_percent.value), disk_crit_percent: Number(f.disk_crit_percent.value), cert_check: f.cert_check.checked, cert_warn_days: Number(f.cert_warn_days.value), backup_max_hours: Number(f.backup_max_hours.value), windows: wins } }); };
  v.querySelector('#certnow').onclick = async (e) => { e.target.disabled = true; try { await api('/api/checks/certificates', { method: 'POST' }); toast('Certificates checked - see each item\'s Checks'); await loadState(); } catch (err) { showError(err); } finally { e.target.disabled = false; } };
}

// ---------- Notifications ----------
function notifications(v) {
  const ch = S.data.channels || [], rules = S.data.rules || [], kinds = S.data.lookups.channel_kinds, events = S.data.lookups.events;
  const n = set().notifications || {};
  v.innerHTML = `${title('Notifications', 'Not everyone uses the same app. Add one or more channels, then choose what goes where.')}
    <div class="section-h" style="margin-top:0"><h2>Channels</h2><span class="grow"></span><button class="btn pri" id="cadd">${icon('plus', 15)} Add channel</button></div>
    ${ch.length ? `<div class="cards">${ch.map(c => `<div class="card"><div class="row"><h3 class="grow">${esc(c.name)}</h3>${c.enabled === false ? '<span class="pill">OFF</span>' : ok('Configured')}</div><div class="mut">${esc(kinds.find(k => k.kind === c.kind)?.name || c.kind)}</div>
      <div class="row" style="margin-top:10px"><button class="btn sm" data-test="${esc(c.id)}">${icon('bell', 13)} Send test message</button><button class="btn sm" data-cedit="${esc(c.id)}">${icon('edit', 13)} Edit</button><button class="btn sm danger" data-cdel="${esc(c.id)}">${icon('trash', 13)}</button></div><div data-tres="${esc(c.id)}"></div></div>`).join('')}</div>` : '<div class="empty"><b>No channels yet</b>Add ntfy, Telegram, Discord, email or another app to get alerts.</div>'}
    <div class="section-h"><h2>What goes where</h2><span class="grow"></span><button class="btn pri" id="radd">${icon('plus', 15)} Add rule</button></div>
    <p class="mut" style="margin:-4px 0 8px;font-size:12.5px">Which alerts go to which channel. One rule "Everything → All channels" is enough for most homelabs.</p>
    <div class="card" style="padding:0;overflow:auto"><table class="tbl"><thead><tr><th>Events</th><th>At least</th><th>Send to</th><th></th></tr></thead><tbody>${rules.map(r => `<tr><td>${(r.events || []).includes('*') ? 'Everything' : (r.events || []).map(e => esc(events.find(x => x.id === e)?.label || e)).join(', ')}</td><td>${esc(r.min_severity)}</td><td>${(r.channel_ids || []).includes('*') ? 'All channels' : (r.channel_ids || []).map(id => esc(ch.find(c => c.id === id)?.name || id)).join(', ')}</td><td class="tacts"><button class="btn sm" data-redit="${esc(r.id)}">${icon('edit', 13)} Edit</button><button class="btn sm danger" data-rdel="${esc(r.id)}">${icon('trash', 13)} Remove</button></td></tr>`).join('') || '<tr><td colspan="4" class="mut">No rules - nothing will be sent.</td></tr>'}</tbody></table></div>
    <div class="section-h"><h2>Quiet hours</h2></div>
    <p class="mut" style="margin:-4px 0 8px;font-size:12.5px">Only "critical" alerts (something is down) are sent during quiet hours; the rest come as one summary afterwards.</p>
    <form class="card" id="qf">
      <label class="tog"><input type="checkbox" name="enabled" ${n.quiet?.enabled ? 'checked' : ''}> Use quiet hours</label>
      <div class="form-grid"><label class="f">From<input class="in" type="time" name="from" value="${esc(n.quiet?.from || '23:00')}"></label><label class="f grow">To<input class="in" type="time" name="to" value="${esc(n.quiet?.to || '07:00')}"></label><label class="f grow">Don't repeat the same alert for (minutes)<input class="in" type="number" name="repeat" value="${n.repeat_minutes ?? 240}"></label></div>
      <label class="f" style="max-width:560px">Collect alerts into one message for up to (seconds) <span class="mut">(0 = send each one at once)</span><input class="in" type="number" min="0" max="900" name="group" value="${n.group_seconds ?? 180}"></label>
      <p class="mut" style="font-size:12.5px;margin:-4px 0 10px">Atlas sends as soon as no new alert has come for a minute (the burst is over), and at the latest after this time - default 180 s (3 minutes). A stopped container with 20 apps inside is <b>one</b> message, not 21. Something that goes down and comes back meanwhile is one line ("was down for a moment").</p>
      <p class="mut" style="font-size:12.5px;margin:-4px 0 10px">Things that stay true for days (an old backup, a failed service, an item no longer found, a disk almost full, a certificate expiring) are sent <b>once a week</b> at most, even if they close and open again. The alert itself keeps its words up to date ("5 days ago"). Still open and not marked <b>Seen</b>: a reminder every week until you click Seen.</p>
      <div class="acts" style="justify-content:flex-start"><button class="btn pri">Save</button></div></form>`;
  v.querySelector('#cadd').onclick = () => channelForm();
  v.querySelector('#radd').onclick = () => ruleForm();
  v.querySelector('#qf').onsubmit = (e) => { e.preventDefault(); const f = e.target; saveSettings({ notifications: { quiet: { enabled: f.enabled.checked, from: f.from.value, to: f.to.value }, repeat_minutes: Number(f.repeat.value), group_seconds: Math.max(0, Math.min(900, Number(f.group.value) || 0)) } }); };
  v.onclick = async (e) => {
    const t = e.target.closest('[data-test],[data-cedit],[data-cdel],[data-redit],[data-rdel]'); if (!t) return;
    try {
      if (t.dataset.test) { const box = v.querySelector(`[data-tres="${t.dataset.test}"]`); box.innerHTML = '<div class="hint">Sending…</div>'; const r = await api(`/api/channels/${t.dataset.test}/test`, { method: 'POST' }); box.innerHTML = r.ok ? `<div class="hint">${icon('check')} Sent. Check your app.</div>` : `<div class="hint err">${icon('warn')}<div>${esc(r.error)}${r.hint ? `<br><b>${esc(r.hint)}</b>` : ''}<br><a href="#/settings/logs?component=notify">View log</a></div></div>`; }
      if (t.dataset.cedit) channelForm(S.data.channels.find(c => c.id === t.dataset.cedit));
      if (t.dataset.cdel && await confirmBox('Remove this channel?', { ok: 'Remove', danger: true })) { await api(`/api/channels/${t.dataset.cdel}`, { method: 'DELETE' }); await loadState(); notifications(v); }
      if (t.dataset.redit) ruleForm(S.data.rules.find(r => r.id === t.dataset.redit));
      if (t.dataset.rdel && await confirmBox('Remove this rule?', { ok: 'Remove', danger: true })) { await api(`/api/rules/${t.dataset.rdel}`, { method: 'DELETE' }); await loadState(); notifications(v); }
    } catch (err) { showError(err); }
  };
  function channelForm(c = null) {
    const m = modal(`<h2>${c ? `Edit ${esc(c.name)}` : 'Add a channel'}</h2>${c ? '' : `<label class="f">App<select class="in" id="ck">${kinds.map(k => `<option value="${k.kind}">${esc(k.name)}</option>`).join('')}</select></label>`}<form id="chf"></form>`, { wide: true });
    const draw = (kind) => {
      const k = kinds.find(x => x.kind === kind);
      m.el.querySelector('#chf').innerHTML = `<div class="hint">${icon('info')}<div><b>How to set it up</b><ol style="margin:6px 0 0;padding-left:18px">${k.howto.map(h => `<li>${esc(h)}</li>`).join('')}</ol></div></div><label class="f">Name<input class="in" name="name" value="${esc(c?.name || k.name)}"></label>${fieldsHtml(k.fields, c || {}, c?.secrets || {})}<label class="tog"><input type="checkbox" name="enabled" ${c?.enabled === false ? '' : 'checked'}> Turned on</label><div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Save</button></div>`;
      m.el.querySelector('#chf').onsubmit = async (e) => { e.preventDefault(); const body = { kind, name: e.target.name.value, enabled: e.target.enabled.checked, ...readForm(e.target, k.fields) }; try { c ? await api(`/api/channels/${c.id}`, { method: 'PUT', body }) : await api('/api/channels', { method: 'POST', body }); m.close(); toast('Saved - use "Send test message" to check it'); await loadState(); notifications(v); } catch (err) { showError(err); } };
    };
    if (c) draw(c.kind); else { draw(kinds[0].kind); m.el.querySelector('#ck').onchange = (e) => draw(e.target.value); }
  }
  function ruleForm(r = null) {
    const val = r || { events: ['*'], min_severity: 'info', channel_ids: ['*'] };
    const m = modal(`<h2>${r ? 'Edit rule' : 'Add rule'}</h2><form id="rf"><div class="sec-h">When</div><label class="tog"><input type="checkbox" name="ev_all" ${val.events.includes('*') ? 'checked' : ''}> Everything</label>${events.filter(e => e.id !== 'test').map(e => `<label class="tog" style="display:flex"><input type="checkbox" name="ev" value="${e.id}" ${val.events.includes(e.id) ? 'checked' : ''}> ${esc(e.label)}</label>`).join('')}
      <label class="f">At least<select class="in" name="sev">${['info', 'warning', 'critical'].map(s => `<option ${s === val.min_severity ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      <div class="sec-h">Send to</div><label class="tog"><input type="checkbox" name="ch_all" ${val.channel_ids.includes('*') ? 'checked' : ''}> All channels</label>${ch.map(c => `<label class="tog" style="display:flex"><input type="checkbox" name="ch" value="${c.id}" ${val.channel_ids.includes(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Save</button></div></form>`);
    m.el.querySelector('#rf').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target;
      const body = { name: 'Rule', events: f.ev_all.checked ? ['*'] : [...f.querySelectorAll('[name=ev]:checked')].map(x => x.value), min_severity: f.sev.value, channel_ids: f.ch_all.checked ? ['*'] : [...f.querySelectorAll('[name=ch]:checked')].map(x => x.value) };
      try { r ? await api(`/api/rules/${r.id}`, { method: 'PUT', body }) : await api('/api/rules', { method: 'POST', body }); m.close(); await loadState(); notifications(v); } catch (err) { showError(err); }
    };
  }
}

// ---------- AI ----------
function ai(v) {
  const a = set().ai || {}, ps = S.data.ai_providers || [], kinds = S.data.lookups.provider_kinds;
  v.innerHTML = `${title('AI Providers & Models', 'Optional. With AI, Atlas describes new things, suggests categories and links, and answers "Ask Atlas". It can only suggest changes to the map - never act on your servers.')}
    <form class="card" id="af" style="max-width:720px"><label class="tog"><input type="checkbox" name="enabled" ${a.enabled ? 'checked' : ''}> Use AI</label>
      <label class="tog" style="display:flex"><input type="checkbox" name="local_only" ${a.local_only !== false ? 'checked' : ''}> Local only - never send map data to a cloud AI (only Ollama or other AI on your own network)</label>
      <div class="row"><label class="f grow">Model for Ask Atlas<select class="in" name="chat"><option value="">First available</option>${ps.map(p => `<option value="${p.id}" ${a.task_models?.chat === p.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.model)}</option>`).join('')}</select></label>
      <label class="f grow">Model for describing new items<select class="in" name="describe"><option value="">First available</option>${ps.map(p => `<option value="${p.id}" ${a.task_models?.describe === p.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.model)}</option>`).join('')}</select></label></div>
      <div class="acts" style="justify-content:flex-start"><button class="btn pri">Save</button></div></form>
    <div class="section-h"><h2>Providers</h2><span class="grow"></span><button class="btn pri" id="padd">${icon('plus', 15)} Add provider</button></div>
    ${ps.length ? `<div class="cards">${ps.map(p => `<div class="card"><div class="row"><h3 class="grow">${esc(p.name)}</h3>${ok('Configured')}${p.local ? '<span class="pill">LOCAL</span>' : '<span class="pill pub">CLOUD</span>'}</div><div class="mut mono" style="font-size:12px">${esc(p.kind)} · ${esc(p.model)}${p.base_url ? ` · ${esc(p.base_url)}` : ''}</div>
      ${a.local_only !== false && !p.local ? `<div class="hint">${icon('info')} Not used while "Local only" is on.</div>` : ''}
      <div class="row" style="margin-top:10px"><button class="btn sm" data-pre="${esc(p.id)}">${icon('play', 13)} Run preflight</button><button class="btn sm" data-pedit="${esc(p.id)}">${icon('edit', 13)} Edit</button><button class="btn sm danger" data-pdel="${esc(p.id)}">${icon('trash', 13)}</button></div><div data-pres="${esc(p.id)}"></div></div>`).join('')}</div>` : '<div class="empty"><b>No AI provider</b>Add Ollama (free, runs on your own machine) or any other provider.</div>'}`;
  v.insertAdjacentHTML('beforeend', '<div id="gpsec"></div>'); guesses(v.querySelector('#gpsec'));
  v.querySelector('#af').onsubmit = (e) => { e.preventDefault(); const f = e.target; saveSettings({ ai: { enabled: f.enabled.checked, local_only: f.local_only.checked, task_models: { chat: f.chat.value || null, describe: f.describe.value || null } } }); };
  v.querySelector('#padd').onclick = () => providerForm();
  v.onclick = async (e) => {
    const t = e.target.closest('[data-pre],[data-pedit],[data-pdel]'); if (!t) return;
    try {
      if (t.dataset.pre) { const box = v.querySelector(`[data-pres="${t.dataset.pre}"]`); box.innerHTML = '<div class="hint">Asking the model… (a local model may need a minute to load)</div>'; const r = await api(`/api/ai/providers/${t.dataset.pre}/preflight`, { method: 'POST' }); box.innerHTML = r.ok ? `<div class="hint">${icon('check')}<div><b>Healthy</b> - answered "${esc(r.reply)}" in ${(r.ms / 1000).toFixed(1)} s.${r.modelFound === false ? `<br>${icon('warn', 13)} The model name was not in the provider's list. Check spelling.` : ''}</div></div>` : `<div class="hint err">${icon('warn')}<div>${esc(r.error)}${r.hint ? `<br><b>${esc(r.hint)}</b>` : ''}</div></div>`; }
      if (t.dataset.pedit) providerForm(S.data.ai_providers.find(p => p.id === t.dataset.pedit));
      if (t.dataset.pdel && await confirmBox('Remove this AI provider and its key?', { ok: 'Remove', danger: true })) { await api(`/api/ai/providers/${t.dataset.pdel}`, { method: 'DELETE' }); await loadState(); ai(v); }
    } catch (err) { showError(err); }
  };
  function providerForm(p = null) {
    const m = modal(`<h2>${p ? `Edit ${esc(p.name)}` : 'Add an AI provider'}</h2>${p ? '' : `<label class="f">Provider<select class="in" id="pk">${kinds.map(k => `<option value="${k.kind}">${esc(k.name)}</option>`).join('')}</select></label>`}<form id="pf"></form>`, { wide: true });
    const draw = (kind) => {
      const k = kinds.find(x => x.kind === kind);
      m.el.querySelector('#pf').innerHTML = `${k.presets && !p ? `<div class="chips" style="margin-top:10px">${k.presets.map((x, i) => `<button type="button" class="chip" data-pr="${i}">${esc(x.name)}</button>`).join('')}</div>` : ''}<label class="f">Name<input class="in" name="name" value="${esc(p?.name || k.name.split(' (')[0])}"></label>${fieldsHtml(k.fields, p || {}, p?.secrets || {})}<button type="button" class="btn sm" id="lm" style="margin-top:8px">List models</button><div id="mlist" class="chips" style="margin-top:6px"></div><div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Save</button></div>`;
      const f = m.el.querySelector('#pf');
      f.querySelectorAll('[data-pr]').forEach(b => b.onclick = () => { const pr = k.presets[b.dataset.pr]; f.base_url.value = pr.base_url; f.name.value = pr.name; });
      f.querySelector('#lm').onclick = async () => { try { f.querySelector('#mlist').textContent = 'Asking…'; const r = await api('/api/ai/models', { method: 'POST', body: { kind, id: p?.id, base_url: f.base_url?.value, api_key: f.api_key?.value } }); f.querySelector('#mlist').innerHTML = (r.models || []).slice(0, 60).map(x => `<button type="button" class="chip" data-m="${esc(x)}">${esc(x)}</button>`).join('') || `<span class="bad-txt">${esc(r.error || 'No models found')}${r.hint ? ` - ${esc(r.hint)}` : ''}</span>`; f.querySelector('#mlist').onclick = (e) => { const b = e.target.closest('[data-m]'); if (b) f.model.value = b.dataset.m; }; } catch (err) { showError(err); } };
      f.onsubmit = async (e) => { e.preventDefault(); const body = { kind, name: f.name.value, ...readForm(f, k.fields) }; try { p ? await api(`/api/ai/providers/${p.id}`, { method: 'PUT', body }) : await api('/api/ai/providers', { method: 'POST', body }); m.close(); toast('Saved - click Run preflight to test it'); await loadState(); ai(v); } catch (err) { showError(err); } };
    };
    if (p) draw(p.kind); else { draw(kinds[0].kind); m.el.querySelector('#pk').onchange = (e) => draw(e.target.value); }
  }
}

// ---------- AI guesses (a section of the AI page) ----------
function guesses(v) {
  const g = set().guess_policy || {};
  const may = g.ai_may_propose || [];
  v.innerHTML = `<div class="section-h"><h2>AI Guesses</h2></div>
    <form class="card set-card" id="gpf" style="max-width:720px">
      <p class="mut" style="margin-top:0">What happens to new things that a scan finds, or the AI suggests. This works even when AI is off.</p>
      <p style="margin-top:0">New things are added to the map straight away with an <span class="pill guess">AI GUESS</span> badge. You confirm, edit or reject them.</p>
      <div class="row"><label class="f grow">Confirm automatically after (days, 0 = never)<input class="in" type="number" min="0" name="days" value="${g.auto_confirm_days ?? 14}"></label><label class="f grow">Send a reminder on day<input class="in" type="number" min="0" name="remind" value="${g.reminder_day ?? 7}"></label></div>
      <div class="sec-h">The AI may suggest</div>${[['nodes', 'Descriptions and categories for new items'], ['categories', 'New categories'], ['links', 'Links between items'], ['flows', 'Workflows']].map(([k, l]) => `<label class="tog" style="display:flex"><input type="checkbox" name="may" value="${k}" ${may.includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}
      <div class="acts" style="justify-content:flex-start"><button class="btn pri">Save</button></div></form>`;
  v.querySelector('#gpf').onsubmit = (e) => { e.preventDefault(); const f = e.target; saveSettings({ guess_policy: { mode: 'add', auto_confirm_days: Number(f.days.value), reminder_day: Number(f.remind.value), ai_may_propose: [...f.querySelectorAll('[name=may]:checked')].map(x => x.value) } }); };
}

// ---------- Categories & Types ----------
function categories(v) {
  const cats = [...S.data.categories].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const used = (id) => S.data.nodes.filter(n => n.category_id === id).length;
  v.innerHTML = `${title('Categories & Types', 'Categories are the groups on the map. Types are kinds of things, each with its own extra fields. Add as many as you like - no code needed.')}
    <div class="section-h" style="margin-top:0"><h2>Categories</h2><span class="grow"></span><button class="btn pri" id="catadd">${icon('plus', 15)} New category</button></div>
    <div class="card" style="padding:0"><table class="tbl"><tbody>${cats.map(c => `<tr><td style="width:36px">${icon(c.icon || 'box', 18)}</td><td><b>${esc(c.name)}</b> ${c.confirmed === false ? '<span class="pill guess">AI GUESS</span>' : ''}<div class="mut" style="font-size:12px">${used(c.id)} items · added by ${actorLabel(c.created_by)}</div></td><td style="text-align:right"><button class="btn sm" data-ce="${esc(c.id)}">Edit</button> <button class="btn sm danger" data-cd="${esc(c.id)}" ${used(c.id) ? 'disabled title="Move its items out first"' : ''}>${icon('trash', 13)}</button></td></tr>`).join('')}</tbody></table></div>
    <div class="section-h"><h2>Types</h2><span class="grow"></span><button class="btn pri" id="tadd">${icon('plus', 15)} New type</button></div>
    <div class="card" style="padding:0"><table class="tbl"><tbody>${S.data.types.map(t => `<tr><td style="width:36px">${icon(t.icon || 'box', 18)}</td><td><b>${esc(t.name)}</b><div class="mut" style="font-size:12px">${esc(t.where)} · ${(t.fields || []).map(f => esc(f.label)).join(', ') || 'no extra fields'}</div></td><td style="text-align:right"><button class="btn sm" data-te="${esc(t.id)}">Edit</button></td></tr>`).join('')}</tbody></table></div>`;
  v.querySelector('#catadd').onclick = () => categoryForm();
  v.querySelector('#tadd').onclick = () => typeForm();
  v.onclick = async (e) => {
    const ce = e.target.closest('[data-ce]'), cd = e.target.closest('[data-cd]'), te = e.target.closest('[data-te]');
    if (ce) categoryForm(S.data.categories.find(c => c.id === ce.dataset.ce));
    if (te) typeForm(S.data.types.find(t => t.id === te.dataset.te));
    if (cd && !cd.disabled && await confirmBox('Remove this category?', { ok: 'Remove', danger: true })) { try { await api(`/api/categories/${cd.dataset.cd}`, { method: 'DELETE' }); await loadState(); categories(v); } catch (err) { showError(err); } }
  };
  function typeForm(t = null) {
    const val = t || { name: '', icon: 'box', where: 'guest', fields: [] };
    const m = modal(`<h2>${t ? `Edit type ${esc(t.name)}` : 'New type'}</h2><form id="tf"><label class="f">Name *<input class="in" name="name" required value="${esc(val.name)}" placeholder="e.g. Solar inverter"></label>
      <label class="f">Where it sits on the topology map<select class="in" name="where">${[['guest', 'A box inside a host (VM, container, app)'], ['child', 'Inside another box (like a Docker container)'], ['host', 'A host of its own'], ['network', 'Network row (router, switch)'], ['outside', 'Outside row (internet, cloud, devices)'], ['hardware', 'A part of a host (GPU, disk, job)']].map(([k, l]) => `<option value="${k}" ${val.where === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Icon<select class="in" name="icon">${ICON_NAMES.map(i => `<option ${i === val.icon ? 'selected' : ''}>${i}</option>`).join('')}</select></label>
      <label class="f">Extra fields - one per line: <span class="mono">key | Label | text or number</span><textarea class="in" name="fields" placeholder="game | Game | text&#10;max_players | Max players | number">${esc((val.fields || []).map(f => `${f.key} | ${f.label} | ${f.data_type || 'text'}`).join('\n'))}</textarea></label>
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Save</button></div></form>`);
    m.el.querySelector('#tf').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target;
      const fields = f.fields.value.split('\n').map(l => l.split('|').map(s => s.trim())).filter(x => x[0]).map(([key, label, dt]) => ({ key: key.replace(/\W+/g, '_').toLowerCase(), label: label || key, data_type: dt === 'number' ? 'number' : 'text' }));
      const body = { name: f.name.value.trim(), where: f.where.value, icon: f.icon.value, fields };
      try { t ? await api(`/api/types/${t.id}`, { method: 'PUT', body }) : await api('/api/types', { method: 'POST', body }); m.close(); await loadState(); categories(v); } catch (err) { showError(err); }
    };
  }
}

// ---------- Dashboards ----------
async function dashboards(v) {
  const ds = S.data.dashboards;
  let tokens = [];
  try { tokens = (await api('/api/users')).tokens.filter(t => t.role === 'kiosk'); } catch { /* ignore */ }
  v.innerHTML = `${title('Dashboards & Widgets', 'Arrange widgets on the Dashboard page with Edit dashboard. Here you set rotation, night mode and kiosk links for wall tablets.')}
    ${ds.map(d => { const others = ds.filter(x => x.id !== d.id); return `<form class="card set-card" data-d="${esc(d.id)}">
      <div class="form-row"><label class="f grow">Dashboard name<input class="in" name="name" value="${esc(d.name)}" style="font-weight:600"></label><a class="btn" href="#/dashboard/${esc(d.id)}">${icon('eye', 15)} Open</a><button type="button" class="btn danger" data-del="${esc(d.id)}" aria-label="Delete dashboard">${icon('trash', 15)}</button></div>
      <div class="form-grid">
        <label class="f">Change to the next page every (seconds, 0 = never)<input class="in" type="number" min="0" name="rotate_seconds" value="${d.rotate_seconds || 0}"></label>
        <div class="f">Pages to rotate through${others.length ? `<div class="checks">${others.map(x => `<label class="tog"><input type="checkbox" name="rotate_with" value="${esc(x.id)}" ${(d.rotate_with || []).includes(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('')}</div>` : '<div class="mut" style="margin-top:12px;font-size:13px">Make a second dashboard to rotate between them.</div>'}</div>
      </div>
      <label class="tog"><input type="checkbox" name="night" ${d.night?.enabled ? 'checked' : ''}> Dark "night mode" on the wall tablet between</label>
      <div class="form-grid"><label class="f">From<input class="in" type="time" name="nfrom" value="${esc(d.night?.from || '22:00')}"></label><label class="f">To<input class="in" type="time" name="nto" value="${esc(d.night?.to || '06:30')}"></label></div>
      <div class="acts"><button class="btn pri">${icon('save', 15)} Save</button><button type="button" class="btn" data-kiosk="${esc(d.id)}">${icon('key', 15)} Make a kiosk link</button></div></form>`; }).join('')}
    <div class="section-h"><h2>Kiosk links in use</h2></div>
    <div class="card" style="padding:0"><table class="tbl"><tbody>${tokens.map(t => `<tr><td><b>${esc(t.name)}</b><div class="mut" style="font-size:12px">Made ${when(t.created_at)} · last used ${t.last_used ? ago(t.last_used) : 'never'}</div></td><td class="tacts"><button class="btn sm danger" data-revoke="${esc(t.id)}">${icon('trash', 13)} Revoke</button></td></tr>`).join('') || '<tr><td class="mut">None. A kiosk link lets a tablet show a dashboard without logging in - it can only look.</td></tr>'}</tbody></table></div>`;
  v.querySelectorAll('form[data-d]').forEach(f => f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.name.value, rotate_seconds: Number(f.rotate_seconds.value || 0), rotate_with: [...f.querySelectorAll('[name=rotate_with]:checked')].map(o => o.value), night: { enabled: f.night.checked, from: f.nfrom.value, to: f.nto.value } };
    try { await api(`/api/dashboards/${f.dataset.d}`, { method: 'PUT', body }); toast('Saved'); await loadState(); } catch (err) { showError(err); }
  });
  v.onclick = async (e) => {
    const k = e.target.closest('[data-kiosk]'), r = e.target.closest('[data-revoke]'), del = e.target.closest('[data-del]');
    try {
      if (k) { const t = await api(`/api/dashboards/${k.dataset.kiosk}/kiosk-token`, { method: 'POST', body: {} }); const link = `${location.origin}/#/kiosk/${k.dataset.kiosk}?t=${t.token}`; modal(`<h2>Kiosk link</h2><p>Open this on the tablet, then add it to the home screen (iPad: Share → Add to Home Screen). <b>It is shown only once.</b> It can only look at dashboards.</p><div class="kvc"><div class="v row" style="gap:6px"><span style="word-break:break-all">${esc(link)}</span>${copyBtn(link)}</div></div><div class="acts"><button class="btn pri" data-close>Done</button></div>`); dashboards(v); }
      if (r && await confirmBox('Revoke this kiosk link? The tablet using it stops working.', { ok: 'Revoke', danger: true })) { await api(`/api/tokens/${r.dataset.revoke}`, { method: 'DELETE' }); dashboards(v); }
      if (del && await confirmBox('Remove this dashboard?', { ok: 'Remove', danger: true })) { await api(`/api/dashboards/${del.dataset.del}`, { method: 'DELETE' }); await loadState(); dashboards(v); }
    } catch (err) { showError(err); }
  };
}

// ---------- Data & Git ----------
async function data(v) {
  const g = set().data?.git || {};
  let sys = {}; try { sys = await api('/api/system'); } catch { /* ignore */ }
  v.innerHTML = `${title('Data & Git', 'Your map is plain YAML files in the data folder - no database server. Keys and passwords are never in it.')}
    <div class="card set-card"><div class="kv"><div class="kvc wide"><div class="k">Data folder (your map)</div><div class="v">${esc(sys.data_dir || '')}</div></div><div class="kvc wide"><div class="k">Config folder (keys, logs, users - never share)</div><div class="v">${esc(sys.config_dir || '')}</div></div></div></div>
    <form class="card set-card" id="gitf"><h3>Keep the map in git</h3><p class="mut" style="margin:2px 0 0">Every change becomes a commit that names who made it. Push to a private repository on Gitea or GitHub if you like.</p>
      <label class="tog"><input type="checkbox" name="enabled" ${g.enabled ? 'checked' : ''}> Commit every change</label>
      <label class="tog" style="display:flex"><input type="checkbox" name="push" ${g.push ? 'checked' : ''}> Push to a remote repository</label>
      <label class="f">Remote repository address (keep it private!)<input class="in" name="remote" value="${esc(g.remote || '')}" placeholder="https://git.example.com/me/atlas-data.git"></label>
      <div class="row"><label class="f grow">Branch<input class="in" name="branch" value="${esc(g.branch || 'main')}"></label><label class="f grow">User name<input class="in" name="username" value="${esc(g.username || '')}"></label><label class="f grow">Access token<input class="in" type="password" name="token" placeholder="${S.data.git_token_set ? '•••• saved - type to replace' : ''}"></label></div>
      <label class="f">Commit author name<input class="in" name="author_name" value="${esc(g.author_name || 'Homelab Atlas')}"></label>
      <div class="acts" style="justify-content:flex-start"><button class="btn pri">Save</button></div></form>
    <div class="card set-card"><h3>Export</h3><p class="mut" style="margin:2px 0 10px">Readable copies of the map (no keys): for an AI assistant's instructions, or for someone taking over.</p>
      <div class="row"><a class="btn" href="/api/export/map.md">${icon('download', 15)} homelab-map.md</a><a class="btn" href="/api/export/inventory.csv">${icon('download', 15)} inventory.csv (opens in Excel / Sheets)</a></div></div>
    <div class="card set-card"><h3>Import from a spreadsheet</h3><p class="mut" style="margin:2px 0 10px">Bring in what you already wrote down: an inventory sheet (items) or a to-do sheet (tasks), saved as CSV. You see a preview before anything is added; rows already in Atlas are skipped.</p>
      <div class="row"><button class="btn" id="impitems">${icon('upload', 15)} Import items (CSV)</button><button class="btn" id="imptasks">${icon('upload', 15)} Import tasks (CSV)</button></div></div>`;
  v.querySelector('#impitems').onclick = async () => (await import('./tasks.js')).importDialog('items');
  v.querySelector('#imptasks').onclick = async () => (await import('./tasks.js')).importDialog('tasks');
  v.querySelector('#gitf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    if (f.token.value) await api('/api/settings/git-token', { method: 'POST', body: { token: f.token.value } }).catch(showError);
    saveSettings({ data: { git: { enabled: f.enabled.checked, push: f.push.checked, remote: f.remote.value.trim(), branch: f.branch.value.trim() || 'main', username: f.username.value.trim(), author_name: f.author_name.value.trim() } } });
  };
}

// ---------- Users ----------
async function users(v) {
  const r = await api('/api/users');
  v.innerHTML = `${title('Users & Access', 'Who can log in, and tokens for scripts, agents and tablets. Atlas has no public sign-up.')}
    <div class="section-h" style="margin-top:0"><h2>People</h2><span class="grow"></span><button class="btn pri" id="uadd">${icon('plus', 15)} Add person</button></div>
    <div class="card" style="padding:0"><table class="tbl"><tbody>${r.users.map(u => `<tr><td><b>${esc(u.name)}</b><div class="mut" style="font-size:12px">${esc(u.role)} · since ${when(u.created_at)}</div></td><td class="tacts"><button class="btn sm" data-pw="${esc(u.id)}">${icon('key', 13)} Change password</button><button class="btn sm danger" data-udel="${esc(u.id)}">${icon('trash', 13)} Remove</button></td></tr>`).join('') || '<tr><td class="mut">Demo mode has no accounts.</td></tr>'}</tbody></table></div>
    <p class="mut" style="font-size:12.5px">Roles: <b>owner</b> - everything incl. settings · <b>editor</b> - change the map · <b>viewer</b> - look only.</p>
    <div class="section-h"><h2>API tokens</h2><span class="grow"></span><button class="btn pri" id="tadd">${icon('plus', 15)} New token</button></div>
    <div class="card" style="padding:0"><table class="tbl"><tbody>${r.tokens.map(t => `<tr><td><b>${esc(t.name)}</b><div class="mut" style="font-size:12px">${esc(t.role)}${t.dashboard_id ? ` · dashboard ${esc(t.dashboard_id)}` : ''} · last used ${t.last_used ? ago(t.last_used) : 'never'}</div></td><td class="tacts"><button class="btn sm danger" data-trev="${esc(t.id)}">${icon('trash', 13)} Revoke</button></td></tr>`).join('') || '<tr><td class="mut">No tokens.</td></tr>'}</tbody></table></div>
    <p class="mut" style="font-size:12.5px">Token roles: <b>read</b> - look, and report workflow steps · <b>propose</b> - read + suggest new items that wait as AI guesses (good for AI agents) · <b>write</b> - change the map.</p>
    <div class="section-h"><h2>Connect an AI agent (MCP)</h2></div>
    <div class="card"><p style="margin-top:0">AI agents that speak <b>MCP</b> (Claude Code, Claude Desktop, Open WebUI, your own agent) can read the live map: search items, see what is down, list alerts and workflows, report workflow steps. With a <b>propose</b> token they can also suggest new items - they wait on the AI Guesses page until you confirm them.</p>
      <ol style="line-height:1.7;margin:0 0 10px;padding-left:20px"><li>Click <b>New token</b> above → name it after the agent → role <b>propose</b> (or <b>read</b>) → copy the token.</li><li>In the agent, add an MCP server of type <b>Streamable HTTP</b> with this address, and send the token as a Bearer header.</li></ol>
      <div class="kv"><div class="kvc wide"><div class="k">MCP address</div><div class="v row" style="gap:6px"><span class="mono">${esc(location.origin)}/api/mcp</span>${copyBtn(`${location.origin}/api/mcp`)}</div></div>
      <div class="kvc wide"><div class="k">Claude Code (one command)</div><div class="v row" style="gap:6px"><span class="mono" style="font-size:12px">claude mcp add --transport http atlas ${esc(location.origin)}/api/mcp --header "Authorization: Bearer atl_…"</span></div></div></div>
      <p class="mut" style="font-size:12.5px;margin-bottom:0">Tools: map_summary, search_items, get_item, list_alerts, list_workflows, list_devices, report_workflow_step, and with propose: propose_item, propose_link. Atlas never lets an agent start, stop or change your servers.</p></div>`;
  v.querySelector('#uadd').onclick = () => {
    const m = modal(`<h2>Add a person</h2><form id="uf"><label class="f">Name<input class="in" name="name" required></label><label class="f">Password (8+ characters)<input class="in" type="password" name="password" required minlength="8"></label><label class="f">Role<select class="in" name="role"><option>viewer</option><option>editor</option><option>owner</option></select></label><div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Add</button></div></form>`);
    m.el.querySelector('#uf').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/users', { method: 'POST', body: { name: e.target.name.value, password: e.target.password.value, role: e.target.role.value } }); m.close(); users(v); } catch (err) { showError(err); } };
  };
  v.querySelector('#tadd').onclick = () => {
    const m = modal(`<h2>New API token</h2><form id="tf"><label class="f">Name<input class="in" name="name" required placeholder="e.g. backup script"></label><label class="f">Role<select class="in" name="role"><option value="read">read</option><option value="propose">propose</option><option value="write">write</option></select></label><div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Create</button></div></form>`);
    m.el.querySelector('#tf').onsubmit = async (e) => { e.preventDefault(); try { const t = await api('/api/tokens', { method: 'POST', body: { name: e.target.name.value, role: e.target.role.value } }); m.close(); modal(`<h2>Your token</h2><p>Copy it now - <b>it is shown only once</b>. Use it as <span class="mono">Authorization: Bearer &lt;token&gt;</span>.</p><div class="kvc"><div class="v row" style="gap:6px"><span style="word-break:break-all">${esc(t.token)}</span>${copyBtn(t.token)}</div></div><div class="acts"><button class="btn pri" data-close>Done</button></div>`); users(v); } catch (err) { showError(err); } };
  };
  v.onclick = async (e) => {
    const pw = e.target.closest('[data-pw]'), ud = e.target.closest('[data-udel]'), tr = e.target.closest('[data-trev]');
    try {
      if (pw) {
        const who = r.users.find(u => u.id === pw.dataset.pw)?.name || '';
        const m = modal(`<h2>Change password${who ? ` for ${esc(who)}` : ''}</h2><p class="mut" style="margin-top:0">This is the password for logging in to Atlas (this web page). It is not the password of the Proxmox container.</p><form id="pf">
          <label class="f">New password (8+ characters)<input class="in" type="password" name="p" minlength="8" required autocomplete="new-password"></label>
          <label class="f">Type it again<input class="in" type="password" name="p2" minlength="8" required autocomplete="new-password"></label>
          <label class="tog" style="font-size:13px;margin-top:6px"><input type="checkbox" id="pshow"> Show the passwords</label>
          <div class="hint" id="perr" style="display:none">${icon('info')}<div>The two passwords are not the same.</div></div>
          <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Save</button></div></form>`);
        const f = m.el.querySelector('#pf');
        m.el.querySelector('#pshow').onchange = (ev) => { f.p.type = f.p2.type = ev.target.checked ? 'text' : 'password'; };
        f.p2.oninput = () => { m.el.querySelector('#perr').style.display = 'none'; };
        f.onsubmit = async (ev) => {
          ev.preventDefault();
          if (f.p.value !== f.p2.value) { m.el.querySelector('#perr').style.display = ''; f.p2.focus(); return; }
          try { await api(`/api/users/${pw.dataset.pw}/password`, { method: 'POST', body: { password: f.p.value } }); m.close(); toast('Password changed. Use it the next time you log in to Atlas.'); } catch (err) { showError(err); }
        };
      }
      if (ud && await confirmBox('Remove this person?', { ok: 'Remove', danger: true })) { await api(`/api/users/${ud.dataset.udel}`, { method: 'DELETE' }); users(v); }
      if (tr && await confirmBox('Revoke this token? Anything using it stops working.', { ok: 'Revoke', danger: true })) { await api(`/api/tokens/${tr.dataset.trev}`, { method: 'DELETE' }); users(v); }
    } catch (err) { showError(err); }
  };
}

// ---------- System log ----------
let logStream = null;
async function logs(v, params = {}) {
  const L = set().logs || {};
  v.innerHTML = `${title('System Log', 'What Atlas did and what went wrong. Click a line for details and a plain-language hint. Keys and passwords are always hidden as ••••.')}
    <div class="mapbar"><div class="seg" id="lv">${[['', 'All'], ['info', 'Info+'], ['warn', 'Warnings+'], ['error', 'Errors']].map(([k, l]) => `<button data-l="${k}" class="${(params.level || '') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <select class="in" id="lc" style="width:auto;margin:0"><option value="">Every part</option></select>
      <label class="search">${icon('search', 15)}<input id="lq" placeholder="Search the log" value="${esc(params.q || '')}"></label>
      <label class="tog" style="margin:0"><input type="checkbox" id="live" checked> Live</label><span class="grow"></span>
      <a class="btn" id="ldl" href="#">${icon('download', 15)} Download</a></div>
    <div class="logbox" id="lb"><div class="mut" style="padding:12px">Loading…</div></div>
    <details class="card set-card" style="margin-top:18px"><summary style="cursor:pointer;font-weight:600">Log settings and debug</summary>
      <form id="lsf"><div class="row"><label class="f grow">Level<select class="in" name="level">${['debug', 'info', 'warn', 'error'].map(l => `<option ${l === (L.level || 'info') ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label class="f grow">Keep logs (days)<input class="in" type="number" name="retention" value="${L.retention_days ?? 14}"></label><label class="f grow">Max size per day (MB)<input class="in" type="number" name="maxmb" value="${L.max_mb ?? 50}"></label></div>
      <div class="row" style="margin-top:12px"><button class="btn pri sm">Save</button></div></form>
      <div class="row" style="margin-top:14px"><select class="in" id="dbgc" style="width:auto;margin:0"></select><button class="btn sm" id="dbg">Turn on debug for 1 hour</button></div></details>`;
  const comp = v.querySelector('#lc');
  let entries = [];
  const draw = () => {
    v.querySelector('#lb').innerHTML = entries.map((e, i) => `<div class="logline${e.fixed_at ? ' was-fixed' : ''}" data-i="${i}"><span class="mut">${esc(new Date(e.t).toDateString() === new Date().toDateString() ? new Date(e.t).toLocaleTimeString() : new Date(e.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</span><span class="lv ${e.level}">${e.level.toUpperCase()}</span><span class="mut" style="overflow:hidden;text-overflow:ellipsis">${esc(e.component)}</span><span>${esc(e.msg)}${e.hint ? ` <span class="mut">- ${esc(e.hint)}</span>` : ''}${e.fixed_at ? ` <span class="fixed">${icon('check', 12)} working again ${ago(e.fixed_at)}</span>` : ''}</span></div>`).join('') || '<div class="mut" style="padding:12px">Nothing matches.</div>';
  };
  const q = () => `level=${v.querySelector('#lv .on')?.dataset.l || ''}&component=${encodeURIComponent(comp.value)}&q=${encodeURIComponent(v.querySelector('#lq').value)}`;
  const load = async () => {
    const r = await api(`/api/logs?${q()}&limit=400`);
    entries = r.entries;
    const cur = comp.value || params.component || '';
    const opts = [...new Set([...(r.components || []), ...(cur ? [cur] : [])])];
    comp.innerHTML = `<option value="">Every part</option>${opts.map(c => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('')}`;
    v.querySelector('#dbgc').innerHTML = opts.map(c => `<option>${esc(c)}</option>`).join('');
    v.querySelector('#ldl').href = `/api/logs/download?${q()}`;
    draw();
  };
  if (params.component) comp.innerHTML = `<option value="${esc(params.component)}" selected>${esc(params.component)}</option>`;
  await load().catch(showError);
  v.querySelector('#lv').onclick = (e) => { const b = e.target.closest('[data-l]'); if (!b) return; v.querySelectorAll('#lv button').forEach(x => x.classList.toggle('on', x === b)); load(); };
  comp.onchange = load;
  let t; v.querySelector('#lq').oninput = () => { clearTimeout(t); t = setTimeout(load, 300); };
  v.querySelector('#lb').onclick = (e) => {
    const l = e.target.closest('[data-i]'); if (!l) return; const x = entries[l.dataset.i];
    modal(`<h2><span class="lv ${x.level}">${x.level.toUpperCase()}</span> ${esc(x.component)}</h2><p class="mut">${esc(new Date(x.t).toLocaleString())}</p><p>${esc(x.msg)}</p>${x.hint ? `<div class="hint">${icon('info')}<div><b>What this usually means</b><br>${esc(x.hint)}</div></div>` : ''}${x.details ? `<pre class="mono" style="background:var(--main);padding:10px;border-radius:10px;overflow:auto;white-space:pre-wrap;font-size:12px">${esc(JSON.stringify(x.details, null, 2))}</pre>` : ''}<div class="acts"><button class="btn" data-copy="${esc(`${x.t} ${x.level} [${x.component}] ${x.msg} ${x.details ? JSON.stringify(x.details) : ''}`)}">${icon('copy', 15)} Copy</button><button class="btn" id="askerr">${icon('chat', 15)} Ask Atlas about this error</button><button class="btn pri" data-close>Close</button></div>`).el.querySelector('#askerr').onclick = () => document.dispatchEvent(new CustomEvent('ask-text', { detail: `What does this error mean and how do I fix it? ${x.component}: ${x.msg}${x.hint ? ` (hint: ${x.hint})` : ''}` }));
  };
  logStream?.close();
  logStream = new EventSource('/api/logs/stream');
  logStream.addEventListener('log', (e) => {
    if (!v.isConnected) { logStream.close(); return; }
    if (!v.querySelector('#live')?.checked) return;
    const x = JSON.parse(e.data);
    const lvl = v.querySelector('#lv .on')?.dataset.l || '';
    const rank = { debug: 0, info: 1, warn: 2, error: 3 };
    if (lvl && rank[x.level] < rank[lvl]) return;
    if (comp.value && !x.component.startsWith(comp.value)) return;
    const qq = v.querySelector('#lq').value.toLowerCase(); if (qq && !`${x.msg} ${x.component}`.toLowerCase().includes(qq)) return;
    entries.unshift(x); if (entries.length > 600) entries.pop(); draw();
  });
  v.querySelector('#lsf').onsubmit = (e) => { e.preventDefault(); const f = e.target; saveSettings({ logs: { level: f.level.value, retention_days: Number(f.retention.value), max_mb: Number(f.maxmb.value) } }); };
  v.querySelector('#dbg').onclick = async () => { try { await api('/api/logs/debug', { method: 'POST', body: { component: v.querySelector('#dbgc').value, minutes: 60 } }); toast('Debug is on for 1 hour'); } catch (e) { showError(e); } };
}

function audit(v) { v.innerHTML = `${title('Audit log', 'Every change to the map and settings, with who made it.')}<a class="btn pri" href="#/changes">${icon('history', 15)} Open the Changes page</a>`; }

// ---------- Backup ----------
function backup(v) {
  v.innerHTML = `${title('Backup & Restore', 'A backup holds your whole map and settings. Keys are only included if you give a passphrase (then they are encrypted with it).')}
    <form class="card set-card" id="bf"><h3>Download a backup</h3><label class="f">Passphrase to include keys (optional)<input class="in" type="password" name="p" placeholder="leave empty to leave keys out"></label><div class="acts" style="justify-content:flex-start"><button class="btn pri">${icon('download', 15)} Download backup</button></div></form>
    <form class="card set-card" id="rf"><h3>Restore</h3><p class="mut" style="margin:2px 0 0">The current data is kept in a folder next to it before anything is replaced.</p><label class="f">Backup file (.tar.gz)<input class="in" type="file" name="file" accept=".gz,.tgz,application/gzip" required></label><label class="f">Passphrase (if the backup has keys)<input class="in" type="password" name="p"></label><div class="acts" style="justify-content:flex-start"><button class="btn">${icon('upload', 15)} Restore</button></div></form>`;
  v.querySelector('#bf').onsubmit = async (e) => {
    e.preventDefault();
    try { const res = await api('/api/backup', { method: 'POST', body: { passphrase: e.target.p.value }, raw: true }); const blob = await res.blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `atlas-backup-${new Date().toISOString().slice(0, 10)}.tar.gz`; a.click(); toast('Backup downloaded'); } catch (err) { showError(err); }
  };
  v.querySelector('#rf').onsubmit = async (e) => {
    e.preventDefault();
    if (!await confirmBox('Replace the current map with this backup? (The current one is kept in a folder next to it.)', { ok: 'Restore', danger: true })) return;
    try { const r = await api(`/api/restore?passphrase=${encodeURIComponent(e.target.p.value)}`, { method: 'POST', body: e.target.file.files[0], headers: { 'content-type': 'application/gzip' } }); toast('Restored'); await loadState(); modal(`<h2>Restored</h2><p>The previous data was kept in:<br><span class="mono">${esc(r.kept)}</span></p><div class="acts"><button class="btn pri" data-close>OK</button></div>`); } catch (err) { showError(err); }
  };
}

// ---------- System ----------
// A command with a copy button. A Proxmox command whose container number Atlas could not find gets
// a small box: type the number and the command (and what the copy button copies) fills in.
const cmdRow = (cmd) => {
  if (!String(cmd || '').includes('<CT number>')) return `<div class="kvc wide cmdrow"><div class="v row" style="gap:6px;align-items:flex-start"><span class="mono" style="font-size:12px;word-break:break-all;flex:1">${esc(cmd)}</span>${copyBtn(cmd)}</div></div>`;
  return `<div class="ctbox row" style="gap:8px;align-items:center;margin:2px 0 6px"><label class="mut" style="font-size:12.5px" for="ctn">Your Atlas container number</label><input class="in ctn" id="ctn" inputmode="numeric" placeholder="e.g. 112" style="width:110px;height:34px"></div>
    <div class="kvc wide cmdrow" data-tpl="${esc(cmd)}"><div class="v row" style="gap:6px;align-items:flex-start"><span class="mono cmdtxt" style="font-size:12px;word-break:break-all;flex:1">${esc(cmd)}</span>${copyBtn(cmd)}</div></div>`;
};
function wireCtBoxes(v) {
  v.querySelectorAll('.ctn').forEach(inp => {
    inp.oninput = () => {
      const n = inp.value.replace(/\D/g, '').slice(0, 9); if (inp.value !== n) inp.value = n;
      v.querySelectorAll('.cmdrow[data-tpl]').forEach(r => {
        const cmd = r.dataset.tpl.replace('<CT number>', n || '<CT number>');
        r.querySelector('.cmdtxt').textContent = cmd; r.querySelector('[data-copy]').dataset.copy = cmd;
      });
    };
  });
}

function updateBlock(u) {
  const i = u.install || { kind: 'other', commands: {} };
  const c = i.commands || {};
  if (i.kind === 'docker') return `<div class="sec-h">How to update</div>
    <p class="mut" style="margin:0 0 6px">Atlas runs in <b>Docker</b>. In the folder with your <span class="mono">docker-compose.yml</span>:</p>${cmdRow(c.docker)}
    <p class="mut" style="margin:8px 0 0">Or let Watchtower do it. Your map, keys and settings stay in the volumes.</p>`;
  if (i.kind === 'npm') return `<div class="sec-h">How to update</div>
    <p class="mut" style="margin:0 0 6px">Atlas was installed with <b>npm</b>. Stop it (Ctrl+C), then run:</p>${cmdRow(c.npm)}
    <p class="mut" style="margin:8px 0 0">Then start it again with <span class="mono">homelab-atlas</span>. Your map, keys and settings are in <span class="mono">~/.homelab-atlas</span> and are kept. With <span class="mono">npx homelab-atlas</span> you always get the newest version.</p>`;
  if (i.button) return `<div class="sec-h">Update</div>
    <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">
      <button class="btn pri" id="unow" ${u.available ? '' : 'disabled'}>${icon('download', 15)} ${u.available ? `Update now to ${esc(u.latest)}` : 'Up to date'}</button>
      <span class="mut" style="font-size:12.5px">From ${esc(i.locked_source)}. Your map, keys, users and settings are kept.</span>
    </div>
    <div id="uprog"></div>
    <details style="margin-top:10px"><summary class="mut" style="font-size:13px">Update from a terminal instead</summary>
      <p class="mut" style="margin:8px 0 6px">Inside the Atlas machine (Proxmox: click the container → <b>Console</b>), as root:</p>${cmdRow(c.inside)}
      <p class="mut" style="margin:8px 0 6px">Or from the Proxmox host <b>Shell</b>${i.ctid ? '' : ' - type your Atlas container number in the box (Proxmox shows it in front of the container name, e.g. <b>112 (atlas)</b>)'}:</p>${cmdRow(c.host)}
    </details>`;
  if (!c.inside) return `<div class="sec-h">How to update</div>
    <div class="hint">${icon('info')}<div>Fill in <b>Where Atlas is installed from</b> above (for example <span class="mono">https://github.com/OWNER/atlas</span>) and click <b>Save</b>. Atlas then shows the update command for you to copy.</div></div>`;
  return `<div class="sec-h">How to update</div>
    <p class="mut" style="margin:0 0 6px">Run this <b>once</b>; after that the <b>Update now</b> button appears here. It downloads the newest version from your repository and keeps your map, keys, users and settings.</p>
    <p class="mut" style="margin:0 0 6px"><b>From the Proxmox host Shell</b> (Proxmox → click your node → <b>&gt;_ Shell</b>)${i.ctid ? `, for this Atlas container <b>${esc(i.ctid)}</b>` : ' - type your Atlas container number in the box first (Proxmox shows it in front of the container name, e.g. <b>112 (atlas)</b>)'}:</p>${cmdRow(c.host)}
    <p class="mut" style="margin:10px 0 6px"><b>Or inside the Atlas machine</b> as root (Proxmox: click the container → <b>Console</b>; a VM: SSH):</p>${cmdRow(c.inside)}
    <p class="mut" style="margin:10px 0 0">Docker instead? <span class="mono">${esc(c.docker)}</span>. Then press <b>Ctrl+F5</b> in the browser.</p>`;
}

function watchUpdate(v, u) {
  const box = v.querySelector('#uprog'); const btn = v.querySelector('#unow');
  if (btn) btn.disabled = true;
  let gone = 0;
  const tick = async () => {
    let p;
    try { p = await api('/api/system/update/progress'); gone = 0; } catch { gone++; }
    if (p && p.version && p.version !== u.current && (p.state === 'ok' || p.state === 'running')) { box.innerHTML = `<div class="hint ok-h">${icon('check')}<div><b>Atlas ${esc(p.version)} is running.</b> Reloading the page…</div></div>`; setTimeout(() => location.reload(), 1500); return; }
    if (p?.state === 'failed') { box.innerHTML = `<div class="hint">${icon('info')}<div><b>The update failed.</b> Atlas ${esc(u.current)} keeps running. What it said:</div></div><pre class="mono uplog">${esc(p.log)}</pre>`; if (btn) btn.disabled = false; return; }
    if (p?.state === 'ok' && p.version === u.current && /already/.test(p.result || '')) { box.innerHTML = `<div class="hint">${icon('info')}<div>${esc(p.result)}</div></div>`; return; }
    box.innerHTML = `<div class="hint">${icon('refresh')}<div><b>${p?.state === 'waiting' ? 'Starting the update…' : gone ? 'Atlas is restarting…' : 'Updating…'}</b> This page reloads by itself when the new version answers.</div></div>${p?.log ? `<pre class="mono uplog">${esc(p.log.split('\n').slice(-12).join('\n'))}</pre>` : ''}`;
    if (p?.state === 'waiting' && Date.now() - started > 60000) { box.innerHTML += `<div class="hint">${icon('info')}<div>Nothing picked up the request. Run <span class="mono">atlas-update</span> once by hand in the Atlas machine (it sets up the button again).</div></div>`; if (btn) btn.disabled = false; return; }
    setTimeout(tick, 2500);
  };
  const started = Date.now();
  tick();
}

async function system(v) {
  const s = await api('/api/system');
  let u = await api('/api/system/update?check=1').catch(() => ({ current: s.version }));
  const src = set().system?.update_source || '';
  const draw = () => {
    v.innerHTML = `${title('System', 'Which version you have, newer versions, and the health of Atlas itself.')}
    <div class="card set-card">
      <h3>Version</h3>
      <div class="kv">
        <div class="kvc"><div class="k">You have</div><div class="v">${esc(u.current || s.version)}</div></div>
        <div class="kvc"><div class="k">Newest</div><div class="v">${u.latest ? `${esc(u.latest)}${u.available ? ' <span class="pill pub">UPDATE</span>' : ' <span class="mut">- up to date</span>'}` : '<span class="mut">unknown</span>'}</div></div>
        <div class="kvc"><div class="k">Checked</div><div class="v">${u.checked_at ? ago(u.checked_at) : 'never'}</div></div>
      </div>
      ${u.error ? `<div class="hint">${icon('info')}<div>${esc(u.error)}</div></div>` : ''}
      ${u.available && u.notes ? `<details style="margin-top:8px"><summary>What is new in ${esc(u.latest)}</summary><pre class="mono" style="white-space:pre-wrap;font-size:12px">${esc(u.notes)}</pre></details>` : ''}
      <form id="usf" class="form-row">
        <label class="f grow">Where Atlas is installed from (your GitHub or Gitea repository)<input class="in" name="src" value="${esc(src)}" placeholder="https://github.com/you/atlas"></label>
        <button class="btn">${icon('save', 15)} Save</button>
        <button type="button" class="btn" id="uchk">${icon('refresh', 15)} Check now</button>
      </form>
      ${updateBlock(u)}
    </div>
    <div class="card set-card">
      <h3>Atlas itself</h3>
      <div class="kv">${[['Running for', `${Math.round(s.uptime_s / 3600)} h`], ['Memory used', `${s.memory_mb} MB`], ['Node.js', s.node], ['Items on the map', s.items], ['Mode', s.demo ? 'Demo' : 'Normal'], ['Map folder', s.data_dir], ['Keys & Logs folder', s.config_dir]].map(([k, val]) => `<div class="kvc"><div class="k">${k}</div><div class="v mono" style="font-size:12.5px;word-break:break-all">${esc(val)}</div></div>`).join('')}</div>
      <div class="sec-h">Last scans</div>${s.sources.map(x => `<div class="wrow">${x.status === 'ok' ? ok('OK') : x.status === 'error' ? bad() : '<span class="mut">-</span>'} ${esc(x.name)}<span class="r">${x.last_run ? ago(x.last_run) : 'never'}</span></div>`).join('') || '<p class="mut">No sources yet.</p>'}
      <div class="form-row" style="margin-top:14px"><button class="btn danger" id="rst">${icon('refresh', 15)} Restart Atlas</button></div>
    </div>`;
    v.querySelector('#usf').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/settings', { method: 'PUT', body: { system: { update_source: e.target.src.value.trim() } } }); await loadState(); u = await api('/api/system/update?check=force'); toast('Saved'); draw(); } catch (err) { showError(err); } };
    v.querySelector('#uchk').onclick = async () => { try { u = await api('/api/system/update?check=force'); draw(); } catch (err) { showError(err); } };
    wireCtBoxes(v);
    const upd = v.querySelector('#unow');
    if (upd) upd.onclick = async () => {
      if (!await confirmBox(`Update Atlas from ${u.current} to ${u.latest} now? It downloads the new version from ${u.install.locked_source}, keeps your map, keys and users, and restarts (about 1-3 minutes).`, { ok: 'Update now' })) return;
      try { await api('/api/system/update', { method: 'POST', body: { version: u.latest } }); watchUpdate(v, u); } catch (err) { showError(err); }
    };
    v.querySelector('#rst').onclick = async () => { if (!await confirmBox('Restart Atlas now? The page reconnects by itself.', { ok: 'Restart' })) return; try { const r = await api('/api/system/restart', { method: 'POST' }); toast(r.message); } catch (err) { showError(err); } };
  };
  draw();
}
