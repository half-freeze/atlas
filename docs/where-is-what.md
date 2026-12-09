# Where is what

A map of the repository: what every folder and file is for, and which files to open for a given
change. How the parts work together (data model, merge rules, status rules) is in
[architecture.md](architecture.md); what to update when releasing is in [RELEASING.md](RELEASING.md).

There is **no build step**: edit a file, restart the server (`npm run demo`) or refresh the browser.

---

## The top level

| Path | What it is |
|---|---|
| `server/` | The Atlas server (Node.js 22, plain ES modules). Reads your systems, keeps the map, serves the web page and the API |
| `web/` | The web page / app (plain JavaScript modules, one CSS file). Sent to the browser as it is |
| `agent/` | The **atlas-agent** (bash for Linux, PowerShell for Windows) and the one-command setup scripts. Atlas serves them at `/agent/…` and `/setup/…` so machines download them from your own Atlas |
| `scripts/` | Install, update and check scripts (see below) |
| `bin/homelab-atlas.js` | The `homelab-atlas` / `npx homelab-atlas` command (npm installs) |
| `examples/demo-data/` | The made-up "Demo Lab" shown in demo mode (`npm run demo`) |
| `schemas/` | JSON Schema for every data file (`npm run validate`) |
| `test/` | Tests: `*.test.js` (`npm test`, with fake Proxmox, TrueNAS, Portainer… servers) and `e2e.mjs` (`npm run test:e2e`, a real Atlas over HTTP) |
| `docs/` | Longer docs and `screenshots/` used by the README |
| `.github/workflows/` | `ci.yml` (tests on every push), `release.yml` (publishes a release when a `v…` tag arrives) |
| `.gitea/workflows/ci.yml` | The same tests on Gitea |
| `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `.env.example` | The container image and how to run it |
| `README.md` | The user guide - install, set up, every feature. **Keep it current** ([RELEASING.md](RELEASING.md)) |
| `CHANGELOG.md` | What changed in each version, newest first. The GitHub Release text is copied from here |
| `CONTRIBUTING.md`, `SECURITY.md`, `LICENSE` | How to help, how to report a security problem, AGPL-3.0 |
| `.gitleaks.toml`, `.gitignore`, `.gitattributes` | Secret scanning rules, files git must never take, line endings |

Never in git: `data/`, `config/`, `.demo/`, `.env`, `.personal-denylist*` (your own names, domains
and IPs for the privacy check).

## Server (`server/`)

| File | What it does |
|---|---|
| `index.js` | Start-up order, timers (scans, checks, hourly jobs), clean shutdown |
| `config.js` | Environment variables and folders (`ATLAS_…`; npm installs use `~/.homelab-atlas`) |
| `http.js` | Small router, permissions, static files, Server-Sent Events, security headers |
| `api/routes.js` | **Every `/api` endpoint** - start here to see what the web page can ask for |
| `store.js` | The data files (YAML): create / update / remove, who-changed-what, optional git commit |
| `defaults.js` | Fixed lists (statuses, kinds…) and the starting content of a new install |
| `state.js` | Live status and short history for graphs (memory + `config/metrics.json`, not in git) |
| `events.js` | In-process event bus → live updates in the browser |
| `collectors/` | **One file per system Atlas reads**: `proxmox.js`, `truenas.js`, `docker.js` (Docker + Portainer), `coolify.js`, `tailscale.js`, `cloudflare.js`, `pihole.js`, `crowdsec.js`. `index.js` runs them, merges what they find, enriches instead of duplicating. How to write one: [collectors.md](collectors.md) |
| `health.js` | HTTP/TCP checks every minute, up / slow / down, "unreachable" under a down parent |
| `checks.js` | Disk, certificate, backup, agent-heartbeat checks → alerts |
| `alerts.js` | Events → rules → channels, quiet hours, no repeats |
| `reconcile.js` | Every minute: closes open alerts whose problem is gone (also ones left from before a restart) |
| `notify/index.js` | The channels: ntfy, Telegram, Discord, Slack, Gotify, Pushover, email, webhook, Apprise |
| `agent.js` | atlas-agent reports → machines, Docker containers, scheduled jobs, kernel messages, disks; agent self-update offer |
| `setup.js` | One-command setup codes (Proxmox, TrueNAS, one machine, all containers) |
| `flows.js` | Workflows: runs, history, workflows found automatically, schedule descriptions |
| `activity.js` | Steps reported by scripts → workflows learned from 3 matching runs |
| `tasks.js` | **Tasks**: order (the number is the priority), search, blocked_by, stale flag, export |
| `importer.js` | CSV import of items and tasks (preview, then apply) |
| `mcp.js` | MCP endpoint for AI agents - each tool's description is what the agent reads |
| `ai/index.js` | AI providers (Ollama, OpenAI-compatible, Anthropic, Gemini), Ask Atlas, descriptions of new items |
| `policy.js` | AI guesses: reminders and confirm-after-14-days |
| `devices.js` | Devices on the network (from Pi-hole), new-device alerts |
| `security.js` | What CrowdSec blocks, daily summary |
| `known-apps.js` | Well-known apps → which group they go in |
| `widgets.js` | Weather, prayer times, app tiles, custom API tile (server side, so keys stay private) |
| `auth.js` | Users, sessions, roles, API and kiosk tokens |
| `secrets.js` | The encrypted key store (`config/secrets.enc`) - **the only place keys may go** |
| `log.js`, `audit.js` | System Log (plain-language hints, secrets hidden) and Changes |
| `git.js`, `backup.js` | Optional git history of the data folder; backup / restore, Markdown and CSV export |
| `updates.js` | "Is there a newer Atlas?", how this Atlas was installed, the **Update now** request |
| `http-client.js` | Outgoing requests: timeouts, certificates, network errors in plain words |
| `truenas-rpc.js` | TrueNAS's new API (JSON-RPC over WebSocket) for TrueNAS 25.04 and newer |
| `demo.js` | Moving numbers in demo mode |
| `util.js` | Small shared helpers |

## Web page (`web/`)

| File | What it does |
|---|---|
| `index.html`, `manifest.webmanifest`, `icons/` | The page shell and the "install as an app" details |
| `sw.js` | Service worker: lets the installed app open offline. **Every new `web/js` file goes in its `SHELL` list** |
| `css/app.css` | All styles and the four themes. Colours follow 60/30/10: background and cards / text, borders and headers / accent for buttons, links and highlights only |
| `js/app.js` | Login and first-time setup, the menu, the page router (`#/map`, `#/tasks`…), live updates |
| `js/state.js` | The page's copy of the map, permissions (`can(…)`), counts for the menu badges |
| `js/api.js` | Talking to the server |
| `js/ui.js` | Helpers: dialogs, toasts, forms, dates ("3 h ago"), names of who changed something |
| `js/icons.js` | Every icon (small SVG paths) |
| `js/guide.js` | The **setup guide** for a fresh install (steps, what counts as done, the ring and the card) |
| `js/cities.js` | City list for weather and prayer times |
| `js/views/map.js` | Map: Groups and Topology |
| `js/views/dashboard.js` | Dashboards, widgets, kiosk mode |
| `js/views/items.js` | One item's panel; add / edit items, links, categories |
| `js/views/flows.js` | Workflows page and the step-by-step player |
| `js/views/jobs.js` | Scheduled Jobs page |
| `js/views/tasks.js` | Tasks page, task editor, export and CSV import dialogs |
| `js/views/pages.js` | Alerts, Changes, AI Guesses, Devices, Network & Security, the phone "More" page |
| `js/views/settings.js` | **All of Settings** - one function per section (`general`, `sources`, `agents`, `ai`, `system`…) |
| `js/views/ask.js` | The Ask Atlas chat |
| `js/views/help.js` | **Help** - the `TOPICS` list: `[subject, title, search words, answer, picture, caption]` |
| `img/help/` | Pictures shown in Help (JPG, about 1000 px wide, taken in demo mode) |

