# How Homelab Atlas is built

A short tour for contributors.

## Principles

1. **Read-only toward the homelab.** Atlas reads APIs and probes ports. It never acts on guests.
2. **The user stays in charge.** Automatic findings are guesses until confirmed. Hand edits lock
   those fields against later scans.
3. **Plain files.** The map is YAML on disk - readable, diffable, versionable with git. No database
   server.
4. **Secrets live in one place** - `config/secrets.enc`, encrypted - and nowhere else.
5. **Everything is configurable from the web page**, and every failure explains itself in the
   System log.
6. **No build step** (v0.1). Node.js ES modules on the server; native ES modules in the browser.

## Layout

```
server/
  index.js          start-up order, schedulers, graceful shutdown
  config.js         environment variables
  http.js           tiny router, permissions, static files, SSE helper, security headers
  api/routes.js     every /api endpoint
  store.js          YAML collections: create / update / remove, audit, git commit, live events
  state.js          live status and uptime history (kept in memory, saved to config/metrics.json)
  collectors/       proxmox.js, truenas.js, docker.js (Docker + Portainer), coolify.js, tailscale.js,
                    cloudflare.js (tunnels + DNS), pihole.js, crowdsec.js, index.js (scheduling, merging, enriching, links)
  health.js         HTTP/TCP probes, status rules, parent → child "unreachable"
  checks.js         disk / certificate / backup checks + checks reported by collectors → alerts
  devices.js        devices seen on the network (Pi-hole), new-device alerts
  flows.js          workflow runs (reported steps, history, failure alerts) and workflow discovery
  mcp.js            MCP endpoint (JSON-RPC over HTTP POST) for AI agents
  agent.js          atlas-agent reports → item, live facts, checks, new-port alerts
  tasks.js          numbered to-do list (pos-based ordering, insert/move)
  importer.js       CSV import of items and tasks (preview / apply)
schemas/            JSON Schema for every data file (npm run validate)
agent/              atlas-agent.sh + install.sh (Linux), atlas-agent.ps1 + install.ps1 (Windows),
                    served by Atlas at /agent/… so machines download them from your own server
  alerts.js         events → rules → channels, quiet hours, repeat limits
  notify/           ntfy, Telegram, Discord, Slack, Gotify, Pushover, email, webhook, Apprise
  ai/               providers (Ollama, OpenAI-compatible, Anthropic, Gemini), Ask Atlas, describe queue
  policy.js         AI-guess reminders and auto-confirm
  auth.js           users, sessions, roles, API and kiosk tokens
  secrets.js        AES-256-GCM secret store, passphrase export/import
  log.js            System log with plain-language hints and secret redaction
  audit.js          Changes (who changed what), paged
  git.js            optional commit + push of the data folder
  widgets.js        weather, prayer times, custom API tile (server-side, so keys stay private)
  backup.js         backup / restore, Markdown and CSV export
  demo.js           moving numbers for demo mode
  agent.js          atlas-agent reports → machines, checks, Docker containers and scheduled jobs, old-key
                    detection, self-update offer (version + SHA-256 of the served script)
  activity.js       job steps from scripts (POST /api/activity) → runs → workflows learned from 3 matching runs
  security.js       what CrowdSec blocks (in memory) + one daily summary event
  setup.js          one-command setup codes (Proxmox, TrueNAS, one machine, all containers on a host)
  tasks.js          numbered task list with groups; importer.js reads CSV for items and tasks
  checks.js         disk, certificate, backup and agent-heartbeat checks
  flows.js          workflow runs and workflows found automatically (backup jobs, timers/cron, app chains)
  known-apps.js     well-known self-hosted apps → default category
  mcp.js            MCP endpoint for AI agents
  updates.js        "is there a newer Atlas?" (GitHub / Gitea releases)
  devices.js        devices on the network (from Pi-hole)
web/
  index.html, sw.js, manifest.webmanifest
  css/app.css       themes (fog, cream, lavender, dark) and components
  js/app.js         login/setup, frame, hash router, live updates
  js/views/         map, dashboard (+ kiosk), flows, pages, settings, ask, items, tasks, help
agent/              atlas-agent (bash + PowerShell), install scripts, setup-proxmox / setup-truenas / setup-agent / setup-lxcs
examples/demo-data/ the made-up "Demo Lab" (made by scripts/make-demo-data.mjs)
test/               node:test suite with fake Proxmox, Portainer, TrueNAS, Tailscale, Cloudflare, Coolify,
                    Pi-hole, CrowdSec and app servers; e2e.mjs drives a real Atlas over HTTP (npm run test:e2e)
```

