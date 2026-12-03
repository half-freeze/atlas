// Notification channels. Not everyone uses the same app, so several are built in;
// "Apprise API" reaches 100+ more. Secrets (tokens, passwords) come from the encrypted store.
import nodemailer from 'nodemailer';
import { request } from '../http-client.js';
import { getSecret } from '../secrets.js';

const sec = (ch, k) => getSecret(`channel:${ch.id}:${k}`);
const PRIO = { info: 3, warning: 4, critical: 5 };

export const CHANNEL_KINDS = [
  { kind: 'ntfy', name: 'ntfy', fields: [
    { key: 'server', label: 'Server', type: 'text', default: 'https://ntfy.sh', required: true },
    { key: 'topic', label: 'Topic', type: 'text', required: true, placeholder: 'my-homelab-alerts' },
    { key: 'token', label: 'Access token (if your server needs one)', type: 'secret' }],
    howto: ['Install the ntfy app on your phone and subscribe to a topic name only you know.', 'Type the same server and topic here, then click Send test message.'] },
  { kind: 'telegram', name: 'Telegram', fields: [
    { key: 'bot_token', label: 'Bot token', type: 'secret', required: true },
    { key: 'chat_id', label: 'Chat ID', type: 'text', required: true }],
    howto: ['In Telegram, message @BotFather, send /newbot and follow the steps. Copy the bot token.', 'Send any message to your new bot, then open https://api.telegram.org/bot<token>/getUpdates in a browser and copy "chat":{"id": ...}.'] },
  { kind: 'discord', name: 'Discord', fields: [{ key: 'webhook_url', label: 'Webhook URL', type: 'secret', required: true }],
    howto: ['Discord channel → Edit Channel (gear) → Integrations → Webhooks → New Webhook → Copy Webhook URL.'] },
  { kind: 'slack', name: 'Slack', fields: [{ key: 'webhook_url', label: 'Incoming webhook URL', type: 'secret', required: true }],
    howto: ['Create a Slack app with "Incoming Webhooks" turned on, add a webhook to a channel and copy its URL.'] },
  { kind: 'gotify', name: 'Gotify', fields: [
    { key: 'server', label: 'Server', type: 'text', required: true },
    { key: 'app_token', label: 'App token', type: 'secret', required: true }],
    howto: ['In Gotify → Apps → Create application. Copy its token.'] },
  { kind: 'pushover', name: 'Pushover', fields: [
    { key: 'user_key', label: 'User key', type: 'secret', required: true },
    { key: 'app_token', label: 'Application token', type: 'secret', required: true }],
    howto: ['On pushover.net copy your User Key, then Create an Application and copy its token.'] },
  { kind: 'email', name: 'Email (SMTP)', fields: [
    { key: 'host', label: 'SMTP server', type: 'text', required: true, placeholder: 'smtp.example.com' },
    { key: 'port', label: 'Port', type: 'number', default: 587 },
    { key: 'secure', label: 'Use SSL/TLS from the start (port 465)', type: 'bool', default: false },
    { key: 'user', label: 'User name', type: 'text' },
    { key: 'password', label: 'Password / app password', type: 'secret' },
    { key: 'from', label: 'From address', type: 'text', required: true },
    { key: 'to', label: 'Send to', type: 'text', required: true }],
    howto: ['Use your mail provider\'s SMTP settings. Gmail and Outlook need an "app password", not your normal password.'] },
  { kind: 'webhook', name: 'Webhook (any app)', fields: [
    { key: 'url', label: 'URL', type: 'text', required: true },
    { key: 'header_value', label: 'Authorization header (optional)', type: 'secret' }],
    howto: ['Atlas sends a POST with JSON: {event, title, message, severity, at}.'] },
  { kind: 'apprise', name: 'Apprise API (100+ services)', fields: [
    { key: 'server', label: 'Apprise API address', type: 'text', required: true, placeholder: 'http://192.0.2.30:8000' },
    { key: 'config_key', label: 'Config key (stateful) - or leave empty and use URLs', type: 'text' },
    { key: 'urls', label: 'Apprise URLs (stateless)', type: 'secret' }],
    howto: ['Run the "apprise-api" container, then either save your services under a config key, or paste Apprise URLs here (e.g. mailto://..., matrix://..., signal://...).'] },
];

export async function deliver(ch, entry) {
  const title = entry.title;
  const text = entry.message || '';
  const icon = entry.severity === 'critical' ? '🔴' : entry.severity === 'warning' ? '🟠' : '🟢';
  switch (ch.kind) {
    case 'ntfy': {
      const headers = { Title: title, Priority: String(PRIO[entry.severity] || 3), Tags: entry.severity === 'critical' ? 'rotating_light' : entry.severity === 'warning' ? 'warning' : 'information_source' };
      const tok = sec(ch, 'token'); if (tok) headers.Authorization = `Bearer ${tok}`;
      await request(`${ch.server.replace(/\/+$/, '')}/${encodeURIComponent(ch.topic)}`, { method: 'POST', headers, body: text || title });
      return;
    }
    case 'telegram':
      await request(`https://api.telegram.org/bot${sec(ch, 'bot_token')}/sendMessage`, { method: 'POST', json: { chat_id: ch.chat_id, text: `${icon} ${title}\n${text}`.trim() } });
      return;
    case 'discord':
      await request(sec(ch, 'webhook_url'), { method: 'POST', json: { content: `${icon} **${title}**\n${text}`.trim() } });
      return;
    case 'slack':
      await request(sec(ch, 'webhook_url'), { method: 'POST', json: { text: `${icon} *${title}*\n${text}`.trim() } });
      return;
    case 'gotify':
      await request(`${ch.server.replace(/\/+$/, '')}/message?token=${encodeURIComponent(sec(ch, 'app_token'))}`, { method: 'POST', json: { title, message: text || title, priority: { info: 3, warning: 6, critical: 9 }[entry.severity] } });
      return;
    case 'pushover':
      await request('https://api.pushover.net/1/messages.json', { method: 'POST', json: { token: sec(ch, 'app_token'), user: sec(ch, 'user_key'), title, message: text || title, priority: entry.severity === 'critical' ? 1 : 0 } });
      return;
    case 'email': {
      const t = nodemailer.createTransport({ host: ch.host, port: Number(ch.port || 587), secure: !!ch.secure, auth: ch.user ? { user: ch.user, pass: sec(ch, 'password') } : undefined, connectionTimeout: 15000 });
      await t.sendMail({ from: ch.from, to: ch.to, subject: `[Atlas] ${title}`, text: `${title}\n\n${text}\n\n- Homelab Atlas` });
      return;
    }
    case 'webhook': {
      const headers = {}; const h = sec(ch, 'header_value'); if (h) headers.Authorization = h;
      await request(ch.url, { method: 'POST', headers, json: { event: entry.event, title, message: text, severity: entry.severity, at: entry.since } });
      return;
    }
    case 'apprise': {
      const base = ch.server.replace(/\/+$/, '');
      const url = ch.config_key ? `${base}/notify/${encodeURIComponent(ch.config_key)}` : `${base}/notify/`;
      const body = { title, body: text || title, type: entry.severity === 'critical' ? 'failure' : entry.severity === 'warning' ? 'warning' : 'info' };
      if (!ch.config_key) body.urls = sec(ch, 'urls');
      await request(url, { method: 'POST', json: body });
      return;
    }
    default: throw new Error(`Unknown channel kind "${ch.kind}"`);
  }
}
