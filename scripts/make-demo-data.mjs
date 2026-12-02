// Builds examples/demo-data/ — a made-up homelab used by demo mode and the screenshots.
// All addresses are from 192.0.2.0/24, a range reserved for documentation. No real details anywhere.
// Run: node scripts/make-demo-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { DEFAULT_TYPES, DEFAULT_CATEGORIES, DEFAULT_SETTINGS } from '../server/defaults.js';

const out = path.resolve('examples/demo-data');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'nodes'), { recursive: true });
fs.mkdirSync(path.join(out, 'flows'), { recursive: true });

const T = '2026-01-01T09:00:00.000Z';
const A = (by = 'system:demo') => ({ created_at: T, created_by: by, updated_at: T, updated_by: by });
const write = (f, d) => fs.writeFileSync(path.join(out, f), YAML.stringify(d, { lineWidth: 0 }));
let epn = 0;
const ep = (host, port, kind = 'local', url = null) => ({ id: `ep-demo${++epn}`, kind, host, port, url, probe: true });

const categories = [...DEFAULT_CATEGORIES.filter(c => c.id !== 'unsorted'), { id: 'gaming', name: 'Gaming', icon: 'game', colour: '#0F5560', sort_order: 55, confirmed: false, added_on: '2026-01-01T09:00:00.000Z' }, DEFAULT_CATEGORIES.find(c => c.id === 'unsorted')];
write('categories.yaml', categories.map(c => ({ ...c, ...A(c.id === 'gaming' ? 'ai:ollama:demo-model' : 'system:setup') })));
write('types.yaml', DEFAULT_TYPES.map(t => ({ ...t, ...A('system:setup') })));
write('sites.yaml', [{ id: 'home', name: 'Home', ...A() }]);
write('settings.yaml', { ...DEFAULT_SETTINGS, general: { ...DEFAULT_SETTINGS.general, name: 'Demo Lab', location: { name: 'Demo City', lat: 1, lon: 1 } }, ai: { ...DEFAULT_SETTINGS.ai, enabled: false } });

const nodes = [];
const N = (o) => nodes.push({ site_id: 'home', category_id: null, parent_id: null, description: '', access: 'lan', expected_state: 'running', tags: [], fields: {}, endpoints: [], source_id: null, source_ref: null, vmid: null, confirmed: true, added_on: T, first_seen: T, missing_since: null, locked_fields: [], ...o });
const D = (id, name, parent, port, extra = {}) => N({ id, name, type_id: 'docker', parent_id: parent, endpoints: port ? [ep(null, port)] : [], source_id: 'demo-docker', source_ref: id, ...extra });

