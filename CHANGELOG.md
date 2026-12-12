# Changelog

## 0.9.4 - up-to-date alerts, tidy workflows, shares on the map

- **An open alert keeps its words current.** "Last backup: 2 days ago" now becomes "5 days ago" as
  the days pass, without sending anything.
- **Slow problems are sent once a week at most.** An old backup, a failed service, an item no longer
  found, a disk almost full or a certificate expiring is sent once. If it closes and opens again
  (a service that fails every night), it is not sent again that week. If it is still open and not
  marked Seen, a reminder every week: "Still open after 7 days: …". Click Seen to stop the reminders.
  Atlas remembers what it sent across restarts and updates.
- **Old "no longer found" alerts close** when the item was removed - also the ones saved by older
  versions without the item's id.
- **Workflows found by Atlas follow their source, also after they were confirmed.** A backup job
  that now leaves a guest out (moved to its own Sunday job) drops it from the workflow; a new
  schedule or name is taken over too. A workflow you edited keeps your version and shows "The source
  changed" with a **Use the new version** button. A workflow whose job is gone is removed if nobody
  kept it, or marked "No longer in its source" if you did. Backup jobs for "all guests" now honour
  the excluded guests.
- **Tidy workflows for big homelabs.** The Map has one **Watch a workflow** button with its own search
  and groups (Made by you, Backups, Scheduled jobs, Everyday paths, Deploys, Container updates,
  Learned) instead of a wall of buttons. The Workflows page uses the same groups; groups with more
  than 8 start folded. Standard system jobs (wtmpdb, logrotate, apt-daily, sysstat…) are no longer
  workflows unless their command reaches another item; cron lines made of quotes or variables get a
  readable name instead of `"`.
- **Map search finds workflows** by name or step: their items stay lit and the matches are offered
  under the search box, one click to play.
- **Network shares are connected on the map - from any NAS or file server**, not only TrueNAS:
  Synology, QNAP, Unraid, OpenMediaVault, a Windows share, a Linux NFS server, Proxmox Backup
  Server… A Proxmox storage (NFS, SMB, GlusterFS, CephFS, iSCSI, PBS) is linked to the share or
  machine it comes from; a CT that bind-mounts it (`/mnt/pve/immich_folder,mp=…`) is linked to the
  storage - before, only disks were; and a Docker app inside the CT or VM is linked to the share
  whose folder it uses. Shares a machine mounts by itself are found too: NFS, SMB, sshfs, GlusterFS,
  Ceph, WebDAV and smbnetfs. A file server that is not on the map yet is added as an AI guess
  ("File server 192.0.2.60") so the line has somewhere to go - rename or confirm it. **atlas-agent
  1.6.0** reports the folders each container uses and the shares mounted on the machine.
- **Scheduled Jobs on / off and the system's descriptions now arrive.** Atlas 0.9.3 dropped those two
  fields from the agent's report, so every job showed without them.
- **"Down" on a wildcard name closes.** Atlas no longer checks names like `*.example.com`, so an old
  "is down" alert about one is closed and its old result forgotten.

## 0.9.3 - alerts that close themselves

- **Every open alert is checked again every minute** and closed when its problem is gone: a source
  that can be read again, something that is up again, an item found again, or anything about an
  item, source or workflow that was removed. Before, an alert was only closed at the moment Atlas
  *saw* the problem end - after a restart or an update it no longer knew, so alerts like
  *"Cannot read TrueNAS"* stayed although TrueNAS was read fine.
- A source read without errors and something answering again also close their alert at once,
  even if the alert was raised before a restart.
- The System Log says which alert was closed and why.
- **System Log: the error number counts only errors that are still a problem.** An error stops
  counting once the same part works again (a source read fine, a notification sent), and its line
  says *"working again 5 min ago"*. The number next to **Settings** also updates live.
