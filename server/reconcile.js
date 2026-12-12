// Alerts clear themselves when the problem is gone - checked again every minute, not only at the
// moment a change is seen. Without this, an alert raised before a restart (or an update) could stay
// open for ever, because after the restart Atlas no longer knew it had been failing.
import * as store from './store.js';
import { activeAlerts, resolveAlert } from './alerts.js';
import { getLive, getSourceState } from './state.js';
import { logger } from './log.js';
import { primaryEndpoint } from './health.js';

const log = logger('alerts');

// It has addresses, but none Atlas may check (all wildcard names, or checks turned off).
const nothingToCheck = (n) => !!n && (n.endpoints || []).length > 0 && !primaryEndpoint(n) && !n.agent_source;

const KNOWN = new Set(['up', 'degraded', 'slow', 'stopped', 'unreachable', 'down']);

/** Look at every open alert and close the ones whose reason no longer holds. Returns the keys closed. */
export function reconcileAlerts() {
  const closed = [];
  const nodeGone = (id) => id && !store.get('nodes', id);
  for (const a of activeAlerts()) {
    const [kind, id] = String(a.key).split(':');
    let why = null;
    // Whatever it is about was removed from Atlas.
    if (nodeGone(a.node_id)) why = 'the item was removed';
    else if (a.source_id && !store.get('sources', a.source_id)) why = 'the source was removed';
    else if (kind === 'down') {
      const st = getLive(id)?.status;
      if (nodeGone(id)) why = 'the item was removed';
      else if (KNOWN.has(st) && st !== 'down') why = `it is ${st} now`;
      else if (st !== 'down' && nothingToCheck(store.get('nodes', id))) why = 'Atlas has nothing to check on it (for example a wildcard name like *.example.com)';
    } else if (kind === 'source') {
      const src = store.get('sources', id);
      if (!src) why = 'the source was removed';
      else if (src.enabled === false) why = 'the source is turned off';
      else if (getSourceState(id).status === 'ok') why = 'it can be read again';
    } else if (kind === 'missing') {
      const n = store.get('nodes', id);
      if (!n) why = 'the item was removed';
      else if (!n.missing_since) why = 'it is found again';
    } else if (a.event === 'item_missing' && !store.get('nodes', id)) {
      // older alerts were saved without the item's id: find the item by the name in the title
      const name = String(a.title || '').replace(/ is no longer found$/, '');
      if (!store.filter('nodes', n => n.name === name && n.missing_since).length) why = 'the item was removed or found again';
    } else if (kind === 'flow') {
      if (!store.get('flows', id)) why = 'the workflow was removed';
    } else if (kind === 'diskgone' || kind === 'check') {
      // check:<check>:<node>:<severity> and diskgone:<node>:<disk> - the item part
      const nid = kind === 'check' ? String(a.key).split(':')[2] : id;
      if (nid && nodeGone(nid) && !store.get('sources', nid)) why = 'the item was removed';
    }
    if (why && resolveAlert(a.key)) { closed.push(a.key); log.info(`Alert closed - ${a.title}: ${why}`); }
  }
  return closed;
}
