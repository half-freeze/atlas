// Workflows sorted into a few groups, so 100 of them stay easy to find - used by the Map picker
// and the Workflows page, so both show the same groups and the same search.
import { node } from './state.js';

export const GROUPS = [
  ['mine', 'Made by you'],
  ['backups', 'Backups'],
  ['jobs', 'Scheduled jobs'],
  ['apps', 'Everyday paths'],
  ['deploys', 'Deploys'],
  ['updates', 'Container updates'],
  ['learned', 'Learned from your scripts'],
];

export function flowGroup(f) {
  if (/learned/i.test(f.trigger || '')) return 'learned';
  if (!f.discovered && f.source_id !== 'discovery') return 'mine';
  if (f.job) return 'jobs';
  if (f.icon === 'save' || /backup/i.test(f.id)) return 'backups';
  if (f.icon === 'rocket' || /^auto-deploy-/.test(f.id)) return 'deploys';
  if (f.icon === 'refresh' || /^auto-updates-/.test(f.id)) return 'updates';
  return 'apps';
}

/** The machine a scheduled job runs on (shown next to its name - several machines can have "Backup"). */
export const flowWhere = (f) => (f.job?.node_id ? node(f.job.node_id)?.name || '' : '');

export const flowText = (f) => [f.name, f.trigger, f.discovered, flowWhere(f), ...(f.steps || []).flatMap(st => [st.title, st.caption, node(st.node_id)?.name])].join(' ').toLowerCase();

/** Every word must be found somewhere in the workflow (name, when, steps, items). */
export const flowMatches = (f, q) => String(q || '').toLowerCase().split(/\s+/).filter(Boolean).every(w => flowText(f).includes(w));

/** [[groupId, label, flows sorted by name], …] - only groups that have something. */
export function grouped(flows) {
  return GROUPS.map(([id, label]) => [id, label, flows.filter(f => flowGroup(f) === id).sort((a, b) => (flowWhere(a) + a.name).localeCompare(flowWhere(b) + b.name))]).filter(g => g[2].length);
}
