// AI providers (optional). Atlas works fully without AI; with it, it can describe new things,
// suggest categories and links, and answer "Ask Atlas" questions. AI can only PROPOSE changes to
// Atlas's own map data - a person presses Apply. It never acts on the homelab.
import { config } from '../config.js';
import { request } from '../http-client.js';
import { getSecret } from '../secrets.js';
import * as store from '../store.js';
import { logger } from '../log.js';
import { getLive } from '../state.js';
import { isPrivateHost, hostOf, newId, slug } from '../util.js';

const log = logger('ai');

export const PROVIDER_KINDS = [
  { kind: 'ollama', name: 'Ollama (local)', local: true, fields: [
    { key: 'base_url', label: 'Ollama address', type: 'text', default: 'http://192.0.2.40:11434', required: true },
    { key: 'model', label: 'Model', type: 'text', placeholder: 'qwen3:8b', required: true }] },
  { kind: 'openai', name: 'OpenAI-compatible (OpenAI, OpenRouter, Groq, DeepSeek, Mistral, LM Studio, vLLM…)', fields: [
    { key: 'base_url', label: 'API address', type: 'text', default: 'https://api.openai.com/v1', required: true },
    { key: 'api_key', label: 'API key', type: 'secret' },
    { key: 'model', label: 'Model', type: 'text', required: true }],
    presets: [
      { name: 'OpenAI', base_url: 'https://api.openai.com/v1' }, { name: 'OpenRouter', base_url: 'https://openrouter.ai/api/v1' },
      { name: 'Groq', base_url: 'https://api.groq.com/openai/v1' }, { name: 'DeepSeek', base_url: 'https://api.deepseek.com/v1' },
      { name: 'Mistral', base_url: 'https://api.mistral.ai/v1' }, { name: 'LM Studio (local)', base_url: 'http://192.0.2.40:1234/v1' }] },
  { kind: 'anthropic', name: 'Anthropic (Claude)', fields: [
    { key: 'api_key', label: 'API key', type: 'secret', required: true },
    { key: 'model', label: 'Model', type: 'text', required: true, placeholder: 'see your Anthropic console for model names' }] },
  { kind: 'gemini', name: 'Google Gemini', fields: [
    { key: 'api_key', label: 'API key', type: 'secret', required: true },
    { key: 'model', label: 'Model', type: 'text', required: true, placeholder: 'see Google AI Studio for model names' }] },
];

const sec = (p, k) => p._secrets?.[k] || getSecret(`ai:${p.id}:${k}`);
/** "192.0.2.40:11434" → "http://192.0.2.40:11434" (people often leave out http://). */
export function fixUrl(u) { const t = String(u || '').trim().replace(/\/+$/, ''); return !t || /^https?:\/\//i.test(t) ? t : `http://${t}`; }
const base = (p) => fixUrl(p.base_url);

export function isLocal(p) {
  if (p.kind === 'ollama') return isPrivateHost(hostOf(base(p)));
  if (p.kind === 'openai') return isPrivateHost(hostOf(base(p)));
  return false;
}

export function actorFor(p) { return `ai:${p.kind}:${p.model}`; }

/** Which provider does a job? Respects the "local only" switch. */
export function providerFor(task = 'chat') {
  const s = store.settings().ai || {};
  if (!s.enabled) return null;
  const list = store.all('ai_providers').filter(p => p.enabled !== false && (!s.local_only || isLocal(p)));
  const chosen = s.task_models?.[task];
  return list.find(p => p.id === chosen) || list[0] || null;
}

export async function listModels(p) {
  const key = sec(p, 'api_key');
  switch (p.kind) {
    case 'ollama': return (await request(`${base(p)}/api/tags`, { timeout: 10000 })).data.models.map(m => m.name);
    case 'openai': return (await request(`${base(p)}/models`, { headers: key ? { Authorization: `Bearer ${key}` } : {}, timeout: 15000 })).data.data.map(m => m.id);
    case 'anthropic': return (await request('https://api.anthropic.com/v1/models', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } })).data.data.map(m => m.id);
    case 'gemini': return (await request(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`)).data.models.map(m => m.name.replace(/^models\//, ''));
    default: return [];
  }
}

export async function chat(p, messages, { system = '', json = false, timeout = 180000, short = false } = {}) {
  const key = sec(p, 'api_key');
  const started = Date.now();
  let text = '';
  switch (p.kind) {
    case 'ollama': {
      const r = await request(`${base(p)}/api/chat`, { method: 'POST', timeout, json: { model: p.model, stream: false, ...(json ? { format: 'json' } : {}), ...(short ? { think: false, options: { num_predict: 20 } } : {}), messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages] } });
      text = r.data.message?.content || ''; break;
    }
    case 'openai': {
      const r = await request(`${base(p)}/chat/completions`, { method: 'POST', timeout, headers: key ? { Authorization: `Bearer ${key}` } : {}, json: { model: p.model, messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages] } });
      text = r.data.choices?.[0]?.message?.content || ''; break;
    }
    case 'anthropic': {
      const r = await request('https://api.anthropic.com/v1/messages', { method: 'POST', timeout, headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, json: { model: p.model, max_tokens: 2000, system, messages } });
      text = (r.data.content || []).map(c => c.text || '').join(''); break;
    }
    case 'gemini': {
      const r = await request(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(p.model)}:generateContent?key=${encodeURIComponent(key)}`, { method: 'POST', timeout, json: {
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })) } });
      text = r.data.candidates?.[0]?.content?.parts?.map(x => x.text).join('') || ''; break;
    }
    default: throw new Error(`Unknown AI provider kind ${p.kind}`);
  }
  log.info(`${p.name}: answered in ${Date.now() - started} ms (${p.model})`, { provider: p.id, model: p.model, ms: Date.now() - started, chars: text.length });
  return text;
}

