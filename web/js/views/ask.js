// "Ask Atlas": the built-in assistant. It answers from the map and can PROPOSE changes,
// which are only saved when you press Apply.
import { S, node, can, loadState } from '../state.js';
import { api } from '../api.js';
import { icon } from '../icons.js';
import { esc, toast, showError } from '../ui.js';

let msgs = [];
let focusId = null;
let pending = false; // waiting for an answer - the panel can be minimized meanwhile

export function mountAsk() {
  if (document.getElementById('askfab')) return;
  const fab = document.createElement('button');
  fab.id = 'askfab'; fab.className = 'fab'; fab.innerHTML = `${icon('chat', 18)}<span>Ask Atlas</span>`; fab.setAttribute('aria-label', 'Ask Atlas');
  const panel = document.createElement('div');
  panel.id = 'ask'; panel.className = 'ask'; panel.setAttribute('role', 'dialog');
  document.body.append(fab, panel);
  fab.onclick = () => { if (panel.classList.contains('show')) return minimize(); open(); };
  document.addEventListener('ask-about', (e) => { focusId = e.detail; open(`Tell me about ${node(e.detail)?.name || e.detail}`); });
  document.addEventListener('ask-text', (e) => { open(e.detail); });
}

function open(prefill = '') {
  document.getElementById('ask').classList.add('show');
  setFab();
  draw(prefill);
}

function minimize() {
  document.getElementById('ask').classList.remove('show');
  setFab();
}

// The button shows what is going on while the chat is minimized:
// "Thinking…" while waiting, then a dot and "Answer ready" until you open it.
function setFab(ready = false) {
  const fab = document.getElementById('askfab'); if (!fab) return;
  const shown = document.getElementById('ask')?.classList.contains('show');
  const label = shown ? 'Ask Atlas' : pending ? 'Thinking…' : ready ? 'Answer ready' : 'Ask Atlas';
  fab.classList.toggle('ready', !shown && ready);
  fab.classList.toggle('busy', !shown && pending);
  fab.innerHTML = `${icon('chat', 18)}<span>${label}</span>${!shown && ready ? '<i class="fabdot"></i>' : ''}`;
  fab.setAttribute('aria-label', label);
}

function aiInfo() {
  const a = S.data.settings.ai || {};
  if (!a.enabled) return S.data.demo ? 'Demo: made-up answers' : 'AI is off';
  const p = (S.data.ai_providers || []).find(x => x.id === a.task_models?.chat) || (S.data.ai_providers || [])[0];
  return p ? `${p.name} · ${p.model}${a.local_only !== false ? ' · local only' : ''}` : 'No provider';
}

function draw(prefill = '') {
  const panel = document.getElementById('ask');
  const off = !S.data.settings.ai?.enabled || !(S.data.ai_providers || []).length;
  panel.innerHTML = `<div class="ah">${icon('chat', 16)} Ask Atlas<small>${esc(aiInfo())}</small><button class="iconbtn" style="width:28px;height:28px;margin-left:8px" id="askmin" aria-label="Minimize" title="Minimize - the answer keeps coming">${icon('minus', 15)}</button></div>
    <div class="msgs" id="msgs">${msgs.length ? '' : `<div class="msg a">Hi! I know your map. Ask things like:<br>• <i>What is reachable from the internet?</i><br>• <i>Why is something amber?</i><br>• <i>Add my Minecraft server, CT 150, port 25565, in a new category Gaming.</i><br>Changes I suggest are only saved when you press <b>Apply</b>.<br><span class="mut" style="font-size:12px">This chat lives only in this browser tab: it is gone when you reload the page. Atlas does not store it.</span>${off ? `<br><br><b>AI is off.</b> Turn it on in <a href="#/settings/ai">Settings → AI Providers & Models</a>, or add things with <b>+ Add item</b> on the Map.` : ''}</div>`}${msgs.map(render).join('')}${pending ? '<div class="msg a mut" id="thinking">Thinking…</div>' : ''}</div>
    <form class="ai-in" id="askf"><input class="in" style="margin:0" name="q" ${pending ? 'disabled' : ''} placeholder="Ask or tell Atlas what to change…" value="${esc(prefill)}" autocomplete="off"><button class="btn pri" ${pending ? 'disabled' : ''}>Send</button></form>`;
  panel.querySelector('#askmin').onclick = minimize;
  const box = panel.querySelector('#msgs'); box.scrollTop = box.scrollHeight;
  panel.querySelector('#askf').onsubmit = send;
  box.onclick = apply;
  if (!pending) panel.querySelector('input').focus();
}

function render(m, i) {
  if (m.role === 'user') return `<div class="msg u">${esc(m.content)}</div>`;
  return `<div class="msg a">${esc(m.content)}${(m.proposals || []).map((p, j) => `<div class="prev"><b>${esc(p.summary)}</b><div class="row" style="margin-top:8px">${p.applied ? `<span class="badge-ok">${icon('check', 13)} Applied</span>` : p.cancelled ? '<span class="mut">Cancelled</span>' : `${can('write') ? `<button class="btn pri sm" data-ap="${i}:${j}">Apply</button>` : ''}${p.op === 'add_node' && can('write') ? `<button class="btn sm" data-ed="${i}:${j}">Edit first</button>` : ''}<button class="btn sm" data-cx="${i}:${j}">Cancel</button>`}</div></div>`).join('')}</div>`;
}

async function send(e) {
  e.preventDefault();
  const q = e.target.q.value.trim(); if (!q || pending) return;
  msgs.push({ role: 'user', content: q });
  pending = true;
  draw();
  try {
    const r = await api('/api/ask', { method: 'POST', body: { messages: msgs.map(({ role, content }) => ({ role, content })), focus_id: focusId } });
    msgs.push({ role: 'assistant', content: r.reply || '(no answer)', proposals: r.proposals || [], actor: r.actor });
  } catch (err) { msgs.push({ role: 'assistant', content: `${err.message}${err.hint ? `\n${err.hint}` : ''}` }); }
  pending = false;
  // Minimized while waiting: keep the answer and mark the button instead of popping up.
  if (document.getElementById('ask')?.classList.contains('show')) draw(); else setFab(true);
}

async function apply(e) {
  const b = e.target.closest('[data-ap],[data-cx],[data-ed]'); if (!b) return;
  const [i, j] = (b.dataset.ap || b.dataset.cx || b.dataset.ed).split(':').map(Number);
  const m = msgs[i]; const p = m.proposals[j];
  if (b.dataset.cx) { p.cancelled = true; return draw(); }
  if (b.dataset.ed) {
    const { nodeForm } = await import('./items.js');
    nodeForm(null, { name: p.name, type_id: p.type_id, category_id: S.data.catById[p.category_id] ? p.category_id : 'unsorted', parent_id: p.parent_id, description: p.description, access: p.access || 'lan', endpoints: p.host || p.url ? [{ kind: 'local', host: p.host, port: p.port, url: p.url, probe: true }] : [] });
    p.cancelled = true; return draw();
  }
  try { await api('/api/ask/apply', { method: 'POST', body: { proposal: p, actor: m.actor } }); p.applied = true; toast('Applied'); await loadState(); draw(); } catch (err) { showError(err); }
}
