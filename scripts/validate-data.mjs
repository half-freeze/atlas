#!/usr/bin/env node
// Check a data folder against the file formats in schemas/ (useful after editing YAML by hand).
//
//   npm run validate                      check ./data
//   npm run validate -- /var/lib/atlas/data
//
// Needs the development packages: run "npm install" once in the atlas folder.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.resolve(process.argv[2] || path.join(root, 'data'));
let Ajv;
try { ({ default: Ajv } = await import('ajv/dist/2020.js')); } catch { console.error('Run "npm install" first (the checker needs the development packages).'); process.exit(2); }
const ajv = new Ajv({ allErrors: true, strict: false });
for (const f of fs.readdirSync(path.join(root, 'schemas'))) ajv.addSchema(JSON.parse(fs.readFileSync(path.join(root, 'schemas', f), 'utf8')));
const S = (n) => ajv.getSchema(`https://homelab-atlas.example/schemas/${n}`);

const files = {
  'categories.yaml': 'categories.schema.json', 'types.yaml': 'types.schema.json', 'sites.yaml': 'sites.schema.json', 'links.yaml': 'links.schema.json',
  'dashboards.yaml': 'dashboards.schema.json', 'sources.yaml': 'sources.schema.json', 'tasks.yaml': 'tasks.schema.json', 'notify-channels.yaml': 'notify-channels.schema.json',
  'notify-rules.yaml': 'notify-rules.schema.json', 'ai-providers.yaml': 'ai-providers.schema.json', 'ignored.yaml': 'ignored.schema.json', 'settings.yaml': 'settings.schema.json',
};
const problems = [];
let checked = 0;
const check = (file, schema) => {
  let data;
  try { data = YAML.parse(fs.readFileSync(file, 'utf8')); } catch (e) { problems.push(`${path.relative(dir, file)}: not valid YAML - ${e.message.split('\n')[0]}`); return; }
  checked++;
  const v = S(schema);
  if (data != null && !v(data)) for (const e of v.errors.slice(0, 8)) problems.push(`${path.relative(dir, file)}${e.instancePath ? ` at ${e.instancePath}` : ''}: ${e.keyword === 'not' ? 'has a key or password in it - keys belong in Settings (they are kept encrypted), never in this file' : e.message}${e.params?.allowedValues ? ` (${e.params.allowedValues.join(', ')})` : ''}`);
};
if (!fs.existsSync(dir)) { console.error(`No data folder at ${dir}`); process.exit(2); }
for (const [f, s] of Object.entries(files)) if (fs.existsSync(path.join(dir, f))) check(path.join(dir, f), s);
for (const [sub, s] of [['nodes', 'node.schema.json'], ['flows', 'flow.schema.json']]) {
  const d = path.join(dir, sub);
  if (fs.existsSync(d)) for (const f of fs.readdirSync(d).filter(x => x.endsWith('.yaml'))) check(path.join(d, f), s);
}
if (problems.length) { console.error(`${problems.length} problem(s) in ${dir}:\n`); for (const p of problems) console.error(`  ${p}`); process.exit(1); }
console.log(`All ${checked} files in ${dir} match the file formats.`);
