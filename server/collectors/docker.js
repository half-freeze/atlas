// Docker collectors (read-only): straight from a Docker API, or through Portainer.
import { getJson } from '../http-client.js';

function containerItem(c, hostIp, prefix) {
  const name = (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, '');
  const ports = [...new Map((c.Ports || []).filter(p => p.PublicPort).map(p => [p.PublicPort, p])).values()];
  const bindsLocal = ports.length && ports.every(p => p.IP === '127.0.0.1' || p.IP === '::1');
  return {
    ref: `${prefix}${name}`, type: 'docker', name,
    status: c.State === 'running' ? 'running' : 'stopped',
    fields: { image: c.Image, project: c.Labels?.['com.docker.compose.project'] || '' },
    description: c.Labels?.['org.opencontainers.image.description'] || '',
    endpoints: ports.length && !bindsLocal ? [{ kind: 'local', host: hostIp, port: ports[0].PublicPort }] : [],
    ports: ports.map(p => `${p.PublicPort}→${p.PrivatePort}`).join(', '),
    health: /unhealthy/.test(c.Status || '') ? 'unhealthy' : undefined,
  };
}

const parentField = { key: 'parent_node_id', label: 'These containers run inside', type: 'node', help: 'Pick the VM or LXC that runs Docker, so the containers show inside it on the map.' };

export const docker = {
  kind: 'docker',
  name: 'Docker (API)',
  description: 'Every container with its image, state and published ports, straight from a Docker API.',
  defaultPort: 2375,
  fields: [
    { key: 'url', label: 'Docker API address', type: 'text', placeholder: 'http://192.0.2.20:2375', required: true, help: 'Use a read-only socket proxy, never an open Docker port.' },
    parentField,
    { key: 'every_minutes', label: 'Scan every (minutes)', type: 'number', default: 5 },
  ],
  howto: [
    'On the machine running Docker, add a read-only "docker socket proxy" container (for example the image tecnativa/docker-socket-proxy) with CONTAINERS=1 and every write permission off.',
    'Publish its port 2375 only on the home network or Tailscale, never to the internet.',
    'Paste http://<that machine>:2375 here and click Test connection.',
  ],
  async detect(base) {
    try { const v = await getJson(`${base}/version`, { timeout: 5000 }); return !!v?.ApiVersion; } catch { return false; }
  },
  async collect(ctx) {
    const base = ctx.source.url.replace(/\/+$/, '');
    const list = await getJson(`${base}/containers/json?all=true`);
    const host = new URL(base).hostname;
    return { items: list.map(c => ({ ...containerItem(c, host, ''), parent_id: ctx.source.parent_node_id || null })), summary: `${list.length} containers` };
  },
};

export const portainer = {
  kind: 'portainer',
  name: 'Portainer',
  description: 'Containers from every environment in Portainer (needs a read-only user\'s API key).',
  defaultPort: 9443,
  fields: [
    { key: 'url', label: 'Portainer address', type: 'text', placeholder: 'https://192.0.2.20:9443', required: true },
    { key: 'api_key', label: 'API key', type: 'secret', required: true },
    { key: 'verify_tls', label: 'Verify HTTPS certificate', type: 'bool', default: false },
    parentField,
    { key: 'every_minutes', label: 'Scan every (minutes)', type: 'number', default: 5 },
  ],
  howto: [
    'In Portainer, create a user for Atlas with read-only access (Business: role "Read-only user"; Community: a standard user given access to the environment).',
    'Log in as that user, click the user name (top-right) → My account → Access tokens → Add access token. Copy the key.',
    'Paste the Portainer address and the key here and click Test connection.',
  ],
  async detect(base) {
    try { const v = await getJson(`${base}/api/system/status`, { verifyTls: false, timeout: 5000 }); return !!v?.Version; } catch { return false; }
  },
  async collect(ctx) {
    const base = ctx.source.url.replace(/\/+$/, '');
    const opts = { headers: { 'X-API-Key': ctx.secret('api_key') }, verifyTls: !!ctx.source.verify_tls };
    const eps = await getJson(`${base}/api/endpoints`, opts);
    const host = new URL(base).hostname;
    const items = [];
    for (const ep of eps) {
      let list;
      try { list = await getJson(`${base}/api/endpoints/${ep.Id}/docker/containers/json?all=true`, opts); }
      catch (e) { ctx.log.warn(`Environment "${ep.Name}" could not be read`, { error: e.message }); continue; }
      const one = eps.length === 1;
      const parentRef = one ? null : `env/${ep.Id}`;
      if (!one) items.push({ ref: parentRef, type: 'host', name: `Docker: ${ep.Name}`, status: ep.Status === 1 ? 'running' : 'stopped' });
      for (const c of list) {
        const it = containerItem(c, host, one ? '' : `${ep.Id}/`);
        if (one) it.parent_id = ctx.source.parent_node_id || null; else it.parent_ref = parentRef;
        items.push(it);
      }
    }
    return { items, summary: `${eps.length} environment(s), ${items.filter(i => i.type === 'docker').length} containers` };
  },
};
