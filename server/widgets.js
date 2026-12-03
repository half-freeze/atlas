import crypto from 'node:crypto';
// Data for dashboard widgets that need something from outside (weather, prayer times, any app's API).
// Fetched by the server (so tablets in kiosk mode never call other sites themselves) and cached.
import * as store from './store.js';
import { request } from './http-client.js';
import { getSecret } from './secrets.js';
import { config } from './config.js';
import { ApiError } from './http.js';
import { logger } from './log.js';

const cache = new Map();
const log = logger('widget');

async function cached(key, ms, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ms) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

function widget(q) {
  const d = store.get('dashboards', q.dash);
  const w = d?.widgets?.find(x => x.id === q.wid);
  if (!w) throw new ApiError(404, 'Widget not found');
  return w;
}

// Calculation methods offered by the Aladhan prayer-times service (id: name).
export const PRAYER_METHODS = { 17: 'JAKIM (Malaysia)', 11: 'MUIS (Singapore)', 20: 'KEMENAG (Indonesia)', 3: 'Muslim World League', 2: 'ISNA (North America)', 4: 'Umm al-Qura (Makkah)', 5: 'Egyptian General Authority', 1: 'University of Islamic Sciences, Karachi', 13: 'Diyanet (Turkey)' };

export async function widgetData(kind, q) {
  if (config.demo) return demoWidget(kind, q);
  try {
    switch (kind) {
      case 'geocode': {
        if (!q.name) return { results: [] };
        const r = await request(`https://geocoding-api.open-meteo.com/v1/search?count=6&name=${encodeURIComponent(q.name)}`);
        return { results: (r.data.results || []).map(x => ({ name: `${x.name}${x.admin1 ? ', ' + x.admin1 : ''}, ${x.country}`, lat: x.latitude, lon: x.longitude })) };
      }
      case 'weather': {
        const w = q.wid ? widget(q) : {};
        const loc = w.location?.lat != null ? w.location : store.settings().general?.location;
        if (loc?.lat == null) return { error: 'Set a location in Settings → General (or in this widget).' };
        return await cached(`wx:${loc.lat},${loc.lon}`, 15 * 60000, async () => {
          const r = await request(`https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=5`);
          const d = r.data;
          return { place: loc.name, now: { temp: d.current.temperature_2m, code: d.current.weather_code }, days: d.daily.time.map((t, i) => ({ date: t, code: d.daily.weather_code[i], max: d.daily.temperature_2m_max[i], min: d.daily.temperature_2m_min[i] })) };
        });
      }
      case 'prayer': {
        const w = widget(q);
        if (!w.city || !w.country) return { error: 'Set the city and country in this widget.' };
        const day = new Date().toISOString().slice(0, 10);
        return await cached(`pr:${w.city}:${w.country}:${w.method}:${day}`, 6 * 3600000, async () => {
          const d = new Date(); const dmy = `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
          const r = await request(`https://api.aladhan.com/v1/timingsByCity/${dmy}?city=${encodeURIComponent(w.city)}&country=${encodeURIComponent(w.country)}&method=${Number(w.method || 3)}`, { follow: true });
          if (!r.data?.data?.timings) throw Object.assign(new Error(`No prayer times found for "${w.city}, ${w.country}". Pick the city from the list.`), { status: 404 });
          const t = r.data.data.timings;
          return { method: PRAYER_METHODS[w.method] || '', times: { Fajr: t.Fajr, Dhuhr: t.Dhuhr, Asr: t.Asr, Maghrib: t.Maghrib, Isha: t.Isha } };
        });
      }
      case 'custom': {
        const w = widget(q);
        if (!/^https?:\/\//.test(w.url || '')) return { error: 'Set the API address in this widget.' };
        return await cached(`cu:${q.dash}:${q.wid}:${w.url}`, Math.max(30, Number(w.refresh_seconds || 120)) * 1000, async () => {
          const headers = {};
          const secret = getSecret(`widget:${q.dash}:${q.wid}`);
          if (secret && w.header_name) headers[w.header_name] = (w.header_prefix || '') + secret;
          const r = await request(w.url, { headers, verifyTls: !!w.verify_tls, timeout: 10000 });
          const rows = String(w.fields || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
            const [label, p] = l.includes('=') ? l.split('=').map(s => s.trim()) : [l, l];
            return { label, value: pick(r.data, p) };
          });
          return { rows };
        });
      }
      case 'jellyfin': case 'immich': case 'homeassistant': case 'mealie': case 'grocy': case 'arr': {
        const w = widget(q);
        if (!/^https?:\/\//.test(w.url || '')) return { error: 'Set the app address in this widget.' };
        const key = getSecret(`widget:${q.dash}:${q.wid}`) || '';
        const fp = crypto.createHash('sha256').update(key).digest('hex').slice(0, 8); // a new key is used at once
        return await cached(`${kind}:${q.dash}:${q.wid}:${w.url}:${w.entities || ''}:${fp}`, 45000, () => APPS[kind](w.url.replace(/\/+$/, ''), key, w));
      }
      default: throw new ApiError(404, 'Unknown widget data');
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    log.warn(`Widget "${kind}" could not get data: ${e.message}`, { error: e.message });
    // The app answered but said no: that's a missing or wrong key, not "down".
    if (e.status === 401 || e.status === 403) return { error: `${APP_NAMES[kind] || 'The app'} answered but wants a key: ${KEY_HOWTO[kind] || 'an API key from the app'}.`, needs_key: true };
    if (e.status && !/^HTTP /.test(e.message)) return { error: e.message, bad_answer: true };
    if (e.status) return { error: `${APP_NAMES[kind] || 'The app'} answered with an error (${e.message}). Check the address in this tile (⋯).`, bad_answer: true };
    // Could not connect at all: say it in plain words.
    const url = (() => { try { return new URL(widget(q)?.url || ''); } catch { return null; } })();
    let msg = e.message;
    if (/ECONNREFUSED/.test(msg) && url) msg = `Nothing answers at ${url.hostname} on port ${url.port || (url.protocol === 'https:' ? 443 : 80)}.${url.port ? ' Is the app running?' : ' Add the app\'s port to the address, e.g. http://' + url.hostname + ':8096'}`;
    else if (/ENOTFOUND|EAI_AGAIN/.test(msg) && url) msg = `The name "${url.hostname}" was not found. Use the IP address instead.`;
    else if (/Timed out|ETIMEDOUT|EHOSTUNREACH/.test(msg) && url) msg = `${url.host} did not answer in time. Is the address right and the machine on?`;
    return { error: msg, unreachable: true, since: new Date().toISOString() };
  }
}

// ---------- ready-made app tiles (all read-only GET requests) ----------
const APP_NAMES = { prayer: 'The prayer times service', weather: 'The weather service', custom: 'The app', jellyfin: 'Jellyfin', immich: 'Immich', homeassistant: 'Home Assistant', mealie: 'Mealie', grocy: 'Grocy', arr: 'Sonarr / Radarr' };
const KEY_HOWTO = {
  jellyfin: 'an API key (Jellyfin → ☰ → Dashboard → API Keys → +)',
  immich: 'an API key (Immich → your picture → Account Settings → API Keys → New API Key)',
  homeassistant: 'a long-lived token (Home Assistant → your profile → Security → Create token)',
  mealie: 'an API token (Mealie → your profile picture → API Tokens → Generate)',
  grocy: 'an API key (Grocy → ⚙ → Manage API keys → Add)',
  arr: 'the API key (Sonarr/Radarr → Settings → General → API Key)',
};
const needKey = (kind, key) => { if (!key) throw Object.assign(new Error('no key'), { status: 401 }); };
const notList = (name) => Object.assign(new Error(`${name} did not answer as expected - check the address (just http://IP:port, nothing after it)`), { status: 502 });
const get = (url, headers, w) => request(url, { headers, verifyTls: !!w.verify_tls, timeout: 10000 }).then(r => r.data);
export const APPS = {
  async jellyfin(base, key, w) {
    // Jellyfin 10.11 turned the old X-Emby-Token header off by default; the Authorization header works on all versions.
    const sessions = await get(`${base}/Sessions?activeWithinSeconds=600`, { Authorization: `MediaBrowser Client="Homelab Atlas", Device="Atlas", DeviceId="homelab-atlas", Version="1", Token="${key}"`, 'X-Emby-Token': key }, w);
    if (!Array.isArray(sessions)) throw notList('Jellyfin');
    const playing = (sessions || []).filter(s => s.NowPlayingItem).map(s => ({
      user: s.UserName || '', device: s.DeviceName || '', type: s.NowPlayingItem.Type || '',
      title: s.NowPlayingItem.SeriesName ? `${s.NowPlayingItem.SeriesName} - ${s.NowPlayingItem.Name}` : s.NowPlayingItem.Name,
      paused: !!s.PlayState?.IsPaused,
    }));
    return { playing, sessions: (sessions || []).length };
  },
  async immich(base, key, w) {
    const st = await get(`${base}/api/server/statistics`, { 'x-api-key': key }, w);
    return { photos: st.photos ?? 0, videos: st.videos ?? 0, usage: st.usage ?? st.usageByUser?.reduce?.((a, u) => a + (u.usage || 0), 0) ?? 0 };
  },
  async homeassistant(base, key, w) {
    const ids = String(w.entities || '').split(/[\n,]+/).map(x => x.trim()).filter(Boolean).slice(0, 8);
    if (!ids.length) return { error: 'List the entity IDs to show in this widget (e.g. sensor.living_room_temperature).' };
    const entities = [];
    for (const id of ids) {
      const e = await get(`${base}/api/states/${encodeURIComponent(id)}`, { Authorization: `Bearer ${key}` }, w);
      const unit = e.attributes?.unit_of_measurement;
      entities.push({ id, name: e.attributes?.friendly_name || id, value: `${e.state}${unit ? ` ${unit}` : ''}` });
    }
    return { entities };
  },
  async mealie(base, key, w) {
    const h = key ? { Authorization: `Bearer ${key}` } : {};
    let list;
    try { list = await get(`${base}/api/households/mealplans/today`, h, w); }
    catch (e) { if (e.status === 404) list = await get(`${base}/api/groups/mealplans/today`, h, w); else throw e; }
    if (list && !Array.isArray(list)) list = list.items || list.data || [];
    const ORDER = ['breakfast', 'lunch', 'dinner', 'side', 'snack'];
    const meals = (list || []).map(m => ({ type: m.entryType || '', name: m.recipe?.name || m.title || '-' }))
      .sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
    return { meals };
  },
  async grocy(base, key, w) {
    const h = { 'GROCY-API-KEY': key };
    const [list, products] = await Promise.all([get(`${base}/api/objects/shopping_list`, h, w), get(`${base}/api/objects/products`, h, w)]);
    const names = new Map((products || []).map(p => [p.id, p.name]));
    const items = (list || []).filter(i => !Number(i.done)).map(i => ({ name: names.get(i.product_id) || i.note || 'Item', amount: Number(i.amount) || 1 }));
    return { items, total: items.length };
  },
  async arr(base, key, w) {
    const q = await get(`${base}/api/v3/queue?pageSize=20&includeSeries=true&includeMovie=true`, { 'X-Api-Key': key }, w);
    const items = (q.records || []).map(r => ({
      title: r.series?.title && r.episode ? `${r.series.title} S${String(r.episode.seasonNumber).padStart(2, '0')}E${String(r.episode.episodeNumber).padStart(2, '0')}` : (r.movie?.title || r.title || '-'),
      progress: r.size ? Math.round((1 - (r.sizeleft || 0) / r.size) * 100) : 0, status: r.trackedDownloadState || r.status || '', timeleft: r.timeleft || '',
    }));
    return { items, total: q.totalRecords ?? items.length };
  },
};

/** Read a value from JSON with a simple path like data.items.0.name or items.length */
function pick(obj, p) {
  let v = obj;
  for (const part of String(p).split('.')) {
    if (v == null) return null;
    v = part === 'length' && Array.isArray(v) ? v.length : v[part];
  }
  return typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : v;
}

function demoWidget(kind, q) {
  const base = new Date(); base.setHours(0, 0, 0, 0);
  switch (kind) {
    case 'weather': return { place: 'Demo City', now: { temp: 27, code: 2 }, days: [0, 1, 2, 3, 4].map(i => ({ date: new Date(base.getTime() + i * 86400000).toISOString().slice(0, 10), code: [2, 61, 3, 1, 80][i], max: [31, 29, 30, 32, 28][i], min: [24, 23, 24, 25, 23][i] })) };
    case 'prayer': return { method: 'Demo times', times: { Fajr: '05:52', Dhuhr: '13:05', Asr: '16:27', Maghrib: '19:10', Isha: '20:24' } };
    case 'custom': return { rows: [{ label: 'Breakfast', value: 'Pancakes with fruit' }, { label: 'Lunch', value: 'Chicken rice' }, { label: 'Dinner', value: 'Grilled fish, salad' }, { label: 'Shopping list', value: '5 items' }] };
    case 'geocode': return { results: [{ name: 'Demo City, Demo Country', lat: 1, lon: 1 }] };
    case 'jellyfin': return { sessions: 3, playing: [{ user: 'kids', device: 'Living room TV', type: 'Episode', title: 'Space Cats - The Big Launch', paused: false }, { user: 'me', device: 'Phone', type: 'Movie', title: 'A Quiet Mountain', paused: true }] };
    case 'immich': return { photos: 48213, videos: 1290, usage: 612e9 };
    case 'homeassistant': return { entities: [{ id: 'sensor.living', name: 'Living room', value: '26.4 °C' }, { id: 'sensor.outside', name: 'Outside', value: '31.0 °C' }, { id: 'lock.front', name: 'Front door', value: 'locked' }, { id: 'sensor.solar', name: 'Solar today', value: '12.6 kWh' }] };
    case 'mealie': return { meals: [{ type: 'breakfast', name: 'Roti canai' }, { type: 'lunch', name: 'Chicken rice' }, { type: 'dinner', name: 'Grilled fish, salad' }] };
    case 'grocy': return { total: 5, items: [{ name: 'Milk', amount: 2 }, { name: 'Eggs', amount: 1 }, { name: 'Rice', amount: 1 }, { name: 'Bananas', amount: 6 }, { name: 'Bread', amount: 1 }] };
    case 'arr': return { total: 2, items: [{ title: 'Space Cats S02E05', progress: 64, status: 'downloading', timeleft: '00:12:40' }, { title: 'A Quiet Mountain', progress: 12, status: 'downloading', timeleft: '01:05:10' }] };
    default: return {};
  }
}