// outside
N({ id: 'internet', name: 'Internet', type_id: 'internet', access: 'public', description: 'Home fibre line with a public IP' });
N({ id: 'cloud-tunnel', name: 'Cloud tunnel', type_id: 'cloud', access: 'public', description: 'Tunnel service: publishes some apps without opening router ports' });
N({ id: 'tailnet', name: 'Tailscale', type_id: 'vpn', access: 'vpn', description: 'Private network for your own devices' });
N({ id: 'phone', name: 'My phone', type_id: 'device', access: 'vpn', fields: { owner: 'Me' }, description: 'Gets alerts; reaches private apps over Tailscale' });
N({ id: 'laptop', name: 'Laptop', type_id: 'device', access: 'vpn', fields: { owner: 'Me' } });
N({ id: 'router', name: 'Home router', type_id: 'router', access: 'lan', endpoints: [ep('192.0.2.1', 80)], description: 'Only port 443 is forwarded (to reverse-proxy)' });
// host
N({ id: 'pve', name: 'pve-demo', type_id: 'host', access: 'lan', endpoints: [ep('192.0.2.10', 8006, 'local', 'https://192.0.2.10:8006')], fields: { cpu: '8-core CPU', ram: '64 GB' }, source_id: 'demo-proxmox', source_ref: 'node/pve-demo', description: 'Proxmox VE host' });
N({ id: 'gpu0', name: 'GPU 0', type_id: 'hardware', parent_id: 'pve', description: 'Used by Jellyfin (transcoding) and Ollama' });
N({ id: 'nightly-backup', name: 'Nightly backup', type_id: 'job', parent_id: 'pve', fields: { schedule: 'daily 02:00', storage: 'backups' }, source_id: 'demo-proxmox', source_ref: 'backup/nightly' });
const G = (o) => N({ parent_id: 'pve', source_id: 'demo-proxmox', source_ref: o.vmid, ...o });
// edge & network
G({ id: 'reverse-proxy', name: 'reverse-proxy', type_id: 'lxc', vmid: 'CT 101', category_id: 'edge-network', access: 'public', endpoints: [ep('192.0.2.21', 443)], description: 'The only container the internet can reach. HTTPS + attack blocking.' });
D('caddy', 'caddy', 'reverse-proxy', 443, { access: 'public' }); D('crowdsec', 'crowdsec', 'reverse-proxy', null);
G({ id: 'dns', name: 'dns', type_id: 'lxc', vmid: 'CT 102', category_id: 'edge-network', endpoints: [ep('192.0.2.22', 80)], description: 'Pi-hole: home DNS and ad blocking' });
G({ id: 'notify', name: 'notify', type_id: 'lxc', vmid: 'CT 103', category_id: 'edge-network', access: 'vpn', endpoints: [ep('192.0.2.23', 80)], description: 'ntfy: push notifications to the phone' });
G({ id: 'monitor', name: 'monitor', type_id: 'lxc', vmid: 'CT 104', category_id: 'edge-network', endpoints: [ep('192.0.2.24', 3001)], description: 'Uptime monitor' });
// media
G({ id: 'jellyfin', name: 'jellyfin', type_id: 'lxc', vmid: 'CT 110', category_id: 'media', access: 'public', endpoints: [ep('192.0.2.30', 8096), ep(null, null, 'public', 'https://watch.example.com'), ep('100.64.0.30', null, 'vpn')], fields: { tailscale_ip: '100.64.0.30', login_wall: 'none' }, description: 'Movies and series for the family. Public through reverse-proxy.' });
G({ id: 'media-stack', name: 'media-stack', type_id: 'lxc', vmid: 'CT 111', category_id: 'media', access: 'vpn', endpoints: [ep('192.0.2.31', null)], description: 'Docker: request, find and download media' });
for (const [id, port, extra] of [['jellyseerr', 5055, { access: 'public' }], ['sonarr', 8989], ['radarr', 7878], ['prowlarr', 9696], ['qbittorrent', 8080], ['bazarr', 6767], ['watchtower', null]]) D(id, id, 'media-stack', port, extra || {});
// storage & photos
G({ id: 'nas', name: 'nas', type_id: 'vm', vmid: 'VM 100', category_id: 'storage-photos', access: 'vpn', endpoints: [ep('192.0.2.40', 443)], description: 'TrueNAS: pools and shares' });
N({ id: 'media-pool', name: 'media-pool', type_id: 'storage', parent_id: 'nas', fields: { size: '8 TB', bytes: 8e12, used_ratio: 0.61 } });
N({ id: 'photos-pool', name: 'photos-pool', type_id: 'storage', parent_id: 'nas', fields: { size: '4 TB', bytes: 4e12, used_ratio: 0.88 } });
N({ id: 'backups-share', name: 'backups share', type_id: 'storage', parent_id: 'nas', fields: { size: '2 TB', bytes: 2e12, used_ratio: 0.38 } });
G({ id: 'immich', name: 'immich', type_id: 'lxc', vmid: 'CT 120', category_id: 'storage-photos', access: 'vpn', endpoints: [ep('192.0.2.41', 2283)], description: 'Photo backup from phones' });
G({ id: 'paperless', name: 'paperless', type_id: 'lxc', vmid: 'CT 121', category_id: 'storage-photos', endpoints: [ep('192.0.2.42', 8000)], description: 'Scanned documents' });
// AI
G({ id: 'ai-stack', name: 'ai-stack', type_id: 'lxc', vmid: 'CT 130', category_id: 'ai-agents', access: 'vpn', endpoints: [ep('192.0.2.50', null)], description: 'Docker: local AI' });
D('ollama', 'ollama', 'ai-stack', 11434); D('open-webui', 'open-webui', 'ai-stack', 3000, { access: 'vpn' });
G({ id: 'code-server', name: 'code-server', type_id: 'lxc', vmid: 'CT 131', category_id: 'ai-agents', access: 'vpn', endpoints: [ep('192.0.2.51', 8443)], description: 'VS Code in the browser + coding agent' , agent_source: 'agent-demo-2'});
// home & gaming
G({ id: 'home-assistant', name: 'home-assistant', type_id: 'vm', vmid: 'VM 140', category_id: 'home', endpoints: [ep('192.0.2.60', 8123)], description: 'Smart home' });
G({ id: 'mealie', name: 'mealie', type_id: 'lxc', vmid: 'CT 141', category_id: 'home', endpoints: [ep('192.0.2.61', 9000)], description: 'Recipes, meal plan, shopping list' });
G({ id: 'windows-vm', name: 'windows-vm', type_id: 'vm', vmid: 'VM 142', category_id: 'home', access: 'off', expected_state: 'stopped', description: 'Used now and then' });
G({ id: 'minecraft', name: 'minecraft', type_id: 'game-server', vmid: 'CT 150', category_id: 'gaming', endpoints: [ep('192.0.2.62', 25565)], fields: { game: 'Minecraft', max_players: 10 }, confirmed: false, added_on: new Date(Date.parse(T)).toISOString(), description: 'Found by the Proxmox scan. AI guess: a Minecraft game server for friends.', created_by: 'system:collector:proxmox' });
// build & deploy
G({ id: 'gitea', name: 'gitea', type_id: 'lxc', vmid: 'CT 160', category_id: 'build-deploy', access: 'vpn', endpoints: [ep('192.0.2.70', 3000)], description: 'Git server for code' });
G({ id: 'coolify', name: 'coolify', type_id: 'vm', vmid: 'VM 161', category_id: 'build-deploy', access: 'vpn', endpoints: [ep('192.0.2.71', 8000)], description: 'Deploys web apps from git', agent_source: 'agent-demo-1', fields: { os: 'Ubuntu 24.04 LTS', agent: 'linux agent 1.0.0' } });
D('blog', 'blog', 'coolify', 3001, { access: 'public', endpoints: [ep(null, 3001), ep(null, null, 'public', 'https://blog.example.com')], fields: { public_url: 'https://blog.example.com', login_wall: 'none' } }); D('wiki', 'wiki', 'coolify', 3002, { endpoints: [ep(null, 3002), ep(null, null, 'public', 'https://wiki.example.com')], fields: { public_url: 'https://wiki.example.com', login_wall: 'Cloudflare Access (Wiki login)' } }); D('tunnel-agent', 'tunnel-agent', 'coolify', null, { access: 'public' });

