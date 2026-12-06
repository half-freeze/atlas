// TrueNAS JSON-RPC 2.0 over WebSocket (wss://<truenas>/api/current) - the API TrueNAS 25.04 and newer
// want. The old REST API (/api/v2.0) is deprecated since 25.04, refuses read-only keys there, and is
// removed in TrueNAS 26. One connection per scan: log in with the key, ask, close.
import { Agent, WebSocket } from 'undici';

const insecure = new Agent({ connect: { rejectUnauthorized: false } });

export class RpcError extends Error {
  constructor(message, { code, notFound = false, auth = false } = {}) { super(message); this.code = code; this.notFound = notFound; this.auth = auth; }
}

/** Open the connection and log in. Resolves to { call(method, params), close() }.
 *  Rejects with notFound=true when this TrueNAS has no /api/current (older than 25.04). */
export function connect(baseUrl, apiKey, { verifyTls = false, timeout = 15000 } = {}) {
  const u = new URL(baseUrl);
  const host = u.host;
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = '/api/current'; u.search = '';
  return new Promise((resolve, reject) => {
    let ws, opened = false, done = false, next = 1;
    const waiting = new Map();
    const fail = (e) => { if (done) return; done = true; clearTimeout(t); try { ws?.close(); } catch { /* closed */ } reject(e); };
    const t = setTimeout(() => fail(new RpcError(`Timed out after ${Math.round(timeout / 1000)} s (${host})`)), timeout);
    try { ws = new WebSocket(u.href, verifyTls ? {} : { dispatcher: insecure }); } catch (e) { return fail(new RpcError(e.message)); }

    const call = (method, params = [], ms = timeout) => new Promise((res, rej) => {
      if (ws.readyState !== WebSocket.OPEN) return rej(new RpcError('The connection to TrueNAS closed'));
      const id = next++;
      const timer = setTimeout(() => { waiting.delete(id); rej(new RpcError(`${method}: no answer after ${Math.round(ms / 1000)} s`)); }, ms);
      waiting.set(id, { res, rej, timer, method });
      ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
    const close = () => { done = true; try { ws.close(); } catch { /* closed */ } for (const w of waiting.values()) { clearTimeout(w.timer); w.rej(new RpcError('closed')); } waiting.clear(); };

    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString()); } catch { return; }
      const w = waiting.get(m.id); if (!w) return;
      waiting.delete(m.id); clearTimeout(w.timer);
      if (m.error) {
        const reason = m.error.data?.reason || m.error.message || 'error';
        const denied = /EACCES|not authorized|permission|access denied/i.test(`${reason} ${m.error.data?.errname || ''}`);
        w.rej(new RpcError(`${w.method}: ${String(reason).split('\n')[0].slice(0, 200)}`, { code: m.error.code, auth: denied }));
      } else w.res(m.result);
    };
    // Before the connection opens, undici's error carries no reason. Either this TrueNAS has no
    // /api/current (older than 25.04) or it cannot be reached at all - the REST request that follows
    // tells which, with a readable network error.
    ws.onerror = () => { if (!opened) fail(new RpcError('No WebSocket API here', { notFound: true })); };
    ws.onclose = () => { if (!opened) fail(new RpcError('This TrueNAS has no /api/current', { notFound: true })); else close(); };
    ws.onopen = async () => {
      opened = true;
      try {
        const ok = await call('auth.login_with_api_key', [apiKey]);
        if (ok !== true) return fail(new RpcError('TrueNAS refused the API key (wrong, expired or revoked)', { auth: true }));
        done = true; clearTimeout(t);
        resolve({ call, close });
      } catch (e) { fail(e.auth || /login|auth/i.test(e.message) ? new RpcError(`TrueNAS refused the API key: ${e.message}`, { auth: true }) : e); }
    };
  });
}
