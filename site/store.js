// Persistence: attempts in IndexedDB (local-first), settings in localStorage, and sync with the
// Worker + D1 at /countries/api (keyed by a random sync key the player can copy to other devices).
const DB_NAME = 'countries-speedrun';
const API = '/countries/api';
const LS = { settings: 'ctr.settings', key: 'ctr.syncKey', outbox: 'ctr.outbox', rcv: 'ctr.lastRcv', profileAt: 'ctr.profileAt' };

let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('attempts', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('attempts', mode);
    const out = fn(t.objectStore('attempts'));
    t.oncomplete = () => res(out && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
  });
};

export const DEFAULT_SETTINGS = {
  targetSec: 107,
  regionOrder: null, // null = data.regionOrder
  sequence: null, // null = recommended; else array of country ids
  pins: {}, // { countryId: 'TYPEIN' }
  unnaturalMs: 400,
  timer: 'elapsed', // elapsed (counts up, 15:00 limit) | countdown (JetPunk)
  clockV: 2,
  showSplits: true,
  showTables: true,
  showMap: true,
  drillSize: 25,
  contextual: true, // drills pre-guess what comes earlier in your sequence (real-run prefix collisions)
  masteryFactor: 1.6,
  hints: 'hesitate', // sequence mode: always | hesitate | never
  updated: 0,
};

// Settings saved before the clock switched to counting up keep 'countdown'; move them over once.
const migrate = (o) => (o.clockV === 2 ? o : { ...o, timer: 'elapsed', clockV: 2 });
export function loadSettings() {
  try { return { ...DEFAULT_SETTINGS, ...migrate(JSON.parse(localStorage.getItem(LS.settings) || '{}')) }; } catch { return { ...DEFAULT_SETTINGS }; }
}
export function saveSettings(s, { remote = true } = {}) {
  s.updated = Date.now();
  localStorage.setItem(LS.settings, JSON.stringify(s));
  if (remote) scheduleProfilePush(s);
}

export async function allAttempts() {
  const list = await tx('readonly', (st) => st.getAll());
  return list.sort((a, b) => a.ts - b.ts);
}
export async function putAttempts(list) {
  if (!list.length) return;
  await tx('readwrite', (st) => { for (const a of list) st.put(a); });
}
export async function deleteAllLocal() {
  await tx('readwrite', (st) => st.clear());
}

// ---- sync ----
export function syncKey() {
  let k = localStorage.getItem(LS.key);
  if (!k) {
    const a = new Uint8Array(18);
    crypto.getRandomValues(a);
    k = btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_');
    localStorage.setItem(LS.key, k);
  }
  return k;
}
export function setSyncKey(k) {
  localStorage.setItem(LS.key, k);
  localStorage.removeItem(LS.rcv);
  localStorage.removeItem(LS.profileAt);
}
export const validKey = (k) => /^[A-Za-z0-9_-]{20,64}$/.test(k);

let status = { state: 'idle', at: 0, error: '' };
const listeners = new Set();
export const onSync = (fn) => listeners.add(fn);
const setStatus = (s) => { status = { ...status, ...s }; listeners.forEach((f) => f(status)); };
export const syncStatus = () => status;

async function api(path, opts = {}) {
  const r = await fetch(API + path, { ...opts, headers: { 'content-type': 'application/json', 'x-sync-key': syncKey(), ...authHeaders(), ...(opts.headers || {}) } });
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    let msg = '';
    try { msg = JSON.parse(body).error; } catch { msg = r.status === 404 ? 'sync server unreachable' : ''; }
    throw new Error(`${r.status} ${msg || ''}`.trim());
  }
  return r.json();
}

const outbox = () => JSON.parse(localStorage.getItem(LS.outbox) || '[]');
export async function saveAttempt(a) {
  await putAttempts([a]);
  localStorage.setItem(LS.outbox, JSON.stringify([...new Set([...outbox(), a.id])]));
  pushOutbox();
}

