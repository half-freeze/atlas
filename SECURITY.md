# Security

## Reporting a problem

Please **do not open a public issue** for security problems. Use the repository's private
"Report a vulnerability" button (GitHub → Security tab), or contact the maintainer privately.
You will get an answer within 7 days.

## How Atlas protects you

- **Read-only.** Atlas only reads from Proxmox, Docker and Portainer. Make read-only keys for it
  (the Sources page shows how for each system). It never starts, stops or changes anything.
- **Secrets are encrypted** (AES-256-GCM) in `config/secrets.enc`. They are never written to the
  data folder, git, logs, exports or backups - a backup includes them only if you set a backup passphrase, and then encrypted with it.
- **Logs hide secrets.** Anything saved as a secret is replaced with `••••` in the System log.
- **Passwords** are hashed with scrypt. Five wrong logins in 10 minutes blocks that address for a while.
- **Roles:** owner (everything), editor (change the map), viewer (look only).
  API tokens can be read-only, propose-only, write or kiosk (dashboards only).
- **Network:** with Docker it listens only on the machine itself until you change the ports line.
  The LXC / `install.sh` install listens on your network (`0.0.0.0`) because it has its own container;
  set `ATLAS_HOST=127.0.0.1` in `/etc/atlas/atlas.env` if you put a reverse proxy in front.
  Do not put Atlas directly on the internet - reach it over a VPN such as Tailscale or WireGuard.
- **atlas-agent** only sends reports; Atlas has no way to send it commands. On Linux it runs as
  root to read every disk, service, container and port, using read-only commands. Its key can only
  send reports and is kept in `/etc/atlas-agent.env` (readable by root only).
- **AI:** turn on "local only" to make sure your map is never sent to a cloud AI.

## Supported versions

Only the latest release gets security fixes.
