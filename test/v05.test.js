// Tests for v0.5: Tasks, CSV import, MCP task tools, data-file schemas. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-v05-'));
process.env.ATLAS_DATA_DIR = path.join(tmp, 'data');
process.env.ATLAS_CONFIG_DIR = path.join(tmp, 'config');
process.env.ATLAS_LOG_STDOUT = '0';

let store, tasks, imp, mcp;
const A = 'user:test';
const titles = () => tasks.listTasks().map(t => t.title);

before(async () => {
  (await import('../server/secrets.js')).initSecrets();
  store = await import('../server/store.js'); store.loadStore();
  tasks = await import('../server/tasks.js');
  imp = await import('../server/importer.js');
  mcp = await import('../server/mcp.js');
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('tasks keep their numbers; inserting at a number pushes the rest down; done tasks stay in place', () => {
  for (const t of ['one', 'two', 'three']) tasks.createTask({ title: t }, A);
  tasks.updateTask(tasks.listTasks()[0].id, { status: 'done' }, A);
  tasks.createTask({ title: 'new two', insert_at: 2 }, A);
  assert.deepEqual(titles(), ['one', 'new two', 'two', 'three']);
  assert.equal(tasks.listTasks()[0].status, 'done', 'done task stays at #1');
  assert.ok(tasks.listTasks()[0].done_at);
  const three = tasks.listTasks().find(t => t.title === 'three');
  tasks.updateTask(three.id, { move_to: 1 }, A);
  assert.deepEqual(titles(), ['three', 'one', 'new two', 'two']);
  for (let i = 0; i < 40; i++) tasks.createTask({ title: `x${i}`, insert_at: 2 }, A); // forces renumbering
  assert.equal(titles()[0], 'three');
  assert.equal(titles()[1], 'x39');
  assert.equal(new Set(tasks.listTasks().map(t => t.pos)).size, tasks.listTasks().length, 'positions stay unique');
});

test('CSV import of a to-do sheet: preview, then apply; quotes, semicolons and dd/mm/yyyy dates', () => {
  const csv = '﻿No;Task;Done;Owner;Due;Remarks\r\n2;"Install Atlas; then test";yes;me;05/12/2026;"said ""ok"""\r\n1;Back up the NAS;;me;;\r\n3;Upload to Gitea;in progress;;2026-12-10;\r\n';
  const p = imp.importTasks(csv);
  assert.equal(p.add, 3);
  assert.equal(p.sample[0].title, 'Back up the NAS', 'sorted by the # column');
  assert.equal(p.sample[1].status, 'done');
  assert.equal(p.sample[1].due, '2026-12-05');
  assert.equal(p.sample[2].status, 'doing');
  const before = tasks.listTasks().length;
  imp.importTasks(csv, { apply: true, actor: A });
  assert.equal(tasks.listTasks().length, before + 3);
  assert.equal(tasks.listTasks().find(t => t.title === 'Install Atlas; then test').notes, 'said "ok"');
  assert.equal(imp.importTasks(csv).add, 0, 'second import skips what is already there');
  assert.match(imp.importTasks('a,b\n1,2').error, /No task column/);
});

test('CSV import of an inventory: types, VM IDs, parents, new categories', () => {
  const csv = 'Name,Type,VMID,IP,Port,Category,Inside,Access,Description\npve1,host,,192.0.2.10,8006,,,,Main server\nmedia,lxc,110,192.0.2.30,8096,Media,pve1,public,Movies\nnas,vm,100,192.0.2.40,443,Storage,pve1,vpn,\n';
  const p = imp.importItems(csv);
  assert.equal(p.add, 3);
  assert.deepEqual(p.new_categories, ['storage']);
  imp.importItems(csv, { apply: true, actor: A });
  const media = store.get('nodes', 'media');
  assert.equal(media.type_id, 'lxc');
  assert.equal(media.vmid, 'CT 110');
  assert.equal(media.parent_id, 'pve1');
  assert.equal(media.access, 'public');
  assert.equal(media.endpoints[0].port, 8096);
  assert.equal(store.get('nodes', 'nas').vmid, 'VM 100');
  assert.equal(media.created_by, A);
  assert.equal(imp.importItems(csv).add, 0);
});

test('MCP: an agent can read and update the to-do list', () => {
  const user = { actor: 'token:ops-agent', perms: ['read', 'propose'] };
  const call = (name, args) => mcp.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, user).result;
  const added = call('add_task', { title: 'Renew the certificate', number: 1, items: ['media'] }).structuredContent;
  assert.equal(added.number, 1);
  assert.deepEqual(added.items ?? added.node_ids, ['media']);
  const upd = call('update_task', { id: '1', status: 'done' }).structuredContent;
  assert.equal(upd.status, 'done');
  const open = call('list_tasks', { status: 'open' }).structuredContent;
  assert.ok(!open.tasks.some(t => t.title === 'Renew the certificate'));
  assert.equal(store.get('tasks', added.id).updated_by, 'token:ops-agent');
  const reader = { actor: 'token:r', perms: ['read'] };
  assert.equal(mcp.handleMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'add_task', arguments: { title: 'x' } } }, reader).result.isError, true);
});

test('the demo data matches the file formats (JSON Schema)', async () => {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['scripts/validate-data.mjs', 'examples/demo-data'], { encoding: 'utf8' });
  assert.match(out, /match the file formats/);
});