let pushing = false;
export async function pushOutbox() {
  if (pushing || !navigator.onLine) return;
  const ids = outbox();
  if (!ids.length) return;
  pushing = true;
  try {
    setStatus({ state: 'syncing' });
    const d = await db();
    const all = await Promise.all(ids.map((id) => new Promise((res) => { const r = d.transaction('attempts').objectStore('attempts').get(id); r.onsuccess = () => res(r.result); r.onerror = () => res(null); })));
    const list = all.filter(Boolean);
    for (let i = 0; i < list.length; i += 20) await api('/attempts', { method: 'POST', body: JSON.stringify({ attempts: list.slice(i, i + 20) }) });
    const left = outbox().filter((id) => !ids.includes(id));
    localStorage.setItem(LS.outbox, JSON.stringify(left));
    setStatus({ state: 'ok', at: Date.now(), error: '' });
  } catch (e) {
    setStatus({ state: 'error', error: String(e.message || e) });
  } finally { pushing = false; }
}

let profileTimer = null;
function scheduleProfilePush(s) {
  clearTimeout(profileTimer);
  profileTimer = setTimeout(async () => {
    try {
      await api('/profile', { method: 'PUT', body: JSON.stringify({ data: s, updated: s.updated }) });
      localStorage.setItem(LS.profileAt, String(s.updated));
      setStatus({ state: 'ok', at: Date.now(), error: '' });
    } catch (e) { setStatus({ state: 'error', error: String(e.message || e) }); }
  }, 1500);
}

// Pull new attempts (and a newer profile) from the server. Returns { added, settings } where settings
// is non-null when the server copy was newer and has been adopted.
export async function pull() {
  setStatus({ state: 'syncing' });
  try {
    let since = +(localStorage.getItem(LS.rcv) || 0), added = 0, settings = null;
    for (let page = 0; page < 50; page++) {
      const r = await api('/sync?since=' + since);
      if (r.attempts.length) { await putAttempts(r.attempts); added += r.attempts.length; }
      since = r.next ?? since;
      localStorage.setItem(LS.rcv, String(since));
      if (r.profile && page === 0) {
        const local = loadSettings();
        if (r.profile.updated > (local.updated || 0)) {
          settings = { ...DEFAULT_SETTINGS, ...migrate(r.profile.data), updated: r.profile.updated };
          localStorage.setItem(LS.settings, JSON.stringify(settings));
        } else if ((local.updated || 0) > r.profile.updated) scheduleProfilePush(local);
      }
      if (!r.more) break;
    }
    setStatus({ state: 'ok', at: Date.now(), error: '' });
    pushOutbox();
    return { added, settings };
  } catch (e) {
    setStatus({ state: 'error', error: String(e.message || e) });
    return { added: 0, settings: null };
  }
}
window.addEventListener('online', () => pushOutbox());

// ---- accounts ----
// Signed in, requests carry the session token and sync with the account's store (on every device);
// the guest sync key is only used until then. Signing out clears this browser's copy, like Monkeytype.
const SES = 'ctr.session', ACC = 'ctr.account';
export const session = () => localStorage.getItem(SES);
export function account() { try { return JSON.parse(localStorage.getItem(ACC) || 'null'); } catch { return null; } }
const setAccount = (a) => (a ? localStorage.setItem(ACC, JSON.stringify(a)) : localStorage.removeItem(ACC));
const authHeaders = () => (session() ? { authorization: 'Bearer ' + session() } : {});
async function authCall(method, path, body) {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', 'x-sync-key': syncKey(), ...authHeaders() }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong (' + r.status + ').');
  return j;
}
// After signing in: this browser's attempts go into the account, then everything comes back down.
async function adopt(r, merge) {
  localStorage.setItem(SES, r.token);
  setAccount(r.account);
  localStorage.removeItem(LS.rcv);
  localStorage.removeItem(LS.profileAt);
  if (merge) { const all = await allAttempts(); localStorage.setItem(LS.outbox, JSON.stringify(all.map((a) => a.id))); await pushOutbox(); }
  return r.account;
}
export async function signup(email, password, name) { const r = await authCall('POST', '/auth/signup', { email, password, name }); return adopt(r, !r.adopted); }
export async function login(email, password) { return adopt(await authCall('POST', '/auth/login', { email, password }), true); }
export async function logout() {
  await pushOutbox();
  if (outbox().length && !confirm('Some runs have not reached the server yet and will be lost. Sign out anyway?')) return false;
  try { await authCall('POST', '/auth/logout'); } catch { /* already signed out */ }
  for (const k of [SES, ACC, LS.key, LS.rcv, LS.outbox, LS.profileAt, LB_SENT]) localStorage.removeItem(k);
  await deleteAllLocal();
  return true;
}
export async function refreshAccount() {
  if (!session()) return null;
  try { const r = await authCall('GET', '/auth/me'); setAccount(r.account); return r.account; } catch (e) {
    if (/Not signed in/.test(e.message)) { localStorage.removeItem(SES); setAccount(null); }
    return account();
  }
}
export async function setName(name) { const r = await authCall('PUT', '/auth/name', { name }); setAccount(r.account); return r.account; }
export const changePassword = (password, newPassword) => authCall('PUT', '/auth/password', { password, newPassword });
export async function deleteAccount(password) {
  await authCall('DELETE', '/auth/account', { password });
  for (const k of [SES, ACC, LS.key, LS.rcv, LS.outbox, LS.profileAt, LB_SENT]) localStorage.removeItem(k);
  await deleteAllLocal();
}

