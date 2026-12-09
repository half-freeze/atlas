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
