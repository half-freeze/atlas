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
6. **No build step.** Node.js ES modules on the server; native ES modules in the browser.

## Layout

What every folder and file is for, and which files to open for a given change:
**[where-is-what.md](where-is-what.md)**.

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
- **tasks** - the to-do list: `title`, `status` (todo / doing / blocked / done), `group`, `owner`,
  `due`, `node_ids`, `notes`, `source`, `blocked_by` (task IDs, never a loop), `checked_at`, `pos`
  (order; the shown number is the position in the sorted list and is the only priority). The list
  also works out `waiting_for`, `ready` and `stale` (an item it is about changed after the task was
  last touched) - these are not stored.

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

Atlas is deliberately small so anyone can read it in an afternoon and run it with only Node.js.
If the web app grows, moving the views to a component framework with a build step is on the table.