export async function preflight(p) {
  const started = Date.now();
  let models = [];
  try {
    try { models = await listModels(p); } catch (e) { log.debug('Model list not available', { error: e.message }); }
    const reply = await chat(p, [{ role: 'user', content: 'Reply with the single word: ready' }], { timeout: 240000, short: true });
    return { ok: true, ms: Date.now() - started, reply: reply.trim().slice(0, 80), models: models.slice(0, 200), modelFound: !models.length || models.includes(p.model) };
  } catch (e) {
    const { hintFor } = await import('../log.js');
    log.error(`Preflight of "${p.name}" failed: ${e.message}`, { error: e.message, body: e.body });
    const slow = /TIMEOUT|Timed out/i.test(e.message) && models.length > 0;
    return { ok: false, error: e.message, hint: slow ? `The model list came back, so ${p.name} is reachable - but ${p.model || 'the model'} did not answer within 4 minutes. A big model (e.g. 27B) may still be loading or be too slow on this machine: try Run preflight again in a minute, or pick a smaller model (Edit → List models).` : hintFor(e.message) };
  }
}

// ---------------- Ask Atlas ----------------
function mapContext(focusId) {
  const cats = store.all('categories');
  const lines = store.all('nodes').slice(0, 600).map(n => {
    const ep = (n.endpoints || [])[0];
    const addr = ep ? (ep.url || [ep.host, ep.port].filter(Boolean).join(':')) : '';
    const l = getLive(n.id) || {};
    const bad = (l.checks || []).filter(c => !c.ok).map(c => `${c.label}: ${c.detail}`);
    const st = `${l.status || 'unknown'}${l.reason ? ` (${l.reason})` : ''}${bad.length > 1 ? ` [${bad.slice(1).join('; ')}]` : ''}`;
    return [n.id, n.name, n.type_id, n.category_id || '', n.parent_id || '', n.vmid || '', addr, n.access || '', st, (n.description || '').replace(/\s+/g, ' ').slice(0, 90)].join(' | ');
  });
  const links = store.all('links').slice(0, 800).map(l => `${l.from_id} -> ${l.to_id} (${l.kind})`);
  const flows = store.all('flows').map(f => `${f.id}: ${f.name} [${(f.steps || []).map(s => s.node_id).join(' > ')}]`);
  // Evidence the agents carry (kernel messages, disks that dropped), so the AI can say WHY something broke.
  const evidence = store.all('nodes').flatMap(n => {
    const a = getLive(n.id)?.agent; if (!a) return [];
    const out = [];
    const errs = (a.kernel_errors || []).slice(-8);
    if (errs.length) out.push(`${n.id} kernel messages (last 24 h): ${errs.map(e => `[${String(e.time || '').slice(0, 19)}] ${e.msg}`).join(' || ')}`);
    const disks = a.disk_ids || [];
    if (disks.length) out.push(`${n.id} disks (by-id, connected since; machine up ${Math.round((a.uptime || 0) / 3600)} h): ${disks.map(d => `${d.dev}=${d.id} since ${d.since ? new Date(d.since * 1000).toISOString().slice(0, 16) : '?'}${d.reconnected ? ' RECONNECTED AFTER BOOT' : ''}`).join('; ')}`);
    return out;
  }).slice(0, 40);
  return [
    `Categories (id: name): ${cats.map(c => `${c.id}: ${c.name}`).join('; ')}`,
    `Types: ${store.all('types').map(t => t.id).join(', ')}`,
    'Items (id | name | type | category | runs inside | vmid | address | access | status | description):',
    ...lines,
    'Links:', ...links,
    'Workflows:', ...flows,
    ...(evidence.length ? ['Evidence from agents (use it to explain causes; a disk reconnected after boot means that disk or its USB link dropped, not the whole machine):', ...evidence] : []),
    focusId ? `The user is asking about item id "${focusId}".` : '',
  ].join('\n');
}

