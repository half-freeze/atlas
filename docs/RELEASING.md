# Releasing a new version - what to update

Use this list for every version, big or small. Most of it takes a minute; skipping it is how the
README ends up describing an older Atlas.

`npm run check:release` checks the parts a computer can check (marked 🤖 below). The release on
GitHub runs it too and **stops before publishing anything** if one of them is wrong. The rest needs
a person to read and look.

Where each file is and what it does: [where-is-what.md](where-is-what.md).

---

## 1. Every release, always

| ✔ | What | Where | |
|---|---|---|---|
| ☐ | **Version number** - one bump: patch `0.9.1` for fixes, minor `0.10.0` for new features | `package.json` → `"version"`, then `npm install --package-lock-only` | 🤖 |
| ☐ | **Version badge** at the top of the README (two places in the same line: `alt="Version …"` and `badge/version-…-`) | `README.md`, line ~14 | 🤖 |
| ☐ | **CHANGELOG** - a new section at the top: `## 0.9.1 - what it is about in a few words`, then one bullet per change, written for the person using Atlas (what they will notice), not for the programmer | `CHANGELOG.md` | 🤖 |
| ☐ | **Roadmap** - for a minor version, add `**0.10 - …  (this release):**` and remove `(this release)` from the previous one; move finished items out of **Next** | `README.md` → `## Roadmap` | 🤖 |
| ☐ | **Tests pass** | `npm test`, `npm run test:e2e` | |
| ☐ | **Privacy check** - no real names, domains, IPs or keys | `npm run check:privacy` | 🤖 |
| ☐ | **npm package holds only the app** | `npm run check:package` | 🤖 |
| ☐ | **Release check** | `npm run check:release` | 🤖 |

## 2. When something new was added or changed - check the README is not out of date

Go through this table for every bullet in the new CHANGELOG section. If the README or Help still
describes the old behaviour, or does not mention the new thing at all, update it.

| If the change… | Update |
|---|---|
| is a **new feature** someone would look for | README → **What it does** table (one line), plus its own section or a paragraph in the right section. **Help** (`web/js/views/help.js`) → a topic that answers "how do I…" |
| changes **what a page looks like** | the screenshot in `docs/screenshots/` (README) and, if Help shows that page, the picture in `web/img/help/` (JPG, about 1000 px wide). Take them in **demo mode** (`npm run demo`) so no real homelab is in them |
| adds or renames a **button, menu or page** | every README and Help line that tells people where to click (search the old name in `README.md`, `web/js/views/help.js`, `docs/`) |
| changes **installing or updating** | README → **Installation** (A-F), **Update Atlas**, the table at the top of Installation, and `scripts/install.sh` / `scripts/proxmox-lxc.sh` / `scripts/update.sh` messages. Try the commands **exactly as written** - copy them from the README, never retype them |
| adds a **setting / environment variable** | README → **Configuration reference**; `.env.example` if Docker users need it |
| adds a **source** (a new system Atlas reads) | README → **Connect your systems** (step-by-step key instructions), `docs/sources.md` **with its versions table**, `docs/collectors.md`, the What it does table, and a fake server per API generation in the tests |
| a system Atlas reads has a **new version out** (TrueNAS, Proxmox, …) | check its release notes for API changes; update the versions table in `docs/sources.md` and README; add a fake server for the new version if its API changed |
| changes the **data files** (new field on a task, item…) | `schemas/*.schema.json`, then `node scripts/validate-data.mjs examples/demo-data`; the demo data in `examples/demo-data/` if the new field should show in demo mode |
| adds an **MCP tool** or changes one | README → **Connect an AI agent (MCP)** and the Help topic about MCP; the tool's own description in `server/mcp.js` (agents read it) |
| adds an **API endpoint** | README → **Configuration reference → API** if people will call it from scripts |
| changes the **atlas-agent** | `AGENT_VERSION=` near the top of `agent/atlas-agent.sh` (`$AgentVersion` in `agent/atlas-agent.ps1`) - agents update themselves when this number goes up, the agent section of the README, the CHANGELOG line says which agent version |
| adds a **file in `web/js/`** | `web/sw.js` → `SHELL` list (otherwise the installed app breaks offline) 🤖 |
| fixes a problem people **ran into** | README → **Troubleshooting** table: what they see, what it means, what to do |
| adds a new **picture** to the README | check the link works on GitHub after pushing |

## 3. House style - check while you read

- A **plain hyphen** `-`, never the long dashes – or —. 🤖
- **Capital after "&"** in titles: *Data & Git*, *Network & Security*.
- Click-by-click: say **which button** and **where it is** ("**Settings → System → Update now**",
  "the **copy** button at the right of the command"). Never "go to the settings".
- No placeholders in commands people copy (`<repo address>`, `OWNER`). Use the real address
  `https://github.com/half-freeze/atlas`, or explain once, in words, what to change. 🤖
- Never put undo / delete commands inside a list of steps to run. Put them at the end, clearly
  separate.
- Never put real homelab details anywhere: use `192.0.2.x`, `example.com`, `pve-demo`.

## 4. Send it out

1. Commit and push to the main repository (Gitea), which mirrors to GitHub.
2. Tag the version and push the tag - the tag **must** be the version in `package.json` with a `v`:

   ```bash
   git tag v0.9.1
   git push origin v0.9.1
   ```

3. GitHub → **Actions** → **Release** runs by itself (about 10 minutes): checks → npm package
   `homelab-atlas` → container image `ghcr.io/half-freeze/atlas` (`0.9.1`, `0.9`, `latest`) → GitHub
   Release with the CHANGELOG section as its text.
4. Never move or re-use a tag after it was pushed. If something was wrong, fix it and release the
   next patch version.
5. Try it: **Settings → System → Update now** on a real Atlas, then open the pages that changed.