for (const n of nodes) {
  const by = n.created_by || (n.source_id === 'demo-docker' ? 'system:collector:docker' : n.source_id ? 'system:collector:proxmox' : 'user:demo');
  delete n.created_by;
  fs.writeFileSync(path.join(out, 'nodes', `${n.id}.yaml`), YAML.stringify({ ...n, ...A(by) }, { lineWidth: 0 }));
}

const L = (from_id, to_id, kind) => ({ id: `${from_id}--${to_id}--${kind}`, from_id, to_id, kind, label: '', ...A('user:demo') });
write('links.yaml', [
  L('internet', 'router', 'public'), L('router', 'caddy', 'public'), L('caddy', 'jellyfin', 'public'),
  L('internet', 'cloud-tunnel', 'public'), L('cloud-tunnel', 'jellyseerr', 'public'), L('cloud-tunnel', 'tunnel-agent', 'public'), L('tunnel-agent', 'blog', 'public'),
  L('router', 'pve', 'local'), L('jellyseerr', 'radarr', 'local'), L('jellyseerr', 'sonarr', 'local'), L('radarr', 'prowlarr', 'local'), L('sonarr', 'prowlarr', 'local'),
  L('radarr', 'qbittorrent', 'local'), L('sonarr', 'qbittorrent', 'local'), L('open-webui', 'ollama', 'local'), L('code-server', 'gitea', 'local'), L('gitea', 'coolify', 'local'),
  L('notify', 'phone', 'local'), L('monitor', 'notify', 'local'), L('home-assistant', 'notify', 'local'), L('mealie', 'ollama', 'local'),
  L('media-pool', 'jellyfin', 'storage'), L('media-pool', 'qbittorrent', 'storage'), L('photos-pool', 'immich', 'storage'), L('photos-pool', 'paperless', 'storage'), L('nightly-backup', 'backups-share', 'storage'),
  L('gpu0', 'jellyfin', 'gpu'), L('gpu0', 'ollama', 'gpu'),
  L('phone', 'tailnet', 'vpn'), L('laptop', 'tailnet', 'vpn'), L('tailnet', 'immich', 'vpn'), L('tailnet', 'nas', 'vpn'), L('tailnet', 'open-webui', 'vpn'), L('tailnet', 'code-server', 'vpn'), L('tailnet', 'notify', 'vpn'),
]);

