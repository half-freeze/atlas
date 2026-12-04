# Contributing to Homelab Atlas

Thanks for helping! Bug reports, ideas, docs fixes and code are all welcome.

## Before you start

- Open an issue first for anything bigger than a small fix, so we can agree on the approach.
- Atlas is **read-only toward your homelab**. It looks, checks and tells you. Changes that make
  Atlas start, stop, update or delete guests or containers will not be accepted.
- **Never put real homelab details in code, tests, screenshots or issues.** Use the documentation
  IP range `192.0.2.x`, `example.com` and names like `pve-demo`.

## Running it

```bash
npm install
npm run demo        # made-up homelab on http://127.0.0.1:8080
npm test            # tests (fake Proxmox and Portainer, no real servers needed)
npm run check:privacy
```

There is no build step: the server is plain Node.js (ES modules) and the web app is plain
JavaScript modules in `web/js`. Edit a file and refresh the browser.

## Find your way around

- **[docs/where-is-what.md](docs/where-is-what.md)** - what every folder and file is for, and an
  *"I want to… → open these files"* table.
- **[docs/architecture.md](docs/architecture.md)** - how the parts work together.
- **[docs/collectors.md](docs/collectors.md)** - how to add a new source.

## Before you open a pull request

Go through **[docs/RELEASING.md](docs/RELEASING.md) → section 2**: if your change adds or changes
something people will see, the README, Help, screenshots and CHANGELOG must say so in the same pull
request. Then run:

```bash
npm test
npm run check:privacy
npm run check:release
```

The person who makes the release follows the whole of [docs/RELEASING.md](docs/RELEASING.md).

## Style

- Plain words in the interface. Write for someone who has never used a terminal.
- Every new setting goes in the Settings page, never only in a file.
- Every error shown to the user says what to do next, and goes to the System log.
- Secrets go through `server/secrets.js` only - never into the data folder, git, logs or exports.

## Sign your commits (DCO)

Every commit needs a `Signed-off-by` line. It means you agree to the
[Developer Certificate of Origin](https://developercertificate.org/): you wrote the change (or
have the right to submit it) and you are fine with it being released under the AGPL-3.0.

Add it automatically with `-s`:

```bash
git commit -s -m "Fix the uptime bar on small screens"
```

That adds a line like `Signed-off-by: Your Name <you@example.com>` using your git name and email.

## Licence

By contributing you agree your work is released under the [GNU AGPL-3.0](LICENSE).