const ASK_SYSTEM = `You are "Ask Atlas", the assistant inside Homelab Atlas, a map of the user's homelab.
Answer in plain, friendly words for a beginner. Be short. Use only the map data given; if something is not in the map, say so.
You CANNOT run commands or change servers. You can only PROPOSE changes to the map. When the user asks to add, change, link,
confirm or create something, reply with a short explanation AND a fenced code block marked json containing {"actions":[...]}.
Allowed actions (use existing ids from the map where possible):
 {"op":"add_node","name":"...","type_id":"lxc|vm|docker|app|host|device|storage|game-server|...","category_id":"...","parent_id":"...","host":"192.0.2.5","port":8080,"url":"","access":"lan|vpn|public|off","description":"..."}
 {"op":"update_node","id":"...","fields":{"name":"...","description":"...","category_id":"...","parent_id":"...","access":"...","host":"...","port":0}}
 {"op":"add_link","from_id":"...","to_id":"...","kind":"public|local|storage|vpn|gpu"}
 {"op":"add_category","name":"...","icon":"box"}
 {"op":"add_flow","name":"...","trigger":"...","steps":[{"node_id":"...","title":"..."}]}
 {"op":"confirm_node","id":"..."}
Only include the json block when proposing changes.`;

export async function ask(messages, focusId) {
  const p = providerFor('chat');
  if (!p && config.demo) return demoAsk(messages);
  if (!p) return { reply: 'AI is turned off. Turn it on in Settings → AI Providers & Models, or use the + Add button to add things by hand.', proposals: [], off: true };
  const sys = `${ASK_SYSTEM}\n\nMAP DATA:\n${mapContext(focusId)}`;
  const text = await chat(p, messages.slice(-12), { system: sys });
  const proposals = parseProposals(text);
  const reply = text.replace(/```json[\s\S]*?```/g, '').trim();
  return { reply, proposals, provider: p.name, model: p.model, actor: actorFor(p) };
}

/** Demo mode has no AI: a made-up answer that shows how Ask Atlas proposes changes. */
function demoAsk(messages) {
  const q = String(messages.at(-1)?.content || '');
  const ip = q.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/)?.[1];
  const port = Number(q.match(/port\s*(\d{2,5})/i)?.[1] || 0) || undefined;
  const ct = q.match(/\b(CT|VM)\s*(\d+)/i);
  const name = (q.match(/add (?:my |the |a )?([\w-]+(?: [\w-]+)?)/i)?.[1] || 'new thing').replace(/ server$/i, '');
  const cat = q.match(/categor(?:y|ies) (?:called |named )?["“]?([\w &-]+?)["”]?(?:[.,]|$)/i)?.[1]?.trim();
  if (!/\b(add|put|create)\b/i.test(q)) return { reply: 'Demo mode: there is no AI here, so this is a made-up answer. With an AI provider set up (Settings → AI Providers & Models), Ask Atlas answers questions about your map and proposes changes you can apply.', proposals: [], provider: 'demo', model: 'demo' };
  const catId = cat ? (store.all('categories').find(c => c.name.toLowerCase() === cat.toLowerCase())?.id || slug(cat)) : 'unsorted';
  const actions = [...(cat && !store.get('categories', catId) ? [{ op: 'add_category', name: cat, icon: 'box' }] : []),
    { op: 'add_node', name, type_id: ct ? ct[1].toLowerCase() === 'vm' ? 'vm' : 'lxc' : 'app', category_id: catId, host: ip, port, access: 'lan', description: ct ? `${ct[1].toUpperCase()} ${ct[2]}` : '' }];
  return { reply: `Demo mode (made-up answer, no AI): I would add "${name}"${ip ? ` at ${ip}${port ? ':' + port : ''}` : ''}${cat ? ` in a category "${cat}"` : ''}. Check it below and press Apply.`, proposals: actions.map(a => ({ id: newId('pr-'), ...a, summary: summarize(a) })), provider: 'demo', model: 'demo' };
}

