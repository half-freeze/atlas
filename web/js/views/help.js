// Help: short answers, grouped by subject and searchable by the problem you have ("widget says key",
// "backup alert", "old version"). Plain words, exact buttons to click.
import { S } from '../state.js';
import { icon } from '../icons.js';
import { esc } from '../ui.js';

const SUBJECTS = [
  ['start', 'Getting started', 'map'],
  ['sources', 'Sources (Proxmox, TrueNAS…)', 'plug'],
  ['agents', 'Agents & Docker containers', 'cpu'],
  ['map', 'The map & AI guesses', 'grid'],
  ['flows', 'Workflows', 'flow'],
  ['alerts', 'Health checks & alerts', 'bell'],
  ['dash', 'Dashboards & app tiles', 'gauge'],
  ['tasks', 'Tasks (to-do list)', 'list'],
  ['net', 'Network & security', 'shield'],
  ['data', 'Data, git, users & AI', 'save'],
  ['fix', 'Something is not working', 'warn'],
];

// [subject, title, extra search words, answer (HTML)]
const TOPICS = [
  ['start', 'What is Atlas?', 'about intro overview', 'A live map of your homelab. It reads your systems (Proxmox, Docker, TrueNAS…), checks every minute that things answer, shows how work flows through them, and tells you when something goes wrong. It only <b>looks</b>: it never changes anything in your homelab.'],
  ['start', 'The first 10 minutes', 'setup begin first steps', '<ol><li><b>Settings → Sources → Connect Proxmox with one command</b> and paste it in the Proxmox Shell.</li><li><b>Settings → Agents → One Linux machine</b> on each Docker machine, so its containers show too.</li><li>Open <b>AI guesses</b>, check what Atlas found, then <b>Confirm</b>, <b>Edit</b> or <b>Reject</b>.</li><li><b>Settings → Notifications</b>: add ntfy or Telegram so alerts reach your phone.</li></ol>'],
  ['start', 'Settings → Sources and the old "Sources" menu', 'menu duplicate where sources', 'They were the same page. The sidebar now only has <b>Settings</b>; Sources is the second tile inside it.'],

  ['sources', 'Connect Proxmox (one command)', 'proxmox token pveum pveauditor key', '<b>Settings → Sources → Connect Proxmox with one command</b>. Check the address is <b>Atlas</b>\'s (the one in your browser, usually port 8080 — <b>not</b> Proxmox on 8006) → <b>Make the command</b> → copy. In Proxmox: click your <b>node name</b> → <b>&gt;_ Shell</b> → paste (<b>Ctrl+Shift+V</b>) → <b>Enter</b>. It makes a read-only user <span class="mono">atlas@pve</span> (role PVEAuditor) and sends the key back. The command works once, for 60 minutes.'],
  ['sources', 'Connect TrueNAS (one command)', 'truenas nas midclt api key readonly scale', '<b>TrueNAS SCALE 24.10 or newer:</b> <b>Settings → Sources → Connect TrueNAS with one command</b> → <b>Make the command</b> → copy. In TrueNAS: <b>System</b> (left menu) → <b>Shell</b> → paste (<b>Ctrl+Shift+V</b>) → <b>Enter</b> → type your TrueNAS admin password once (nothing shows while typing). It makes a user <span class="mono">atlas</span> that cannot log in, gives it the built-in read-only role and sends its key back. <b>TrueNAS CORE or older SCALE:</b> use <b>Add source by hand</b> → TrueNAS → <b>How to make a read-only key</b>.'],
  ['sources', 'Add CrowdSec', 'crowdsec bouncer blocked attack ban cscli', 'On the CrowdSec machine: <span class="mono">cscli bouncers add atlas</span> → copy the key. If Atlas runs on another machine, set <span class="mono">listen_uri: 0.0.0.0:8080</span> under <span class="mono">api: server:</span> in <span class="mono">/etc/crowdsec/config.yaml</span> and restart CrowdSec. Then <b>Settings → Sources → Add source by hand</b> → address <span class="mono">http://its-ip:8080</span> → Detect → paste the key. Blocked addresses show on <b>Network & security</b>; you get one summary a day.'],
  ['sources', 'Add a source by hand', 'truenas coolify tailscale cloudflare pihole portainer docker api key', '<b>Settings → Sources → Add source by hand</b> → paste the address → <b>Detect</b> → open <b>How to make a read-only key</b> and follow it → paste the key → <b>Test connection</b> → <b>Save</b>.'],
  ['sources', 'A source shows a red Error', 'source error failed 401 refused', 'Click <b>View log</b> on that source card: the log line says why and gives a hint. 401 or "refused" means the key is wrong or was deleted — click <b>Edit</b> and paste a new one.'],
  ['sources', 'Scan again now', 'refresh rescan update map', '<b>Settings → Sources</b> → <b>Scan now</b> on the card. Sources also scan by themselves every few minutes.'],

  ['agents', 'Show the Docker containers inside a VM or LXC', 'docker containers missing sonarr radarr inside lxc agent', 'Proxmox cannot see inside a guest. <b>Settings → Agents → One Linux machine</b> → copy. On Proxmox: Shell → <span class="mono">pct enter 104</span> (your CT number) → paste → <b>Enter</b>. For a VM: click it → <b>Console</b>, log in as root, paste. One command per machine. Each container then shows under that machine with its port.'],
  ['agents', 'Put the agent in all containers at once', 'agent all lxc containers bulk many proxmox ports', '<b>Settings → Agents → All containers on a Proxmox host</b> → <b>Make the command</b> → copy → paste it in the <b>Proxmox host Shell</b>. It installs the agent in every running container (LXC) and lists the ones it skipped (no systemd or curl). VMs need the single-machine command in their console.'],
  ['agents', 'Reinstalled Atlas — machines say "No report"', 'reinstall old key token refused agent no report', 'A new Atlas does not know the old agent keys. The Agents page lists the machines that still report with an old key. Run the setup command again on them (one machine, or all containers at once): it removes the old agent and puts in a new one. To keep the keys instead, restore a backup made with a passphrase.'],
  ['agents', 'Update the agent', 'agent update upgrade version new self auto', 'Easiest: tick <b>Let Linux agents update themselves</b> on <b>Settings → Agents</b>. Agents 1.3.0 and newer then update after their next report (the download is checked against a checksum) and keep their key. Older agents and Windows: on the machine, as root: <span class="mono">curl -fsSL http://&lt;atlas&gt;:8080/agent/install.sh | bash -s update</span>. From the Proxmox Shell for a container: <span class="mono">pct exec 104 -- bash -c "…the same command…"</span>. To keep one machine as it is, add <span class="mono">ATLAS_AUTO_UPDATE=0</span> to its <span class="mono">/etc/atlas-agent.env</span>.'],
  ['agents', 'Scheduled jobs (timers, cron)', 'cron timer systemd scheduled task job failed schedule', 'The agent (1.3.0+) lists the machine\'s own timers and cron jobs (Windows: Task Scheduler). Open the machine on the map → <b>From the agent → Scheduled jobs</b>. A job whose last run failed turns the machine\'s <b>Scheduled jobs</b> check yellow — see why with <span class="mono">journalctl -u &lt;name&gt; -n 50</span>. Jobs every system has (apt-daily, logrotate…) are left out. Each job is also suggested as a workflow.'],
  ['agents', 'Windows PC', 'windows powershell agent', '<b>Settings → Agents → By hand (Windows too)</b> → name it → <b>Make the install command</b> → copy the Windows line. On the PC: Start → type <b>PowerShell</b> → right-click → <b>Run as administrator</b> → paste.'],
  ['agents', 'A machine says "No report"', 'agent not reporting offline heartbeat', 'On that machine run <span class="mono">systemctl status atlas-agent</span>. If it is stopped: <span class="mono">systemctl restart atlas-agent</span>. If it says the key was refused, the key was revoked — set it up again.'],
  ['agents', 'Too many containers on the map', 'long list fold hide containers', 'A machine with more than 4 containers folds them into one line — click it to open. To not show containers as items at all: <b>Settings → Agents</b> → untick <b>Show each Docker container…</b>.'],

  ['map', 'What does AI GUESS mean?', 'ai guess confirm reject new unsorted', 'Atlas found it by itself and wants you to check it. Click the item → <b>Confirm</b>, <b>Edit</b> or <b>Reject</b>, or use the <b>AI guesses</b> page. Guesses you leave alone are confirmed after 14 days (change that in <b>Settings → AI guess policy</b>).'],
  ['map', 'Move an item to another group', 'category change group unsorted media move', 'Click the item → <b>Edit</b> → <b>Category</b> → <b>Save</b>. The map redraws at once. Atlas keeps your choice: scans never move it back. Well-known apps (Jellyfin, the *arr apps, Pi-hole…) are sorted by themselves while they are still AI guesses.'],
  ['map', 'Add something Atlas cannot find', 'add item manual missing', 'On the <b>Map</b> → <b>+ Add item</b>. Fill in name, type and category, and the IP and port so Atlas can check it. Or ask in plain words with <b>Ask Atlas</b> (bottom-right) if an AI provider is set up.'],
  ['fix', 'Which version do I have? Is there a newer one?', 'version update new latest', 'The version is under the name at the top-left. <b>Settings → System</b> shows the newest version too — fill in where you install Atlas from (your GitHub or Gitea repository) and click <b>Check now</b>.'],
  ['map', 'Colours of the dots', 'dot colour green orange red grey status', '<b>Green</b>: running. <b>Orange</b>: running but a check needs a look (click it → <b>Checks</b>). <b>Red</b>: down or not answering. <b>Grey</b>: stopped on purpose or not known.'],
  ['map', 'Groups or Topology?', 'layout topology groups lines', '<b>Groups</b> lists things by category. <b>Topology</b> draws the lines between them (public path, inside the server, storage, VPN); turn line kinds on and off at the top.'],

  ['flows', 'Where do workflows come from?', 'workflow only backup detect found cron timer learned', 'Atlas suggests the ones it can see: Proxmox backup jobs, <b>timers and cron jobs</b> on machines with the agent, Coolify deploys, Watchtower updates, and common app chains (Seerr → Radarr/Sonarr → qBittorrent → Jellyfin; Open WebUI → Ollama). It also <b>learns</b> them from your scripts (see the next topic). Keep the right ones on <b>AI guesses</b>.'],
  ['flows', 'Let Atlas learn a workflow from a script', 'learn event activity script steps repeat atlas-agent event', 'In your script, after each step: <span class="mono">atlas-agent event "Nightly sync" "Copying photos"</span> (add an item name or IP at the end for a step on another machine), and at the end <span class="mono">atlas-agent event "Nightly sync" "Finished" done</span> (or <span class="mono">failed</span>). After <b>3 runs with the same steps</b> the workflow shows up on <b>AI guesses</b>. <b>Workflows → Learning from your scripts</b> shows how far each job is. Without the agent: <span class="mono">POST /api/activity</span> with a write token (Workflows page shows the curl line).'],
  ['flows', 'Make your own workflow', 'new workflow create steps', '<b>Workflows → New workflow</b> → name and when it runs → <b>Pick from map</b> → click the boxes in order → <b>Done</b> → add a caption per step → <b>Save</b>. Press ▶ to watch it on the map.'],

  ['alerts', '"Last backup: No backup found yet"', 'backup alert no backup found old', 'Only guests that a backup job covers are checked. Atlas reads the last backup from the Proxmox backup task logs. If it still says this after a scan, the job has not run for that guest yet, or the logs are older than the last 12 backup runs.'],
  ['alerts', 'Get alerts on my phone', 'notification ntfy telegram discord phone push', '<b>Settings → Notifications</b> → add a channel (ntfy is the simplest) → <b>Send test</b>.'],
  ['alerts', 'Too many alerts / quiet at night', 'quiet hours mute too many alerts', '<b>Settings → Health checks</b>: change the limits (disk %, backup age, certificates) and set quiet hours. On <b>Alerts</b>, <b>Mark as seen</b> clears one.'],

  ['dash', 'App tile says it wants a key', 'widget key jellyfin mealie immich unauthorized 401 not responding paste', 'The app answered, but Atlas needs its own key to read it (your browser login is not shared). <ol><li>Make a key in the app: <b>Jellyfin</b> ☰ → Dashboard → API Keys → <b>+</b>. <b>Mealie</b> your profile picture → API Tokens → Generate. <b>Immich</b> Account Settings → API Keys. <b>Home Assistant</b> your profile → Security → Create token. <b>Sonarr/Radarr</b> Settings → General → API Key.</li><li>On the tile in Atlas click the orange <b>Add the key</b> button (or <b>Edit dashboard</b> at the top → <b>⋯</b> on the tile).</li><li>Paste it in the box at the bottom (the one that says <i>leave empty to keep</i>) → <b>Save</b>. The tile updates at once.</li></ol>'],
  ['dash', 'Prayer times tile', 'prayer solat waktu city country jakim', 'Add the <b>Prayer times</b> tile → start typing your city and pick it from the list: the country and the usual calculation method (JAKIM for Malaysia) fill in by themselves → <b>Save</b>. Times come from the free Aladhan service and refresh every few hours.'],
  ['dash', 'App tile says "not reachable"', 'widget down unreachable retrying', 'Atlas could not open the address at all. Click <b>⋯</b> and check it is just <span class="mono">http://IP:port</span> with nothing after it, and that the app is running.'],
  ['dash', 'Wall tablet (kiosk)', 'tablet kiosk ipad wall', '<b>Settings → Dashboards & widgets → Make a kiosk link</b>. Open it on the tablet and add it to the home screen. It can only look, never change anything.'],

  ['tasks', 'What is the Tasks page for?', 'task todo to-do list plan', 'A numbered to-do list for your homelab, next to the map: what to install, fix or try next. A task can be about items on the map (it then shows in that item\'s panel), have a group, an owner and a due date. Done tasks stay in their place so the numbers do not change.'],
  ['tasks', 'Add, group and finish tasks', 'task new group status done doing complete ongoing move', '<b>Tasks → New task</b> → what needs doing → <b>Group</b> (pick one or type a new one, e.g. Proxmox, Media) → status (To do, Doing, Blocked, Done) → <b>Put it at number</b> if it belongs in the middle (the ones below move down) → <b>Save</b>. To finish one: tick its box, or change its status in the list. Pick a group at the top to see only that group.'],
  ['tasks', 'Import my to-do sheet', 'task import csv excel sheet', 'Save your sheet as CSV (Excel/Sheets: File → Download → CSV) → <b>Tasks → Import CSV</b> → pick the file → check the preview → <b>Import</b>. Columns it understands: #, Task, Status/Done, Group/Section, Owner, Due, Notes. Rows already there are skipped.'],
  ['tasks', 'Let an AI agent keep the tasks up to date', 'task agent mcp ai claude open webui ollama update', 'Yes. Connect the agent over MCP (see <i>Connect an AI agent</i>) with a <b>propose</b> token: it can then list, add, move and tick tasks (tools <span class="mono">list_tasks</span>, <span class="mono">add_task</span>, <span class="mono">update_task</span>). Everything it changes is in <b>Changes</b>, with its name.'],

  ['net', 'Why is "Reachable from the internet" 0?', 'internet public reachable cloudflare tunnel exposed dns port forward', 'Proxmox does not know what is public. Atlas counts items that a <b>Cloudflare</b> source publishes (tunnel hostnames, and DNS names pointing at your home — add your home IP in the source to list only those), items tagged <span class="mono">public</span> in Proxmox, and items you set to Public. <b>Add Cloudflare:</b> Settings → Sources → <b>Add source by hand</b> → under <i>…or choose the kind yourself</i> pick <b>Cloudflare</b> → click <b>How to make a read-only key</b> and follow it → paste the token → <b>Test connection</b> → <b>Save</b>. <b>Mark an item Public by hand:</b> open it on the <b>Map</b> → <b>Edit</b> (pencil, top right of the panel) → <b>Who can reach it</b> → <b>Public</b> → <b>Save</b>.'],
  ['net', 'Why do I only see open ports from one machine?', 'ports open network agent', 'Open ports come from the <b>atlas-agent</b>: Proxmox itself cannot see which ports the programs inside a VM or container open. Only machines with the agent are listed — put it in all containers at once with <b>Settings → Agents → All containers on a Proxmox host</b>, and in VMs (including TrueNAS) with <b>One Linux machine</b>. Apps on TrueNAS also show their ports once TrueNAS is added as a source. The same port on IPv4 and IPv6 is shown once.'],
  ['net', 'Which logins are shown?', 'login logged in ssh who security apps', 'Logins to Atlas, and SSH / console logins on machines with the agent. Logins inside apps (Jellyfin, Immich, Proxmox web page…) are not read: each app keeps its own list. Failed Atlas logins and logins from a new address show under Security events.'],
  ['net', 'Why is "Devices on the network" 0?', 'devices network phone tv unknown pihole dhcp', 'Devices come from <b>Pi-hole</b> (every device that asks it for names). Add your Pi-hole in Settings → Sources. The first scan learns what is there; after that, new devices are reported.'],

  ['data', 'Where is my map kept? (Data & git)', 'git data folder backup repo gitea yaml', 'Your map is plain text files in the data folder. In <b>Settings → Data & git</b> you can make every change a git commit, and push it to a <b>private</b> repository on your Gitea. Keys are never in it. Never publish that repository.'],
  ['data', 'Give someone else access', 'users accounts viewer editor token', '<b>Settings → Users & access</b> → add a user as Viewer (look only) or Editor. API tokens for scripts and AI agents are made there too.'],
  ['data', 'Connect an AI agent (MCP)', 'mcp claude open webui ollama local ai agent tools connect', 'Any agent that speaks MCP can read the live map, alerts, workflows and tasks — Claude Code/Desktop, Open WebUI, or your own agent on a local model. <ol><li><b>Settings → Users & access → New token</b> → name it after the agent → role <b>propose</b> (read + suggest + tasks) or <b>read</b> → copy.</li><li>In the agent add an MCP server, type <b>Streamable HTTP</b>, address <span class="mono">http://&lt;atlas&gt;:8080/api/mcp</span>, header <span class="mono">Authorization: Bearer &lt;token&gt;</span>.</li></ol>Suggestions from the agent wait on <b>AI guesses</b> until you confirm them.'],
  ['data', 'Use a local AI (Ollama) for Ask Atlas', 'ai ollama local model preflight provider ask atlas', '<b>Settings → AI providers & models → Add provider → Ollama</b> → address like <span class="mono">http://192.0.2.40:11434</span> → <b>List models</b> → click one → <b>Save</b> → <b>Run preflight</b>. Then tick <b>Use AI</b> at the top → <b>Save</b>.'],
  ['data', 'How long is the Ask Atlas chat kept?', 'chat conversation history ask atlas kept stored', 'Only while the page is open in that browser tab. Reloading the page starts a new chat; Atlas does not store the conversation. The AI sees the last 12 messages. Changes you <b>Apply</b> are kept in <b>Changes</b> like any other edit.'],

  ['fix', 'Update Atlas', 'update upgrade new version lxc', 'Copy the new zip to the Proxmox host, then in the Shell: <span class="mono">cd /root && rm -rf atlas && unzip -oq homelab-atlas-X.zip && cd atlas && CTID=112 bash scripts/proxmox-lxc.sh update</span> (use your CT number). Then press <b>Ctrl+F5</b> in the browser.'],
  ['fix', 'The page still shows the old version', 'old version cache refresh button missing', 'Press <b>Ctrl+F5</b>. If that is not enough: <b>F12</b> → <b>Application</b> → <b>Storage</b> → <b>Clear site data</b> → <b>Ctrl+F5</b>.'],
  ['fix', 'A setup command gives an SSL error', 'ssl certificate curl 60 8006', 'The command has the Proxmox address (https://…:8006) instead of Atlas\'s. Make a new command with Atlas\'s address (http://…:8080).'],
  ['fix', 'Something else is wrong', 'error log broken bug', '<b>Settings → System log</b>. Red lines are errors; click one for the details and a hint. Every red <b>Error</b> badge has a <b>View log</b> button.'],
];

