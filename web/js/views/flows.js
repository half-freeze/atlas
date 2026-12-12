// Workflows: list, create and edit (including "Pick from map"), and play them on the map.
import { S, node, can, loadState } from '../state.js';
import { api } from '../api.js';
import { icon } from '../icons.js';
import { esc, modal, toast, showError, confirmBox, ago, actorLabel } from '../ui.js';
import { startPick } from './map.js';
import { grouped, flowText, flowWhere } from '../flowgroups.js';

let fq = '', fonly = ''; const fshut = new Set(), fopen = new Set(); // big groups (more than 8) start closed // search words and filter survive the live redraws

const FILTERS = [['', 'All'], ['failed', 'Last run failed'], ['auto', 'Found by Atlas'], ['mine', 'Made by you']];
const fits = (f, k) => !k || (k === 'failed' ? f.last_run?.status === 'failed' || (f.job_result && !/^(success|0)$/i.test(f.job_result)) : k === 'auto' ? !!f.discovered : !f.discovered);

function flowCard(f) {
    const live = S.flowLive[f.id];
    const lr = f.last_run;
    const lrTxt = lr ? `${lr.status === 'ok' ? '✓ worked' : lr.status === 'failed' ? '✗ failed' : lr.status === 'running' ? '… running' : lr.status} · ${ago(lr.ended || lr.started)}` : 'never reported';
    return `<div class="card fcard"><div class="row">${f.confirmed === false ? '<span class="pill guess">AI GUESS</span>' : ''}<h3 class="grow">${esc(f.name)}</h3>${live ? `<span class="pill pub">LIVE · step ${live.step + 1}</span>` : ''}</div>
      <div class="mut" style="font-size:12.5px">${icon('clock', 13)} ${flowWhere(f) ? `${esc(flowWhere(f))} · ` : ''}${esc(f.trigger || 'manual')} · <span class="${lr?.status === 'failed' ? 'bad-txt' : ''}">Last run: ${esc(lrTxt)}</span></div>
      ${f.job ? `<div class="mut" style="font-size:12px">${f.job_next ? `Next run ${esc(f.job_next)}` : ''}${f.job_last ? `${f.job_next ? ' · ' : ''}ran ${esc(f.job_last)}` : ''}${f.job_result && !/^(success|0)$/i.test(f.job_result) ? ` · <span class="bad-txt">last run failed (${esc(f.job_result)})</span>` : ''}</div>` : ''}
      ${f.discovered ? `<div class="mut" style="font-size:12px">Atlas ${esc(f.discovered)}${f.user_edited ? ' - edited by you, so Atlas keeps your version' : ''}</div>` : ''}
      ${f.source_changed ? `<div class="fnote">${icon('refresh', 13)} The source changed since you edited this (now: ${esc(f.source_changed.steps.map(st => node(st.node_id)?.name || st.node_id).join(' → '))})${can('write') ? `<button class="btn sm" data-follow="${esc(f.id)}">Use the new version</button>` : ''}</div>` : ''}
      ${f.source_gone ? `<div class="fnote" style="background:var(--warn-soft, #fdf0dc)">${icon('warn', 13)} No longer in its source since ${ago(f.source_gone)} (the job was changed or removed). Kept because you kept it - remove it if it is not needed.</div>` : ''}
      <ol style="margin:10px 0 12px;padding-left:20px;line-height:1.7">${(f.steps || []).map(s => `<li>${esc(s.title || node(s.node_id)?.name || s.node_id)} <span class="mut">· ${esc(node(s.node_id)?.name || 'missing item')}</span></li>`).join('')}</ol>
      <div class="facts"><a class="btn pri sm fplay" href="#/map/topology?play=${esc(f.id)}">${icon('play', 13)} Play on the map</a>${can('write') ? `<button class="btn sm" data-runs="${esc(f.id)}">${icon('history', 13)} Runs</button><button class="btn sm" data-edit="${esc(f.id)}">${icon('edit', 13)} Edit</button><button class="btn sm danger" data-del="${esc(f.id)}">${icon('trash', 13)} Remove</button>` : ''}</div>
      <div class="mut" style="font-size:11.5px;margin-top:10px">Changed ${ago(f.updated_at)} by ${actorLabel(f.updated_by)}</div></div>`;
}