// ---- leaderboards ----
// Signed-in players' completed, unassisted runs on a leaderboard mode go to /lb/submit; the server
// re-plays them through the engine and keeps each player's best per board (all time, week, day).
const LB_SENT = 'ctr.lbSent';
const slug = (r) => r.toLowerCase().replace(/ /g, '-');
export function lbBoardOf(a) {
  if (!a || (a.peeked && a.peeked.length)) return null;
  const done = a.done && a.end === 'complete';
  if (a.mode === 'standard' && a.active === 'all' && done) return 'all';
  if (a.mode === 'region' && a.meta?.region && done) return slug(a.meta.region);
  if (a.mode === 'timed' && a.meta?.secs && a.ev?.length) return 'time' + a.meta.secs;
  if (a.mode === 'abbrev' && a.meta?.ranked && done) return 'shortcuts';
  if (a.mode === 'daily' && done && a.meta?.day === new Date().toISOString().slice(0, 10)) return 'daily';
  return null;
}
const sentIds = () => JSON.parse(localStorage.getItem(LB_SENT) || '[]');
export async function lbSubmit(a) {
  if (!session()) return { guest: true };
  const r = await authCall('POST', '/lb/submit', { attempt: a });
  if (!sentIds().includes(a.id)) localStorage.setItem(LB_SENT, JSON.stringify([...sentIds(), a.id].slice(-100)));
  return r;
}
// Each board's best run in this browser goes up once (runs from before signing in or before leaderboards).
export async function lbBackfill(attempts) {
  if (!session()) return;
  const best = {};
  for (const a of attempts) {
    const b = lbBoardOf(a);
    if (!b) continue;
    const found = a.sum?.found ?? 0, cur = best[b];
    if (!cur || found > (cur.sum?.found ?? 0) || (found === (cur.sum?.found ?? 0) && a.dur < cur.dur)) best[b] = a;
  }
  const sent = sentIds();
  for (const a of Object.values(best)) if (!sent.includes(a.id)) { try { await lbSubmit(a); } catch { return; } }
}
async function getJson(path) {
  const r = await fetch(API + path, { headers: authHeaders() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'unavailable');
  return j;
}
export const lbBoard = (board, period) => getJson(`/lb?board=${encodeURIComponent(board)}&period=${period}`);
export const lbProfile = (name) => getJson('/lb/profile?name=' + encodeURIComponent(name));
export const lbRun = (id) => getJson('/lb/run?id=' + encodeURIComponent(id));
export const adminRemoveRun = (id) => authCall('DELETE', '/lb/admin/run', { id });
export const adminBan = (name, banned) => authCall('POST', '/lb/admin/ban', { name, banned });
export const adminRename = (name, newName) => authCall('PUT', '/lb/admin/rename', { name, newName });
