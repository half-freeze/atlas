// Well-known self-hosted apps → the default category they belong in. Used only for items that land in
// "New / unsorted" and that nobody has sorted by hand, so a fresh map is not one long list.
// A Proxmox tag (e.g. "media" or "cat-media") always wins over this list.
const RULES = {
  media: ['jellyfin', 'plex', 'emby', 'sonarr', 'radarr', 'lidarr', 'readarr', 'whisparr', 'bazarr', 'prowlarr', 'jackett', 'seerr', 'overseerr', 'jellyseerr',
    'qbittorrent', 'transmission', 'deluge', 'sabnzbd', 'nzbget', 'tautulli', 'navidrome', 'audiobookshelf', 'kavita', 'komga', 'calibre', 'calibre-web',
    'flaresolverr', 'byparr', 'dispatcharr', 'tdarr', 'unpackerr', 'recyclarr', 'autobrr', 'huntarr', 'decluttarr', 'cleanuparr', 'arrstack', 'jellystat', 'kometa', 'threadfin', 'xteve', 'tvheadend'],
  'edge-network': ['pihole', 'pi-hole', 'adguard', 'adguardhome', 'cloudflared', 'cloudflare', 'nginx-proxy-manager', 'npm', 'traefik', 'caddy', 'tailscale', 'headscale',
    'wireguard', 'wg-easy', 'unbound', 'crowdsec', 'authelia', 'authentik', 'edge', 'netbird', 'zerotier', 'opnsense', 'pfsense', 'openwrt', 'gluetun', 'technitium'],
  'storage-photos': ['immich', 'photoprism', 'nextcloud', 'owncloud', 'ocis', 'truenas', 'syncthing', 'seafile', 'minio', 'filebrowser', 'paperless', 'paperless-ngx',
    'samba', 'omv', 'openmediavault', 'pbs', 'proxmox-backup-server', 'duplicati', 'kopia', 'restic', 'backrest', 'nas'],
  'ai-agents': ['ollama', 'open-webui', 'openwebui', 'anythingllm', 'librechat', 'n8n', 'flowise', 'comfyui', 'localai', 'litellm', 'agent', 'whisper', 'searxng',
    'langflow', 'dify', 'stable-diffusion', 'automatic1111', 'koboldcpp', 'vllm', 'llama', 'aistack'],
  home: ['homeassistant', 'home-assistant', 'hass', 'mealie', 'grocy', 'ntfy', 'gotify', 'uptime-kuma', 'uptimekuma', 'vaultwarden', 'bitwarden', 'frigate', 'mosquitto',
    'zigbee2mqtt', 'node-red', 'nodered', 'actual', 'firefly', 'homepage', 'homarr', 'dashy', 'heimdall', 'pulse', 'grafana', 'prometheus', 'netdata', 'beszel',
    'glances', 'dozzle', 'atlas', 'scrutiny', 'batocera', 'windows', 'honeygain', 'speedtest', 'changedetection'],
  'build-deploy': ['coolify', 'gitea', 'forgejo', 'gitlab', 'portainer', 'dockge', 'watchtower', 'code-server', 'jenkins', 'drone', 'woodpecker', 'registry',
    'dockhand', 'komodo', 'semaphore', 'ansible', 'docker', 'runner', 'act-runner'],
};
const BY_WORD = new Map(Object.entries(RULES).flatMap(([cat, words]) => words.map(w => [w, cat])));

const words = (s) => String(s || '').toLowerCase().replace(/^.*\//, '').replace(/[:@].*$/, '');

/** Category id for a known app, or null. Looks at the name, the Docker image and the first line of the notes. */
export function knownCategory(item) {
  const cands = [];
  const add = (s) => {
    const w = words(s);
    if (!w) return;
    cands.push(w, w.replace(/^ts-/, ''), w.replace(/[-_]?(lxc|vm|ct|server|app|folder|data|stack)$/, ''), ...w.split(/[-_.\s]+/));
  };
  add(item.name);
  add(item.fields?.image);
  add(String(item.description || '').split(/\n| — /)[0].replace(/\s+lxc$/i, ''));
  for (const c of cands) if (BY_WORD.has(c)) return BY_WORD.get(c);
  // Joined names like "homeArrstack" or "myjellyfin": a known word at the end, then at the start.
  const long = [...BY_WORD.keys()].filter(w => w.length >= 5 && w !== 'docker');
  for (const c of cands) { const w = long.find(x => c.length > x.length && c.endsWith(x)); if (w) return BY_WORD.get(w); }
  for (const c of cands) { const w = long.find(x => c.length > x.length && c.startsWith(x)); if (w) return BY_WORD.get(w); }
  if (item.type === 'storage' || item.type_id === 'storage') return 'storage-photos';
  return null;
}