export function renderHelp(root) {
  let q = '', sub = '';
  root.innerHTML = `<div class="help">
    <div class="help-top">
      <p class="mut" style="margin-top:0">Type your problem, or pick a subject.</p>
      <label class="search help-q">${icon('search', 16)}<input id="hq" placeholder="e.g. widget key, backup alert, old version, containers" autocomplete="off"></label>
      <div class="help-subs"><button class="chip on" data-sub="">All</button>${SUBJECTS.map(([k, l, ic]) => `<button class="chip" data-sub="${k}">${icon(ic, 13)} ${esc(l)}</button>`).join('')}</div>
    </div>
    <div id="hlist"></div>
    <p class="mut help-about">Homelab Atlas ${esc(S.data.version || '')} · free software under the GNU AGPL-3.0 licence. <a href="${esc(S.data.source_url || 'https://github.com/')}" target="_blank" rel="noopener">Source code</a> · <a href="/LICENSE" target="_blank">Licence</a></p>
  </div>`;
  const list = root.querySelector('#hlist');
  const draw = () => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = TOPICS.filter(([s, t, k, a]) => (!sub || s === sub) && words.every(w => `${t} ${k} ${a.replace(/<[^>]+>/g, '')}`.toLowerCase().includes(w)));
    if (!hit.length) { list.innerHTML = `<div class="card mut">Nothing found for "${esc(q)}". Try fewer words, or ask in <b>Ask Atlas</b>.</div>`; return; }
    list.innerHTML = SUBJECTS.filter(([k]) => hit.some(h => h[0] === k)).map(([k, l, ic]) => `<section class="help-sec"><h3>${icon(ic, 16)} ${esc(l)}</h3>
      ${hit.filter(h => h[0] === k).map(([, t, , a]) => `<details class="card help-item"${words.length ? ' open' : ''}><summary>${esc(t)}</summary><div class="help-a">${a}</div></details>`).join('')}</section>`).join('');
  };
  root.querySelector('#hq').oninput = (e) => { q = e.target.value; draw(); };
  root.querySelector('.help-subs').onclick = (e) => {
    const b = e.target.closest('[data-sub]'); if (!b) return;
    sub = b.dataset.sub;
    root.querySelectorAll('[data-sub]').forEach(x => x.classList.toggle('on', x === b));
    draw();
  };
  draw();
}
