<p align="center">
  <img src="web/icons/icon-192.png" width="96" alt="Homelab Atlas logo">
</p>

<h1 align="center">Homelab Atlas</h1>

<p align="center">
  <b>A live map of your homelab that draws itself.</b><br>
  It finds your servers, VMs, containers and apps, checks every minute that they answer,
  shows how they connect, and tells you on your phone when something breaks.
</p>

<p align="center">
  <img alt="Version 0.9.3" src="https://img.shields.io/badge/version-0.9.3-0F5560">
  <img alt="Licence AGPL-3.0" src="https://img.shields.io/badge/licence-AGPL--3.0-0F5560">
  <img alt="Node 22" src="https://img.shields.io/badge/node-%E2%89%A522.19-0F5560">
  <img alt="Docker" src="https://img.shields.io/badge/docker-compose-0F5560">
  <img alt="Proxmox LXC" src="https://img.shields.io/badge/Proxmox-LXC-0F5560">
  <img alt="PWA" src="https://img.shields.io/badge/PWA-PC%20%C2%B7%20iPad%20%C2%B7%20Android%20%C2%B7%20iPhone-FF6A4D">
</p>

---

## Contents

1. [What it does](#what-it-does)
2. **[Installation](#installation)**
   - [A. Proxmox LXC - automatic](#a-proxmox-lxc--automatic-one-command)
   - [B. Proxmox LXC - by hand](#b-proxmox-lxc--by-hand-click-by-click)
   - [C. Docker Compose](#c-docker-compose)
   - [D. Any Debian / Ubuntu machine](#d-any-debian--ubuntu-machine-no-docker)
   - [E. Just try it on your PC](#e-just-try-it-on-your-pc-demo)
   - [F. npm](#f-npm-npx-homelab-atlas)
   - [Update Atlas](#update-atlas) · [Remove Atlas](#remove-atlas) · [Reach Atlas from anywhere (Tailscale)](#reach-atlas-from-anywhere-tailscale) · [Forgot the owner password?](#forgot-the-owner-password)
3. [First setup](#first-setup)
4. [Connect your systems](#connect-your-systems)
5. [What Atlas checks](#what-atlas-checks)
6. [Alerts on your phone](#alerts-on-your-phone)
7. [Ask Atlas (AI, optional)](#ask-atlas-ai-optional)
8. [Tasks](#tasks)
9. [Import what you already have](#import-what-you-already-have)
10. [Machines with no API (atlas-agent)](#machines-with-no-api-atlas-agent)
11. [Network & Security](#network--security)
12. [Connect an AI agent (MCP)](#connect-an-ai-agent-mcp)
13. [Workflow runs](#workflow-runs)
14. [Wall tablet, iPad and phone](#wall-tablet-ipad-and-phone)
15. [Your data, git history and backups](#your-data-git-history-and-backups)
16. [Security](#security)
17. [Troubleshooting](#troubleshooting)
18. [Configuration reference](#configuration-reference)
19. [Roadmap](#roadmap)
20. [Contributing](#contributing)
21. [Licence](#licence)

---

## What it does

| | |
|---|---|
| 🗺️ **Map that draws itself** | Reads **Proxmox VE, TrueNAS, Docker, Portainer, Coolify, Tailscale, Cloudflare (tunnels and DNS), Pi-hole and CrowdSec** with **read-only** keys and places every host, VM, LXC container, Docker container, app, pool and share on the map. The same thing seen by two systems (a Proxmox guest that is also in Tailscale) stays **one** item with both sets of details. Well-known apps (Jellyfin, the *arr apps, Pi-hole, Immich, Ollama, Coolify…) **sort themselves** into the right group. Two views: **Groups** (by category; long container lists fold away) and **Topology** (lines for public paths, inside-the-server traffic, storage each guest uses, VPN and GPU passthrough). |
| 🚀 **Setup guide** | On a fresh install a short guide points at each button to click, says what to fill in or where to paste, and moves on by itself when a step is done - 7 steps from an empty map to alerts on your phone. |
| ⚡ **One-command setup** | Like Pulse: Atlas gives you **one command** to paste in the Proxmox or TrueNAS Shell. It makes a **read-only** user and key there and sends them back - no copying token IDs. Another command puts the atlas-agent in **one machine** or in **every container on a Proxmox host** at once. |
| ✅ **You stay in charge** | Anything found automatically shows an **AI GUESS** badge until you confirm, edit or reject it. Do nothing and it is confirmed after 14 days (reminder on day 7). Fields you edit by hand are never overwritten by a later scan. |
| 💓 **Health Checks** | Checks every app every minute (HTTP or TCP). Shows **up / slow / down / unreachable / stopped on purpose**. If a host is down, the things inside it show "unreachable" instead of flooding you with alerts. Planned downtime windows stay quiet. |
| 🩺 **Deeper checks** | **Disks and pools** almost full, **HTTPS certificates** about to expire, **backups** that are too old or failed, ZFS **pool health**, TrueNAS sync jobs, Cloudflare **tunnel** health, Tailscale **key expiry**. Each item shows its checks in a simple list. |
| 📶 **Devices on your network** | From Pi-hole: every phone, TV and plug on your network, with a message when a device Atlas has never seen shows up. Add the ones that matter to the map with one click. |
| 🖥️ **atlas-agent** | A small script for machines with no API - a VM, an LXC, a Windows PC, a Raspberry Pi. Every minute it reports CPU, memory, disks, failed services, updates, who is logged in and which ports are open - and each **Docker container becomes its own item** on the map with its port. It also lists the machine's **scheduled jobs** (systemd timers, cron, Windows Task Scheduler) and warns when one failed - the **Scheduled Jobs** page shows them all: what, when (in plain words), where and what they reach. It only reports. Agents can **update themselves** when you allow it (checked against a checksum), and Atlas lists machines that still use an old key after a reinstall. |
| 🛡️ **Network & Security** | One page with everything reachable from the internet - tunnels and DNS names pointing at your home - (and whether a login page is in front), open ports on your machines, who is logged in to Atlas and to your machines, devices on the network, addresses **CrowdSec** blocks, and security events. |
| ✔️ **Tasks** | A numbered to-do list next to the map - **the number is the priority**, moved up or down with ↑ ↓, drag and drop or *Move to number*. **Groups**, people, **search** over titles and notes, a **source** link, tasks that **wait for** other tasks, and a **Check this task** note when an item a task is about changed after the task was written. **Export** to Markdown or CSV. AI agents can search, add, move and tick tasks over MCP. |
| 📥 **Bring what you have** | Import your inventory sheet (items) and your to-do sheet (tasks) from CSV - with a preview first. Check hand-edited YAML files with `npm run validate`. |
| 🔔 **Alerts anywhere** | ntfy, Telegram, Discord, Slack, Gotify, Pushover, email, any webhook, or Apprise (100+ services). Rules for what goes where, quiet hours, no repeats, and a burst of alerts grouped into one message. |
| ▶️ **Workflows** | Draw how work moves through your homelab ("someone streams a movie", "nightly backup") and replay it step by step on the map. Your scripts report each step, so every workflow keeps a **run history** and a failed run sends an alert. Atlas also **suggests workflows** it can see (Proxmox backup jobs, **timers and cron jobs** on your machines, Coolify deploys, Watchtower updates, and common app chains like *Request a movie*: Seerr → Radarr → qBittorrent → Jellyfin) and **learns** new ones: when a script reports the same steps three times, the workflow is suggested already filled in. |
| 💬 **Ask Atlas** | Optional AI chat that knows your map: *"What is reachable from the internet?"*, *"Add my Minecraft server, CT 150, port 25565"*. Works with Ollama (fully local), any OpenAI-compatible server, Anthropic or Gemini. It only **suggests** - nothing is saved until you press **Apply**. Minimize it while it thinks; the button says when the answer is ready. |
| 🤖 **MCP for AI agents** | Claude, Open WebUI or your own agent can read the live map over **MCP** - search items, see what is down, list alerts and workflows, report workflow steps. With a *propose* token an agent can suggest new items, which wait as AI guesses until you confirm them. |
| 📊 **Dashboards** | PC and wall-tablet dashboards with widgets: homelab status, services, clock & weather, prayer times, storage, server load, uptime bars, AI guesses, recent changes, notes, app links, ready-made **app tiles** (Jellyfin now playing, Immich library, Home Assistant sensors, Mealie meals, Grocy shopping list, Sonarr/Radarr downloads) and a **custom API tile** for any other app. Widgets of an app that is down stay in place and say so. |
| 📦 **Install it your way** | One command in Proxmox, a ready-made container image (`ghcr.io/half-freeze/atlas`, PC and ARM), `npx homelab-atlas`, or any Debian / Ubuntu machine. |
| 📱 **Installs like an app** | A PWA: add it to the home screen on PC, iPad, Android or iPhone. Kiosk mode for wall tablets with page rotation, night dimming and a lite mode for older tablets. |
| ⚙️ **Everything in Settings** | Sources, agents, alerts, AI, health checks, users and tokens, data and git, backup and restore, a **System Log** with plain-language hints, and **Settings → System** with your version and whether a newer one is out. **Changes** lists who changed what. A searchable **Help** page answers by problem ("widget wants a key", "backup alert"…), with pictures of the screen it talks about. **Update now** installs a new version with one click. No config files to edit. |
| 🗂️ **Plain files** | Your map is plain YAML files (no database server). Optional: every change saved as a git commit to your own private repo. Export to Markdown or CSV any time. |

**Atlas only looks.** It never starts, stops, updates or deletes anything in your homelab.

### See it

| On a PC | On a wall tablet |
|---|---|
| ![Dashboard on a PC](docs/screenshots/desktop-dashboard.png) | ![Kitchen tablet in kiosk mode](docs/screenshots/tablet-kiosk.png) |

<details>
<summary><b>More screenshots</b> - map, topology, workflow player, settings, night mode, iPad, phone (click to open)</summary>

All screenshots use the built-in **demo** - a made-up homelab with made-up addresses.

#### On a PC

| Dashboard | Map - Groups |
|---|---|
| ![Dashboard](docs/screenshots/desktop-dashboard.png) | ![Map grouped by category](docs/screenshots/desktop-map-groups.png) |
| **Map - Topology** (hover shows details and connections) | **Workflow player** (step 3 of "Family streams a movie") |
| ![Topology view](docs/screenshots/desktop-topology.png) | ![Workflow playing on the map](docs/screenshots/desktop-workflow.png) |
| **AI Guesses** waiting to be confirmed | **Ask Atlas** |
| ![AI Guesses page](docs/screenshots/desktop-ai-guesses.png) | ![Ask Atlas chat](docs/screenshots/desktop-ask-atlas.png) |
| **Checks** of an item (certificate expiring) | **Devices** on your network (from Pi-hole) |
| ![Item with its checks](docs/screenshots/desktop-item-checks.png) | ![Devices page](docs/screenshots/desktop-devices.png) |
| **Workflow runs** (one failed, then fixed) | **Connect an AI agent** over MCP |
| ![Workflow runs](docs/screenshots/desktop-workflow-runs.png) | ![MCP settings](docs/screenshots/settings-mcp.png) |
| **Network & Security** | **Agents** (machines with no API) |
| ![Network and security page](docs/screenshots/desktop-network.png) | ![Agents settings](docs/screenshots/settings-agents.png) |
| **Tasks** (numbered to-do list) | **Import** from a spreadsheet (preview first) |
| ![Tasks page](docs/screenshots/desktop-tasks.png) | ![CSV import preview](docs/screenshots/desktop-import.png) |
| **Help** - search by your problem, with pictures | **Connect Proxmox with one command** |
| ![Help page](docs/screenshots/desktop-help.png) | ![One-command Proxmox setup](docs/screenshots/settings-setup-proxmox.png) |
| **Scheduled Jobs** - what, when and where, on every machine | **Blocked by CrowdSec** |
| ![Scheduled Jobs page](docs/screenshots/desktop-scheduled-jobs.png) | ![CrowdSec on the Network page](docs/screenshots/desktop-crowdsec.png) |
| **Workflows from timers and cron**, and **learning from your scripts** | **Connect TrueNAS with one command** |
| ![Workflows found from scheduled jobs](docs/screenshots/desktop-workflows-learned.png) | ![One-command TrueNAS setup](docs/screenshots/settings-setup-truenas.png) |

#### Settings

| Sources | Notifications |
|---|---|
| ![Sources](docs/screenshots/settings-sources.png) | ![Notifications](docs/screenshots/settings-notifications.png) |
| **AI Providers & Models** | **System Log** |
| ![AI providers](docs/screenshots/settings-ai.png) | ![System log](docs/screenshots/settings-logs.png) |
| **Health Checks** (disks, certificates, backups) | **Add a source** (steps for a read-only key) |
| ![Health check settings](docs/screenshots/settings-health.png) | ![Add a source](docs/screenshots/settings-add-source.png) |
| **System** (version and updates) | |
| ![System settings](docs/screenshots/settings-system.png) | |

#### On a wall tablet (kiosk mode, 1280 × 800)

| Day | Night (dims automatically) |
|---|---|
| ![Kitchen tablet, day](docs/screenshots/tablet-kiosk.png) | ![Kitchen tablet, night](docs/screenshots/tablet-kiosk-night.png) |

#### On an iPad and a phone

| iPad - Dashboard | iPad - Topology | Phone - Dashboard | Phone - Map | Phone - Tasks |
|---|---|---|---|---|
| ![iPad dashboard](docs/screenshots/ipad-dashboard.png) | ![iPad topology](docs/screenshots/ipad-topology.png) | ![Phone dashboard](docs/screenshots/phone-dashboard.png) | ![Phone map](docs/screenshots/phone-map.png) | ![Phone tasks](docs/screenshots/phone-tasks.png) |

</details>

---

## Installation

Pick **one** way. All of them give you the same Atlas.

| Way | Best for | Needs | Time |
|---|---|---|---|
| [**A. Proxmox LXC - automatic**](#a-proxmox-lxc--automatic-one-command) | Proxmox users who want it done for them | Proxmox VE 7, 8 or 9 | ~5 min |
| [**B. Proxmox LXC - by hand**](#b-proxmox-lxc--by-hand-click-by-click) | Proxmox users who want to see every step | Proxmox VE 7, 8 or 9 | ~15 min |
| [**C. Docker Compose**](#c-docker-compose) | Any Linux machine or VM that has Docker (also Docker inside an LXC) | Docker | ~5 min |
| [**D. Any Debian/Ubuntu machine, no Docker**](#d-any-debian--ubuntu-machine-no-docker) | A VM, a Raspberry Pi, an existing LXC | Debian 12 / Ubuntu 22.04+ | ~5 min |
| [**E. Just try it on your PC**](#e-just-try-it-on-your-pc-demo) | A quick look with made-up data | Node.js 22 | 1 min |
| [**F. npm**](#f-npm-npx-homelab-atlas) | Running it on a PC or Mac you already use, with one command | Node.js 22 | 1 min |

Ready-made packages (no download of the code needed): the container image
**`ghcr.io/half-freeze/atlas`** (PC/server and Raspberry Pi / ARM) and the npm package **`homelab-atlas`**.
Both are published automatically for every release.

**How big?** Atlas is small: **1 CPU core, 512 MB-1 GB RAM, 8 GB disk** is plenty.
It must be able to reach your Proxmox / Docker / apps over the network.

**Want to see it first?** Every way can start in **demo mode** - a made-up homelab with moving
numbers, nothing sent anywhere and nothing saved to your real data. Instructions are in each section.

> The commands below download Atlas from GitHub (`https://github.com/half-freeze/atlas.git`).
> If you keep your own copy (a fork, or your own Gitea), put its address there instead.

---

### A. Proxmox LXC - automatic (one command)

A script makes a new Debian 12 container, installs Atlas inside it as a normal service
(no Docker), and prints the address to open.

1. Open the Proxmox web page and log in.
2. In the left tree click your **node** (the computer name, under *Datacenter*).
3. Click **>_ Shell** (in the middle menu). A black terminal opens.
4. Copy and paste these lines one at a time (click in the black window, **Ctrl+Shift+V**, then **Enter**):

   ```bash
   apt update && apt install -y git
   git clone https://github.com/half-freeze/atlas.git /root/atlas
   cd /root/atlas
   bash scripts/proxmox-lxc.sh
   ```

5. The script shows what it will make (ID, disk, memory, network). Type **y** and **Enter**.
6. Wait a few minutes. At the end you see:

   ```text
   All done.
     Open Homelab Atlas:   http://<container-ip>:8080
     Container:            105 (atlas)
     Root password:        ••••••••••••••••     <- for Proxmox → 105 → Console
     No password needed:   pct enter 105   (from this Proxmox Shell)
   ```

   To get into the container later without its password, open the Proxmox **Shell** and type
   `pct enter 105` (your container's ID). Type `exit` to leave.

7. Open that address on your PC and create the owner account. Then go to [First setup](#first-setup).

**Change the defaults** by putting them in front of the command, for example a fixed IP and more memory:

```bash
CTID=150 IP=192.0.2.50/24 GW=192.0.2.1 RAM_MB=2048 bash scripts/proxmox-lxc.sh
```

| Setting | Default | Meaning |
|---|---|---|
| `CTID` | next free ID | Container ID |
| `CT_NAME` | `atlas` | Host name |
| `STORAGE` | `local-lvm` | Where the container's disk goes (see `pvesm status`) |
| `TPL_STORAGE` | `local` | Where the Debian template is kept |
| `DISK_GB` / `RAM_MB` / `CORES` | `8` / `1024` / `1` | Size |
| `BRIDGE` | `vmbr0` | Network bridge |
| `IP` | `dhcp` | or a fixed address with `/24`, e.g. `192.0.2.50/24` |
| `GW` | - | Gateway, needed with a fixed IP |
| `VLAN` | - | VLAN tag |
| `ATLAS_PORT` | `8080` | Port Atlas listens on |
| `ATLAS_DEMO` | `0` | `1` = start in demo mode |

The container is **unprivileged**, **starts at boot**, and gets the tag `atlas`.

**Update later** (keeps your map, keys and users): **Settings → System → Update now** - after one
first command, see [Update Atlas](#update-atlas).

---

### B. Proxmox LXC - by hand (click by click)

Same result as A, but you do each step yourself.

**1. Download the Debian template**

1. Proxmox web page → in the left tree click your node → click **local** (the storage under it).
2. In the middle click **CT Templates** → **Templates** (button at the top).
3. Type `debian-12` in the search box → click **debian-12-standard** → **Download**.
4. Wait for *TASK OK* → close the window.

**2. Create the container**

1. Click **Create CT** (blue button, top-right of the page).
2. **General:** Hostname `atlas`. Type a **Password** twice (the container's root password -
   write it down). Leave **Unprivileged container** ticked. → **Next**
3. **Template:** Storage `local`, Template `debian-12-standard…` → **Next**
4. **Disks:** Disk size `8` → **Next**
5. **CPU:** Cores `1` → **Next**
6. **Memory:** Memory `1024`, Swap `512` → **Next**
7. **Network:** IPv4 **DHCP**, or **Static** with an address like `192.0.2.50/24` and the
   **Gateway** (your router, e.g. `192.0.2.1`) → **Next**
8. **DNS:** leave empty → **Next**
9. **Confirm:** tick **Start after created** → **Finish**. Wait for *TASK OK*.

**3. Install Atlas inside it**

1. In the left tree click the new container (`atlas`) → **Console** (middle menu).
2. Log in: user `root`, the password from step 2.
3. Paste these lines one at a time:

   ```bash
   apt update && apt install -y git
   git clone https://github.com/half-freeze/atlas.git /root/atlas
   cd /root/atlas
   bash scripts/install.sh
   ```

4. When it says **Homelab Atlas is running**, open the address it shows on your PC.

**Start in demo mode instead:** use `ATLAS_DEMO=1 bash scripts/install.sh` in step 3.

**4. Make it start with Proxmox** - click the container → **Options** → double-click
**Start at boot** → tick → **OK**. (Atlas itself already starts when the container starts.)

**Update later** - in the container's **Console**:

```bash
cd /root/atlas
git pull
bash scripts/install.sh
```

#### What `install.sh` does

It works on any Debian 12 or Ubuntu 22.04+ machine, not only in Proxmox:

- installs `git`, `curl` and **Node.js 22** if they are missing,
- creates a user called `atlas` (Atlas never runs as root),
- copies the app to `/opt/atlas`,
- keeps your map in `/var/lib/atlas/data` and keys, users and logs in `/var/lib/atlas/config`,
- writes settings to `/etc/atlas/atlas.env` (first time only - your changes are kept),
- adds the service **atlas** so it starts by itself after a reboot.

Run it again any time to update. Your data is never touched.

| Task | Command (inside the container) |
|---|---|
| Is it running? | `systemctl status atlas` |
| Restart | `systemctl restart atlas` |
| Stop / start | `systemctl stop atlas` / `systemctl start atlas` |
| Last 50 log lines | `journalctl -u atlas -n 50` (also in the web page: Settings → System Log) |
| Change port, demo mode, etc. | `nano /etc/atlas/atlas.env` then `systemctl restart atlas` |
| Back up everything | `tar czf /root/atlas-backup.tgz /var/lib/atlas /etc/atlas` |

Proxmox can also back up the whole container: click it → **Backup** → **Backup now**.

---

### C. Docker Compose

Works on any machine with Docker: a VM, a NAS, or Docker inside an LXC container.

```bash
mkdir atlas && cd atlas
curl -fsSLO https://raw.githubusercontent.com/half-freeze/atlas/main/docker-compose.yml
docker compose up -d
```

This downloads the ready-made image (`ghcr.io/half-freeze/atlas`, for normal PCs and ARM boards like
a Raspberry Pi). Open **http://localhost:8080** on that machine.

Without compose, one line does the same:

```bash
docker run -d --name atlas --restart unless-stopped -p 127.0.0.1:8080:8080 -v ./data:/data -v ./config:/config ghcr.io/half-freeze/atlas:latest
```

Want to build it from the code yourself? `git clone https://github.com/half-freeze/atlas.git atlas && cd atlas`, open
`docker-compose.yml`, put a `#` in front of the `image:` line, remove the `#` in front of `build: .`,
then `docker compose up -d --build`.
`docker compose ps` should show `Up … (healthy)` after about 30 seconds.

**Open it from other devices.** By default it only answers on the machine itself. Edit
`docker-compose.yml`, change `"127.0.0.1:8080:8080"` to `"8080:8080"`, and run
`docker compose up -d` again. (Read [Security](#security) first.)

**Demo mode:** make a file `.env` next to `docker-compose.yml` with the line `ATLAS_DEMO=1`, run `docker compose up -d`.

Your map is saved in `./data`, keys, users and logs in `./config`.

| Task | Command (inside the `atlas` folder) |
|---|---|
| Last 50 log lines | `docker compose logs --tail 50` |
| Restart | `docker compose restart` |
| Stop | `docker compose down` |
| Update | `docker compose pull && docker compose up -d` (or let Watchtower do it) |
| Back up | `tar czf ~/atlas-backup.tgz data config .env` |

#### Docker inside a Proxmox LXC container

If you prefer Docker but want it in an LXC container:

1. Create a Debian 12 container as in [B, steps 1-2](#b-proxmox-lxc--by-hand-click-by-click).
2. Click the container → **Options** → double-click **Features** → tick **keyctl** and
   **Nesting** → **OK**. Then **Shutdown** and **Start** the container.
3. In its **Console**, install Docker:

   ```bash
   apt update && apt install -y curl git
   curl -fsSL https://get.docker.com | sh
   ```

4. Continue with the Docker Compose commands above, and change the ports line to `"8080:8080"`.

---

### D. Any Debian / Ubuntu machine, no Docker

On a VM, a Raspberry Pi (64-bit OS) or a container you already have, as root:

```bash
apt update && apt install -y git
git clone https://github.com/half-freeze/atlas.git /root/atlas
cd /root/atlas
bash scripts/install.sh
```

It is the same `install.sh` as in [B](#what-installsh-does): same folders, same commands,
run it again to update.

---

### E. Just try it on your PC (demo)

Needs [Node.js](https://nodejs.org) 22.19 or newer (Windows, macOS or Linux).

```bash
git clone https://github.com/half-freeze/atlas.git atlas
cd atlas
npm install
npm run demo
```

Open **http://127.0.0.1:8080**. You are logged in automatically. Press **Ctrl+C** to stop.
`npm start` (instead of `npm run demo`) starts your own empty map in `./data` and `./config`.

---

### F. npm (`npx homelab-atlas`)

Needs [Node.js](https://nodejs.org) 22.19 or newer. No download of the code:

```bash
npx homelab-atlas --demo     # a look with made-up data (nothing is saved)
npx homelab-atlas            # your own Atlas on http://127.0.0.1:8080
```

Or install it once: `npm install -g homelab-atlas`, then start it any time with `homelab-atlas`.
`homelab-atlas --help` lists the options (`--port 9000`, `--lan` to open it from other devices).
Your map, keys and settings are kept in **`~/.homelab-atlas`** (`ATLAS_HOME` changes the folder), so
updating never touches them. Update: `npm install -g homelab-atlas@latest`.

This is handy on a PC you already use. For a server that runs day and night, A, B or C is better
(Atlas starts by itself after a reboot, and **Update now** works).

---

### Update Atlas

Your map, keys, users and settings are always kept. **Settings → System** shows which version you
have and whether a newer one is out. **Where Atlas is installed from** is already filled in
(`https://github.com/half-freeze/atlas`, or the address you cloned from); change it only if you keep
your own copy. When a newer version exists, the top-left says **… available** in orange.

**The easy way: the Update now button** (installs A, B and D - anything set up with `install.sh`).
**Settings → System → Update now**. Atlas downloads the new version from your repository, installs it,
restarts, and the page reloads by itself (1-3 minutes).

![Update now in Settings → System](docs/screenshots/settings-system.png)

Installed with the Proxmox script (A) from 0.9.1 on, the button works straight away. **Installed
earlier, or with `install.sh` (B / D)?** Run one command once (the button appears after it).
Settings → System shows it already filled in, with a **copy button**. It looks like this:

```bash
# From the Proxmox host Shell (Proxmox → click your node → >_ Shell), for container 112:
pct exec 112 -- bash -c "curl -fsSL https://raw.githubusercontent.com/half-freeze/atlas/main/scripts/update.sh | bash -s -- https://github.com/half-freeze/atlas"

# Or inside the Atlas machine as root (Proxmox: click the container → Console; a VM: SSH):
curl -fsSL https://raw.githubusercontent.com/half-freeze/atlas/main/scripts/update.sh | bash -s -- https://github.com/half-freeze/atlas
```

(Change `112` to your Atlas container's number - Proxmox shows it in the left tree.)

It needs the repository to be **public** (GitHub, Gitea or Forgejo) and to have version tags
(`v0.8.1`…). It also installs the command `atlas-update`: type it in the Atlas machine any time
(`atlas-update 0.9.1` for a chosen version, `pct exec 112 -- /usr/local/bin/atlas-update` from the Proxmox host).

How it stays safe: Atlas runs as a normal user and cannot install anything itself. The button only
leaves a small request with the **version**; a root service (`atlas-update.path`) picks it up and
downloads from the repository chosen when it was installed (kept in
`/etc/atlas/update-source`, which only root can change).

| Installed with | Other ways to update |
|---|---|
| A (its own container), from a folder | In the Proxmox **Shell**, inside the newer atlas folder: `CTID=150 bash scripts/proxmox-lxc.sh update` |
| B / D (`install.sh`), from a folder | In the machine, inside the newer atlas folder: `bash scripts/install.sh` |
| C (Docker) | `docker compose pull && docker compose up -d` - or `git pull && docker compose up -d --build` if you build it yourself |
| F (npm) | `npm install -g homelab-atlas@latest` (with `npx homelab-atlas` you always get the newest) |

Then press **Ctrl+F5** in the browser once. Agents are updated separately, see
[Update the agent](#update-the-agent).

**Reinstalling from scratch?** A new Atlas does not know the old keys. Before removing it, make a
backup **with a passphrase** (Settings → Backup & Restore) and restore it in the new Atlas - then
sources, agents and tokens keep working. Without a backup: run the one-command setups again
(Proxmox, and the agents); they replace the old keys and the old agent by themselves.

### Remove Atlas

| Installed with | Remove with |
|---|---|
| A or B (its own container) | Proxmox → click the container → **Shutdown** → **More** → **Remove** |
| B / D (`install.sh`) on a machine you keep | `systemctl disable --now atlas && rm -rf /opt/atlas /etc/atlas /etc/systemd/system/atlas.service && userdel atlas`<br>Your data stays in `/var/lib/atlas` - delete it too if you don't need it |
| C (Docker) | `docker compose down`, then delete the `atlas` folder |

### Reach Atlas from anywhere (Tailscale)

Don't open a port on your router for Atlas. Use Tailscale instead - then only your own devices can
reach it, with a real HTTPS address like `https://atlas.your-tailnet.ts.net`.

**If Atlas runs in an LXC container (A, B):**

1. Let the container use Tailscale's network device. In the **Proxmox host Shell** (node →
   **>_ Shell**), with your container's ID instead of `105`:

   ```bash
   cat >> /etc/pve/lxc/105.conf <<'EOF'
   lxc.cgroup2.devices.allow: c 10:200 rwm
   lxc.mount.entry: /dev/net/tun dev/net/tun none bind,create=file
   EOF
   pct reboot 105
   ```

2. In the **container's Console**:

   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh
   tailscale up            # open the link it prints and log in
   tailscale serve --bg 8080
   ```

3. `tailscale serve status` shows the address - open it on any device in your tailnet.

**Docker (C) or another machine:** install Tailscale on that machine the same way and run
`tailscale serve --bg 8080` there (keep the ports line as `"127.0.0.1:8080:8080"`).

With Tailscale Serve in front you can set `ATLAS_HOST=127.0.0.1` so Atlas only answers through
Tailscale (in `/etc/atlas/atlas.env`, then `systemctl restart atlas`).

### Forgot the owner password?

**Installs A, B, D:** in the Atlas machine as root (Proxmox: Shell → `pct enter <CT number>`), type
`atlas-reset-password` to see the accounts, then `atlas-reset-password <name>` (e.g.
`atlas-reset-password atlas_admin`). Type the new password twice - nothing shows while you type.
Atlas restarts and the new password works. Other accounts, the map, keys and settings stay.

**Last resort (any install):** stop Atlas, delete the file `users.json` in the config folder, start
Atlas again. The setup page appears and you create the owner again. This removes **every** account
(add the others again in Settings → Users & Access); the map, sources and keys are kept.

The Atlas login is not the login of the container's black Console screen: that one is `root` with
the container's own password (`pct exec <CT number> -- passwd root` sets a new one).

| Installed with | Config folder |
|---|---|
| A, B, D | `/var/lib/atlas/config` (stop/start: `systemctl stop atlas` / `systemctl start atlas`) |
| C (Docker) | `./config` (stop/start: `docker compose down` / `docker compose up -d`) |

---

## First setup

**The setup guide does it with you.** After you create the owner account, a small **Setup guide**
box appears. It opens the right page, points at the button to click (with an orange ring), tells you
what to type or where to paste, and moves on **by itself** when it sees a step is done - 7 steps:
name and city → connect Proxmox → agents → check the AI guesses → alerts on your phone → updates →
done. Every step can be skipped (*I don't use Proxmox*), the **minimize** button puts it away (a *Continue setup*
button keeps your place), and **Help → Setup guide** starts it again any time.

![The setup guide pointing at the copy button](docs/screenshots/setup-guide.png)

The same steps by hand:

1. **Create the owner account.** The first visit shows *"Welcome! Let's set up the owner
   account."* Type a name and a password (at least 8 characters) → **Create and start**.
2. **Name your homelab.** Click **Settings** (left menu) → **General** → type a name, pick a theme,
   and type your city under *Location for the weather widget* (pick it from the list) → **Save**.
3. **Add your first source** (next section). Within a minute your map fills in.
4. **Check the AI guesses.** Click **AI Guesses** in the left menu. For each new item click
   **Confirm**, **Edit** or **Reject** - or **Confirm all** if everything looks right.
5. **Add an alert channel** so you hear about problems ([Alerts](#alerts-on-your-phone)).
6. **Add anything Atlas cannot find** (your router, a NAS, a cloud service): **Map** →
   **+ Add item** (orange button, top-right).

Forgot the owner password? See [Forgot the owner password?](#forgot-the-owner-password)

---

## Connect your systems

### The easy way: one command (Proxmox, TrueNAS, and any Linux / Docker machine)

Like Pulse, Atlas can make the keys for you. You paste **one command** on the machine; it makes a
**read-only** user and key there by itself and sends them back. No copying token IDs or secrets.

**Proxmox**

1. In Atlas: **Settings** → **Sources** → **Connect Proxmox with one command** (orange button).
2. Check the box **Atlas address that Proxmox can open**. It must be **Atlas's** address that other
   machines use, like `http://192.0.2.20:8080` - not `localhost`, and not the Proxmox address on
   port 8006 (Atlas refuses that one).
3. Tick **Also install the atlas-agent on the Proxmox host** if you want disks, failed services,
   updates, open ports and logins of the host too. Click **Make the command** → click the copy icon.
4. In the Proxmox web page: click your **node name** in the left tree (under *Datacenter*) →
   click **>_ Shell** (top right) → click inside the black window → paste with **Ctrl+Shift+V** →
   press **Enter**.
5. Back in Atlas the box turns green (**Connected**). The VMs and containers appear as AI guesses
   within a minute.

![One-command Proxmox setup](docs/screenshots/settings-setup-proxmox.png)

What the command does on Proxmox (read it first if you like: open `http://<atlas>:8080/setup/proxmox.sh`):
makes the user `atlas@pve`, gives it the role **PVEAuditor** on `/` (read only), makes its API token
`atlas@pve!atlas` and sends it to Atlas with the one-time code. The code works **once** and only for
**60 minutes**; Atlas keeps only a hash of it. Running it again later just replaces the key.
To undo: in the Proxmox Shell run `pveum user delete atlas@pve`.

**TrueNAS SCALE (24.10 or newer)**

1. In Atlas: **Settings** → **Sources** → **Connect TrueNAS with one command** → check the Atlas
   address → **Make the command** → copy it.
2. In the TrueNAS web page: click **System** in the left menu → **Shell** → click inside the black
   window → paste with **Ctrl+Shift+V** → press **Enter**. It asks for your TrueNAS admin password
   once (the command starts with `sudo`).
3. Back in Atlas the box turns green. Pools, shares, apps and jobs appear within a minute.

What the command does on TrueNAS (read it first: `http://<atlas>:8080/setup/truenas.sh`): makes a
local user `atlas` that **cannot log in** (no password, no shell, no SMB), gives its group the
built-in **READONLY_ADMIN** role through a privilege called *Atlas read-only*, makes its API key
`atlas` and sends it to Atlas with the one-time code. Running it again replaces the key. To undo:
**Credentials → Users → atlas → Delete**, and **Credentials → Groups → Privileges → Atlas read-only
→ Delete**. TrueNAS CORE and SCALE older than 24.10 have no roles: add the key by hand (below).

![One-command TrueNAS setup](docs/screenshots/settings-setup-truenas.png)

**A Docker host, VM, LXC, Raspberry Pi or VPS (Linux)**

1. In Atlas: **Settings** → **Agents** → **One Linux machine** → check the
   address → **Make the command** → copy it.
2. On that machine, open a terminal as root → paste → **Enter**.
   - **A Proxmox container (LXC):** in the Proxmox **Shell** type `pct enter 104` (its ID) → **Enter**,
     then paste. Type `exit` afterwards.
   - **A VM:** click it in Proxmox → **>_ Console** → log in as root (or type `sudo -i`), then paste.
   - **Over SSH:** type `sudo -i` first.
3. The machine shows on the map within a minute. If it runs Docker, **each container shows as its
   own item under it**, with its published ports - no Docker API key and no open port needed, the
   agent pushes them. (Turn this off with the tick box on the Agents page.) A container that a
   Docker or Portainer source already shows is not copied.

**Every container on a Proxmox host at once**

1. In Atlas: **Settings** → **Agents** → **All containers on a Proxmox host** → **Make the command** → copy.
2. Paste it in the **Proxmox host Shell** (node name → **>_ Shell**) → **Enter**.
3. It installs the agent in every **running** container, one after the other, and ends with a list of
   what it did and what it skipped (containers without systemd or curl, e.g. Alpine). Atlas shows
   the count while it works. VMs are not touched - use **One Linux machine** in their console.
   Only some containers? Add their IDs at the end of the command: `… agt_xxxx 104 110`.

Windows PCs use **By hand (Windows too)** (see [atlas-agent](#machines-with-no-api-atlas-agent)).
Tailscale, Cloudflare, Coolify, Pi-hole and CrowdSec still need their key pasted by hand (below).

### By hand

Click **Settings** → **Sources** → **Add source by hand**. Paste the address and click
**Detect** - Atlas works out what it is. Then click **How to make a read-only key**, follow the
steps, paste the key, click **Test connection** and **Save**.

Full details and screenshots of each system: **[docs/sources.md](docs/sources.md)**. Short version:

### Proxmox VE (read-only token)

Easier: use **Connect Proxmox with one command** (above). By hand:

1. In the Proxmox web page click **Datacenter** (top of the left tree) → **Permissions** →
   **Users** → **Add**. User name `atlas`, Realm *Proxmox VE authentication server* → **Add**.
2. **Datacenter → Permissions → API Tokens → Add.** User `atlas@pve`, Token ID `readonly`,
   **untick** *Privilege Separation* → **Add**. Copy the Token ID and the Secret
   (the secret is only shown once).
3. **Datacenter → Permissions → Add → User Permission.** Path `/`, User `atlas@pve`,
   Role **PVEAuditor** → **Add**. PVEAuditor can only read.
4. In Atlas: address `https://<your-proxmox-ip>:8006`, paste the Token ID and Secret.

**Tips that make the map smarter** (all optional, in Proxmox):

| In Proxmox | What Atlas does |
|---|---|
| Tag a VM/CT with a category name, e.g. `media` or `cat-media` | Puts it in that category on the map |
| Tag it `public` | Marks it as reachable from the internet (orange) |
| Tag it `tailscale` or `vpn` | Marks it as reachable only over VPN |
| Write in its **Notes** | Becomes its description in Atlas |
| QEMU guest agent running in a VM | Atlas can read its IP address |

### Docker (through a read-only socket proxy)

Never give Atlas the Docker socket directly. Run a read-only proxy next to Docker:

```yaml
# on the Docker machine
services:
  docker-proxy:
    image: tecnativa/docker-socket-proxy
    restart: unless-stopped
    environment:
      CONTAINERS: 1      # read the container list
      POST: 0            # no changes allowed
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    ports:
      - "2375:2375"      # only reachable on your home network / VPN
```

In Atlas: address `http://<that-machine>:2375`.

### Portainer (access token)

1. In Portainer make a user for Atlas with **read-only** access.
2. Log in as that user → click the user name (top-right) → **My account** → **Access tokens** →
   **Add access token**. Copy it.
3. In Atlas: address `https://<portainer>:9443`, paste the token.

### TrueNAS (API key)

Easiest on SCALE 24.10+: **Connect TrueNAS with one command** (above). By hand:

1. TrueNAS → **Credentials** → **Users** → **Add**: user `atlas`, a password, Shell `nologin` →
   **Save**. Give it the **Read-Only Administrator** privilege (Credentials → Groups → Privileges,
   or the user's Roles box - the place depends on your TrueNAS version).
2. Make an API key for that user (**Credentials → Users → atlas → API Keys → Add** on newer
   versions; user icon top-right → **API Keys** on older ones). Copy it - it is shown once.
3. In Atlas: address `https://<truenas-ip>`, paste the key. Pick **TrueNAS runs inside** if it is a
   VM on your Proxmox.

Atlas shows each **pool** with its space and health, **SMB/NFS shares**, **apps**, and whether the
last **cloud sync, replication and snapshot** jobs worked.

- **Always `https://`.** TrueNAS 25.04 and newer throw away (revoke) a key that is sent over plain
  `http://`; Atlas refuses to send it that way. A revoked key: TrueNAS → **Credentials → Users →
  atlas → API Keys → Reset**, then **Replace key** in Atlas.
- TrueNAS 25.04 and newer are read through their new API (JSON-RPC over WebSocket), which works with
  the read-only key. Older TrueNAS (SCALE 24.10 and before, CORE) is read through the REST API.

**Which TrueNAS versions** - Atlas reads the version first and asks only what that version has:

| TrueNAS | How Atlas reads it | Apps shown | One-command setup | Tested |
|---|---|---|---|---|
| CORE 12-13.3 (and FreeNAS 11.3) | REST API v2.0 | jails and plugins, VMs | - (add the key by hand) | CORE 13.0 |
| SCALE 22.12-24.04 | REST API v2.0 | apps from Kubernetes ("chart releases") | - (add the key by hand) | SCALE 23.10 |
| SCALE 24.10 | REST API v2.0 | Docker apps | ✓ | 24.10 |
| 25.04 and 25.10 | new API (JSON-RPC over WebSocket) - works with the read-only key | Docker apps, VMs and containers | ✓ | 25.10 |
| 26 and newer | new API only (REST is removed) | Docker apps, VMs and containers | ✓ | follows 25.10 |

The TrueNAS item shows the edition, version and which API was used (**Read with**). On a version
not in the table Atlas still tries, and says the version is untested.

### Coolify (API token)

1. Coolify → **Settings** → make sure **API Access** is on.
2. **Keys & Tokens** → **API Tokens** → description `atlas`, tick only **read** → **Create**. Copy it.
3. In Atlas: address `http://<coolify-ip>:8000`, paste the token.

If the Coolify server is already on the map (found by Proxmox), its apps are placed **inside it**.

### Tailscale (OAuth client, read-only)

1. Open the Tailscale admin console → **Settings** → **OAuth clients** → **Generate OAuth client…**
2. Description `atlas`. Under **Scopes**, find **Devices → Core** and tick **Read** only →
   **Generate client**.
3. In Atlas: choose **Tailscale** in *…or choose the kind yourself*, paste the **Client ID** and
   **Client secret**, leave Tailnet as `-`.

Devices already on the map get their **100.x address** added; phones and laptops are added as new
items. Atlas warns before a device's **Tailscale key expires**.

### Cloudflare (API token)

1. dash.cloudflare.com → person icon (top-right) → **My Profile** → **API Tokens** →
   **Create Token** → **Create Custom Token**.
2. Add these permissions, all **Read**: Account → *Cloudflare Tunnel*; Account →
   *Access: Apps and Policies*; Zone → *Zone*; Zone → *DNS*. Pick your account and zones →
   **Create Token**. Copy it.
3. In Atlas: choose **Cloudflare** in *…or choose the kind yourself*, paste the token.
4. Optional: fill in **Your home's public IP** (search "what is my IP" from home). Then only DNS
   names pointing at your home are listed as doors into your homelab.

Every **public hostname** of a tunnel is matched to the app it points at, which is then marked
**public** (orange) on the map, with a note whether **Cloudflare Access** puts a login page in
front of it. Tunnel health (healthy / degraded / down) becomes a check. Only tunnels managed from
the Cloudflare dashboard show their hostnames.

**DNS names without a tunnel** (an A / AAAA record pointing at your home, with a port forward on the
router) are listed too, as public items. Names pointing at a private address (192.168.x, 10.x) are
left out. A name that is **not proxied** (grey cloud) gets a check *Home address hidden: no*, because
anyone can look up your home IP from it. Untick **Also read DNS records** in the source to skip this.

### Pi-hole 6 (app password)

1. Pi-hole admin → **Settings** → **Web interface / API** (switch to **Expert** top-right if
   needed) → **Configure app password** → copy it → **Enable new app password**.
2. In Atlas: address `http://<pihole-ip>` (copying the admin page address with `/admin` is fine too -
   Atlas removes it), paste the app password. Pi-hole 5 is not supported: update it with `pihole -up`.

Pi-hole has no read-only password, so Atlas keeps it encrypted, only reads the device list and
logs out after each scan. Devices go to the **Devices** page (left menu), not straight onto the
map. The first scan only learns what is there; after that you get a message for every **new
device**.

### CrowdSec (bouncer key, read-only)

1. On the machine that runs CrowdSec, as root: `cscli bouncers add atlas` (in Docker:
   `docker exec crowdsec cscli bouncers add atlas`). Copy the key - it is shown once.
2. The CrowdSec local API listens on port **8080**, often only on 127.0.0.1. If Atlas runs on
   another machine, set `listen_uri: 0.0.0.0:8080` under `api: server:` in
   `/etc/crowdsec/config.yaml` and restart CrowdSec (`systemctl restart crowdsec`). Keep that
   port closed to the internet.
3. In Atlas: address `http://<crowdsec-ip>:8080`, paste the key. Pick **CrowdSec runs inside** if
   you like.

A bouncer key can only **read** decisions. **Network & Security** then lists the addresses CrowdSec
blocks right now and why (`ssh-bf`, `http-probing`…). The big community blocklist is only counted,
not listed. Instead of a message per attacker you get **one summary a day**.

Each source has **Scan now**, **Edit** and **View log** buttons. Scans run every 5-15 minutes by
default; change *Scan every (minutes)* in the source's **Edit**.

---

## What Atlas checks

Open any item on the map: its **Checks** list shows what is fine (✓) and what needs a look (⚠).

| Check | Comes from | Warning / critical (change in **Settings → Health Checks**) |
|---|---|---|
| Answering, slow, down | Every address, every minute (HTTP or TCP) | slow above 2000 ms; down after 3 failed checks |
| Disk / pool space | Proxmox storage and containers, TrueNAS pools | 85% / 95% full |
| HTTPS certificate | Every `https://` address, twice a day | 14 days left / 3 days left |
| Backup age | Proxmox backups of every guest that a backup job includes | newest backup older than 48 hours |
| Last backup run | Proxmox backup tasks | failed |
| Pool health | TrueNAS | degraded / faulted |
| Sync, replication, snapshot jobs | TrueNAS | failed |
| Tunnel | Cloudflare | degraded / down |
| Device key | Tailscale | expires within 14 days / 2 days |
| Coolify can reach the server | Coolify | no |

A failing check turns the item's dot **yellow** with the reason, shows under **Needs a look** on
the dashboard, and sends an alert. When it is fine again, the alert clears by itself.

---

## Alerts on your phone

**Settings → Notifications → + Add channel.** Pick one, fill in the fields, click
**Send test message**, then **Save**.

| Channel | What you need |
|---|---|
| **ntfy** (easiest) | Install the ntfy app, tap **+**, subscribe to a topic name only you know - on the **same server** you type in Atlas (ntfy.sh, or your own). Your own server with logins: fill in **Username** and **Password** (or an Access token); that user must be allowed to send to the topic |
| **Telegram** | A bot token from @BotFather and your chat ID |
| **Discord / Slack** | A webhook URL from the channel's settings |
| **Gotify** | Server address and an app token |
| **Pushover** | User key and application token |
| **Email** | SMTP server, port, user, password (an *app password* for Gmail/Outlook) |
| **Webhook** | Any URL; Atlas sends JSON |
| **Apprise** | An Apprise API server - reaches 100+ services |

Under **What goes where** choose which events go to which channel (for example: *everything* to
ntfy, only *critical* to Telegram). **Quiet hours** hold non-critical alerts overnight and send one
summary in the morning. **Don't repeat** stops the same alert from being sent again for a while.

**Grouping:** alerts are collected and go out as **one message** per channel once the burst is over
(no new alert for a minute, at the latest after 3 minutes) -
*"Homelab: 2 down, 1 back, 1 other"* with the list inside - so a stopped container with 20 apps in it
is one push, not 21. A machine's down alert says what is wrong, where it runs and which apps are
inside it. Change the 3 minutes (or switch grouping off with 0) under **Settings → Notifications →
Collect alerts into one message for up to**.

Events: something is down / back up, new item found, item no longer found, "AI guess" reminder,
a source cannot be read / can be read again, disk or pool almost full, certificate expiring,
backup too old, backup or sync job failed, other check failed, new device on the network,
a workflow failed, a new open port on a machine, a login to Atlas from a new address,
repeated failed logins to Atlas.

---

## Ask Atlas (AI, optional)

Atlas works fully without AI. With AI it can:

- answer questions about your map (*"Which apps depend on the NAS?"*),
- add or change things from a plain sentence - always shown as a preview with **Apply** /
  **Edit first** / **Cancel**,
- write short descriptions for new items it found.

**Settings → AI Providers & Models → + Add provider:**

| Provider | Address | Key |
|---|---|---|
| **Ollama** (local, private) | `http://<ollama-machine>:11434` | none |
| **OpenAI-compatible** (OpenAI, OpenRouter, Groq, LM Studio, vLLM, LiteLLM, Open WebUI…) | the server's `/v1` address | API key |
| **Anthropic** | - | API key |
| **Google Gemini** | - | API key |

Type the address (`http://` is added if you leave it out) → **List models** → click one → **Save**.
Then click **Run preflight** - it checks the address, the key, lists the models and sends one tiny
test message. A big local model (e.g. 27B) can take a few minutes to load the first time; Atlas
waits up to 4 minutes. Then tick **Use AI** at the top → **Save**.

A slow answer? Click the **minimize** button (top right of the chat) to put it away and keep working. The round button
says **Thinking…** while it waits, then **Answer ready** with a red dot - click it to read the answer.

**AI Guesses** (bottom of the same page) sets what happens to things Atlas finds by itself: after how
many days they are confirmed automatically, when you get a reminder, and what the AI may suggest.
This works even with AI turned off.

The chat lives only in the open browser tab: reloading the page starts a new one, and Atlas does
not store the conversation. In demo mode Ask Atlas gives made-up answers so you can see how it works.

**Local only** (on by default): Atlas refuses to send your map to any provider that is not on your
own network. Untick it only if you are happy to use a cloud AI.

Every change made with AI is recorded in **Changes** as made by the AI model *and* confirmed by you.

---

## Machines with no API (atlas-agent)

For a VM, an LXC, a Windows PC, a Raspberry Pi or a VPS that Proxmox, Docker or Portainer can't
describe. The agent is a short, readable script (bash on Linux, PowerShell on Windows). It **only
reports** - Atlas cannot send it commands.

**Linux:** the quickest way is **Settings → Agents → One Linux machine** (see
[the easy way](#the-easy-way-one-command-proxmox-truenas-and-any-linux--docker-machine)). By hand (and for Windows):

1. In Atlas: **Settings → Agents → By hand (Windows too)**. Type a name → **Make the install command**.
   Copy the command - it holds the machine's key and is shown only once.
2. On the machine:
   - **Linux** (Debian, Ubuntu, Proxmox guests, Raspberry Pi OS - needs systemd and curl): open a
     terminal (Proxmox: click the guest → **Console**) and paste the command. It looks like:

     ```bash
     curl -fsSL http://<atlas>:8080/agent/install.sh | sudo ATLAS_URL=http://<atlas>:8080 ATLAS_TOKEN=atl_… bash
     ```

   - **Windows 10 / 11**: Start menu → type **PowerShell** → right-click → **Run as administrator**
     → paste the Windows command.
3. Within a minute the machine is on the map - as an **AI guess** if Atlas didn't know it, or with
   its details added if it did (same name or IP, e.g. a Proxmox guest).

What it reports every minute, and the checks it adds:

| Reported | Check |
|---|---|
| CPU, memory, every disk | disk warning / critical (same levels as Settings → Health Checks) |
| Failed services (systemd; Windows automatic services that are stopped) | any failed |
| Docker containers - each becomes **its own item** under the machine, with its published port | unhealthy or restarting |
| Pending updates (checked hourly) | security updates waiting; restart needed |
| Who is logged in, open ports | a **new open port** sends an alert |
| Scheduled jobs: systemd timers and cron (Linux), Task Scheduler (Windows) - the ones every system has (apt-daily, logrotate…) are left out | a job whose last run failed; each job is also suggested as a **workflow** and listed on the **Scheduled Jobs** page |
| Kernel messages about disks, USB, file systems and memory (last 24 h, agent 1.4.0) | shown on the machine, added to the alert of anything on it that goes down, and given to Ask Atlas as evidence |
| When each disk was last connected (`/dev/disk/by-id`, agent 1.4.0) | **a disk that dropped and came back** while the machine kept running (a USB cable, hub or enclosure), and a disk that is gone |
| Heartbeat | no report for 3 minutes → the agent check fails (machine "down" if only the agent watches it) |

| Task | Linux | Windows (PowerShell as administrator) |
|---|---|---|
| See the report it sends | `atlas-agent print` | `& "$env:ProgramData\AtlasAgent\atlas-agent.ps1" -Mode print` |
| Is it running? | `systemctl status atlas-agent` | Task Scheduler → **Atlas agent** |
| Remove it | `curl -fsSL http://<atlas>:8080/agent/install.sh \| sudo bash -s uninstall` | `Unregister-ScheduledTask -TaskName 'Atlas agent' -Confirm:$false; Remove-Item -Recurse "$env:ProgramData\AtlasAgent"` |

The Linux agent runs as root so it can see every disk, service, container and port; it only runs
read commands (`df`, `systemctl --failed`, `docker ps`, `who`, `ss`, `systemctl list-timers`, reading
the crontabs, `journalctl -k`, the dates of `/dev/disk/by-id`, a dry-run update check).

**Put the agent on the Proxmox host too** (Connect Proxmox with one command offers it): then, when a
VM stops because a disk under it dropped, the alert says so - e.g. *"TrueNAS (VM 100) - paused
(io-error)"* followed by the host's kernel errors and *"disk usb-… (sdc) was connected again at 13:20"*.
Atlas reads Proxmox's real VM state (`qmpstatus`), so a VM that Proxmox paused after a disk error is
**down**, not "running".
Revoke a machine's key in **Settings → Agents** to stop its reports.

### Update the agent

When Atlas has a newer agent, **Settings → Agents** says so and marks the machines with **UPDATE**.
On the machine, as root (it keeps its key):

```bash
curl -fsSL http://<atlas>:8080/agent/install.sh | bash -s update
```

**Or let agents update themselves:** tick **Let Linux agents update themselves** in **Settings →
Agents**. An agent 1.3.0 or newer then fetches the new script from Atlas after its next report,
checks it against the SHA-256 checksum Atlas announces (and that it is valid bash), replaces itself
and restarts - its key and settings stay. To keep one machine as it is, add `ATLAS_AUTO_UPDATE=0` to
its `/etc/atlas-agent.env`. Agents older than 1.3.0, and Windows agents, need the command once.

For a Proxmox container, from the Proxmox host Shell: `pct exec 104 -- bash -c "curl -fsSL http://<atlas>:8080/agent/install.sh | bash -s update"`.
Running any setup command on a machine that already has the agent removes the old one first, so
you never need to uninstall by hand.

**"Atlas refused this machine's key"** - after Atlas was reinstalled (or the key revoked), the agent
says so in its log and tries again every 10 minutes, and **Settings → Agents** lists those machines.
Run **One Linux machine** (or **All containers**) again on them.

---

## Network & Security

**Network & Security** (left menu) brings together:

- **Reachable from the internet** - every public item (tunnel hostnames, and DNS names pointing at
  your home), its public address, whether a login page (e.g. Cloudflare Access) is in front, its
  certificate and what it goes through.
- **Open ports on your machines** - from the agents (which program listens on which port, and
  whether the whole network can reach it or only the machine itself), plus the ports that sources
  report for apps (TrueNAS apps, Docker/Portainer, Coolify). A **Seen by** column says where each
  came from. Proxmox itself cannot see ports inside a guest: put the agent in the guest for that.
- **Who is logged in** - to Atlas (and from where) and SSH / console logins on machines with the
  agent. Logins inside apps (Jellyfin, the Proxmox web page…) are kept by each app and not read.
- **Devices on the network** - counts from Pi-hole and Tailscale (add Pi-hole as a source to see
  them), with a link to the Devices page.
- **Blocked by CrowdSec** - the addresses your CrowdSec blocks right now and why (add CrowdSec as a
  source). Atlas never unblocks or blocks anything itself.
- **Security events** - failed logins, a login from a new address, new devices, new open ports,
  expiring certificates, and a daily summary of new CrowdSec blocks.

---

## Tasks

**Tasks** (left menu) is a numbered to-do list that lives next to the map.

- **New task** → type it, pick a **Group** (e.g. Proxmox, Media - pick one or type a new one), who
  and when, tick the items it is about, and choose **Put it at number** to slot it in - the tasks
  below move down by one. Leave the number empty to add it at the end.
- With groups, the list shows each group under its own heading; pick a group at the top to see only
  that one. **Groups & People** renames or removes a group or a person on every task at once.
- Tick the box (or pick **Done**) when it's finished. Done tasks **stay in their place**.
- The tabs at the top count each status - **All**, **Open**, **Doing**, **Blocked** (when there are
  any) and **Done** - click one to see only those.
- **The number is the priority** - 1 = do first. There are no priority levels on purpose: one
  order, not two. Move a task **up or down** with ↑ / ↓, by **dragging** the ⠿ handle onto another
  row (desktop), or with ✎ → **Move to number**.
- **Search** (box at the top) looks in titles, notes, source, group and who - every word you type
  must match.
- **Notes are shown in full** (very long ones fold after 6 lines, with *Show all*).
- **Source** - a doc path, issue or PR link, kept apart from the notes. Point at the document;
  don't copy it into the task.
- **Must be done first** (in ✎ Edit) - the tasks this one waits for. The row then says
  *"Waiting for #12"* (click it to jump there); when they are all done it says **Ready** and offers
  **Move to To do**. Atlas refuses loops (a task can never end up waiting for itself).
- **Check this task** - when an item a task is about changes on the map (a new version, a new
  setting, it vanished) *after* the task was last touched, the row gets an orange note saying what
  changed. Look, then click **Still right** (or edit the task). Done tasks are never flagged.
- **Export** → **Markdown** (to read anywhere, Gitea/GitHub show it nicely) or **CSV** (Excel,
  Google Sheets - and it goes straight back in with **Import CSV**, links between tasks included).
- Each item's panel on the map shows its open tasks and an **Add task** button.
- AI agents can use `list_tasks` (with `query` to **search before adding**, so they don't add
  duplicates), `add_task`, `update_task`, `move_task` and `export_tasks` over
  [MCP](#connect-an-ai-agent-mcp) - so an assistant can tick off what was done at the end of a session.
- The Markdown export (`homelab-map.md`) includes the task list.

---

## Import what you already have

Already keep an inventory or a to-do list in a spreadsheet? Save it as CSV (Excel: **File → Save
As → CSV**; Google Sheets: **File → Download → Comma-separated values**), then:

- **Settings → Data & Git → Import items (CSV)** - columns named like *Name, Type, ID/VMID, IP,
  Port, URL, Category, Inside (parent), Access, Description*.
- **Tasks → Import CSV** (or Settings → Data & Git → Import tasks) - columns named like *#, Task
  (or Title), Status (or Done), Owner, Due, Notes*.

Atlas shows which columns it understood and what it will add **before** anything changes. Rows
that are already in Atlas (same name / title) are skipped, so importing twice is safe. Imported
items are marked as added by you.

---

## Connect an AI agent (MCP)

Atlas has an **MCP endpoint**, so AI agents can use your live map as a tool.

1. **Settings → Users & Access → New token.** Name it after the agent (e.g. `claude`), role
   **propose** (can read and suggest) or **read** (can only read) → **Create** → copy the token.
2. Add Atlas to the agent as an MCP server of type **Streamable HTTP**:
   - Address: `http://<atlas-address>:8080/api/mcp`
   - Header: `Authorization: Bearer atl_…` (your token)

   Claude Code, in one command:

   ```bash
   claude mcp add --transport http atlas http://<atlas-address>:8080/api/mcp --header "Authorization: Bearer atl_…"
   ```

   Open WebUI and other agents: add an MCP / tool server with the same address and header (the
   menu name depends on the app and its version).

| Tool | What the agent can do | Token role |
|---|---|---|
| `map_summary` | How many items, what is down or needs a look, active alerts | read |
| `search_items`, `get_item` | Find things; everything about one item incl. its checks | read |
| `list_alerts`, `list_workflows`, `list_devices` | Alerts, workflows with their last run, devices on the network | read |
| `report_workflow_step` | Light up a workflow step (running / done / failed) | read |
| `propose_item`, `propose_link` | Suggest a new item or line - it waits as an **AI guess** | propose |

The agent can never start, stop or change your servers - Atlas itself can't.

---

## Workflow runs

Each workflow keeps its last 30 runs (**Workflows → Runs**). A script reports each step:

```bash
# step numbers start at 0; "done" on the last step finishes the run; "failed" raises an alert
curl -X POST -H "Authorization: Bearer atl_…" -H "content-type: application/json" \
  -d '{"step": 0, "status": "running", "message": "Backup started"}' \
  http://<atlas-address>:8080/api/flows/nightly-backup/event
```

Atlas also **suggests workflows** from what it finds - a Proxmox backup job and the guests it
saves, a **timer or cron job** on a machine with the agent (and the items its command talks to, by
address or name), a Coolify app and the git server it builds from, Watchtower and the containers it
updates. A workflow from a scheduled job shows its **next run** and whether the last run failed.
They wait on the **AI Guesses** page: **Keep**, **Play** or **Remove**.

### Let Atlas learn a workflow

No workflow yet? A script can just name its job and say what happens. Atlas groups the steps into
runs (a run ends with `done`, `failed`, or 30 minutes of quiet), and after **3 runs with the same
steps** it suggests the workflow, already filled in. On a machine with the agent:

```bash
atlas-agent event "Nightly photo sync" "Copying new photos"              # step on this machine
atlas-agent event "Nightly photo sync" "Saved on the NAS" running nas     # step on another item (name, ID or IP)
atlas-agent event "Nightly photo sync" "Finished" done                    # or: failed
```

Windows: `& "$env:ProgramData\AtlasAgent\atlas-agent.ps1" -Mode event -Job "Nightly copy" -Message "Copying" -Status running`.
From anywhere else, with an agent or **write** token:

```bash
curl -X POST -H "Authorization: Bearer atl_…" -H "content-type: application/json" \
  -d '{"job": "Nightly photo sync", "message": "Saved on the NAS", "item": "nas"}' \
  http://<atlas-address>:8080/api/activity
```

**Workflows → Learning from your scripts** shows each job and how many matching runs it has.
Once the workflow exists, the same commands light it up live and fill its run history.

---

## Wall tablet, iPad and phone

### Install as an app

| Device | How |
|---|---|
| **PC (Chrome / Edge)** | Click the install icon at the right of the address bar → **Install** |
| **iPad / iPhone (Safari)** | Share button → **Add to Home Screen** |
| **Android (Chrome)** | ⋮ menu → **Add to Home screen** / **Install app** |

On phones the left menu becomes a bottom bar (Map, Dashboard, Flows, Alerts, More). Everything
works with touch: tap for details, pinch to zoom the map, drag to move it.

### Wall tablet (kiosk)

1. Make a dashboard for the tablet: **Dashboard** → **+ New** → pick **Kitchen** → **Create**.
   Click **Add widget** to add more, **Edit dashboard** to drag them around. Tiles that only make
   sense once (app tiles, clock, storage…) show **Added** when they are already on that dashboard;
   notes, links, workflows, category lists, server load and custom tiles can be added again.
2. **Settings → Dashboards & Widgets.** On that dashboard set:
   - **Rotate** - swap to other dashboards every N seconds,
   - **Night mode** - dark between two times (for example 22:00 to 06:30),
   then click **Save**.
3. Click **Make a kiosk link**. Copy the link.
4. Open the link on the tablet → add it to the home screen → open it from there (full screen).

A kiosk link can only **look** - it cannot change anything, and you can revoke it in
**Settings → Users & Access**. Older tablets: tap **Lite mode** at the bottom to turn off
animations.

---

## Your data, git history and backups

Where the two folders are:

| Installed with | `data/` (your map) | `config/` (keys, users, logs) |
|---|---|---|
| A, B, D (`install.sh`) | `/var/lib/atlas/data` | `/var/lib/atlas/config` |
| C (Docker) | `./data` next to `docker-compose.yml` | `./config` |
| E (`npm start`) | `./data` | `./config` |

```
data/                    ← your map (safe to read and edit, can be a private git repo)
├── categories.yaml
├── types.yaml
├── sites.yaml
├── links.yaml
├── dashboards.yaml
├── sources.yaml         ← addresses only, never keys
├── notify-channels.yaml ← never keys
├── notify-rules.yaml
├── ai-providers.yaml    ← never keys
├── settings.yaml
├── ignored.yaml         ← things you rejected, so they don't come back
├── tasks.yaml           ← the to-do list
├── nodes/<id>.yaml      ← one file per item
└── flows/<id>.yaml      ← one file per workflow

config/                  ← private: back it up, never publish it
├── secrets.enc          ← all keys and passwords, encrypted (AES-256-GCM)
├── secret.key           ← the encryption key (unless you set ATLAS_SECRET_KEY)
├── users.json, sessions.json, tokens.json
├── audit.jsonl          ← who changed what
├── metrics.json         ← uptime history
├── devices.json         ← devices seen on your network (Pi-hole)
└── logs/                ← System log, one file per day
```

Edited a YAML file by hand? Check it: `npm run validate -- /var/lib/atlas/data` (or `./data`).
The formats are written down as JSON Schema in [`schemas/`](schemas/).

Every item records **who** made and last changed it (`created_by`, `updated_by`): you
(`user:<name>`), a scan (`system:collector:proxmox`), an AI (`ai:ollama:<model>`) or an API token
(`token:<name>`).

### Git history of every change (optional)

**Settings → Data & Git** → tick **Commit every change**. To copy it to another server too, tick
**Push to a remote repository** and fill in the address (for example a **private** repo on your
own Gitea), user name and access token. Every change becomes a commit
within a few seconds, with the person or system that made it in the commit message.

> Keep the data repo **private**. It describes your network.

### Backups

**Settings → Backup & Restore → Download backup.** Leave the passphrase empty to leave keys out,
or type one to include all keys (encrypted with it). **Restore** keeps a copy of the current data
next to it before replacing anything.

Also: **Settings → Data & Git → Export** gives a Markdown page of your whole homelab
(`homelab-map.md`) and a CSV inventory that opens in Excel or Google Sheets.

---

## Security

- **Read-only.** Use read-only keys (the steps above). Atlas never changes your homelab.
- **Keys are encrypted** in `config/secrets.enc` and are never written to `data/`, git, logs or
  exports. The System log replaces any key with `••••`.
- **Who can open it:** the Docker install answers only on its own machine until you change the
  ports line; the LXC / `install.sh` install answers on your home network (it has its own container).
  The first visit always asks for the owner account, so finish setup right after installing.
- **Do not put Atlas on the internet.** Reach it from outside over a VPN (Tailscale, WireGuard).
  If you put it behind a reverse proxy, set `ATLAS_TRUST_PROXY=1`.
- **Accounts:** owner, editor (can change the map) and viewer (look only). Passwords are hashed
  with scrypt; 5 wrong tries in 10 minutes blocks that address for a while.
- **API tokens** (Settings → Users & Access) can be *read*, *propose* (suggestions only, shown as
  AI guesses), *write* or *kiosk*.

Found a security problem? See [SECURITY.md](SECURITY.md).

---

## Troubleshooting

Start with **Settings → System Log**. Red lines are errors - click one for details and a
plain-language hint. Every red **Error** badge in Atlas has a **View log** button that opens the
log already filtered. Need more detail for one part? **Log settings and debug** → turn on debug
for that part (it switches itself off after an hour).

| You see | Usually means | Do this |
|---|---|---|
| `401` / `403` on a source | Wrong key, or the key has no permission | Make the token again; check the PVEAuditor permission on path `/` |
| `ECONNREFUSED` | Nothing listening at that address/port | Check the port; is the app running? |
| `ENOTFOUND` | The name can't be found | Use the IP address instead |
| TrueNAS: **HTTP 403** | TrueNAS 25.04+ refuses read-only keys on its old REST API | Update Atlas to 0.9.2 or newer (it uses TrueNAS's new API) |
| **DNS lookup failed** (`EAI_AGAIN`) | The Atlas machine could not look up a name for a moment | Usually clears on the next scan. If it repeats: Proxmox → the Atlas container → **DNS**, and check your DNS server (e.g. Pi-hole) is up |
| `git clone` says *No such file or directory* | An old copy of these instructions had a placeholder in angle brackets instead of the address | Use `git clone https://github.com/half-freeze/atlas.git /root/atlas` |
| No **Update now** button in Settings → System | Installed before 0.9.1, or with `install.sh` | Run the one command shown there once (see [Update Atlas](#update-atlas)) |
| `certificate` error | Self-signed HTTPS certificate | Untick **Verify HTTPS certificate** on that source |
| `timeout` | Firewall or wrong network | Can the Atlas machine reach that address? |
| Everything "unreachable" | The host above them is down | Look at the host first |
| Map empty after adding a source | Scan not run yet | Click **Scan now** on the source |
| The page still shows the old version after an update | The browser kept the old files | **Ctrl+F5**; if needed **F12** → **Application** → **Storage** → **Clear site data** |
| A setup command says *SSL certificate problem* | The command has the Proxmox address (`https://…:8006`) instead of Atlas's | Make a new command with Atlas's address (`http://…:8080`) |
| An app tile says it **wants a key** | The app answered but Atlas has no key for it | Click **Add the key** on the tile and paste the app's API key (see Help → Dashboards & App Tiles) |
| An app tile says **Nothing answers** | Wrong address or port | Use `http://IP:port` with the app's port, nothing after it |
| AI preflight: `UND_ERR_HEADERS_TIMEOUT` | The model is still loading or too slow | Run preflight again in a minute, or pick a smaller model |
| An agent machine says **No report** after reinstalling Atlas | The new Atlas does not know its key | Run **Settings → Agents → One Linux machine** on it again |
| Copy buttons do nothing | Old version on plain `http://` | Update to 0.6.2 or later, or select the text and press Ctrl+C |
| TrueNAS setup command: *This TrueNAS has no roles* | TrueNAS CORE, or SCALE older than 24.10 | Add the TrueNAS source by hand (Settings → Sources → Add source by hand) |
| TrueNAS setup command: *sudo: a password is required* / nothing happens | sudo waits for your TrueNAS admin password | Type it (nothing shows while typing) and press Enter |
| CrowdSec: *refused the key (HTTP 403)* | Wrong or deleted bouncer key | `cscli bouncers add atlas2` and paste the new key |
| CrowdSec: `ECONNREFUSED` | The local API only listens on 127.0.0.1 | Set `listen_uri: 0.0.0.0:8080` in `/etc/crowdsec/config.yaml`, restart CrowdSec |
| An agent does not update itself | Self-update is off, the agent is older than 1.3.0, or `ATLAS_AUTO_UPDATE=0` is set | Tick it in Settings → Agents; run the update command once on older agents |
| A learned workflow never appears | The runs differ (another item, or a step without one) or did not finish with `done` | Workflows → *Learning from your scripts* shows the matching-run count |
| `docker compose up` stops at `apk add` with *DNS: transient error* | Docker could not reach the internet for a moment | Run `docker compose up -d --build` again |
| Page doesn't open after `install.sh` | Service not running | `systemctl status atlas`, then `journalctl -u atlas -n 50` |
| `proxmox-lxc.sh`: *Storage 'local-lvm' not found* | Your disk storage has another name | `pvesm status`, then `STORAGE=<name> bash scripts/proxmox-lxc.sh` |
| `proxmox-lxc.sh`: *has no internet* | Wrong bridge, IP or gateway | Remove that container, run again with the right `BRIDGE` / `IP` / `GW` |

---

## Configuration reference

Almost everything is set in the web page. These environment variables are the only other
settings. Put them in **`/etc/atlas/atlas.env`** (installed with A, B or D - then
`systemctl restart atlas`) or in **`.env`** (Docker - then `docker compose up -d`).

| Variable | Default | Meaning |
|---|---|---|
| `ATLAS_DEMO` | `0` | `1` = demo mode with a made-up homelab |
| `ATLAS_HOST` | `127.0.0.1` (`0.0.0.0` in Docker and `install.sh`) | Address to listen on |
| `ATLAS_PORT` | `8080` | Port |
| `ATLAS_DATA_DIR` | `./data` (`/data` in Docker, `/var/lib/atlas/data` with `install.sh`) | Map folder |
| `ATLAS_CONFIG_DIR` | `./config` (`/config` in Docker, `/var/lib/atlas/config` with `install.sh`) | Keys, users, logs |
| `ATLAS_SECRET_KEY` | *(made for you)* | 64 hex characters; encrypts saved keys |
| `ATLAS_TRUST_PROXY` | `0` | `1` when behind a reverse proxy |
| `ATLAS_PUBLIC_URL` | - | The address other machines use to reach Atlas, e.g. `http://192.0.2.20:8080`; fills in the one-command setup |
| `ATLAS_SOURCE_URL` | `https://github.com/half-freeze/atlas` | The source code (linked under Help; also where Settings → System looks for new versions unless you set another address there) |
| `ATLAS_DEMO_DIR` | `./.demo` | Where demo mode keeps its throw-away data |
| `ATLAS_HOME` | `~/.homelab-atlas` (npm installs only) | Folder for `data`, `config` and `.demo` when installed with npm |
| `ATLAS_UPDATE_SOURCE` | the address the code was cloned from | Only for `proxmox-lxc.sh` / `install.sh`: where **Update now** downloads from (locked in `/etc/atlas/update-source`) |

### API

Everything the web page does goes through a JSON API under `/api`. Make a token in
**Settings → Users & Access → API tokens** and send it as `Authorization: Bearer atl_…`.

```bash
curl -H "Authorization: Bearer $ATLAS_TOKEN" http://localhost:8080/api/state
curl -H "Authorization: Bearer $ATLAS_TOKEN" http://localhost:8080/api/export/map.md
curl -H "Authorization: Bearer $ATLAS_TOKEN" "http://localhost:8080/api/tasks?q=truenas"   # search tasks
curl -H "Authorization: Bearer $ATLAS_TOKEN" http://localhost:8080/api/tasks/export.md      # or export.csv
```

Health check for Docker or monitoring: `GET /healthz` → `{"ok":true}`.

How it is built: **[docs/architecture.md](docs/architecture.md)**.

---

## Roadmap

**0.1 - foundation:** map, topology, workflows, Proxmox + Docker + Portainer, health checks,
alerts, Ask Atlas, dashboards, kiosk, PWA, System and Audit logs, backups.

**0.2 - more sources and checks:** TrueNAS, Coolify, Tailscale, Cloudflare Tunnel,
Pi-hole; disk / pool, certificate, backup-age and job checks; Devices page.

**0.3 - agents and apps:** MCP endpoint for AI agents, workflow run history and
alerts, workflows found automatically, app tiles for Jellyfin, Immich, Home Assistant, Mealie, Grocy
and Sonarr/Radarr.

**0.4 - machines and security:** atlas-agent for Linux and Windows, Network &
security page, new-port and new-login alerts.

**0.5 - tasks and import:** Tasks module, CSV import of items and tasks, JSON
Schema for every data file (`npm run validate`), guide for writing new sources, Tailscale Serve
instructions.

**0.6 - one-command setup:** Proxmox and agents set up with one pasted command, Docker containers
from the agent as items, well-known apps sorted into groups, folding container lists, version and
update check, searchable Help, paged Changes and Alerts, clearer app tiles.

**0.7 - agents grown up:** topology lines for storage and GPU, the agent in every
container of a Proxmox host at once, agent updates and clean reinstalls, old-key detection, task
groups, ports from TrueNAS apps, end-to-end test (`npm run test:e2e`).

**0.8 - learns by itself:** TrueNAS one-command setup, scheduled jobs (timers, cron,
Task Scheduler) as checks and workflows, workflows learned from repeated runs, agents that update
themselves, CrowdSec, Cloudflare DNS names as public doors.

**0.9 - a setup guide, Tasks that remember why, ready-made packages (this release):** a guide that
points at each button on a fresh install, task search, *must be done first*, *check this task*,
source links and export, the npm package and the container image published with every release,
Ask Atlas that can be minimized, network errors in plain words.

**Next:**

- More sources: Home Assistant, UniFi / OPNsense / pfSense, Proxmox Backup Server, Kubernetes,
  Uptime Kuma import
- More NAS and home-server systems: **Unraid**, **Synology DSM**, **QNAP**, **OpenMediaVault**,
  **CasaOS** and **XigmaNAS** - disks and pools with health and space, shares, apps / containers and
  VMs, and backup / sync jobs, each with a read-only key and a one-command setup where the system allows it.
  Each one checks the system's version first and uses the right API for it, with a table of
  supported versions and a test for every API generation (like TrueNAS above).
  Until then, the atlas-agent already reports disks, Docker containers and scheduled jobs on the
  Linux-based ones (Unraid, OpenMediaVault, CasaOS)
- History charts for disk space and certificates
- More app tiles (Plex, qBittorrent, Uptime Kuma, Paperless-ngx, Frigate)
- Multiple sites (home + a VPS) on one map
- Outgoing traffic per machine (new destinations, upload spikes)
- Logins inside apps (Jellyfin sessions, failed logins on Proxmox / TrueNAS / Gitea)
- Webhooks and Gitea Actions as workflows
- Translations (the interface is ready for them)

---

## Contributing

Bug reports and pull requests are welcome - see [CONTRIBUTING.md](CONTRIBUTING.md). Please sign
your commits (`git commit -s`).

```bash
npm install
npm run demo          # start the demo on http://127.0.0.1:8080
npm test              # unit tests, with fake Proxmox, Portainer, TrueNAS, Pi-hole… servers
npm run test:e2e      # starts Atlas for real next to fake systems and drives it like the web page
npm run check:privacy # make sure no private IPs, names or keys slipped in
npm run validate -- examples/demo-data   # check data files against schemas/
npm run check:release # version, badge, CHANGELOG, Roadmap and pictures all match
```

New here? **[docs/where-is-what.md](docs/where-is-what.md)** says what every file is for and which
ones to open for a given change. **[docs/RELEASING.md](docs/RELEASING.md)** is the checklist of what
to update for every version - the README, Help, screenshots and CHANGELOG included.

Want Atlas to read another system? **[docs/collectors.md](docs/collectors.md)** shows how to
write a source (collector) in one small file, with a test.

Atlas is plain JavaScript with **no build step**: Node.js on the server, ES modules in the
browser. Edit a file and refresh.

---

## Licence

[GNU Affero General Public License v3.0](LICENSE). You can use, change and share Atlas freely. If
you run a changed version for other people over a network, you must offer them its source code
(set `ATLAS_SOURCE_URL` so the Help page links to it).

Fonts: Inter, Marcellus and JetBrains Mono under the SIL Open Font License (see `web/fonts/`).