const F = (id, name, trigger, icon, steps, extra = {}) => fs.writeFileSync(path.join(out, 'flows', `${id}.yaml`), YAML.stringify({ id, name, trigger, icon, confirmed: true, steps: steps.map(([node_id, title, caption = '']) => ({ node_id, title, caption })), ...A('user:demo'), ...extra }, { lineWidth: 0 }));
F('family-streams', 'Family streams a movie', 'when someone presses play', 'film', [['internet', 'A family member opens the Jellyfin address', 'From outside the home'], ['router', 'The router forwards port 443', 'The only open door'], ['caddy', 'Caddy checks HTTPS and blocks attackers', ''], ['jellyfin', 'Jellyfin starts the stream', 'Transcodes on GPU 0 if needed'], ['media-pool', 'The file is read from the media pool', '']]);
F('request-movie', 'Request a movie', 'when someone asks for a film', 'plus', [['cloud-tunnel', 'Request comes in through the tunnel', 'No router port needed'], ['jellyseerr', 'Jellyseerr takes the request', ''], ['radarr', 'Radarr picks it up', ''], ['prowlarr', 'Prowlarr searches', ''], ['qbittorrent', 'qBittorrent downloads', ''], ['media-pool', 'Saved to the media pool', ''], ['jellyfin', 'Ready to watch in Jellyfin', '']]);
F('nightly-backup', 'Nightly backup', 'every day 02:00', 'save', [['nightly-backup', 'The backup job starts', 'On the Proxmox host'], ['immich', 'Photos container saved', ''], ['gitea', 'Git server saved', ''], ['backups-share', 'Written to the backups share', 'On the NAS']]);
F('weekly-updates', 'Weekly updates', 'Sunday 05:00', 'refresh', [['watchtower', 'Watchtower checks for new images', ''], ['media-stack', 'Media apps updated and restarted', ''], ['monitor', 'Monitor checks everything is up', ''], ['notify', 'Result sent to the phone', '']]);
F('deploy-blog', 'Deploy the blog', 'when code is pushed', 'rocket', [['code-server', 'Change written in code-server', ''], ['gitea', 'Pushed to Gitea', ''], ['coolify', 'Coolify builds it', ''], ['blog', 'New version of the blog runs', ''], ['tunnel-agent', 'Published through the tunnel', ''], ['internet', 'Live on the internet', '']]);
F('auto-deploy-wiki', 'Deploy wiki', 'when code is pushed', 'rocket', [['gitea', 'Code is pushed', 'gitea/me/wiki'], ['coolify', 'Coolify builds the new version', ''], ['wiki', 'The new version runs', 'https://wiki.example.com']], { confirmed: false, added_on: '2026-01-01T09:00:00.000Z', discovered: 'found from a Coolify app', source_id: 'discovery', source_ref: 'auto-deploy-wiki', ...A('system:discovery') });

write('dashboards.yaml', [
  { id: 'main', name: 'Main (PC)', rotate_seconds: 0, widgets: [
    { id: 'w1', kind: 'status', size: 'm' }, { id: 'w2', kind: 'workflow', size: 'm', flow_id: 'weekly-updates' }, { id: 'w3', kind: 'clock', size: 's', weather: true },
    { id: 'w4', kind: 'minimap', size: 'l' }, { id: 'w5', kind: 'load', size: 's', node_id: 'pve' }, { id: 'w6', kind: 'storage', size: 's' },
    { id: 'w7', kind: 'attention', size: 's' }, { id: 'w8', kind: 'guesses', size: 's' }, { id: 'w9', kind: 'changes', size: 's' },
    { id: 'w10', kind: 'uptime', size: 'm' }, { id: 'w11', kind: 'jellyfin', size: 's', title: 'Now playing', url: 'http://192.0.2.30:8096' }, { id: 'w13', kind: 'arr', size: 's', title: 'Downloads', url: 'http://192.0.2.32:8989' }, { id: 'w12', kind: 'prayer', size: 's', city: 'Demo City', country: 'Demo', method: 3 },
  ], ...A('user:demo') },
  { id: 'kitchen', name: 'Kitchen tablet', rotate_seconds: 20, rotate_with: ['main'], night: { enabled: true, from: '22:00', to: '06:30' }, widgets: [
    { id: 'k1', kind: 'clock', size: 'm', weather: true }, { id: 'k2', kind: 'mealie', size: 'm', title: "Today's meals", url: 'http://192.0.2.61:9000' },
    { id: 'k3', kind: 'note', size: 's', text: 'Bins out on Tuesday night.\nWi-Fi for guests: see the fridge.' }, { id: 'k4', kind: 'status', size: 's' }, { id: 'k9', kind: 'grocy', size: 's', title: 'Shopping list', url: 'http://192.0.2.62:9283' }, { id: 'k10', kind: 'homeassistant', size: 's', title: 'Home', url: 'http://192.0.2.60:8123', entities: 'sensor.living\nsensor.outside\nlock.front\nsensor.solar' },
    { id: 'k5', kind: 'services', size: 'm', category_id: 'media' }, { id: 'k6', kind: 'prayer', size: 's', city: 'Demo City', country: 'Demo', method: 3 }, { id: 'k7', kind: 'attention', size: 's' }, { id: 'k8', kind: 'uptime', size: 'm' },
  ], ...A('user:demo') },
]);

