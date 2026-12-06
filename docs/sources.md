# Sources - how Atlas finds things

A **source** is a system Atlas reads to fill the map by itself. Every source uses a
**read-only** key: Atlas can look, never change.

Add one: **Settings → Sources → Add source by hand** (or **Connect Proxmox / TrueNAS with one command**) → paste the address → **Detect** → follow
**How to make a read-only key** → paste the key → **Test connection** → **Save**.

| Source | Finds | Key |
|---|---|---|
| Proxmox VE | hosts, VMs, LXC containers, storage, backup jobs, tags, notes, IPs | API token with the PVEAuditor role |
| Docker | containers, images, published ports, compose project | none - through a read-only socket proxy |
| Portainer | containers on every environment Portainer manages | access token of a read-only user |
| TrueNAS | pools (space, health), SMB/NFS shares, apps / jails, VMs, sync / replication / snapshot job results - CORE 12-13 and SCALE 22.12-26 ([versions](#truenas-api-key)) | API key of a Read-Only Administrator (one command on SCALE 24.10+) |
| Coolify | servers, applications, services, databases, web addresses, health | API token with only "read" |
| Tailscale | devices, 100.x addresses, connected or not, key expiry | OAuth client with only Devices: Core - Read |
| Cloudflare | tunnels and their health, public hostnames → which app, DNS names pointing at your home, Cloudflare Access login | API token with Read permissions |
| Pi-hole 6 | devices on your network (IP, name, maker, last seen) → Devices page | app password |
| CrowdSec | addresses blocked right now and why → Network & Security | bouncer key (read-only) |

Sources that describe something already on the map **add details to it** instead of making a copy:
a Tailscale device with the same name or IP as a Proxmox guest, a Cloudflare hostname pointing at
an app's IP and port, a Coolify server that is also a Proxmox VM.

More sources are planned (see the README roadmap). Anything else can be added by hand
(**Map → + Add item**), with **Ask Atlas**, or by your own script through the API.

---

## Proxmox VE

**One command (easiest):** Settings → Sources → **Connect Proxmox with one command**. Paste the
command in the Proxmox host **Shell** (node name → **>_ Shell**). The script
(`agent/setup-proxmox.sh`, served at `/setup/proxmox.sh`) runs `pveum` to make `atlas@pve`, give it
**PVEAuditor** on `/`, make the token `atlas@pve!atlas` (privilege separation off) and send it to
`POST /api/setup/register` with the one-time code. Atlas then adds the source, or replaces the key
if that Proxmox address is already a source. Nothing else is changed on the host.

**By hand:**

### Make the read-only token

1. Proxmox web page → **Datacenter** (top of the left tree) → **Permissions** → **Users** → **Add**.
   - User name: `atlas`
   - Realm: *Proxmox VE authentication server*
   - **Add**
2. **Datacenter → Permissions → API Tokens → Add.**
   - User: `atlas@pve`
   - Token ID: `readonly`
   - **Untick** *Privilege Separation* (so the token gets the user's permissions)
   - **Add** → copy **Token ID** (`atlas@pve!readonly`) and **Secret**. The secret is shown once.
3. **Datacenter → Permissions → Add → User Permission.**
   - Path: `/`
   - User: `atlas@pve`
   - Role: **PVEAuditor**
   - Propagate: ticked
   - **Add**

### In Atlas

- Address: `https://<proxmox-ip>:8006`
- Token ID and Secret: paste them
- **Verify HTTPS certificate:** leave off for the self-signed certificate Proxmox makes by default
- **Scan every (minutes):** 5

With a cluster, add **one** node's address - Atlas reads the whole cluster.

### Make the map smarter from Proxmox

| In Proxmox (VM/CT → Summary → Notes, or the tag pencil) | Atlas |
|---|---|
| A tag matching a category, e.g. `media` or `cat-media` | puts it in that category |
| Tag `public` | reachable from the internet (orange) |
| Tag `tailscale` or `vpn` | reachable over VPN only |
| Notes text | its description |
| QEMU guest agent installed and enabled | reads the VM's IP addresses |

Items that are **stopped** in Proxmox show as *off on purpose*, not as down.

---

## Docker

Atlas never takes the raw Docker socket - that would allow full control of the machine. Instead
run a small read-only proxy next to Docker:

```yaml
services:
  docker-proxy:
    image: tecnativa/docker-socket-proxy
    restart: unless-stopped
    environment:
      CONTAINERS: 1
      POST: 0
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    ports:
      - "2375:2375"
```

Publish port 2375 only on your home network or VPN, **never** to the internet.

In Atlas: address `http://<docker-machine>:2375`. No key.

Set **These containers run inside** to the VM or LXC that runs Docker, so its containers appear
inside it on the map. (Portainer has the same setting.)

---

## Portainer

1. In Portainer create a user for Atlas with read-only access
   (Business Edition: role **Read-only user**; Community Edition: a standard user that is given
   access to the environment).
2. Log in as that user → click the user name (top-right) → **My account** → **Access tokens** →
   **Add access token** → copy it.
3. In Atlas: address `https://<portainer>:9443` (or `http://…:9000`) and paste the token.

Atlas reads every environment Portainer manages.

---

## TrueNAS (API key)

**One command (SCALE 24.10 or newer):** Settings → Sources → **Connect TrueNAS with one command** →
copy → TrueNAS **System → Shell** → paste → Enter → type your admin password once (sudo). It makes a
user `atlas` that cannot log in, gives its group the built-in **READONLY_ADMIN** role (privilege
*Atlas read-only*), makes its API key and sends it to Atlas with the one-time code.

**By hand:**

1. TrueNAS → **Credentials** → **Users** → **Add**: user `atlas`, a password, Shell `nologin` →
   **Save**. Give it the **Read-Only Administrator** privilege (Credentials → Groups → Privileges,
   or the user's Roles box - the place depends on your TrueNAS version).
2. Make an API key for that user (**Credentials → Users → atlas → API Keys → Add** on newer
   versions; user icon top-right → **API Keys** on older ones). Copy it - it is shown once.
3. In Atlas: address `https://<truenas-ip>`, paste the key. Pick **TrueNAS runs inside** if it is a
   VM on your Proxmox.

Atlas shows each **pool** with its space and health, **SMB/NFS shares**, **apps**, and whether the
last **cloud sync, replication and snapshot** jobs worked.

**Versions.** Atlas reads `system.info` first and picks the API and calls from the version:

| TrueNAS | API | Apps | VMs | One-command setup | Test (`test/sources.test.js`) |
|---|---|---|---|---|---|
| FreeNAS 11.3, TrueNAS CORE 12-13.3 | REST v2.0 | `/jail` (jails, plugins) | `/vm` | - | CORE 13.0 |
| SCALE 22.12-24.04 | REST v2.0 | `/chart/release` (Kubernetes) | `/vm` | - | SCALE 23.10 |
| SCALE 24.10 | REST v2.0 | `/app` (Docker) | `/vm` | ✓ | 24.10 |
| 25.04, 25.10 | JSON-RPC over WebSocket `wss://…/api/current` | `app.query` | `vm.query` + `virt.instance.query` | ✓ | 25.10 (REST answers 403 to the read-only key) |
| 26+ | JSON-RPC only (REST removed) | `app.query` | `vm.query` | ✓ | follows 25.10 |

- 25.04+ revokes an API key sent over plain `http://` - Atlas refuses to send it.
- If the WebSocket does not open on 25.04+ (a reverse proxy that blocks it), Atlas falls back to
  REST and flags **TrueNAS API** as a warning, because REST is gone in 26.
- A version outside the table is still read, with an "untested" note on the TrueNAS item.

## Coolify (API token)

1. Coolify → **Settings** → make sure **API Access** is on.
2. **Keys & Tokens** → **API Tokens** → description `atlas`, tick only **read** → **Create**. Copy it.
3. In Atlas: address `http://<coolify-ip>:8000`, paste the token.

If the Coolify server is already on the map (found by Proxmox), its apps are placed **inside it**.

## Tailscale (OAuth client, read-only)

1. Open the Tailscale admin console → **Settings** → **OAuth clients** → **Generate OAuth client…**
2. Description `atlas`. Under **Scopes**, find **Devices → Core** and tick **Read** only →
   **Generate client**.
3. In Atlas: choose **Tailscale** in *…or choose the kind yourself*, paste the **Client ID** and
   **Client secret**, leave Tailnet as `-`.

Devices already on the map get their **100.x address** added; phones and laptops are added as new
items. Atlas warns before a device's **Tailscale key expires**.

## Cloudflare (API token)

1. dash.cloudflare.com → person icon (top-right) → **My Profile** → **API Tokens** →
   **Create Token** → **Create Custom Token**.
2. Add these permissions, all **Read**: Account → *Cloudflare Tunnel*; Account →
   *Access: Apps and Policies*; Zone → *Zone*; Zone → *DNS*. Pick your account and zones →
   **Create Token**. Copy it.
3. In Atlas: choose **Cloudflare** in *…or choose the kind yourself*, paste the token. Optional:
   **Your home's public IP**, so only DNS names pointing at home are listed.

Every **public hostname** of a tunnel is matched to the app it points at, which is then marked
**public** (orange) on the map, with a note whether **Cloudflare Access** puts a login page in
front of it. Tunnel health (healthy / degraded / down) becomes a check. Only tunnels managed from
the Cloudflare dashboard show their hostnames.

DNS names (A / AAAA records) that point at an address instead of a tunnel are listed as public
items too - usually a port forward on your router. Private addresses are skipped. A name that is
not proxied (grey cloud) shows *Home address hidden: no*.

## Pi-hole 6 (app password)

1. Pi-hole admin → **Settings** → **Web interface / API** (switch to **Expert** top-right if
   needed) → **Configure app password** → copy it → **Enable new app password**.
2. In Atlas: address `http://<pihole-ip>` (without `/admin`), paste the app password.

Pi-hole has no read-only password, so Atlas keeps it encrypted, only reads the device list and
logs out after each scan. Devices go to the **Devices** page (left menu), not straight onto the
map. The first scan only learns what is there; after that you get a message for every **new
device**.

## CrowdSec (bouncer key)

1. On the CrowdSec machine: `cscli bouncers add atlas` (Docker: `docker exec crowdsec cscli bouncers add atlas`).
   Copy the key.
2. If Atlas runs elsewhere, let the local API listen on the network: `listen_uri: 0.0.0.0:8080`
   under `api: server:` in `/etc/crowdsec/config.yaml`, then `systemctl restart crowdsec`. Keep the
   port closed to the internet.
3. In Atlas: address `http://<crowdsec-ip>:8080`, paste the key.

Atlas reads only the decisions made on your machines (the community blocklist is counted, not
listed), shows them on **Network & Security**, and sends one summary a day of new blocks.

---

## What happens after a scan

- **New** things are added with an **AI GUESS** badge. Confirm, edit or reject them on the
  **AI Guesses** page. They are confirmed automatically after 14 days (change it in
  **Settings → AI Providers & Models → AI Guesses**).
- **Changed** things are updated - except fields you edited by hand, which are locked.
- Things that **disappear** are marked *missing* (not deleted), and you get an alert if you want one.
- **Rejected** things go to an ignore list so the next scan does not add them again.
- Every change is in **Changes** (left menu), credited to
  `system:collector:<source>`.

When a scan fails, the source shows a red **Error** badge with a **View log** button.