function parseProposals(text) {
  const m = text.match(/```json\s*([\s\S]*?)```/);
  if (!m) return [];
  let obj; try { obj = JSON.parse(m[1]); } catch { return []; }
  const actions = Array.isArray(obj) ? obj : obj.actions || [];
  return actions.slice(0, 20).map(a => ({ id: newId('pr-'), ...a, summary: summarize(a) })).filter(a => a.summary);
}

function nm(id) { return store.get('nodes', id)?.name || id; }
function summarize(a) {
  switch (a.op) {
    case 'add_node': return `Add "${a.name}" (${a.type_id || 'app'})${a.parent_id ? ` inside ${nm(a.parent_id)}` : ''}${a.category_id ? ` in ${store.get('categories', a.category_id)?.name || a.category_id}` : ''}${a.host ? ` at ${a.host}${a.port ? ':' + a.port : ''}` : ''}`;
    case 'update_node': return store.get('nodes', a.id) ? `Change ${nm(a.id)}: ${Object.entries(a.fields || {}).map(([k, v]) => `${k} → ${v}`).join(', ')}` : null;
    case 'add_link': return store.get('nodes', a.from_id) && store.get('nodes', a.to_id) ? `Link ${nm(a.from_id)} → ${nm(a.to_id)} (${a.kind || 'local'})` : null;
    case 'add_category': return `New category "${a.name}"`;
    case 'add_flow': return `New workflow "${a.name}" with ${(a.steps || []).length} steps`;
    case 'confirm_node': return store.get('nodes', a.id) ? `Confirm ${nm(a.id)}` : null;
    default: return null;
  }
}

