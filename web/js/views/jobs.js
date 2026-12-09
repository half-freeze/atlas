// Scheduled Jobs: every timer, cron job and Windows scheduled task the atlas-agent sees on your
// machines - what it runs, when, where, and which other items it reaches. Read-only.
import { api } from '../api.js';
import { icon } from '../icons.js';
import { esc, showError, modal } from '../ui.js';
import { can } from '../state.js';
import { openItem } from './items.js';

let filter = { machine: '', q: '', only: '' };

export async function renderJobs(root) {
  let r;
  try { r = await api('/api/schedules'); } catch (e) { showError(e); return; }
  const machines = [...new Map(r.jobs.map(j => [j.node_id, j.node_name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const kindTxt = { timer: 'systemd timer', cron: 'cron', task: 'Windows task' };
  const draw = () => {
    const q = filter.q.toLowerCase();
    const list = r.jobs.filter(j => (!filter.machine || j.node_id === filter.machine) && (!filter.only || (filter.only === 'failed' ? j.failed : filter.only === 'off' ? j.on === false : j.kind === filter.only))
      && (!q || `${j.title} ${j.name} ${j.command} ${j.node_name} ${j.when} ${j.description || ''}`.toLowerCase().includes(q)));
    const failed = r.jobs.filter(j => j.failed).length;
    root.innerHTML = `
    <p class="mut" style="margin:0 0 12px">Jobs your machines run on a schedule - <b>what</b> they run, <b>when</b>, <b>where</b>, and which other items they reach. Found by the atlas-agent (1.3.0 or newer): systemd timers and cron on Linux, Task Scheduler on Windows. The jobs every system brings (apt-daily, logrotate…) are left out. Atlas only reads them.</p>
    <div class="cards" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));margin-bottom:16px">
      <div class="card"><div class="mut">Jobs</div><div class="big">${r.jobs.length}</div><div class="mut" style="font-size:12.5px">on ${machines.length} machine(s)</div></div>
      <div class="card"><div class="mut">Last run failed</div><div class="big${failed ? ' bad-txt' : ''}">${failed}</div><div class="mut" style="font-size:12.5px">${failed ? 'see the red rows' : 'all fine'}</div></div>
      <div class="card"><div class="mut">Reach other items</div><div class="big">${r.jobs.filter(j => j.reaches.length).length}</div><div class="mut" style="font-size:12.5px">e.g. a backup to the NAS</div></div>
      <div class="card"><div class="mut">Shown as workflows</div><div class="big">${r.jobs.filter(j => j.flow_id).length}</div><div class="mut" style="font-size:12.5px">on the Workflows page</div></div>
    </div>
    ${r.old_agents.length ? `<div class="hint">${icon('info')}<div><b>${r.old_agents.map(m => esc(m.name)).join(', ')}</b> ${r.old_agents.length > 1 ? 'have' : 'has'} an older agent (${esc(r.old_agents[0].version || 'unknown')}) that does not report scheduled jobs yet. Update it: <b>Settings → Agents</b> → tick <b>Let Linux agents update themselves</b>, or run the update command shown there once.</div></div>` : ''}
    <div class="mapbar">
      <div class="seg">${[['', `All (${r.jobs.length})`], ['failed', `Failed (${failed})`], ['off', `Off (${r.jobs.filter(j => j.on === false).length})`], ['timer', 'Timers'], ['cron', 'Cron'], ['task', 'Windows']].map(([k, l]) => `<button class="btn sm ${filter.only === k ? 'on' : ''}" data-only="${k}">${l}</button>`).join('')}</div>
      <select class="in sm" id="jm"><option value="">All machines</option>${machines.map(([id, n]) => `<option value="${esc(id)}" ${filter.machine === id ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
      <input class="in" id="jq" placeholder="Search: backup, rsync, nas…" value="${esc(filter.q)}" style="max-width:260px">
      <span class="grow"></span>
    </div>
    ${list.length ? `<div class="card" style="padding:0;overflow:auto"><table class="tbl jobs"><thead><tr><th>What</th><th>When</th><th>Where</th><th>Reaches</th><th>Next / last run</th></tr></thead><tbody>
      ${list.map(j => `<tr class="${j.failed ? 'bad-row' : ''}${j.on === false ? ' is-off' : ''}">
        <td><b>${esc(j.title)}</b> ${j.on === false ? '<span class="pill off" title="Switched off - it does not run">off</span>' : j.on === true ? '<span class="pill on" title="Switched on - it runs on its schedule">on</span>' : ''} <span class="pill">${esc(kindTxt[j.kind] || j.kind)}</span>${j.flow_id ? ` <a class="pill" href="#/flows" title="Also on the Workflows page">${icon('flow', 11)} workflow</a>` : ''}
          <div class="jdesc">${j.description ? `${esc(j.description)}<span class="mut jfrom">${{ you: ' - your words', systemd: ' - from the system', comment: ' - from the comment above it', atlas: ' - Atlas\'s guess' }[j.description_from] || ''}</span>` : '<span class="mut">No description yet.</span>'}${can('write') ? ` <button class="tlink" data-note="${esc(j.key)}" title="Write what this job does in your own words">${j.description_from === 'you' ? 'Edit' : 'Describe'}</button>` : ''}</div>
          ${j.command ? `<div class="mono mut" style="font-size:11.5px;word-break:break-all;margin-top:3px">${esc(j.command)}</div>` : ''}
          <div class="mut" style="font-size:11.5px">${esc(j.kind === 'cron' ? j.name : j.name)}${j.user ? ` · runs as ${esc(j.user)}` : ''}</div></td>
        <td style="min-width:150px"><b style="font-weight:600">${esc(j.when || '-')}</b>${j.when !== j.schedule && j.schedule ? `<div class="mono mut" style="font-size:11.5px">${esc(j.schedule)}</div>` : ''}</td>
        <td><button class="chip" data-go="${esc(j.node_id)}">${esc(j.node_name)}</button></td>
        <td>${j.reaches.map(t => `<button class="chip" data-go="${esc(t.id)}">${esc(t.name)}</button>`).join(' ')}${(j.outside || []).map(h => `<div class="mut" style="font-size:12px" title="Not an item on your map">${icon('globe', 11)} ${esc(h)}</div>`).join('')}${!j.reaches.length && !(j.outside || []).length ? '<span class="mut">only this machine</span>' : ''}</td>
        <td style="font-size:12.5px;min-width:170px">${j.next ? `<div>Next: ${esc(j.next)}</div>` : ''}${j.last ? `<div class="mut">Last: ${esc(j.last)}</div>` : ''}${j.failed ? `<div class="bad-txt"><b>Last run failed</b> (${esc(j.result)})</div>` : j.result ? `<div class="ok-txt">${icon('check', 12)} ok</div>` : (!j.next && !j.last ? '<span class="mut">cron does not say</span>' : '')}</td>
      </tr>`).join('')}</tbody></table></div>`
      : `<div class="card mut">${r.jobs.length ? 'No job matches.' : 'No scheduled jobs found yet. Put the atlas-agent (1.3.0 or newer) on your machines: <a href="#/settings/agents">Settings → Agents</a>. The Proxmox host itself needs the agent too to show its cron jobs.'}</div>`}
    ${r.machines_without_jobs.length ? `<p class="mut" style="font-size:12.5px;margin-top:10px">No own jobs on: ${r.machines_without_jobs.map(m => esc(m.name)).join(', ')}.</p>` : ''}
    <p class="mut" style="font-size:12.5px;margin-top:6px">A failed job: on that machine run <span class="mono">journalctl -u &lt;name&gt; -n 50</span> (timers) or look at the job's own log (cron). "Reaches" is found from addresses and item names in the command.</p>`;
    root.querySelector('#jm').onchange = (e) => { filter.machine = e.target.value; draw(); };
    const qi = root.querySelector('#jq');
    qi.oninput = () => { filter.q = qi.value; const pos = qi.selectionStart; draw(); const n = root.querySelector('#jq'); n.focus(); n.setSelectionRange(pos, pos); };
    root.onclick = async (e) => {
      const nb = e.target.closest('[data-note]');
      if (nb) {
        const j = r.jobs.find(x => x.key === nb.dataset.note);
        const m = modal(`<h2>What does "${esc(j.title)}" do?</h2><p class="mut" style="margin-top:0">On ${esc(j.node_name)} · ${esc(j.when || j.schedule || '')}</p>
          <form id="jnf"><label class="f">In your own words <span class="mut">(shown instead of the system's description or Atlas's guess; empty = remove)</span><textarea class="in" name="text" rows="3" maxlength="300" placeholder="e.g. Copies the Proxmox settings to the NAS every morning">${esc(j.description_from === 'you' ? j.description : '')}</textarea></label>
          <div class="acts"><span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">Save</button></div></form>`);
        m.el.querySelector('#jnf').onsubmit = async (ev) => { ev.preventDefault(); try { await api('/api/schedules/note', { method: 'PUT', body: { key: j.key, text: ev.target.text.value } }); m.close(); renderJobs(root); } catch (err) { showError(err); } };
        return;
      }
      const o = e.target.closest('[data-only]'); if (o) { filter.only = o.dataset.only; return draw(); }
      const g = e.target.closest('[data-go]'); if (g) openItem(g.dataset.go);
    };
  };
  draw();
}