## Data model

Every record has `id`, `created_at`, `created_by`, `updated_at`, `updated_by`.
Actors are strings:

| Actor | Example |
|---|---|
| a person | `user:alex` |
| a scan | `system:collector:proxmox` |
| Atlas itself | `system:policy`, `system:health` |
| an AI | `ai:ollama:llama3.1` |
| an API token | `token:backup-script` |

Main collections (all in `data/`):

- **nodes** - anything on the map. `type_id`, `category_id`, `parent_id` (what it runs inside),
  `access` (`public` / `vpn` / `lan` / `off`), `endpoints` (host, port, url, probe on/off),
  `expected_state`, `source_id` + `source_ref` (where it was found), `confirmed`, `locked_fields`,
  `missing_since`.
- **links** - lines between nodes: `kind` = `public` / `local` / `storage` / `vpn` / `gpu`.
- **categories**, **types** (with `where`: outside / network / host / guest / child / hardware),
  **sites**.
- **flows** - workflows: ordered steps (node + caption), trigger text.
- **dashboards** - widgets with size `s` / `m` / `l` / `xl`, rotation, night mode.
- **sources**, **notify-channels**, **notify-rules**, **ai-providers** - settings only; their keys
  are referenced as `source:<id>:<key>` etc. in the secret store.
- **ignored** - rejected findings.
- **tasks** - the to-do list: `title`, `status` (todo / doing / blocked / done), `owner`, `due`,
  `node_ids`, `notes`, `pos` (order; the shown number is the position in the sorted list).

## Merge rules for scans

1. A collector returns items with a stable `ref` (e.g. `qemu/101`, `env/2/jellyfin`).
2. Unknown ref → new node, `confirmed: false`, alert `new_item`, queued for an AI description.
3. Known ref → update fields **except** those in `locked_fields` (anything edited by hand).
4. Ref in `ignored` → skipped.
5. Known node missing from the scan → `missing_since` set, alert `item_missing`.
6. An item marked `enrich` (a Tailscale device, a Cloudflare hostname, a Coolify server) is first
   matched against nodes from other sources - by IP and port, then IP, then name. If it matches,
   its endpoints and fields are added to that node (never replacing locked fields) instead of
   creating a copy.
7. Collectors may return `links` (e.g. tunnel → app, kind `public`), `checks` (pool health, job
   results…) and, for Pi-hole, `devices`.

## Checks

Every node has a list of checks: `{ id, label, ok, severity, detail }`. `checks.js` adds disk /
pool space, certificate days left and backup age to whatever the collectors reported. The first
failing check (critical first) becomes the "degraded" reason; each failing check is an alert with
the key `check:<id>:<node>:<severity>`, cleared quietly when the check passes again.

## Status rules

`up`, `degraded` (slow or unhealthy), `down` (failed N checks in a row), `unreachable`
(its parent is down), `stopped` (off on purpose), `missing`, `unknown`. Expected-downtime windows
silence alerts. Uptime is kept per minute for 24 h and per hour for 30 days.

## API and live updates

- JSON under `/api`, cookie session or `Authorization: Bearer atl_…`.
- Permissions: `read`, `propose`, `write`, `settings` (owner only); kiosk tokens may only read state, events and
  widgets.
- Server-Sent Events: `/api/events` (live status, alerts, workflow steps), `/api/logs/stream`.
- `GET /healthz` for container health checks.

## Ask Atlas

The model gets a compact text version of the map and must answer with text plus optional JSON
actions (`add_node`, `update_node`, `add_link`, `add_category`, `add_flow`, `confirm_node`).
Actions are shown as previews; only **Apply** writes them, with `created_by` = the AI and
`confirmed_by` = the person who clicked. **Local only** blocks providers outside the private
network.

## MCP

`POST /api/mcp` takes JSON-RPC 2.0 (single or batch) and answers with JSON (the "Streamable HTTP"
transport without server-sent events). It supports `initialize`, `ping`, `tools/list` and
`tools/call`. Tools are listed according to the token's permissions; tool errors come back as
`isError: true` results so agents can read them.

## Why no framework (yet)

v0.1 is deliberately small so anyone can read it in an afternoon and run it with only Node.js.
If the web app grows, moving the views to a component framework with a build step is on the table.
