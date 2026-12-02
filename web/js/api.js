// Talking to the Atlas server.
export class ApiErr extends Error { constructor(msg, status, hint) { super(msg); this.status = status; this.hint = hint; } }

export async function api(path, { method = 'GET', body, raw = false, headers = {} } = {}) {
  const opts = { method, headers: { ...headers }, credentials: 'same-origin' };
  if (body instanceof Blob || body instanceof ArrayBuffer) opts.body = body;
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
  const res = await fetch(path, opts);
  if (raw) { if (!res.ok) throw new ApiErr(`HTTP ${res.status}`, res.status); return res; }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new ApiErr(data?.error || `HTTP ${res.status}`, res.status, data?.hint);
  return data;
}

/** Live updates from the server (Server-Sent Events). Reconnects by itself. */
export function listen(handlers) {
  let es;
  const open = () => {
    es = new EventSource('/api/events');
    for (const [type, fn] of Object.entries(handlers)) es.addEventListener(type, (e) => { try { fn(JSON.parse(e.data)); } catch (err) { console.error(err); } });
    es.onerror = () => { handlers.offline?.(); };
    es.onopen = () => { handlers.online?.(); };
  };
  open();
  return () => es.close();
}
