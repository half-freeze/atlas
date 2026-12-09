// Fixed lookup tables and the starting content for a brand-new install.
// Lookups are referenced by id from records (normalized); categories and types are editable data.

export const ACCESS_LEVELS = [
  { id: 'public', label: 'Public internet', short: 'PUBLIC' },
  { id: 'vpn', label: 'VPN / Tailscale only', short: 'VPN' },
  { id: 'lan', label: 'Home network only', short: 'LAN' },
  { id: 'off', label: 'Off / planned', short: 'OFF' },
];

export const LINK_KINDS = [
  { id: 'public', label: 'Public path (internet can reach)' },
  { id: 'local', label: 'Inside the server / home network' },
  { id: 'storage', label: 'Storage (SMB / NFS / backup)' },
  { id: 'vpn', label: 'VPN / Tailscale' },
  { id: 'gpu', label: 'GPU / hardware passthrough' },
];

export const ENDPOINT_KINDS = [
  { id: 'local', label: 'Home network' },
  { id: 'vpn', label: 'VPN / Tailscale' },
  { id: 'public', label: 'Public' },
];

// "where" decides how the topology view places a node.
export const DEFAULT_TYPES = [
  { id: 'internet', name: 'Internet', icon: 'globe', where: 'outside', fields: [] },
  { id: 'cloud', name: 'Cloud service', icon: 'cloud', where: 'outside', fields: [] },
  { id: 'vpn', name: 'VPN network', icon: 'shield', where: 'outside', fields: [] },
  { id: 'device', name: 'Device', icon: 'phone', where: 'outside', fields: [{ key: 'owner', label: 'Owner', data_type: 'text' }] },
  { id: 'router', name: 'Router / switch', icon: 'router', where: 'network', fields: [] },
  { id: 'host', name: 'Host (server)', icon: 'server', where: 'host', fields: [{ key: 'cpu', label: 'CPU', data_type: 'text' }, { key: 'ram', label: 'RAM', data_type: 'text' }] },
  { id: 'vm', name: 'VM', icon: 'box', where: 'guest', fields: [] },
  { id: 'lxc', name: 'LXC container', icon: 'box', where: 'guest', fields: [] },
  { id: 'docker', name: 'Docker container', icon: 'container', where: 'child', fields: [{ key: 'image', label: 'Image', data_type: 'text' }] },
  { id: 'app', name: 'App / service', icon: 'app', where: 'guest', fields: [] },
  { id: 'storage', name: 'Storage', icon: 'disk', where: 'child', fields: [{ key: 'size', label: 'Size', data_type: 'text' }] },
  { id: 'hardware', name: 'Hardware part', icon: 'chip', where: 'hardware', fields: [] },
  { id: 'job', name: 'Scheduled job', icon: 'clock', where: 'hardware', fields: [{ key: 'schedule', label: 'Schedule', data_type: 'text' }] },
  { id: 'game-server', name: 'Game server', icon: 'game', where: 'guest', fields: [{ key: 'game', label: 'Game', data_type: 'text' }, { key: 'max_players', label: 'Max players', data_type: 'number' }] },
];

export const DEFAULT_CATEGORIES = [
  { id: 'edge-network', name: 'Edge & Network', icon: 'router', colour: '#0F5560', sort_order: 10 },
  { id: 'media', name: 'Media', icon: 'film', colour: '#0F5560', sort_order: 20 },
  { id: 'storage-photos', name: 'Storage & Photos', icon: 'disk', colour: '#0F5560', sort_order: 30 },
  { id: 'ai-agents', name: 'AI & Agents', icon: 'spark', colour: '#0F5560', sort_order: 40 },
  { id: 'home', name: 'Home & Other', icon: 'home', colour: '#0F5560', sort_order: 50 },
  { id: 'build-deploy', name: 'Build & Deploy', icon: 'rocket', colour: '#0F5560', sort_order: 60 },
  { id: 'unsorted', name: 'New / unsorted', icon: 'inbox', colour: '#0F5560', sort_order: 99 },
];

export const DEFAULT_SETTINGS = {
  general: { name: 'My homelab', timezone: 'UTC', language: 'en', theme: 'fog', location: { name: '', lat: null, lon: null } },
  health: { interval_seconds: 60, failures_before_alert: 3, slow_ms: 2000, disk_warn_percent: 85, disk_crit_percent: 95, cert_check: true, cert_warn_days: 14, backup_max_hours: 48, windows: [] },
  notifications: { quiet: { enabled: false, from: '23:00', to: '07:00' }, repeat_minutes: 240, group_seconds: 180 },
  ai: { enabled: false, local_only: true, task_models: { chat: null, describe: null } },
  guess_policy: { mode: 'add', auto_confirm_days: 14, reminder_day: 7, ai_may_propose: ['nodes', 'links', 'categories', 'types', 'flows'] },
  data: { git: { enabled: false, push: false, remote: '', branch: 'main', author_name: 'Homelab Atlas', username: '' } },
  logs: { level: 'info', retention_days: 14, max_mb: 50 },
  metrics: { retention_days: 30 },
};

export const DEFAULT_DASHBOARDS = [
  {
    id: 'main', name: 'Main', rotate_seconds: 0,
    widgets: [
      { id: 'w1', kind: 'status', size: 'm' },
      { id: 'w2', kind: 'workflow', size: 'm' },
      { id: 'w3', kind: 'clock', size: 's' },
      { id: 'w4', kind: 'minimap', size: 'l' },
      { id: 'w5', kind: 'load', size: 's' },
      { id: 'w6', kind: 'storage', size: 's' },
      { id: 'w7', kind: 'attention', size: 's' },
      { id: 'w8', kind: 'changes', size: 's' },
    ],
  },
];