export function renderFlows(root) {
  const all = S.data.flows;
  const words = fq.toLowerCase().split(/\s+/).filter(Boolean);
  const fs = all.filter(f => fits(f, fonly) && words.every(w => flowText(f).includes(w)));
  const hadFocus = document.activeElement?.id === 'fq', caret = document.activeElement?.selectionStart;
  root.innerHTML = `<p class="mut" style="margin:0 0 12px">Workflows show how work moves through your homelab - a movie request, a backup, a deploy. Press play to watch one on the map. Scripts and agents can also report each step live.</p>
  <div class="mapbar ftool">
    <label class="tsearch">${icon('search', 15)}<input class="in sm" id="fq" type="search" placeholder="Search workflows, steps, items" value="${esc(fq)}" autocomplete="off"></label>
    <div class="seg">${FILTERS.map(([k, l]) => `<button class="btn sm ${fonly === k ? 'on' : ''}" data-fonly="${k}">${l} (${all.filter(f => fits(f, k)).length})</button>`).join('')}</div>
    <span class="grow"></span>${can('write') ? `<button class="btn pri" id="fnew">${icon('plus', 15)} New workflow</button>` : ''}
  </div>
  ${all.length && !fs.length ? `<div class="empty"><b>Nothing matches</b>Try fewer words, or another filter.</div>` : ''}
  ${fs.length ? grouped(fs).map(([gid, label, list]) => { const closed = !fq && (fshut.has(gid) || (!fopen.has(gid) && list.length > 8)); return `<section class="fgrp"><button class="fgh" data-fg="${gid}">${icon(closed ? 'right' : 'down', 14)} ${esc(label)} <span class="mut">${list.length}</span></button>${closed ? '' : `<div class="cards fcards">${list.map(flowCard).join('')}</div>`}</section>`; }).join('') : all.length ? '' : `<div class="empty"><b>No workflows yet</b>Make one with New workflow: pick the boxes on the map in the order the work happens.</div>`}
  <div id="learnbox"></div>
  <div class="card" style="margin-top:18px"><h3>Report live steps from a script</h3><p class="mut" style="margin:4px 0 8px">Make an API token with the "read" role in Settings → Users & Access, then call this at each step. The workflow lights up live on the map and dashboards.</p>
  <pre class="mono" style="background:var(--main);padding:10px;border-radius:10px;overflow:auto;margin:0">curl -X POST -H "Authorization: Bearer atl_..." -H "content-type: application/json" \\
  -d '{"step": 0, "status": "running", "message": "Backup started"}' \\
  ${esc(location.origin)}/api/flows/&lt;workflow-id&gt;/event</pre>
  <p class="mut" style="margin:8px 0 0;font-size:13px">Steps count from 0. Send <span class="mono">"status": "done"</span> on the last step to finish the run, or <span class="mono">"failed"</span> on any step to raise an alert. The workflow ID is shown under <b>Runs</b>.</p></div>
  <div class="card" style="margin-top:14px"><h3>Let Atlas learn a workflow from your script</h3><p class="mut" style="margin:4px 0 8px">No workflow yet? Just name the job and say what happens at each step. Atlas groups the steps into runs, and after <b>3 runs with the same steps</b> it suggests the workflow (as an AI guess). On a machine with the atlas-agent:</p>
  <pre class="mono" style="background:var(--main);padding:10px;border-radius:10px;overflow:auto;margin:0">atlas-agent event "Nightly photo sync" "Copying new photos"            # this machine
atlas-agent event "Nightly photo sync" "Saved on the NAS" running nas   # another item (name, ID or IP)
atlas-agent event "Nightly photo sync" "Finished" done                  # or: failed</pre>
  <p class="mut" style="margin:8px 0 6px;font-size:13px">From anywhere else, with a <b>write</b> or agent token:</p>
  <pre class="mono" style="background:var(--main);padding:10px;border-radius:10px;overflow:auto;margin:0">curl -X POST -H "Authorization: Bearer atl_..." -H "content-type: application/json" \\
  -d '{"job": "Nightly photo sync", "message": "Saved on the NAS", "item": "nas", "status": "running"}' \\
  ${esc(location.origin)}/api/activity</pre>
  <p class="mut" style="margin:8px 0 0;font-size:13px">A run ends with <span class="mono">done</span>, <span class="mono">failed</span>, or after 30 minutes with no new step. Once the workflow exists, the same commands light it up live and keep its run history.</p></div>`;
  loadLearning(root);
  root.querySelector('#fnew')?.addEventListener('click', () => flowForm());
  const qi = root.querySelector('#fq');
  qi.oninput = () => { fq = qi.value; renderFlows(root); };
  if (hadFocus) { qi.focus(); qi.setSelectionRange(caret ?? fq.length, caret ?? fq.length); }
  root.onclick = async (e) => {
    const fo = e.target.closest('[data-fonly]'); if (fo) { fonly = fo.dataset.fonly; return renderFlows(root); }
    const fg = e.target.closest('[data-fg]'); if (fg) { const g = fg.dataset.fg; if (fg.nextElementSibling) { fshut.add(g); fopen.delete(g); } else { fopen.add(g); fshut.delete(g); } return renderFlows(root); }
    const fw = e.target.closest('[data-follow]'); if (fw) { try { await api(`/api/flows/${encodeURIComponent(fw.dataset.follow)}/follow-source`, { method: 'POST' }); toast('Updated to the new version from the source'); await loadState(); } catch (err) { showError(err); } return; }
    const rn = e.target.closest('[data-runs]'); if (rn) return showRuns(S.data.flows.find(f => f.id === rn.dataset.runs));
    const ed = e.target.closest('[data-edit]'); if (ed) return flowForm(S.data.flows.find(f => f.id === ed.dataset.edit));
    const del = e.target.closest('[data-del]');
    if (del && await confirmBox('Remove this workflow?', { ok: 'Remove', danger: true })) { try { await api(`/api/flows/${del.dataset.del}`, { method: 'DELETE' }); toast('Removed'); await loadState(); renderFlows(root); } catch (err) { showError(err); } }
  };
}

