import { config } from './config.js';
// Outgoing HTTP requests (to Proxmox, Portainer, notification services, AI providers, ...).
// Adds timeouts, optional "don't verify self-signed HTTPS certificates", and clear error messages.
import { Agent, fetch as ufetch } from 'undici';

const insecureAgent = new Agent({ connect: { rejectUnauthorized: false }, headersTimeout: 20000, bodyTimeout: 60000 });
const normalAgent = new Agent({ headersTimeout: 20000, bodyTimeout: 60000 });
// Slow answers (a local AI loading a big model can take minutes before the first byte) need their own
// agents, or the 20-second header limit above cuts them off before our own timeout.
const slowAgents = new Map();
function agentFor(verifyTls, timeout) {
  if (timeout <= 20000) return verifyTls ? normalAgent : insecureAgent;
  const k = `${verifyTls}:${timeout}`;
  if (!slowAgents.has(k)) slowAgents.set(k, new Agent({ ...(verifyTls ? {} : { connect: { rejectUnauthorized: false } }), headersTimeout: timeout, bodyTimeout: timeout }));
  return slowAgents.get(k);
}

export class HttpError extends Error {
  constructor(message, status, body) { super(message); this.status = status; this.body = body; }
}

export async function request(url, opts = {}) {
  // Follow a few redirects for plain reads of public web services (weather, prayer times).
  // Not used for homelab APIs: a redirect there usually means a wrong address, and it is shown as such.
  if (opts.follow && (opts.method || 'GET') === 'GET') {
    let u = url;
    for (let i = 0; i < 4; i++) {
      try { return await requestOnce(u, opts); } catch (e) {
        const loc = e.location;
        if (!(e.status >= 300 && e.status < 400 && loc)) throw e;
        const next = new URL(loc, u);
        if (new URL(u).protocol === 'https:' && next.protocol !== 'https:') throw e;
        u = next.toString();
      }
    }
  }
  return requestOnce(url, opts);
}

async function requestOnce(url, { method = 'GET', headers = {}, body, json, timeout = 15000, verifyTls = true, raw = false } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  const h = { 'user-agent': `HomelabAtlas/${config.version}`, ...headers };
  let payload = body;
  if (json !== undefined) { payload = JSON.stringify(json); h['content-type'] = 'application/json'; }
  const started = Date.now();
  try {
    const res = await ufetch(url, { method, headers: h, body: payload, signal: ctrl.signal, dispatcher: agentFor(verifyTls, timeout), redirect: 'manual' });
    const ms = Date.now() - started;
    if (raw) return { res, ms };
    const text = await res.text();
    let data = text;
    if ((res.headers.get('content-type') || '').includes('json')) { try { data = JSON.parse(text); } catch { /* keep text */ } }
    if (!res.ok) throw Object.assign(new HttpError(`HTTP ${res.status} ${res.statusText || ''} from ${new URL(url).host}`.trim(), res.status, typeof data === 'string' ? data.slice(0, 500) : data), { location: res.headers.get('location') || null });
    return { data, ms, status: res.status, headers: res.headers };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const cause = e.cause?.code || e.cause?.message || e.code || '';
    const msg = e.name === 'AbortError' ? `Timed out after ${Math.round(timeout / 1000)} s (${safeHost(url)})` : `${e.message}${cause ? ` (${cause})` : ''} - ${safeHost(url)}`;
    throw new HttpError(msg, 0);
  } finally { clearTimeout(timer); }
}

function safeHost(url) { try { return new URL(url).host; } catch { return url; } }

export const getJson = (url, opts) => request(url, opts).then(r => r.data);