- **Notifications come grouped:** alerts are collected and go out as **one message** per channel
  once the burst is over (no new alert for a minute), at the latest after 3 minutes - *"Homelab: 2 down, 1 back, 1 other"* with a DOWN / BACK / ALSO list inside - instead of
  20 separate pushes. A single alert still goes out on its own. Something that goes down and comes back
  meanwhile is one line ("was down for a moment"). The longest wait is a setting (Settings →
  Notifications → Collect alerts into one message for up to …; 0 = send each at once).
- **A stopped container is one alert, not one per app inside it.** The alert says what is wrong,
  where it runs and what is inside it (*"Stopped - Proxmox says it is not running · Inside it: sonarr,
  radarr, bazarr…"*). When an app inside stops answering, Atlas asks Proxmox at once whether the
  container itself stopped. The apps inside no longer send their own "is down", nor a misleading
  "is back - dockerArrstack is down" afterwards.
- "Agent: no report" no longer alerts on its own when the machine is stopped or its host is down
  (the down alert already says so; the check still shows on the item).
- Down reasons in plain words: *"The machine cannot be reached (port 9200) - it is off, or the
  network to it is down"* instead of `EHOSTUNREACH on port 9200`; *"Cloudflare could not reach your
  server - usually the tunnel or the machine behind it is down (HTTP 530)"*; *"Stopped - Proxmox says
  it is not running"* instead of *"Stopped (reported by its source)"*.
- **Workflows: search and filters.** A search box (names, triggers, steps and the items in them -
  every word must match) and **All / Last run failed / Found by Atlas / Made by you**, in one toolbar
  where every control is the same height. The search keeps its words while live updates come in.
  On each card the buttons are the same size and line up across a row: **Play on the map** on top,
  then **Runs**, **Edit** and **Remove** (now with its name, not only a bin icon).
- **Scheduled Jobs: what each job does, and whether it is on.**
  - A description under every job: the system's own (a systemd service's Description, or the
    comment line just above a cron line), otherwise Atlas's plain-words guess from the command
    ("Updates the Pi-hole block lists", "Makes a backup (script …)"). **Describe** lets you write
    your own words, which always win. The text says where it came from.
  - **on / off:** a timer that is not active, or a cron line switched off with `#`, shows as **off**
    (faded, with an **Off** filter). Switched-off jobs do not become workflows.
  - Names skip what only sets a job up (`PATH="…"`, `cd … &&`), so the Pi-hole job is no longer
    called `"`.
  - Needs **atlas-agent 1.5.0** for descriptions and on/off from the machine (agents with self-update
    on get it by themselves; Atlas's guess and your own words work with older agents too).
- The ntfy error hint no longer talks about Proxmox, and the general "not allowed" hint is worded
  for any system.

## 0.9.2 - TrueNAS on every version, ntfy with a login, Alerts you can trust

**TrueNAS**

- **TrueNAS is read through its new API** (JSON-RPC over WebSocket, `wss://…/api/current`) on
  TrueNAS 25.04 and newer. Their old REST API answered **HTTP 403** to the read-only key that the
  one-command setup makes, and it is removed in TrueNAS 26. Older TrueNAS keeps using REST.
- Atlas never sends a TrueNAS key over plain `http://` to another machine: TrueNAS 25.04+ would
  revoke it. The error says to use `https://` (and how to reset a key that was revoked).
- **TrueNAS: every version read the right way.** Atlas reads the version first and asks only what
  that version has: CORE 12-13 (jails and plugins, VMs), SCALE 22.12-24.04 (Kubernetes apps),
  24.10 (Docker apps), 25.04+ (new API, plus VMs and containers). The TrueNAS item shows the edition,
  version and which API was used; a version Atlas has not been tested with gets a note, not an error.
  A warning if 25.04+ had to fall back to REST (a proxy blocking WebSockets) - REST is gone in TrueNAS 26.
  Tested against fake CORE 13.0, SCALE 23.10, 24.10 and 25.10.
- For contributors: `docs/collectors.md` rule 5 - every source reads the version first and keeps
  a versions table and a test per API generation.
- Clearer hints in the System Log for TrueNAS 403s, revoked keys and DNS hiccups (the 403 hint used
  to mention a Proxmox role for every system).

**ntfy**

- **ntfy: Username and Password** for your own ntfy server with logins (an Access token still works
  too). Before, only a token could be given, so a server that needs a login answered HTTP 403.
- ntfy errors in plain words: *"this server needs a login"*, *"the server refused the login - check
  the username and password"*, or *"user X may not send to the topic Y - give it write access"*.
  The hint under a failed channel no longer talks about Proxmox roles.
- ntfy messages are sent as JSON, so titles and messages in any language arrive unchanged.
- The ntfy set-up box reminds you to check that the phone app subscribed on the **same server**
  (a phone set to your own server does not see a topic on ntfy.sh).

**Alerts**

- **The number next to Alerts counts only alerts not seen yet.** Clicking **Seen** (or **Mark all as
  seen**) lowers it at once; it turns red while a critical one is unseen. It used to count every open
  alert, so it never went down until the problem itself was fixed.
- The menu numbers follow the Alerts page and catch up when you come back to a tab that was in the
  background, so they no longer stay one behind until the page is reloaded.
- A wildcard DNS record from Cloudflare (`*.example.com`) is shown, but no longer checked as a web
  address - it was reported as "down" with *"does not exist in DNS"*.

## 0.9.1 - install commands that work as written

- README: the install commands now have the real address (`https://github.com/half-freeze/atlas.git`)
  instead of a placeholder in angle brackets, which bash read as a file and failed on.
- Proxmox LXC script: sets where updates come from by itself (the address it was cloned from, or the
  public GitHub repository), so **Update now** works straight after installing. No extra command.
- Atlas shows that address in **Settings → System** on its own, and the setup guide's update step counts it.
- `npm run check:package` works on Windows.
- README brought up to date throughout (version badge, Contents, What it does, Update Atlas,
  Configuration reference, API, Roadmap, Troubleshooting).
- Scheduled Jobs: every line of one crontab is linked to its own workflow (they all share the name
  "crontab of root", so each one used to point at the first one's workflow).
- The Scheduled Jobs page now opens in the installed app when offline (it was missing from the
  offline file list).
- For contributors: **docs/where-is-what.md** (what every file is for, and which to open for a
  change), **docs/RELEASING.md** (what to update for every version) and `npm run check:release`
  (version, badge, CHANGELOG, Roadmap, offline files and pictures must match - the release stops if not).

## 0.9.0 - a setup guide, Tasks that remember why, and ready-made packages

- **Setup guide for a fresh install.** After the owner account is made, a small guide opens the
  right page, puts an orange ring around the button to click, says what to type or where to paste
  (with a picture of where Proxmox's **>_ Shell** is) and moves on **by itself** when it sees the step
  is done: name and city → connect Proxmox → agents → check the AI guesses → alerts on the phone →
  updates → done. Each step can be skipped (*I don't use Proxmox*); the **minimize** button keeps your place behind a
  *Continue setup* button; **Help → Setup guide** starts it again. Works on a phone.
- **Tasks:**
  - **Search** over title, notes, source, group and who (every word must match); MCP `list_tasks`
    has a `query` too, so an agent can look before it adds a duplicate.
  - **Notes shown in full** (long ones fold after 6 lines with *Show all*); MCP gives them in full.
  - **Must be done first** (`blocked_by`): a task lists the tasks it waits for. The row says
    *Waiting for #12*; when they are done it says **Ready** (and offers *Move to To do*). Loops are
    refused. Links follow the tasks when numbers change.
  - **Check this task:** when an item a task is about changes or vanishes after the task was last
    touched, the task is flagged with what changed. **Still right** clears it. Done tasks are never flagged.
  - **Source** field for a doc path, issue or PR link, kept apart from the notes.
  - **Export** to Markdown (to read anywhere) and CSV (goes back in with Import CSV, links included).
  - **Order both ways:** ↑ / ↓ now move exactly one row (↓ used to jump two), drag the ⠿ handle onto
    another row, or *Move to number*. The number stays the only priority.
  - MCP: new `move_task` and `export_tasks`; `add_task` / `update_task` take `source`, `blocked_by`
    and `checked`.
- **Ready-made packages:** `npx homelab-atlas` (npm; data kept in `~/.homelab-atlas`) and the
  container image `ghcr.io/half-freeze/atlas` for amd64 and arm64. `docker-compose.yml` now uses the
  image. Every version tag publishes both and the GitHub Release by itself (`.github/workflows/release.yml`);
  `npm run check:package` makes sure only the app goes into the npm package.
- **Ask Atlas can be minimized** while it thinks: the button says *Thinking…*, then *Answer ready*
  with a red dot.
- **AI Guess Policy moved into AI Providers & Models** as the *AI Guesses* section (old links still work).
- **Network errors in plain words:** e.g. *"DNS lookup failed: this machine could not look up
  api.cloudflare.com just now…"* instead of `fetch failed (EAI_AGAIN)`.
- Dashboard edit toolbar: all buttons the same size.

## 0.8.2 - why it broke, and Scheduled Jobs

- **Why a VM is down:** Atlas reads Proxmox's real VM state (`qmpstatus`). A VM that QEMU paused
  (`io-error`: a disk it writes to stopped answering; `paused`, `prelaunch`, `guest-panicked`…) still
  looks "running" in Proxmox's status - it is now **down**, and the alert says so:
  *"TrueNAS (VM 100) - paused (io-error)"*.
- **Evidence from the host** (atlas-agent **1.4.0**): kernel messages about disks, USB, file systems
  and memory from the last 24 h, and when each disk was last connected (`/dev/disk/by-id`). A disk
  whose entry was made again while the machine kept running **dropped and came back** (new alert;
  a disk that is gone is a critical alert). Down alerts of things on that machine get this evidence
  added (also when it arrives a minute later), the machine's panel shows it, and Ask Atlas gets it.
- **Scheduled Jobs page** (left menu): every cron job, timer and Windows task - what it runs, when
  (in plain words, also for systemd calendars), where, what it reaches, next and last run; failed
  jobs first, tabs, machine filter, search.
- **Update now:** the Proxmox command uses the full path (`pct exec <CT> -- /usr/local/bin/atlas-update`;
  the short name is not found through `pct exec`); a **container number** box fills the command when
  Atlas cannot find its own number.
- **Forgotten password:** `atlas-reset-password <name>` in the Atlas machine sets a new password for
  one account (asked twice) and restarts Atlas; other accounts stay.
- **Change password** asks twice, can show what you typed, and says it is the Atlas web login.
- **Dashboards:** widget changes show at once (no reload); a new, renamed or deleted dashboard shows in
  the left menu at once; **Delete dashboard** button while editing.
- "Changed … by" shows plain names (*Atlas (found it)*, *atlas_admin*) on one aligned line.
- **Privacy check:** fails if any `.personal-denylist*` file is tracked, staged or anywhere in git
  history, or not git-ignored; `.gitignore` covers `.personal-denylist*`.

## 0.8.1 - fixes from real use, and Update now

- **Update now** (Settings → System): installs the newest version from your repository with one
  click and reloads the page. The first time, one command (shown with a copy button, already filled
  in for your repository and, when Atlas finds itself in Proxmox, your container number) sets it up
  and installs `atlas-update`. Atlas only asks for a version; a root service downloads it from the
  repository root chose (`/etc/atlas/update-source`). New `scripts/update.sh`. The old zip/unzip
  instructions are gone.
- **Tasks:** the tabs count every status (Doing, Blocked, Done); tabs, the group drop-down and the
  buttons are the same height.
- **Help** has pictures of the screens it talks about, a topic for adding widgets, and the update
  steps; it no longer jumps back while you read. Settings → System no longer redraws during an update.
- **Names in title case:** Network & Security, Data & Git, Users & Access, Backup & Restore,
  Categories & Types, Dashboards & Widgets, AI Providers & Models, AI Guesses, Health Checks, System
  Log… The built-in category names too (an existing "Edge & network" is renamed; your own names stay).

- **Alerts clear themselves when the problem is gone:** an item found again closes its
  "no longer found" alert, and a failing check that a source stops reporting closes its alert.
- **A Proxmox storage that goes offline** (e.g. NFS/SMB shares while the NAS is down) now shows as
  *down* and then *is back* - it is no longer marked "no longer found".
- **Update check** looks at both the newest release and the newest version tag, so a new tag
  without a release page is still found.
- **Add a widget:** widgets that only make sense once (app tiles, clock, storage…) show *Added* and
  cannot be added twice to the same dashboard; notes, links, workflows, category lists, server load
  and custom tiles can still be added more than once. The window's scroll bar stays clear of its
  rounded corners.
- Network & security: the "Reachable from the internet" card links to Sources and Help, and Help
  explains click by click how to add Cloudflare or mark an item Public.

## 0.8.0 - learns by itself

- **TrueNAS with one command** (SCALE 24.10+): Settings → Sources → *Connect TrueNAS with one
  command*. Paste it in System → Shell; it makes a user `atlas` that cannot log in, gives it the
  built-in READONLY_ADMIN role, makes its API key and sends it back with a one-time code.
- **Scheduled jobs** (atlas-agent 1.3.0): systemd timers and cron jobs on Linux, Task Scheduler on
  Windows. The ones every system brings (apt-daily, logrotate…) are left out. A job whose last run
  failed is a warning on the machine, and every job is suggested as a **workflow** - with the items
  its command talks to (by address or name), its next run and its last result.
- **Workflows learned from your scripts:** `atlas-agent event "Job" "What happened" [done|failed] [item]`
  or `POST /api/activity`. Steps are grouped into runs; after 3 runs with the same steps the
  workflow is suggested, already filled in. Workflows → *Learning from your scripts* shows progress.
  Agent and write tokens may report steps (new permission `activity`).
- **Agents update themselves** (opt-in, Settings → Agents): Atlas announces the version and SHA-256
  of the script it serves; the agent downloads it, checks the checksum and that it is valid bash,
  replaces itself and restarts. `ATLAS_AUTO_UPDATE=0` on a machine keeps it as it is.
- **CrowdSec source** (bouncer key, read-only): addresses blocked right now and why, on Network &
  security; the community blocklist is only counted; one summary message a day.
- **Cloudflare DNS:** A / AAAA records pointing at your home (no tunnel) become public items, with a
  check when the record is not proxied. Optional *home public IP* to list only those. The source
  is now called *Cloudflare*.
- Agent: `ATLAS_STATE_DIR` is honoured everywhere (the status file ignored it).

## 0.7.0 - agents grown up

- **Topology lines from Proxmox:** each VM/LXC is joined to the storage its disks and mount points
  live on, and GPU passthrough is drawn too.
- **Agents:**
  - *All containers on a Proxmox host*: one command in the Proxmox Shell puts the agent in every
    running LXC (skips the ones without systemd/curl and lists them).
  - Installing over an existing agent removes the old one first; `install.sh update` updates the
    agent and keeps its key; Atlas shows when a newer agent (1.2.0) is available.
  - Machines that report with a key Atlas no longer knows (after a reinstall) are listed on the
    Agents page with the fix; the agent itself says so and waits 10 minutes between tries.
- **Network & security:** ports that sources report (TrueNAS apps, Docker/Portainer, Coolify) are
  listed too, with a "Seen by" column.
- **Tasks:** "Groups & people" to rename or remove a group or a person on every task; a pick list
  for Who; long titles and notes wrap and are shortened; columns line up.
- **Pi-hole:** the admin page address (…/admin) works; better detection and clear errors (empty
  password, Pi-hole 5).
- **AI:** big local models get up to 4 minutes to answer (the 20-second limit cut them off) and the
  preflight says when a model is just slow.
- **Scan now** right after adding a source waits for that first scan and shows its result.
- App tiles without a key first try the app, so a wrong address says "Nothing answers" and a missing
  key says so.
- Demo mode: Ask Atlas gives made-up answers (with Apply) so you can see how it works.
- `npm run test:e2e`: starts Atlas for real next to fake Proxmox, TrueNAS, Pi-hole, Coolify,
  notification and app servers and checks setup, sources, one-command setup, agents, notifications,
  app tiles, kiosk, tasks, MCP, exports, backup/restore and the update check (76 checks).
- README brought up to date; all screenshots retaken (plus Help, System and phone Tasks).
- Settings: Audit log menu removed (it is the Changes page); same-size buttons with words in tables
  and section headers; the source card's remove button sits in its header; space above the log
  settings.

## 0.6.9

- **Changes** and **Alerts** are shown in pages (25 per page; 10 open alerts per page), with
  "Mark all as seen".
- **Jellyfin tile:** uses the Authorization header (Jellyfin 10.11 no longer accepts the old
  X-Emby-Token header by default, which gave 401 even with a right key).
- App tiles say in plain words when nothing answers (e.g. the port is missing from the address).
- Notifications: Channels, What goes where and Quiet hours are separate sections.

## 0.6.8

- **Version** under the name in the sidebar; **Settings → System** shows the newest version from
  your GitHub/Gitea repository (Check now), and how to update.
- **Tasks:** groups (pick or type; filter by group; imported from a Group/Section column; MCP).
- **Prayer times:** pick the city from a searchable list - country and calculation method fill in.
  Fixed the "HTTP 302" error from the prayer-times service.
- App tiles that need a key show an **Add the key** button that opens the tile's settings; a new
  key is used at once.
- **AI providers:** an address without http:// works; **List models** works before saving.
- **Network & security:** each number says where it comes from; the same port on IPv4 and IPv6
  is one row.
- Settings: one look for cards, forms and buttons (fields line up, file picker matches buttons,
  no stray lines under tables); the Dashboards & widgets form rebuilt.
- Help: Tasks, Network & security, MCP / local AI, Ask Atlas chat, version and prayer times.
- Ask Atlas says the chat lives only in the open tab.

## 0.6.7

- The map redraws as soon as an item changes (for example a new category), without leaving the page.
- **Help** rewritten: short answers grouped by subject, with a search box ("widget key", "backup
  alert", "old version"…).
- App tiles say clearly when the app wants a key (and where to get it) instead of "not reachable";
  Jellyfin without a key no longer shows a code error.
- The sidebar no longer has a second "Sources" entry; it lives in Settings.

## 0.6.6

- **Last backup with a read-only key:** Proxmox only lists backup files to users allowed to make
  backups, so with PVEAuditor every guest said "No backup found yet". Atlas now also reads the
  backup task logs ("Finished Backup of VM 102"), which a read-only user may see.
- **More workflows found by themselves:** "Request a movie" and "Request a TV show" (Seerr →
  Radarr/Sonarr → Prowlarr → qBittorrent → Jellyfin, with Bazarr if present) and "Ask the local AI"
  (Open WebUI → Ollama), when those apps are on the map.
- Settings home: every tile has the same shape and height.

## 0.6.5 - a tidier map

- **Well-known apps sort themselves:** new items that would land in "New / unsorted" go to the
  default category for a known app (Jellyfin, the *arr apps, Pi-hole, Immich, Ollama, Coolify,
  …), by name, Docker image or the title in the Proxmox Notes. A Proxmox tag still wins; items a
  person sorted or kept are never moved.
- **Long container lists fold away** on the map: a guest with more than 4 containers shows
  "N more inside …" (containers with a problem stay visible). Click to open; Atlas remembers.
- AI-guess cards show at most three lines of description.

## 0.6.4

- Proxmox Notes written in HTML (like the Proxmox VE Helper-Scripts banner) become readable text
  instead of raw HTML.
- Backup jobs get readable names ("Backup at 03:00 to backup-store"), and each backup workflow
  guess now lists only the guests that job saves. Guesses nobody kept yet follow these changes.
- If Atlas cannot list a backup storage, the item says so (and the system log says why) instead of
  alerting "No backup found yet".

## 0.6.3

- One-command setup refuses a Proxmox address (port 8006) as the Atlas address, and warns when
  the address is not the one Atlas is open on.

## 0.6.2

- Fix: the copy buttons said "Copy is not allowed here" when Atlas is opened on a plain
  `http://` LAN address (browsers only allow the modern clipboard on https). They now fall back
  to the older copy method.

## 0.6.1 - updates show at once

- Fix: after an update the browser kept showing the old version, because the offline cache
  never changed its name. The service worker now carries the Atlas version, loads app files from
  the network first (the cache is only for when Atlas can't be reached) and reloads the page once
  when a new version takes over. App files (HTML, JS, CSS) are always re-checked.

## 0.6.0 - one-command setup

- **Connect Proxmox with one command** (Settings → Sources): Atlas makes a one-time command; pasted
  in the Proxmox host Shell it makes the read-only user `atlas@pve` (PVEAuditor), its API token, and
  sends them back. Optional: installs the atlas-agent on the host in the same go. Codes are random,
  single-use, valid 60 minutes, stored only as a hash; wrong codes are rate-limited per IP.
- **Set up an agent with one command** (Settings → Agents) for any Linux / Docker machine - no
  token to copy.
- **Docker containers from the agent become items** under their machine, with image, state,
  published ports (as an address to open) and an unhealthy / restarting check. Removed containers
  are marked missing. Containers a Docker or Portainer source already shows are not copied. Can be
  turned off on the Agents page.
- atlas-agent 1.1.0 (Linux and Windows) also reports container ports.
- New setting `ATLAS_PUBLIC_URL`.

## 0.5.0 - tasks and import

- **Tasks:** a numbered to-do list next to the map (`data/tasks.yaml`). Insert at any number
  (the rest move down), done tasks stay in place, link tasks to items, due dates, owners, notes.
  Shown in each item's panel; included in the Markdown export.
- MCP tools `list_tasks`, `add_task`, `update_task` (propose token) so AI agents can keep the list
  up to date.
- **CSV import** of items (inventory sheet) and tasks (to-do sheet): recognises common column
  names, previews what it will add, skips what is already there.
- **File formats as JSON Schema** in `schemas/`, and `npm run validate` to check a data folder -
  it also refuses keys or passwords written into `sources.yaml`.
- **docs/collectors.md:** how to write a new source, with a test.
- README: reach Atlas from anywhere with Tailscale Serve (LXC and Docker).

## 0.4.0 - machines and security

- **atlas-agent** for machines with no API: a readable bash script for Linux (systemd) and a
  PowerShell script for Windows, installed with one line from **Settings → Agents → Add a
  machine**. Every minute it reports CPU, memory, disks, failed services, Docker containers,
  pending updates, logged-in users and open ports. It only reports - Atlas cannot command it.
  - Machines Atlas already knows (same name or IP) get the details; new ones arrive as AI guesses.
  - Checks: disks, failed services, security updates, restart needed, unhealthy containers, and a
    heartbeat (no report for 3 minutes → agent check fails; agent-only machines show as down).
  - A **new open port** raises an alert (after the first report).
  - New agent key role `agent`: can only send reports.
- **Network & security page:** what the internet can reach (with login page and certificate),
  open ports per machine, who is logged in to Atlas and to machines, devices, security events.
- A login to Atlas from a new address is reported.

## 0.3.0 - agents and apps

- **MCP endpoint** at `/api/mcp` (Streamable HTTP): AI agents read the live map with an Atlas API
  token - `map_summary`, `search_items`, `get_item`, `list_alerts`, `list_workflows`,
  `list_devices`, `report_workflow_step`; with a *propose* token also `propose_item` and
  `propose_link`, which land as AI guesses. Settings → Users & access shows how to connect.
- **Workflow runs:** every reported step is kept (last 30 runs per workflow), **Runs** shows the
  history, "Last run" shows on each workflow, and a failed run raises an alert that clears after
  the next good run.
- **Workflows found automatically:** Proxmox backup jobs, Coolify deploys from your git server and
  Watchtower updates are suggested as AI-guess workflows (Keep / Play / Remove).
- **App tiles:** Jellyfin now playing, Immich library, Home Assistant entities, Mealie today's
  meals, Grocy shopping list, Sonarr/Radarr download queue. Keys are stored encrypted.
- Fix: a tile whose app was unreachable could fail instead of showing "not reachable · retrying".

## 0.2.0 - more sources and checks

- **New sources** (all read-only): **TrueNAS** (pools, shares, apps, sync/replication/snapshot
  jobs), **Coolify** (servers, apps, services, databases), **Tailscale** (devices, 100.x addresses,
  key expiry - with a truly read-only OAuth client), **Cloudflare Tunnel** (tunnels, public
  hostnames, Cloudflare Access), **Pi-hole 6** (devices on the network).
- **One item, many sources:** a thing seen by two systems keeps one map item with both sets of
  details (e.g. a Proxmox guest gets its Tailscale address and its public Cloudflare hostname).
- **Checks** on every item: disk / pool space (warning and critical levels), HTTPS certificate
  expiry (read twice a day), backup age for guests that a Proxmox backup job includes, last
  backup run, ZFS pool health, TrueNAS job results, tunnel health, Tailscale key expiry. Shown in
  the item panel, on the status dot and as alerts that clear themselves.
- **Devices page:** every device Pi-hole has seen, "new device" alerts after the first scan,
  "I know it", name it, or add it to the map with one click.
- Settings → Health checks: critical disk level, certificate checks on/off and warning days,
  backup age limit, "Check certificates now".
- New alert events: disk full, certificate expiring, backup too old, backup/sync failed, other
  check failed, new device.
- Fixes: stricter detection of Proxmox and TrueNAS (other web apps were sometimes taken for them),
  the item panel now closes when you go to another page, only one menu item is highlighted.

## 0.1.0 - first release

The foundation.

- **Map** - Groups view (by category, with Outside / Network / Server / Hardware rows) and
  Topology view (lines for public paths, inside-the-server, storage, VPN and GPU). Search,
  zoom, pinch, hover and tap for details.
- **Workflows** - show how work moves through your homelab step by step; replay on the map,
  live highlight when a workflow runs.
- **Discovery** - Proxmox VE (nodes, VMs, containers, storage, backup jobs, tags, notes) and
  Docker / Portainer. New items show as **AI guess** until you confirm them, auto-confirmed after
  14 days with a reminder on day 7.
- **Health checks** - HTTP and TCP checks every minute, slow / down / unreachable / stopped,
  planned downtime windows, uptime bars.
- **Alerts** - ntfy, Telegram, Discord, Slack, Gotify, Pushover, email, webhook, Apprise;
  quiet hours and repeat limits.
- **Ask Atlas** - chat with your map using Ollama, any OpenAI-compatible server, Anthropic or
  Gemini. Suggested changes are only saved when you press Apply.
- **Dashboards** - PC and tablet dashboards with widgets (status, services, clock & weather,
  prayer times, storage, server load, uptime, custom API tile and more); kiosk mode with page
  rotation, night dimming and lite mode.
- **Settings** - everything is set from the web page: sources, notifications, AI, health,
  users & tokens, data & git, backup & restore, System log with plain-language hints, Audit log.
- **Data** - plain YAML files, optional git history of every change, Markdown and CSV export.
- **PWA** - install on PC, iPad, Android and iPhone.
- **Install your way** - one-command Proxmox LXC script (`scripts/proxmox-lxc.sh`), `install.sh`
  for any Debian/Ubuntu machine (systemd service, no Docker), Docker Compose, or `npm run demo`.
