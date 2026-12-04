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
    const host = safeHost(url);
    const msg = e.name === 'AbortError' ? `Timed out after ${Math.round(timeout / 1000)} s (${host})` : plainNetError(cause, host) || `${e.message}${cause ? ` (${cause})` : ''} - ${host}`;
    throw new HttpError(msg, 0);
  } finally { clearTimeout(timer); }
}

/** Network errors in plain words; the code stays at the end for searching. */
export function plainNetError(code, host) {
  const name = String(host).replace(/:\d+$/, '');
  switch (code) {
    case 'EAI_AGAIN': return `DNS lookup failed: this machine could not look up "${name}" just now. Usually a short DNS hiccup - it is tried again on the next scan. If it keeps happening, check this machine's DNS server (e.g. Pi-hole). (EAI_AGAIN)`;
    case 'ENOTFOUND': return `The name "${name}" does not exist in DNS. Check the address for typos, or use the IP address. (ENOTFOUND)`;
    case 'ECONNREFUSED': return `Nothing answers at ${host}. Is the app running, and is the port right? (ECONNREFUSED)`;
    case 'EHOSTUNREACH': case 'ENETUNREACH': return `${host} cannot be reached from this machine - it is off, or on a network this machine cannot reach. (${code})`;
    case 'ECONNRESET': return `${host} closed the connection. Try again; if it repeats, check http vs https. (ECONNRESET)`;
    case 'CERT_HAS_EXPIRED': return `The certificate of ${host} has expired. (CERT_HAS_EXPIRED)`;
    case 'DEPTH_ZERO_SELF_SIGNED_CERT': case 'SELF_SIGNED_CERT_IN_CHAIN': case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE': return `${host} uses a self-signed certificate. Untick "Verify HTTPS certificate" for this source. (${code})`;
    default: return null;
  }
}

function safeHost(url) { try { return new URL(url).host; } catch { return url; } }

export const getJson = (url, opts) => request(url, opts).then(r => r.data);