/** Apply one proposal. The change is credited to the AI and confirmed by the user who pressed Apply. */
export function applyProposal(a, aiActor, userActor) {
  const t = new Date().toISOString();
  switch (a.op) {
    case 'add_category': return store.create('categories', { id: slug(a.name), name: a.name, icon: a.icon || 'box', colour: '#0F5560', sort_order: 80, confirmed: true, confirmed_by: userActor, confirmed_at: t }, aiActor, 'Ask Atlas');
    case 'add_node': {
      let cat = a.category_id;
      if (cat && !store.get('categories', cat)) cat = store.create('categories', { id: slug(cat), name: cat, icon: 'box', colour: '#0F5560', sort_order: 80 }, aiActor, 'Ask Atlas').id;
      return store.create('nodes', {
        id: slug(a.name), name: a.name, type_id: a.type_id || 'app', category_id: cat || 'unsorted', parent_id: a.parent_id && store.get('nodes', a.parent_id) ? a.parent_id : null,
        site_id: 'home', description: a.description || '', access: a.access || 'lan', expected_state: 'running', tags: [],
        endpoints: a.host || a.url ? [{ id: newId('ep-'), kind: a.access === 'public' ? 'public' : 'local', host: a.host || null, port: a.port ? Number(a.port) : null, url: a.url || null, probe: true, manual: true }] : [],
        fields: {}, source_id: null, source_ref: null, confirmed: true, confirmed_by: userActor, confirmed_at: t, added_on: t, first_seen: t, locked_fields: ['name', 'description', 'category_id', 'parent_id', 'endpoints'],
      }, aiActor, 'Ask Atlas');
    }
    case 'update_node': {
      const n = store.get('nodes', a.id); const f = { ...(a.fields || {}) };
      const patch = {};
      for (const k of ['name', 'description', 'category_id', 'parent_id', 'access', 'type_id']) if (f[k] !== undefined) patch[k] = f[k];
      if (f.host || f.port) {
        const eps = [...(n.endpoints || [])];
        if (eps[0]) eps[0] = { ...eps[0], host: f.host ?? eps[0].host, port: f.port ? Number(f.port) : eps[0].port, manual: true };
        else eps.push({ id: newId('ep-'), kind: 'local', host: f.host, port: f.port ? Number(f.port) : null, probe: true, manual: true });
        patch.endpoints = eps;
      }
      patch.locked_fields = store.lockFields(n, Object.keys(patch));
      return store.update('nodes', a.id, patch, aiActor, `Ask Atlas, approved by ${userActor}`);
    }
    case 'add_link': return store.create('links', { from_id: a.from_id, to_id: a.to_id, kind: a.kind || 'local', id: `${a.from_id}--${a.to_id}` }, aiActor, 'Ask Atlas');
    case 'add_flow': return store.create('flows', { name: a.name, trigger: a.trigger || 'manual', icon: 'flow', steps: (a.steps || []).filter(s => store.get('nodes', s.node_id)).map(s => ({ node_id: s.node_id, title: s.title || nm(s.node_id), caption: s.caption || '' })), confirmed: true, confirmed_by: userActor, confirmed_at: t }, aiActor, 'Ask Atlas');
    case 'confirm_node': return store.update('nodes', a.id, { confirmed: true, confirmed_by: userActor, confirmed_at: t }, userActor, 'confirmed via Ask Atlas');
    default: throw new Error('Unknown action');
  }
}

// ---------------- describe new items ----------------
const queue = [];
let busy = false;

export function enqueueDescribe(id) {
  const s = store.settings();
  if (!s.ai?.enabled || !(s.guess_policy?.ai_may_propose || []).includes('nodes')) return;
  queue.push(id);
  setTimeout(drain, 2000);
}

async function drain() {
  if (busy) return;
  const p = providerFor('describe');
  if (!p) { queue.length = 0; return; }
  busy = true;
  try {
    while (queue.length) {
      const id = queue.shift();
      const n = store.get('nodes', id);
      if (!n || n.confirmed || (n.locked_fields || []).includes('description')) continue;
      const cats = store.all('categories').map(c => `${c.id}: ${c.name}`).join('; ');
      const parent = n.parent_id ? store.get('nodes', n.parent_id) : null;
      const prompt = `A homelab scanner found a new item. Describe it for a beginner and choose a category.\n` +
        `Item: name=${n.name}; type=${n.type_id}; image=${n.fields?.image || ''}; ports=${n.ports || ''}; notes=${(n.description || '').slice(0, 300)}; runs inside=${parent?.name || 'nothing'}.\n` +
        `Existing categories: ${cats}.\nAnswer ONLY JSON: {"description":"one short sentence","category_id":"existing id or empty","new_category":"name if none fits, else empty"}`;
      try {
        const text = await chat(p, [{ role: 'user', content: prompt }], { json: true, timeout: 90000 });
        const j = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || '{}');
        const actor = actorFor(p);
        const patch = {};
        if (j.description && !n.description) patch.description = String(j.description).slice(0, 300);
        let cat = j.category_id && store.get('categories', j.category_id) ? j.category_id : null;
        if (!cat && j.new_category && (store.settings().guess_policy?.ai_may_propose || []).includes('categories')) {
          cat = store.get('categories', slug(j.new_category))?.id || store.create('categories', { id: slug(j.new_category), name: j.new_category, icon: 'box', colour: '#0F5560', sort_order: 70, confirmed: false, added_on: new Date().toISOString() }, actor, 'suggested for a new item').id;
        }
        if (cat && !n.parent_id && !(n.locked_fields || []).includes('category_id') && (n.category_id === 'unsorted' || !n.category_id)) patch.category_id = cat;
        if (Object.keys(patch).length) store.update('nodes', id, patch, actor, 'AI guess for a new item');
      } catch (e) { log.warn(`Could not describe ${n.name}: ${e.message}`); }
    }
  } finally { busy = false; }
}
