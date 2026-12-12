// Tests for v0.9: Tasks search, blocked_by, stale flag, source, export (round-trip with import),
// moving both ways, and the MCP task tools. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-v09-'));
process.env.ATLAS_DATA_DIR = path.join(tmp, 'data');
process.env.ATLAS_CONFIG_DIR = path.join(tmp, 'config');
process.env.ATLAS_LOG_STDOUT = '0';

let store, tasks, imp, mcp;
const A = 'user:test';
const titles = () => tasks.listTasks().map(t => t.title);
const byTitle = (t) => tasks.listTasks().find(x => x.title === t);
const user = { actor: 'token:agent', perms: ['read', 'propose'] };
const call = (name, args) => { const r = mcp.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, user).result; if (r.isError) throw new Error(r.content[0].text); return r.structuredContent; };
const clear = () => { for (const t of store.all('tasks')) store.remove('tasks', t.id, A, 'test'); };

before(async () => {
  (await import('../server/secrets.js')).initSecrets();
  store = await import('../server/store.js'); store.loadStore();
  tasks = await import('../server/tasks.js');
  imp = await import('../server/importer.js');
  mcp = await import('../server/mcp.js');
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('moving a task one place up or down moves it exactly one place, and drag to any number works both ways', () => {
  clear();
  for (const t of ['a', 'b', 'c', 'd', 'e']) tasks.createTask({ title: t }, A);
  tasks.moveTask(byTitle('b').id, 3, A); // down one (b was #2)
  assert.deepEqual(titles(), ['a', 'c', 'b', 'd', 'e']);
  tasks.moveTask(byTitle('b').id, 2, A); // up one
  assert.deepEqual(titles(), ['a', 'b', 'c', 'd', 'e']);
  tasks.moveTask(byTitle('a').id, 5, A); // to the bottom
  assert.deepEqual(titles(), ['b', 'c', 'd', 'e', 'a']);
  tasks.moveTask(byTitle('a').id, 1, A); // back to the top
  assert.deepEqual(titles(), ['a', 'b', 'c', 'd', 'e']);
  call('move_task', { id: '4', to: 2 });
  assert.deepEqual(titles(), ['a', 'd', 'b', 'c', 'e']);
});

test('search finds words in the title, notes, source, group and who - every word, any order', () => {
  clear();
  tasks.createTask({ title: 'Rotate the Gitea password', notes: 'Before the Coolify app.\nUse the vault.', group: 'Security' }, A);
  tasks.createTask({ title: 'Create the Coolify app', source: 'docs/coolify-PLAN.md', owner: 'agent' }, A);
  tasks.createTask({ title: 'Scrub the pool' }, A);
  assert.deepEqual(tasks.searchTasks('coolify').map(t => t.title), ['Rotate the Gitea password', 'Create the Coolify app']);
  assert.deepEqual(tasks.searchTasks('VAULT rotate').map(t => t.title), ['Rotate the Gitea password']);
  assert.deepEqual(tasks.searchTasks('coolify-plan').map(t => t.title), ['Create the Coolify app'], 'source is searched');
  assert.deepEqual(tasks.searchTasks('security').map(t => t.title), ['Rotate the Gitea password'], 'group is searched');
  assert.equal(tasks.searchTasks('nothing here').length, 0);
  const r = call('list_tasks', { query: 'coolify' });
  assert.equal(r.count, 2);
  assert.equal(r.tasks[0].notes, 'Before the Coolify app.\nUse the vault.', 'notes come back in full');
  assert.equal(r.tasks[1].source, 'docs/coolify-PLAN.md');
});

test('blocked_by: waiting for open tasks, ready when they are done, no loops, cleaned up on remove', () => {
  clear();
  for (const t of ['backup', 'upgrade', 'check']) tasks.createTask({ title: t }, A);
  tasks.updateTask(byTitle('upgrade').id, { blocked_by: [1], status: 'blocked' }, A); // by number
  tasks.updateTask(byTitle('check').id, { blocked_by: ['#2'] }, A);
  assert.deepEqual(byTitle('upgrade').waiting_for.map(w => w.number), [1]);
  assert.equal(byTitle('upgrade').ready, false);
  assert.throws(() => tasks.updateTask(byTitle('backup').id, { blocked_by: [3] }, A), /loop/);
  assert.throws(() => tasks.updateTask(byTitle('backup').id, { blocked_by: [1] }, A), /itself/);
  assert.throws(() => tasks.updateTask(byTitle('backup').id, { blocked_by: [99] }, A), /No task/);
  tasks.updateTask(byTitle('backup').id, { status: 'done' }, A);
  assert.equal(byTitle('upgrade').ready, true, 'everything it waits for is done');
  assert.deepEqual(byTitle('upgrade').waiting_for, []);
  // numbers move but the link stays with the task
  tasks.createTask({ title: 'new first', insert_at: 1 }, A);
  assert.deepEqual(call('list_tasks', { query: 'check' }).tasks[0].blocked_by, [3]);
  tasks.removeTask(byTitle('upgrade').id, A);
  assert.deepEqual(byTitle('check').blocked_by, [], 'nobody waits for a removed task');
  const added = call('add_task', { title: 'after new first', blocked_by: [1], source: 'https://git.example.com/issues/4' });
  assert.equal(added.waiting_for[0].title, 'new first');
});

test('stale: a task is flagged when an item it is about changes after the task was touched; Checked clears it', async () => {
  clear();
  const n = store.create('nodes', { id: 'jelly', name: 'Jellyfin', type_id: 'app', category_id: 'unsorted' }, A, 'test');
  tasks.createTask({ title: 'Update Jellyfin', node_ids: [n.id] }, A);
  assert.deepEqual(byTitle('Update Jellyfin').stale, []);
  await new Promise(r => setTimeout(r, 15));
  store.update('nodes', n.id, { fields: { version: '10.11' } }, 'system:proxmox', 'changed in Proxmox');
  const s = byTitle('Update Jellyfin').stale;
  assert.equal(s.length, 1); assert.equal(s[0].name, 'Jellyfin'); assert.equal(s[0].what, 'changed'); assert.equal(s[0].by, 'system:proxmox');
  assert.equal(call('list_tasks', { stale_only: true }).count, 1);
  await new Promise(r => setTimeout(r, 15));
  call('update_task', { id: '1', checked: true });
  assert.deepEqual(byTitle('Update Jellyfin').stale, [], 'checked clears it');
  tasks.updateTask(byTitle('Update Jellyfin').id, { status: 'done' }, A);
  store.remove('nodes', n.id, A, 'test');
  assert.deepEqual(byTitle('Update Jellyfin').stale, [], 'done tasks are never stale');
  tasks.updateTask(byTitle('Update Jellyfin').id, { status: 'todo' }, A);
  assert.match(byTitle('Update Jellyfin').stale[0].what, /removed/);
});

test('export: Markdown to read, CSV that goes back in with Import (order, status, blocked by, source, notes)', () => {
  clear();
  tasks.createTask({ title: 'Take the backup', group: 'TrueNAS', status: 'done' }, A);
  tasks.createTask({ title: 'Upgrade TrueNAS', group: 'TrueNAS', owner: 'me', due: '2026-12-20', source: 'docs/truenas, upgrade.md', notes: 'Line one\nLine "two"', blocked_by: [1] }, A);
  tasks.createTask({ title: 'Scrub', status: 'doing', blocked_by: [2] }, A);
  const md = tasks.exportTasks('md');
  assert.match(md, /1\. \[x\] \*\*Take the backup\*\*/);
  assert.match(md, /2\. \[ \] \*\*Upgrade TrueNAS\*\* - group: TrueNAS · who: me · due: 2026-12-20 · after: #1/);
  assert.match(md, /Source: docs\/truenas, upgrade.md/);
  assert.match(md, /> Line "two"/);
  const csv = tasks.exportTasks('csv');
  assert.equal(csv.split('\r\n')[0], '#,Task,Status,Group,Who,Due,Blocked by,Source,Items,Notes');
  assert.match(csv, /"docs\/truenas, upgrade.md"/);
  // round trip into an empty list
  clear();
  const p = imp.importTasks(csv, { apply: true, actor: A });
  assert.equal(p.add, 3);
  assert.deepEqual(titles(), ['Take the backup', 'Upgrade TrueNAS', 'Scrub']);
  assert.deepEqual(tasks.listTasks().map(t => t.status), ['done', 'todo', 'doing']);
  const up = byTitle('Upgrade TrueNAS');
  assert.equal(up.source, 'docs/truenas, upgrade.md'); assert.equal(up.notes, 'Line one\nLine "two"'); assert.equal(up.due, '2026-12-20'); assert.equal(up.group, 'TrueNAS');
  assert.deepEqual(up.blocked_by, [byTitle('Take the backup').id]);
  assert.deepEqual(byTitle('Scrub').blocked_by, [up.id]);
  assert.equal(tasks.exportTasks('csv'), csv, 'export → import → export gives the same file');
  assert.match(call('export_tasks', {}).text, /^# Tasks/);
});

test('ntfy: own server with username and password (or token), JSON publish, clear 401 / 403 messages', async () => {
  const http = await import('node:http');
  const { deliver } = await import('../server/notify/index.js');
  const { setSecret } = await import('../server/secrets.js');
  const got = [];
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', c => { b += c; }); req.on('end', () => {
      const auth = req.headers.authorization || '';
      const user = auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString() : auth === 'Bearer tk_good' ? 'phone:token' : '';
      if (!user) { res.writeHead(403); return res.end('{"code":40301,"error":"forbidden"}'); }
      if (user !== 'phone:secret-pass' && user !== 'phone:token') { res.writeHead(401); return res.end('{"error":"unauthorized"}'); }
      const m = JSON.parse(b);
      if (m.topic !== 'atlas-alerts') { res.writeHead(403); return res.end('{"error":"forbidden"}'); }
      got.push(m); res.writeHead(200); res.end('{}');
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const server = `http://127.0.0.1:${srv.address().port}`;
  const entry = { severity: 'critical', title: 'TrueNAS (VM 100) - paused (io-error) …', message: 'Données: ünïcödé' };
  try {
    setSecret('channel:n1:password', 'secret-pass');
    await deliver({ id: 'n1', kind: 'ntfy', server, topic: 'atlas-alerts', username: 'phone' }, entry);
    assert.equal(got.length, 1); assert.equal(got[0].priority, 5); assert.match(got[0].title, /paused \(io-error\) …/); assert.match(got[0].message, /ünïcödé/);
    setSecret('channel:n2:token', 'tk_good');
    await deliver({ id: 'n2', kind: 'ntfy', server, topic: 'atlas-alerts' }, entry);
    assert.equal(got.length, 2);
    await assert.rejects(deliver({ id: 'n3', kind: 'ntfy', server, topic: 'atlas-alerts' }, entry), /needs a login.*Username and Password/);
    setSecret('channel:n4:password', 'wrong');
    await assert.rejects(deliver({ id: 'n4', kind: 'ntfy', server, topic: 'atlas-alerts', username: 'phone' }, entry), /refused the login.*username and password/);
    await assert.rejects(deliver({ id: 'n1', kind: 'ntfy', server, topic: 'other-topic', username: 'phone' }, entry), /may not send to the topic "other-topic".*ntfy access phone other-topic rw/);
  } finally { srv.close(); }
});

test('alerts close themselves when the problem is gone - also alerts left from before a restart', async () => {
  const { emitEvent, isActive } = await import('../server/alerts.js');
  const { reconcileAlerts } = await import('../server/reconcile.js');
  const { setLive, setSourceState } = await import('../server/state.js');
  store.create('nodes', { id: 'nas', name: 'NAS', type_id: 'app', category_id: 'unsorted' }, A, 'test');
  store.create('sources', { id: 'tn', kind: 'truenas', name: 'TrueNAS', url: 'https://192.0.2.9' }, A, 'test');
  // raised "before the restart": nothing in memory says they were failing
  emitEvent('node_down', { key: 'down:nas', title: 'NAS is down', node_id: 'nas' });
  emitEvent('source_error', { key: 'source:tn', title: 'Cannot read TrueNAS', source_id: 'tn' });
  emitEvent('node_down', { key: 'down:gone', title: 'Old thing is down', node_id: 'gone' });
  emitEvent('check_failed', { key: 'check:disk:nas:warning', title: 'NAS - disk', node_id: 'nas' });
  setLive('nas', { status: 'unknown' });
  reconcileAlerts();
  assert.ok(isActive('down:nas'), 'an unknown status closes nothing (just after start)');
  assert.ok(isActive('source:tn'), 'a source not read yet closes nothing');
  assert.ok(!isActive('down:gone'), 'an alert about a removed item closes');
  setLive('nas', { status: 'up' }); setSourceState('tn', { status: 'ok' });
  reconcileAlerts();
  assert.ok(!isActive('down:nas')); assert.ok(!isActive('source:tn'));
  assert.ok(isActive('check:disk:nas:warning'), 'checks are closed by the check itself, not here');
  store.remove('nodes', 'nas', A, 'test'); reconcileAlerts();
  assert.ok(!isActive('check:disk:nas:warning'), 'but closed when the item is removed');
  store.remove('sources', 'tn', A, 'test');
});

test('System Log: an error stops counting once the same part works again, and says so', async () => {
  const L = await import('../server/log.js');
  const before = L.recentErrors(60);
  L.log('error', 'notify:testapp', 'Sending via "x" failed: ntfy: this server needs a login (HTTP 403).');
  L.log('error', 'collector:testsrc', 'Scan of "testsrc" failed: HTTP 403');
  assert.equal(L.recentErrors(60), before + 2);
  await new Promise(r => setTimeout(r, 5));
  L.log('info', 'notify:testapp', 'Test message sent via "x"');
  L.log('info', 'collector:testsrc', 'Retry failed again'); // not a success
  assert.equal(L.recentErrors(60), before + 1, 'only the part that still fails counts');
  const lines = L.queryLogs({ level: 'error' });
  assert.ok(lines.find(e => e.component === 'notify:testapp').fixed_at, 'the fixed error says when it worked again');
  assert.ok(!lines.find(e => e.component === 'collector:testsrc').fixed_at);
  assert.match(L.hintFor('Sending via "x" failed: ntfy: this server needs a login (HTTP 403).'), /login \(or token\) and the topic/);
});

test('Scheduled jobs: names skip PATH=…, a plain-words description when the system gives none', async () => {
  const { describeJob } = await import('../server/flows.js');
  assert.equal(describeJob({ kind: 'cron', name: 'pihole', command: 'PATH="$PATH:/usr/sbin" pihole updateGravity >/dev/null' }).text, 'Updates the Pi-hole block lists');
  assert.deepEqual(describeJob({ kind: 'cron', name: 'crontab of root', command: '/usr/local/bin/proxmox-config-backup.sh', description: 'Copy the Proxmox config to the NAS' }), { text: 'Copy the Proxmox config to the NAS', from: 'comment' });
  assert.match(describeJob({ kind: 'cron', name: 'crontab of root', command: '/usr/local/bin/clean-logs.sh' }).text, /Cleans up old files \(script clean-logs.sh\)/);
  assert.match(describeJob({ kind: 'cron', name: 'crontab of root', command: '/usr/local/bin/mount-watchdog.sh > /dev/null 2>&1' }).text, /Checks that something is still working/);
  assert.equal(describeJob({ kind: 'timer', name: 'wtmpdb-rotate.timer', command: '/usr/bin/wtmpdb rotate' }).from, 'atlas');
});

test('notifications: a burst becomes one message - apps inside a stopped machine fold into its alert', async () => {
  const { groupEntries } = await import('../server/alerts.js');
  store.create('nodes', { id: 'ct104', name: 'dockerArrstack', type_id: 'lxc', category_id: 'unsorted' }, A, 'test');
  for (const a of ['sonarr', 'radarr', 'bazarr']) store.create('nodes', { id: a, name: a, type_id: 'app', category_id: 'unsorted', parent_id: 'ct104' }, A, 'test');
  store.create('nodes', { id: 'immich', name: 'immich', type_id: 'lxc', category_id: 'unsorted' }, A, 'test');
  store.create('nodes', { id: 'blog', name: 'blog', type_id: 'app', category_id: 'unsorted' }, A, 'test');
  const burst = [
    { event: 'node_down', severity: 'critical', node_id: 'sonarr', title: 'sonarr is down', message: 'The machine cannot be reached (port 8989)' },
    { event: 'node_down', severity: 'critical', node_id: 'radarr', title: 'radarr is down', message: 'x' },
    { event: 'node_down', severity: 'critical', node_id: 'ct104', title: 'dockerArrstack (CT 104) is down', message: 'Stopped - Proxmox says it is not running\nInside it (cannot be reached until it runs again): sonarr, radarr, bazarr' },
    { event: 'node_down', severity: 'critical', node_id: 'immich', title: 'immich (CT 102) is down', message: 'Stopped - Proxmox says it is not running' },
    { event: 'node_down', severity: 'critical', node_id: 'blog', title: 'blog is down', message: 'x' },
    { event: 'node_up', severity: 'info', node_id: 'blog', title: 'blog is back', message: 'Answering again.' },
    { event: 'check_failed', severity: 'warning', node_id: 'immich', title: 'immich - Space used: 87% full', message: '' },
  ];
  const out = groupEntries(burst);
  assert.equal(out.length, 1);
  const m = out[0];
  assert.equal(m.severity, 'critical');
  assert.equal(m.title, 'Homelab: 2 down, 1 back, 1 other');
  assert.match(m.message, /DOWN \(2\)\n• dockerArrstack \(CT 104\) is down\n   Stopped - Proxmox says it is not running\n   Inside it .*sonarr, radarr, bazarr/);
  assert.doesNotMatch(m.message, /sonarr is down/, 'apps inside the stopped machine are folded in');
  assert.match(m.message, /BACK \(1\)\n• blog was down for a moment and is back/);
  assert.match(m.message, /ALSO \(1\)\n• immich - Space used: 87% full/);
  // a single alert goes out unchanged
  assert.equal(groupEntries([burst[3]])[0].title, 'immich (CT 102) is down');
});

test('notifications: a burst is collected until it is over (or at the latest after the set time)', async (t) => {
  const al = await import('../server/alerts.js');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sent = [];
  store.create('channels', { id: 'chx', kind: 'webhook', name: 'x', url: 'http://127.0.0.1:9/' }, A, 'test');
  store.create('rules', { id: 'rx', events: ['*'], min_severity: 'info', channel_ids: ['chx'] }, A, 'test');
  store.saveSettings({ notifications: { group_seconds: 180, repeat_minutes: 0 } }, A);
  al.__setSender((ids, e) => { sent.push(e); return []; });
  for (let i = 0; i < 5; i++) { await al.notify('node_down', { key: `k${i}`, event: 'node_down', title: `app${i} is down`, message: '', severity: 'critical' }); t.mock.timers.tick(40000); }
  assert.equal(sent.length, 0, 'still coming in - nothing sent yet');
  t.mock.timers.tick(40000); // 200 s after the first one: the 3-minute limit has passed
  await new Promise(r => setImmediate(r));
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /5 down/);
  al.__setSender(null); store.remove('rules', 'rx', A, 'test'); store.remove('channels', 'chx', A, 'test');
});

test('alerts that stay true for days: the words stay current, one message a week, a reminder if not Seen', async (t) => {
  const al = await import('../server/alerts.js');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const sent = [];
  store.create('channels', { id: 'chw', kind: 'webhook', name: 'w', url: 'http://127.0.0.1:9/' }, A, 'test');
  store.create('rules', { id: 'rw', events: ['*'], min_severity: 'info', channel_ids: ['chw'] }, A, 'test');
  store.saveSettings({ notifications: { group_seconds: 0, repeat_minutes: 1 } }, A);
  al.__setSender((ids, e) => { if (/win - /.test(e.title)) sent.push(e.title); return []; });
  const key = 'check:backup:win:warning';
  al.emitEvent('backup_old', { key, title: 'win - Last backup: 2 days ago', severity: 'warning', node_id: 'win' });
  assert.equal(sent.length, 1);
  assert.ok(al.updateAlert(key, { title: 'win - Last backup: 5 days ago' }));
  assert.equal(al.activeAlerts().find(a => a.key === key).title, 'win - Last backup: 5 days ago', 'the open alert shows the new age');
  assert.equal(sent.length, 1, 'updating the words sends nothing');
  // closes and opens again the next day (a service that fails every night): not sent again this week
  al.resolveAlert(key); t.mock.timers.tick(86400000);
  al.emitEvent('backup_old', { key, title: 'win - Last backup: 6 days ago', severity: 'warning', node_id: 'win' });
  assert.equal(sent.length, 1, 'same alert, same week - quiet');
  al.remindOpen(); assert.equal(sent.length, 1, 'no reminder before a week');
  t.mock.timers.tick(7 * 86400000);
  al.remindOpen(); await new Promise(r => setImmediate(r));
  assert.equal(sent.length, 2); assert.match(sent[1], /^Still open after \d+ days: win - Last backup/);
  al.ackAlert(key, A); t.mock.timers.tick(8 * 86400000); al.remindOpen();
  assert.equal(sent.length, 2, 'marked Seen - no more reminders');
  al.resolveAlert(key); al.__setSender(null); store.remove('rules', 'rw', A, 'test'); store.remove('channels', 'chw', A, 'test');
});

test('reconcile: an old "no longer found" alert of a removed item closes, and so does "down" on a wildcard name', async () => {
  const al = await import('../server/alerts.js');
  const { reconcileAlerts } = await import('../server/reconcile.js');
  const { setLive } = await import('../server/state.js');
  al.emitEvent('item_missing', { key: 'item_missing:1700000000', title: 'jellypreviews is no longer found', severity: 'warning' });
  store.create('nodes', { id: 'wild', name: '*.example.com', type_id: 'app', category_id: 'unsorted', endpoints: [{ id: 'e1', url: 'https://*.example.com', probe: true }] }, A, 'test');
  al.emitEvent('node_down', { key: 'down:wild', title: '*.example.com is down', node_id: 'wild' });
  setLive('wild', { status: 'unknown' });
  reconcileAlerts();
  assert.ok(!al.isActive('item_missing:1700000000'));
  assert.ok(!al.isActive('down:wild'));
  store.remove('nodes', 'wild', A, 'test');
});

test('workflows found by Atlas follow their source (also after confirm); an edited one keeps the edit and says so', async () => {
  const { discoverFlows } = await import('../server/flows.js');
  const { setLive } = await import('../server/state.js');
  store.create('nodes', { id: 'pve', name: 'pve', type_id: 'proxmox', category_id: 'unsorted' }, A, 'test');
  store.create('nodes', { id: 'win', name: 'win', vmid: 'VM 108', type_id: 'vm', category_id: 'unsorted', parent_id: 'pve' }, A, 'test');
  store.create('nodes', { id: 'ct1', name: 'ct1', vmid: 'CT 101', type_id: 'lxc', category_id: 'unsorted', parent_id: 'pve' }, A, 'test');
  store.create('nodes', { id: 'pb', name: 'pbk', type_id: 'storage', category_id: 'unsorted', parent_id: 'pve' }, A, 'test');
  store.create('nodes', { id: 'job2', name: 'Backup job at 02:00 to pbk', type_id: 'job', category_id: 'unsorted', parent_id: 'pve', source_ref: 'backup/job2', fields: { guests: 'all', exclude: '', storage: 'pbk' } }, A, 'test');
  discoverFlows();
  const id = 'auto-job2';
  const steps = () => store.get('flows', id).steps.map(s => s.node_id);
  assert.deepEqual(steps(), ['job2', 'win', 'ct1', 'pb']);
  store.update('flows', id, { confirmed: true, confirmed_by: 'user:test' }, A, 'test');
  // windows moved to its own Sunday job: excluded from the 02:00 job
  store.update('nodes', 'job2', { fields: { guests: 'all', exclude: '108', storage: 'pbk' } }, A, 'test');
  discoverFlows();
  assert.deepEqual(steps(), ['job2', 'ct1', 'pb'], 'a confirmed workflow still follows its source');
  // a person edits it: their version stays, the change is offered
  store.update('flows', id, { user_edited: true, name: 'My backup' }, A, 'test');
  store.update('nodes', 'job2', { fields: { guests: 'all', exclude: '', storage: 'pbk' } }, A, 'test');
  discoverFlows();
  assert.equal(store.get('flows', id).name, 'My backup');
  assert.deepEqual(store.get('flows', id).source_changed.steps.map(s => s.node_id), ['job2', 'win', 'ct1', 'pb']);
  // the job is removed: a kept workflow is marked, a guess nobody kept is removed
  store.create('nodes', { id: 'job3', name: 'Backup job at 03:00 to pbk', type_id: 'job', category_id: 'unsorted', parent_id: 'pve', source_ref: 'backup/job3', fields: { guests: '101', storage: 'pbk' } }, A, 'test');
  discoverFlows(); assert.ok(store.get('flows', 'auto-job3'));
  store.remove('nodes', 'job3', A, 'test'); store.remove('nodes', 'job2', A, 'test');
  discoverFlows();
  assert.ok(!store.get('flows', 'auto-job3'), 'an AI guess whose job is gone is removed');
  assert.ok(store.get('flows', id).source_gone, 'a kept one is marked, not removed');
  // standard system jobs on their own are not workflows; a messy cron line still gets a readable name
  setLive('ct1', { agent: { schedules: [] } });
  store.update('nodes', 'ct1', { agent_source: 'ag' }, A, 'test');
  setLive('ct1', { agent: { schedules: [{ kind: 'timer', name: 'wtmpdb-rotate.timer', command: '/usr/bin/wtmpdb rotate', schedule: 'daily', on: 'yes' }, { kind: 'cron', name: 'crontab of root', command: '"$(command -v debian-sa1)" 1 1', schedule: '*/10 * * * *', on: 'yes' }, { kind: 'cron', name: 'crontab of root', command: 'bash -c "cd /opt && ./mhars-watcher.sh"', schedule: '*/5 * * * *', on: 'yes' }] } });
  discoverFlows();
  const jobs = store.filter('flows', f => f.job?.node_id === 'ct1').map(f => f.name);
  assert.deepEqual(jobs, ['Mhars watcher']);
  for (const f of store.all('flows')) store.remove('flows', f.id, A, 'test');
  for (const n of ['win', 'ct1', 'pb', 'pve']) store.remove('nodes', n, A, 'test');
});

test('storage lines: NAS share → Proxmox storage → the CT, and the Docker app that uses a folder of it', async () => {
  const { linkShares, parseRemote } = await import('../server/sharelinks.js');
  const { setLive } = await import('../server/state.js');
  const mk = (n) => store.create('nodes', { category_id: 'unsorted', ...n }, A, 'test');
  mk({ id: 'tn', name: 'TrueNAS', type_id: 'vm', endpoints: [{ id: 'e', kind: 'local', host: '192.0.2.50' }] });
  mk({ id: 'tn-photos', name: 'photos (NFS)', type_id: 'storage', parent_id: 'tn', fields: { kind: 'NFS share', path: '/mnt/tank/photos' } });
  mk({ id: 'tn-media', name: 'media (NFS)', type_id: 'storage', parent_id: 'tn', fields: { kind: 'NFS share', path: '/mnt/tank/media' } });
  mk({ id: 'pv', name: 'pv', type_id: 'proxmox' });
  mk({ id: 'st-photos', name: 'immich_folder', type_id: 'storage', parent_id: 'pv', fields: { kind: 'nfs', server: '192.0.2.50', export: '/mnt/tank/photos' } });
  mk({ id: 'arr', name: 'arr', type_id: 'lxc', parent_id: 'pv', fields: { mounts: 'immich_folder at /mnt/data' } });
  mk({ id: 'sonarr2', name: 'sonarr', type_id: 'docker', parent_id: 'arr', fields: { binds: '/mnt/data/tv; /opt/sonarr/config' } });
  mk({ id: 'vm1', name: 'vm1', type_id: 'vm', parent_id: 'pv' });
  mk({ id: 'plex', name: 'plex', type_id: 'docker', parent_id: 'vm1', fields: { binds: '/srv/media/movies' } });
  setLive('vm1', { agent: { netmounts: [{ src: '192.0.2.50:/mnt/tank/media', path: '/srv/media', type: 'nfs4' }] } });
  const r = linkShares();
  const has = (f, t) => !!store.find('links', l => l.from_id === f && l.to_id === t && l.kind === 'storage');
  assert.ok(has('tn-photos', 'st-photos'), 'the share holds the Proxmox storage');
  assert.ok(has('st-photos', 'sonarr2'), 'the app using a folder of it');
  assert.ok(has('tn-media', 'vm1'), 'a VM that mounts the share itself');
  assert.ok(has('tn-media', 'plex'), 'and its app');
  assert.equal(r.total, 4);
  assert.deepEqual(parseRemote('//nas/photos'), { host: 'nas', path: 'photos' });
  // unmounted: the line goes
  setLive('vm1', { agent: { netmounts: [] } });
  linkShares();
  assert.ok(!has('tn-media', 'vm1') && !has('tn-media', 'plex'));
  for (const id of ['plex', 'vm1', 'sonarr2', 'arr', 'st-photos', 'pv', 'tn-media', 'tn-photos', 'tn']) store.remove('nodes', id, A, 'test');
});

test('agent report keeps job on/off and descriptions, container folders and NAS mounts', async () => {
  const { ingestReport } = await import('../server/agent.js');
  const { getLive } = await import('../server/state.js');
  const out = ingestReport({ id: 'ag1', name: 'box' }, { agent_version: '1.6.0', platform: 'linux', hostname: 'box1', ips: ['192.0.2.77'],
    schedules: [{ kind: 'cron', name: 'crontab of root', command: '/usr/local/bin/x.sh', schedule: '0 5 * * *', on: 'no', description: 'Copies the config' }],
    containers: [{ name: 'sonarr', image: 'x/sonarr', state: 'running', status: 'Up', ports: '', binds: '/mnt/data/tv|/opt/s|' }],
    netmounts: [{ src: '192.0.2.50:/mnt/tank/media', path: '/srv/media', type: 'nfs4' }] });
  const a = getLive(out.item).agent;
  assert.equal(a.schedules[0].on, 'no'); assert.equal(a.schedules[0].description, 'Copies the config');
  assert.deepEqual(a.containers[0].binds, ['/mnt/data/tv', '/opt/s']);
  assert.equal(a.netmounts[0].path, '/srv/media');
  const c = store.find('nodes', n => n.name === 'sonarr' && n.parent_id === out.item);
  assert.equal(c.fields.binds, '/mnt/data/tv; /opt/s');
});

test('storage lines: any NAS or file server (not only TrueNAS) - placeholders, SMB, sshfs, smbnetfs', async () => {
  const { linkShares, parseRemote } = await import('../server/sharelinks.js');
  const { setLive } = await import('../server/state.js');
  const mk = (n) => store.create('nodes', { category_id: 'unsorted', ...n }, A, 'test');
  assert.deepEqual(parseRemote('me@backup.example.com:/srv/b'), { host: 'backup.example.com', path: '/srv/b' });
  assert.deepEqual(parseRemote('192.0.2.7,192.0.2.8:/'), { host: '192.0.2.7', path: '/' });
  assert.deepEqual(parseRemote('https://dav.example.com/remote.php/dav'), { host: 'dav.example.com', path: '/remote.php/dav' });
  mk({ id: 'px', name: 'px', type_id: 'proxmox' });
  // a Synology that is not on the map, reached over SMB by Proxmox
  mk({ id: 'st-syn', name: 'syno_media', type_id: 'storage', parent_id: 'px', fields: { kind: 'cifs', server: '192.0.2.60', export: 'media', protocol: 'SMB' } });
  mk({ id: 'm1', name: 'm1', type_id: 'vm', parent_id: 'px' });
  mk({ id: 'app1', name: 'app1', type_id: 'docker', parent_id: 'm1', fields: { binds: '/mnt/smbnet/OFFICEPC/scans/in' } });
  setLive('m1', { agent: { netmounts: [{ src: 'smbnetfs', path: '/mnt/smbnet', type: 'fuse.smbnetfs' }, { src: 'me@192.0.2.61:/srv/b', path: '/mnt/b', type: 'fuse.sshfs' }] } });
  linkShares();
  const syn = store.find('nodes', n => n.source_ref === 'fileserver/192.0.2.60');
  assert.ok(syn && syn.confirmed === false && syn.endpoints[0].port === 445, 'an unknown file server is added as an AI guess');
  assert.ok(store.find('links', l => l.from_id === syn.id && l.to_id === 'st-syn' && /^SMB media/.test(l.label)));
  const pc = store.find('nodes', n => n.source_ref === 'fileserver/OFFICEPC');
  assert.ok(pc && store.find('links', l => l.from_id === pc.id && l.to_id === 'app1'), 'smbnetfs: the server comes from the folder the app uses');
  const ssh = store.find('nodes', n => n.source_ref === 'fileserver/192.0.2.61');
  assert.ok(ssh && store.find('links', l => l.from_id === ssh.id && l.to_id === 'm1' && /^SSHFS/.test(l.label)));
  // the Synology is added to the map by its owner later: the line moves to it, the guess goes away
  store.update('nodes', 'st-syn', { fields: { kind: 'cifs', server: '192.0.2.99', export: 'media', protocol: 'SMB' } }, A, 'test');
  setLive('m1', { agent: { netmounts: [] } });
  linkShares();
  assert.ok(!store.get('nodes', syn.id) && !store.get('nodes', pc.id), 'file servers nothing mounts any more are removed (while still AI guesses)');
  for (const n of store.filter('nodes', x => x.source_id === 'shares')) store.remove('nodes', n.id, A, 'test');
  for (const id of ['app1', 'm1', 'st-syn', 'px']) store.remove('nodes', id, A, 'test');
});