write('sources.yaml', [
  { id: 'demo-proxmox', kind: 'proxmox', name: 'Proxmox (demo)', url: 'https://192.0.2.10:8006', token_id: 'atlas@pve!readonly', verify_tls: false, every_minutes: 5, enabled: true, ...A('user:demo') },
  { id: 'demo-docker', kind: 'portainer', name: 'Portainer (demo)', url: 'https://192.0.2.31:9443', verify_tls: false, every_minutes: 5, enabled: true, ...A('user:demo') },
  { id: 'demo-truenas', kind: 'truenas', name: 'TrueNAS (demo)', url: 'https://192.0.2.40', verify_tls: false, every_minutes: 10, enabled: true, ...A('user:demo') },
  { id: 'demo-coolify', kind: 'coolify', name: 'Coolify (demo)', url: 'http://192.0.2.71:8000', verify_tls: true, every_minutes: 10, enabled: true, ...A('user:demo') },
  { id: 'demo-tailscale', kind: 'tailscale', name: 'Tailscale (demo)', tailnet: '-', key_warn_days: 14, every_minutes: 10, enabled: true, ...A('user:demo') },
  { id: 'demo-cloudflare', kind: 'cloudflare', name: 'Cloudflare (demo)', every_minutes: 15, enabled: true, ...A('user:demo') },
  { id: 'demo-pihole', kind: 'pihole', name: 'Pi-hole (demo)', url: 'http://192.0.2.22', every_minutes: 15, enabled: true, ...A('user:demo') },
]);
write('notify-channels.yaml', [{ id: 'phone-ntfy', kind: 'ntfy', name: 'Phone (ntfy)', server: 'https://ntfy.sh', topic: 'demo-topic', enabled: true, ...A('user:demo') }]);
write('notify-rules.yaml', [{ id: 'all', name: 'Everything to every channel', events: ['*'], min_severity: 'info', channel_ids: ['*'], enabled: true, ...A('system:setup') }]);
write('ai-providers.yaml', [{ id: 'local-ollama', kind: 'ollama', name: 'Ollama (demo)', base_url: 'http://192.0.2.50:11434', model: 'demo-model', enabled: true, ...A('user:demo') }]);
write('ignored.yaml', []);
write('tasks.yaml', [
  ['Install Atlas in its own LXC', 'done', 'me', null, [], ''], ['Add Proxmox with a read-only token', 'done', 'me', null, ['pve'], ''],
  ['Confirm the AI guesses (minecraft, Gaming)', 'doing', 'me', null, ['minecraft'], 'Check the port and the category'],
  ['Free space on photos-pool (88% full)', 'todo', 'me', '2026-12-06', ['photos-pool'], 'Move old videos to the media pool'],
  ['Renew the wiki certificate or check auto-renew', 'todo', 'ops agent', '2026-12-09', ['wiki'], ''],
  ['Install the atlas-agent on the Windows VM', 'todo', '', null, ['windows-vm'], ''],
  ['Put Cloudflare Access in front of the blog admin page', 'blocked', 'me', null, ['blog'], 'Waiting for the new domain'],
].map(([title, status, owner, due, node_ids, notes], i) => ({ id: `task-demo${i + 1}`, title, status, owner, due, notes, node_ids, tags: [], pos: (i + 1) * 10, done_at: status === 'done' ? '2026-01-01T10:00:00.000Z' : null, ...A('user:demo') })));
console.log(`Demo data written: ${nodes.length} items`);