async function loadLearning(root) {
  const box = root.querySelector('#learnbox'); if (!box) return;
  let r; try { r = await api('/api/activity'); } catch { return; }
  if (!r.jobs?.length) return;
  box.innerHTML = `<div class="section-h"><h2>Learning from your scripts</h2></div><div class="card" style="padding:0"><table class="tbl"><tbody>${r.jobs.map(j => `<tr><td><b>${esc(j.name)}</b><div class="mut" style="font-size:12px">${j.runs} run(s)${j.failed ? ` · ${j.failed} failed` : ''} · last ${j.last ? ago(j.last) : 'never'}</div></td>
    <td style="font-size:13px">${j.flow_id ? `${icon('check', 13)} Workflow made` : j.matching >= j.need ? 'Ready: the workflow appears in AI guesses' : `${j.matching} of ${j.need} matching runs`}</td>
    <td class="tacts">${can('write') ? `<button class="btn sm danger" data-forget="${esc(j.key)}">${icon('trash', 13)} Forget</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  box.onclick = async (e) => { const fg = e.target.closest('[data-forget]'); if (fg && await confirmBox('Forget the runs of this job? A workflow already made stays.', { ok: 'Forget', danger: true })) { try { await api(`/api/activity/${encodeURIComponent(fg.dataset.forget)}`, { method: 'DELETE' }); loadLearning(root); } catch (err) { showError(err); } } };
}

export function flowForm(f = null, draft = null) {
  const v = draft || f || { name: '', trigger: '', steps: [] };
  const list = [...S.data.nodes].sort((a, b) => a.name.localeCompare(b.name));
  const m = modal(`<h2>${f ? 'Edit workflow' : 'New workflow'}</h2>
    <form id="ff"><label class="f">Name *<input class="in" name="name" required value="${esc(v.name)}" placeholder="e.g. Nightly backup"></label>
    <label class="f">When does it run?<input class="in" name="trigger" value="${esc(v.trigger || '')}" placeholder="e.g. every day 02:00, when code is pushed, only when I start it"></label>
    <div class="sec-h">Steps</div><div id="steps"></div>
    <div class="row" style="margin-top:8px"><button type="button" class="btn sm" id="sadd">${icon('plus', 14)} Add step</button><button type="button" class="btn sm" id="spick">${icon('map', 14)} Pick from map</button></div>
    <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn pri">${icon('save', 15)} Save</button></div></form>`, { wide: true });
  let steps = (v.steps || []).map(s => ({ ...s }));
  const render = () => {
    m.el.querySelector('#steps').innerHTML = steps.map((s, i) => `<div class="row" style="align-items:flex-end;border:1px solid var(--line);border-radius:12px;padding:4px 10px 10px;margin-top:8px" data-i="${i}">
      <b style="width:20px;margin-bottom:10px">${i + 1}</b>
      <label class="f grow">Item<select class="in" data-k="node_id">${list.map(n => `<option value="${esc(n.id)}" ${n.id === s.node_id ? 'selected' : ''}>${esc(n.name)}</option>`).join('')}</select></label>
      <label class="f grow">What happens<input class="in" data-k="title" value="${esc(s.title || '')}" placeholder="e.g. Saved to the NAS"></label>
      <label class="f grow">More detail (optional)<input class="in" data-k="caption" value="${esc(s.caption || '')}"></label>
      <button type="button" class="iconbtn" data-up aria-label="Move up">↑</button><button type="button" class="iconbtn" data-down aria-label="Move down">↓</button><button type="button" class="iconbtn" data-rm aria-label="Remove step">${icon('trash', 15)}</button></div>`).join('') || '<div class="mut">No steps yet. Add them one by one, or click Pick from map and click the boxes in order.</div>';
  };
  const sync = () => m.el.querySelectorAll('[data-i]').forEach(r => { const s = steps[r.dataset.i]; r.querySelectorAll('[data-k]').forEach(el => { s[el.dataset.k] = el.value; }); });
  render();
  m.el.querySelector('#steps').onclick = (e) => {
    const r = e.target.closest('[data-i]'); if (!r) return; sync(); const i = Number(r.dataset.i);
    if (e.target.closest('[data-rm]')) steps.splice(i, 1);
    if (e.target.closest('[data-up]') && i > 0) [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
    if (e.target.closest('[data-down]') && i < steps.length - 1) [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]];
    render();
  };
  m.el.querySelector('#sadd').onclick = () => { sync(); steps.push({ node_id: list[0]?.id, title: '', caption: '' }); render(); };
  m.el.querySelector('#spick').onclick = () => {
    sync();
    const form = m.el.querySelector('#ff');
    const keep = { name: form.name.value, trigger: form.trigger.value, steps };
    m.close();
    startPick((picked) => {
      location.hash = '#/flows';
      setTimeout(() => flowForm(f, { ...keep, steps: [...keep.steps, ...picked.map(id => ({ node_id: id, title: node(id)?.name || id, caption: '' }))] }), 200);
    });
  };
  m.el.querySelector('#ff').onsubmit = async (e) => {
    e.preventDefault(); sync();
    const body = { name: e.target.name.value.trim(), trigger: e.target.trigger.value.trim() || 'manual', icon: 'flow', steps: steps.filter(s => s.node_id).map(s => ({ node_id: s.node_id, title: s.title || node(s.node_id)?.name || '', caption: s.caption || '' })) };
    try { f ? await api(`/api/flows/${f.id}`, { method: 'PUT', body }) : await api('/api/flows', { method: 'POST', body }); m.close(); toast('Saved'); await loadState(); if (location.hash.startsWith('#/flows')) renderFlows(document.getElementById('page')); } catch (err) { showError(err); }
  };
}

async function showRuns(f) {
  if (!f) return;
  let runs = [];
  try { runs = (await api(`/api/flows/${f.id}/runs`)).runs; } catch (e) { return showError(e); }
  const title = (i) => f.steps?.[i]?.title || `Step ${i + 1}`;
  modal(`<h2>${esc(f.name)} - runs</h2>
    <div class="mut" style="margin-bottom:10px">Workflow ID: <span class="mono">${esc(f.id)}</span></div>
    ${runs.length ? runs.map(r => `<div class="card" style="padding:10px 12px;margin-bottom:8px"><div class="row"><b class="grow">${r.status === 'ok' ? '✓ Worked' : r.status === 'failed' ? '✗ Failed' : r.status === 'running' ? '… Running' : esc(r.status)}</b><span class="mut">${ago(r.started)}${r.ended ? ` · took ${Math.max(1, Math.round((Date.parse(r.ended) - Date.parse(r.started)) / 1000))} s` : ''}</span></div>
      <ol style="margin:6px 0 0;padding-left:20px;font-size:13px;line-height:1.6">${r.steps.map(s => `<li value="${s.step + 1}">${esc(title(s.step))} - <b>${esc(s.status)}</b>${s.message ? ` <span class="mut">${esc(s.message)}</span>` : ''} <span class="mut">· ${actorLabel(s.by)}</span></li>`).join('')}</ol></div>`).join('')
    : '<div class="mut">No runs reported yet. Use the curl example on the Workflows page, the atlas-agent, or an AI agent over MCP.</div>'}
    <div class="acts"><button class="btn" data-close>Close</button></div>`, { wide: true });
}
