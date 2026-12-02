// "AI guess" policy: new items wait for the owner to confirm; a reminder on day 7; auto-confirm after 14 days.
import * as store from './store.js';
import { emitEvent } from './alerts.js';
import { now } from './util.js';
import { logger } from './log.js';

const log = logger('policy');

export function runGuessPolicy() {
  const p = store.settings().guess_policy || {};
  const days = Number(p.auto_confirm_days || 14);
  const remind = Number(p.reminder_day || 7);
  const pending = [
    ...store.filter('nodes', n => n.confirmed === false).map(r => ({ r, col: 'nodes' })),
    ...store.filter('categories', c => c.confirmed === false).map(r => ({ r, col: 'categories' })),
    ...store.filter('flows', f => f.confirmed === false).map(r => ({ r, col: 'flows' })),
  ];
  const dueReminder = [];
  for (const { r, col } of pending) {
    const age = (Date.now() - Date.parse(r.added_on || r.created_at)) / 86400000;
    if (days > 0 && age >= days) {
      store.update(col, r.id, { confirmed: true, confirmed_at: now(), confirmed_by: 'system:policy:auto-confirm' }, 'system:policy:auto-confirm', `not confirmed within ${days} days`);
      log.info(`Auto-confirmed ${r.name} after ${days} days`);
    } else if (remind > 0 && age >= remind && !r.reminded) {
      dueReminder.push(r);
      store.update(col, r.id, { reminded: true }, 'system:policy:reminder', 'day-7 reminder sent');
    }
  }
  if (dueReminder.length) {
    emitEvent('guess_reminder', { title: `${dueReminder.length} AI guess${dueReminder.length > 1 ? 'es' : ''} waiting for you`, message: `${dueReminder.map(r => r.name).join(', ')} will be confirmed automatically in ${days - remind} days if you do nothing.`, severity: 'info' });
  }
}