## Scripts (`scripts/`)

| Script | Run it with | What it does |
|---|---|---|
| `proxmox-lxc.sh` | `bash scripts/proxmox-lxc.sh` on the Proxmox host | Makes a container and installs Atlas in it (install A) |
| `install.sh` | `bash scripts/install.sh` | Installs or updates Atlas as a service on Debian / Ubuntu (B, D); also `atlas-update` and `atlas-reset-password` |
| `update.sh` | `atlas-update` | Downloads a version from the locked source and installs it (used by **Update now**) |
| `reset-password.mjs` | `atlas-reset-password <name>` | New password for a user |
| `check-personal-data.mjs` | `npm run check:privacy` | No real names, domains, IPs or keys in the code (or its git history with `--history`) |
| `check-package.mjs` | `npm run check:package` | Only the app goes into the npm package |
| `check-release.mjs` | `npm run check:release` | Version, badge, CHANGELOG, Roadmap, offline files, pictures, wording |
| `validate-data.mjs` | `npm run validate` | Data files match `schemas/` |
| `make-demo-data.mjs` | `node scripts/make-demo-data.mjs` | Builds `examples/demo-data/` again |

## "I want to…" - which files to open

| I want to… | Open |
|---|---|
| read a new system (a new source) | `server/collectors/<name>.js` + add it to `COLLECTORS` in `server/collectors/index.js`; fake server in `test/mock-more.js`; key steps in README → Connect your systems; [collectors.md](collectors.md) |
| add a check (something that can be "not OK") | `server/checks.js` (or return `checks` from a collector) |
| add a notification app | `server/notify/index.js` and the channel list in `web/js/views/settings.js` → `notifications` |
| add a page | `web/js/views/<page>.js`, the route and menu entry in `web/js/app.js`, `web/sw.js` `SHELL`, a Help topic |
| change a Settings section | `web/js/views/settings.js` (the section's function) + its endpoint in `server/api/routes.js` |
| add a field to tasks or items | `server/tasks.js` / `server/store.js`, `schemas/*.schema.json`, the form in `web/js/views/tasks.js` / `items.js`, MCP in `server/mcp.js` |
| add an MCP tool | `server/mcp.js` (`TOOLS`) + README → Connect an AI agent |
| change what Ask Atlas knows | `server/ai/index.js` |
| change the setup guide | `web/js/guide.js` (`STEPS`) |
| add or change a Help answer | `web/js/views/help.js` (`TOPICS`) + picture in `web/img/help/` |
| change the agent | `agent/atlas-agent.sh` (bump `AGENT_VERSION=`), `server/agent.js` for what Atlas does with the report |
| change install or update | `scripts/proxmox-lxc.sh`, `scripts/install.sh`, `scripts/update.sh`, `Dockerfile`, README → Installation / Update Atlas |
| change colours or spacing | `web/css/app.css` |
| change the demo | `examples/demo-data/*.yaml` (or `scripts/make-demo-data.mjs`), moving numbers in `server/demo.js` |
| write a test | `test/v<version>.test.js` next to the others; fake servers in `test/mock-servers.js`, `test/mock-more.js` |
| release a version | [RELEASING.md](RELEASING.md) |
