// A very small web server: routes, JSON bodies, static files and Server-Sent Events. No framework needed.
import { bus } from './events.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { logger } from './log.js';

const log = logger('api');
const routes = [];

export function route(method, pattern, perm, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/\/:(\w+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, perm, handler });
}

export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };

function readBody(req, limit = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > limit) { reject(new ApiError(413, 'Too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function send(res, status, data, headers = {}) {
  const body = typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data);
  res.writeHead(status, { 'content-type': typeof data === 'string' ? 'text/plain; charset=utf-8' : Buffer.isBuffer(data) ? 'application/octet-stream' : 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(body);
}

function serveStatic(req, res, urlPath) {
  let p = decodeURIComponent(urlPath.split('?')[0]);
  if (p === '/' || !path.extname(p)) p = '/index.html';
  const file = path.normalize(path.join(config.webDir, p));
  if (file !== config.webDir && !file.startsWith(config.webDir + path.sep)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Not found');
    const ext = path.extname(file);
    // App code is always re-checked so an update shows at once; fonts and pictures may be kept.
    const cache = ['.html', '.js', '.css', '.webmanifest'].includes(ext) ? 'no-cache' : 'public, max-age=86400';
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': cache, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'SAMEORIGIN' });
    res.end(buf);
  });
}

export function createServer({ identify }) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    req.ip = (config.trustProxy && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress;
    if (url.pathname === '/healthz') return send(res, 200, { ok: true, version: config.version });
    if (url.pathname === '/LICENSE') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(fs.readFileSync(path.join(config.root, 'LICENSE'))); }
    if (/^\/agent\/(atlas-agent\.sh|install\.sh|atlas-agent\.ps1|install\.ps1)$/.test(url.pathname)) {
      // The agent scripts (no secrets inside) so machines can download them from Atlas itself.
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(config.root, url.pathname)));
    }
    const setup = url.pathname.match(/^\/setup\/(proxmox|truenas|agent|lxcs)\.sh$/);
    if (setup) {
      // One-command setup scripts. No secrets inside: the setup code is passed on the command line.
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(config.root, 'agent', `setup-${setup[1]}.sh`)));
    }
    if (url.pathname === '/sw.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
      return res.end(fs.readFileSync(path.join(config.webDir, 'sw.js'), 'utf8').replace('__ATLAS_VERSION__', config.version));
    }
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);
    const r = routes.find(x => x.method === req.method && x.re.test(url.pathname));
    if (!r) return send(res, 404, { error: 'Not found' });
    const m = url.pathname.match(r.re);
    req.params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    req.query = Object.fromEntries(url.searchParams);
    req.user = identify(req);
    if (r.perm && r.perm !== 'public') {
      if (!req.user) { if (url.pathname === '/api/agent/report') bus.emit('agent-rejected', req.ip); return send(res, 401, { error: 'Please log in' }); }
      if (!req.user.perms.includes(r.perm)) return send(res, 403, { error: `Your account cannot do this (needs "${r.perm}")` });
      if (req.user.role === 'kiosk' && req.user.dashboard_id && !url.pathname.startsWith('/api/state') && !url.pathname.startsWith('/api/events') && !url.pathname.startsWith('/api/widgets') && !url.pathname.startsWith('/api/session')) return send(res, 403, { error: 'Kiosk tokens can only show dashboards' });
    }
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const raw = await readBody(req, r.raw ? 200 * 1024 * 1024 : 5 * 1024 * 1024);
        req.raw = raw;
        if ((req.headers['content-type'] || '').includes('json') && raw.length) req.body = JSON.parse(raw.toString('utf8'));
        else req.body = {};
      }
      const out = await r.handler(req, res);
      if (out !== undefined && !res.headersSent) send(res, 200, out);
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) log.error(`${req.method} ${url.pathname} failed: ${e.message}`, e);
      if (!res.headersSent) send(res, status, { error: e.message, hint: e.hint });
    }
  });
}

/** Server-Sent Events stream. Returns a function to send events. */
export function sse(req, res) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.write('retry: 3000\n\n');
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => clearInterval(ping));
  return (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function rawRoute(method, pattern, perm, handler) { route(method, pattern, perm, handler); routes[routes.length - 1].raw = true; }
