// Fake Proxmox, Portainer and Docker APIs for tests (no real homelab needed).
import http from 'node:http';

export function startMock() {
  const state = { guests: [
    { vmid: 101, name: 'web', type: 'lxc', node: 'pve1', status: 'running', cpu: 0.02, mem: 1e8, maxmem: 1e9, tags: 'cat-media;public' },
    { vmid: 102, name: 'db', type: 'lxc', node: 'pve1', status: 'running', cpu: 0.01, mem: 2e8, maxmem: 1e9, tags: '' },
    { vmid: 200, name: 'win', type: 'qemu', node: 'pve1', status: 'stopped', cpu: 0, mem: 0, maxmem: 4e9 },
  ], token: 'atlas@pve!ro=SECRET123' };
  const json = (res, code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    if (p.startsWith('/api2/json')) {
      if (p === '/api2/json/version' && !req.headers.authorization) return json(res, 401, { data: null });
      if (req.headers.authorization !== `PVEAPIToken=${state.token}`) return json(res, 401, { data: null });
      const r = p.replace('/api2/json', '');
      if (r === '/cluster/resources' && u.searchParams.get('type') === 'node') return json(res, 200, { data: [{ node: 'pve1', status: 'online', cpu: 0.1, mem: 8e9, maxmem: 3.2e10, uptime: 1000 }] });
      if (r === '/cluster/resources' && u.searchParams.get('type') === 'vm') return json(res, 200, { data: state.guests });
      if (r === '/cluster/resources' && u.searchParams.get('type') === 'storage') return json(res, 200, { data: [{ storage: 'local-lvm', node: 'pve1', disk: 1e11, maxdisk: 5e11, status: 'available', plugintype: 'lvmthin' }, { storage: 'photos', node: 'pve1', disk: 1e12, maxdisk: 4e12, status: 'available', plugintype: 'nfs', shared: 1 }] });
      if (r === '/storage') return json(res, 200, { data: [{ storage: 'local-lvm', type: 'lvmthin' }, { storage: 'photos', type: 'nfs', server: '192.0.2.50', export: '/mnt/tank/photos', path: '/mnt/pve/photos' }] });
      if (r === '/cluster/backup') return json(res, 200, { data: [{ id: 'backup-1', schedule: '02:00', storage: 'nas', all: 1, enabled: 1 }] });
      if (r === '/nodes/pve1/tasks') return json(res, 200, { data: state.tasks || [] });
      if (r.startsWith('/nodes/pve1/tasks/') && r.endsWith('/log')) return json(res, 200, { data: (state.taskLog || []).map((t, i) => ({ n: i + 1, t })) });
      if (r === '/nodes/pve1/status') return json(res, 200, { data: { cpuinfo: { model: 'Test CPU' }, memory: { total: 3.2e10 } } });
      let m = r.match(/^\/nodes\/pve1\/(lxc|qemu)\/(\d+)\/config$/);
      if (m) return json(res, 200, { data: { description: m[2] === '101' ? 'Web server\n' : '', rootfs: `local-lvm:vm-${m[2]}-disk-0,size=8G`, ...(m[2] === '101' ? { mp0: '/mnt/media,mp=/media', mp1: '/mnt/pve/photos,mp=/mnt/photos', dev0: '/dev/dri/renderD128' } : {}), net0: `name=eth0,ip=192.0.2.${m[2] % 250}/24` } });
      m = r.match(/^\/nodes\/pve1\/qemu\/(\d+)\/status\/current$/);
      if (m) return json(res, 200, { data: { status: 'running', qmpstatus: (state.qmp || {})[m[1]] || 'running' } });
      m = r.match(/^\/nodes\/pve1\/lxc\/(\d+)\/interfaces$/);
      if (m) return json(res, 200, { data: [{ name: 'lo', inet: '127.0.0.1/8' }, { name: 'eth0', inet: `192.0.2.${Number(m[1]) % 250}/24` }] });
      return json(res, 404, { data: null });
    }
    if (p === '/api/system/status') return json(res, 200, { Version: '2.0.0' });
    if (p.startsWith('/api/')) {
      if (req.headers['x-api-key'] !== 'PKEY') return json(res, 401, { message: 'Unauthorized' });
      if (p === '/api/endpoints') return json(res, 200, [{ Id: 1, Name: 'local', Status: 1 }]);
      if (p === '/api/endpoints/1/docker/containers/json') return json(res, 200, [
        { Id: 'a1', Names: ['/sonarr'], Image: 'linuxserver/sonarr', State: 'running', Status: 'Up', Ports: [{ PrivatePort: 8989, PublicPort: 8989, IP: '0.0.0.0' }], Labels: {} },
        { Id: 'a2', Names: ['/broken'], Image: 'x/y', State: 'running', Status: 'Up (unhealthy)', Ports: [], Labels: {} },
      ]);
    }
    if (p === '/ok') return json(res, 200, { ok: true, nested: { count: 7 } });
    json(res, 404, {});
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, state, url: `http://127.0.0.1:${server.address().port}` })));
}
