# Writing a new source (collector)

A **collector** teaches Atlas to read one more kind of system - Home Assistant, UniFi, OPNsense,
Proxmox Backup Server, Kubernetes… This guide shows the whole shape with a small example. Look at
`server/collectors/coolify.js` (short) and `server/collectors/proxmox.js` (complete) for real ones.

## Rules

1. **Read only.** Only GET requests (or the login call the API needs). Never start, stop or change
   anything. Ask for the most limited read-only key the system offers, and say how in `howto`.
2. **Keys are fields of type `secret`.** Atlas keeps them encrypted; read them with
   `ctx.secret('field_key')`. Never log them, never put them in an item.
3. **Explain errors in plain words.** Throw `Error`s with a clear message; `log.js` adds hints for
   401 / 403 / timeouts / certificate problems.
4. **No personal data in code or tests.** Use `192.0.2.x`, `example.com`, `100.64.0.x`.
5. **Every version people run.** Systems change their API between versions (TrueNAS moved apps
   from Kubernetes to Docker in 24.10, and from REST to JSON-RPC in 25.04). Read the system's
   version first, then ask only what that version has - don't let missing endpoints fill the log
   with 404s. Write the supported versions as a table in `docs/sources.md` (API, what is read, one
   command setup, which version is tested), show the version and the API used on the system's
   item, and add a fake server **for each API generation** to the tests. A version outside the
   table should still be tried, with an "untested" note rather than an error.

## The shape

```js
// server/collectors/example.js
import { getJson, request } from '../http-client.js';

export default {
  kind: 'example',                       // stored in sources.yaml
  name: 'Example NAS',                   // shown in Settings → Sources
  description: 'Disks, shares and apps on an Example NAS.',
  defaultPort: 5000,                     // helps "Detect" try this collector first
  // noUrl: true,                        // for cloud APIs without an address (see tailscale.js)
  fields: [                              // the form in "Add source"
    { key: 'url', label: 'Address', type: 'text', placeholder: 'http://192.0.2.50:5000', required: true },
    { key: 'api_key', label: 'API key', type: 'secret', required: true },
    { key: 'verify_tls', label: 'Verify HTTPS certificate', type: 'bool', default: false },
    { key: 'parent_node_id', label: 'It runs inside', type: 'node' },  // optional: put it inside a VM
    { key: 'every_minutes', label: 'Scan every (minutes)', type: 'number', default: 10 },
  ],
  howto: [                               // "How to make a read-only key" - click by click
    'In Example NAS click Settings → Users → Add: user "atlas", role "Read only" → Save.',
    'Log in as atlas → Profile → API keys → New. Copy it - it is shown once.',
    'Paste the address and the key here and click Test connection.',
  ],

  // "Detect": is this address one of ours? Must not mistake other apps for it.
  async detect(base) {
    try { const r = await getJson(`${base}/api/version`, { verifyTls: false, timeout: 5000 }); return r?.product === 'ExampleNAS'; }
    catch { return false; }
  },

  async collect(ctx) {
    const base = ctx.source.url.replace(/\/+$/, '');
    const opts = { headers: { 'X-Api-Key': ctx.secret('api_key') }, verifyTls: !!ctx.source.verify_tls };
    const info = await getJson(`${base}/api/info`, opts);
    const items = [{
      ref: 'system',                       // stable ID inside this source - never changes between scans
      type: 'hardware', name: info.hostname,
      parent_id: ctx.source.parent_node_id || null,
      status: 'running',                   // running | stopped | idle (idle = "comes and goes", not down)
      endpoints: [{ kind: 'local', host: new URL(base).hostname, port: 5000, url: base }],
      fields: { model: info.model, version: info.version },
      metrics: { cpu: info.cpu / 100, mem: info.mem_used, mem_max: info.mem_total },
      checks: [                            // anything that can be fine or not
        { id: 'raid', label: 'RAID', ok: info.raid === 'healthy', severity: 'critical', detail: info.raid },
      ],
    }];
    for (const v of info.volumes) {
      items.push({
        ref: `volume/${v.name}`, parent_ref: 'system',  // parent_ref = another item from this scan
        type: 'storage', name: v.name, status: 'running',
        metrics: { disk: v.used, disk_max: v.size },    // gives the disk-space check for free
      });
    }
    return { items, summary: `${info.volumes.length} volume(s)` };
  },
};
```

Then register it in `server/collectors/index.js`:

```js
import example from './example.js';
export const COLLECTORS = { proxmox, truenas, docker, portainer, coolify, pihole, tailscale, cloudflare, example };
```

…and add `"example"` to the `kind` list in `schemas/sources.schema.json`.

## What Atlas does with the items

| You return | Atlas does |
|---|---|
| a new `ref` | adds an item as an **AI guess** (`confirmed: false`), sends one "new items" alert |
| a known `ref` | updates name, description, tags, fields, endpoints - **except fields a person locked** by editing them |
| a `ref` missing from this scan | marks the item `missing_since` (never deletes it) |
| `parent_ref` / `parent_id` | puts it inside that item |
| `tags` like `cat-media`, `public`, `vpn` | category and "who can reach it" |
| `metrics.disk` + `metrics.disk_max` | disk / pool space check |
| `checks: [...]` | shown in the item's Checks list; failing ones degrade the status dot and alert |
| `backup_covered`, `last_backup` | backup-age check |
| `enrich: { names, ips, host_port }` | if an item from **another** source matches, add these details to it instead of making a copy |
| `links: [{ from_ref, to_ref, kind }]` | draws lines (`public`, `local`, `storage`, `vpn`, `gpu`) |
| `devices: [...]` (result level) | devices for the Devices page (see `pihole.js`) |

## Test it without the real system

Add a fake API to `test/mock-more.js` (a few lines of `http.createServer`; one per API generation -
see the TrueNAS CORE 13, SCALE 23.10, 24.10 and 25.10 fakes) and a test in `test/sources.test.js`:

```js
test('Example NAS: volumes and a failing RAID check', async () => {
  await addSource({ id: 'ex', kind: 'example', name: 'NAS', url: more.example.url }, { api_key: 'KEY' });
  assert.ok(byRef('volume/vol1'));
  assert.equal(check(byRef('system').id, 'raid').ok, false);
});
```

Run `npm test`, `npm run check:privacy`, then open a pull request (sign it: `git commit -s`).
