// Leaderboards for the countries speedrun trainer, Monkeytype-style: you need an account to rank, and
// every submitted run is re-played through the same matching engine the page uses, so a run only
// counts if its typed answers really credit what it claims.
//   Boards: all (196), europe..oceania (one continent), time30/time60/time120 (most countries in the
//   time, then earliest last answer), shortcuts (25 random countries, shortest type-in, +2 s per
//   imperfect one), daily (today's 20 countries, the same for everyone).
//   Periods: all-time, weekly (ISO week, UTC) and daily (UTC day); the daily challenge is daily only.
import { normalize, Matcher } from '../site/engine.js';
import { summarize } from '../site/stats.js';
import { dailySet, utcDay, DAILY_N } from '../site/daily.js';
import data from '../site/data/countries.json' with { type: 'json' };
import { sessionAccount, isAdmin, checkName } from './auth.js';

data.idx = Object.fromEntries(data.countries.map((c) => [c.id, c.idx]));
const C = data.countries;
const ALL = C.map((c) => c.idx);
const slug = (r) => r.toLowerCase().replace(/ /g, '-');
export const TIMED = [30, 60, 120];
export const SHORTCUTS_N = 25, SHORTCUT_PENALTY = 2000;
export const BOARDS = { all: { name: 'All countries' } };
for (const r of data.regions) BOARDS[slug(r.name)] = { name: r.name, ids: r.ids };
for (const s of TIMED) BOARDS['time' + s] = { name: `${s < 60 ? s + ' s' : s / 60 + ' min'}`, timed: s };
BOARDS.shortcuts = { name: 'Shortcuts' };
BOARDS.daily = { name: 'Daily challenge', dailyOnly: true };

const TOP = 100;
const DAY_MS = 86400000;
const MIN_TS = Date.UTC(2026, 11, 1);
const MIN_MS_PER_KEY = 60; // 200 wpm sustained over a whole run, recall included, is not a human
const minK = (i) => Math.min(...C[i].options.map((o) => o.k));
// Ranked shortcuts draw from the countries that have one: a shortest answer shorter than the name.
export const SHORTCUT_POOL = new Set(ALL.filter((i) => minK(i) < normalize(C[i].name).length));
export function isoWeek(ms) {
  const d = new Date(ms);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const y = t.getUTCFullYear(), wk = Math.ceil(((t - Date.UTC(y, 0, 1)) / DAY_MS + 1) / 7);
  return `${y}-W${String(wk).padStart(2, '0')}`;
}
function weekEnd(ms) {
  const d = new Date(ms), dow = d.getUTCDay() || 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + (8 - dow) * DAY_MS;
}

export function boardOf(a) {
  if (!a || typeof a.mode !== 'string') return null;
  if (a.mode === 'standard' && a.active === 'all') return 'all';
  if (a.mode === 'region' && typeof a.meta?.region === 'string') { const b = slug(a.meta.region); return BOARDS[b]?.ids ? b : null; }
  if (a.mode === 'timed' && TIMED.includes(a.meta?.secs)) return 'time' + a.meta.secs;
  if (a.mode === 'abbrev' && a.meta?.ranked === true) return 'shortcuts';
  if (a.mode === 'daily' && typeof a.meta?.day === 'string') return 'daily';
  return null;
}

// Re-play a quiz attempt's events. Returns { found, last } or { error }.
function replayQuiz(a, want, pre) {
  const m = new Matcher(C);
  m.reset(pre);
  const got = new Set();
  let prevT = 0;
  for (const e of a.ev) {
    if (!Array.isArray(e) || e.length < 6) return { error: 'bad event' };
    const [t, tFirst, keys, bs, typed, ...ids] = e;
    if (!Number.isFinite(t) || t < prevT || !Number.isFinite(tFirst) || tFirst > t + 1 || !Number.isFinite(keys) || !Number.isFinite(bs)) return { error: 'bad event timing' };
    if (typeof typed !== 'string' || !typed || normalize(typed) !== typed) return { error: 'bad typed answer' };
    const hits = m.test(typed);
    const act = hits.filter((i) => want.has(i)).map((i) => C[i].id).sort();
    const claim = [...ids].sort();
    if (!act.length || act.join() !== claim.join()) return { error: `“${typed}” does not credit ${claim.join(', ')}` };
    m.mark(hits);
    for (const i of hits) if (want.has(i)) got.add(i);
    prevT = t;
  }
  return { found: got.size, last: prevT };
}
const kdSum = (a) => (Array.isArray(a.kd) ? a.kd.reduce((s, x) => s + (+x || 0), 0) : null);

// Returns { board, found, dur, ts, wpm, eff, keys } or { error }.
export function verifyRun(a, now = Date.now()) {
  const board = boardOf(a);
  if (!board) return { error: 'not a leaderboard mode' };
  if (typeof a.id !== 'string' || !a.id || a.id.length > 64) return { error: 'bad id' };
  if (!Number.isFinite(a.ts) || a.ts < MIN_TS || a.ts > now + 5 * 60000) return { error: 'bad timestamp' };
  if (!Number.isFinite(a.dur) || a.dur <= 0 || a.dur > 3 * 3600000) return { error: 'bad duration' };
  if (Array.isArray(a.peeked) && a.peeked.length) return { error: 'assisted run (peeked)' };
  if (board === 'shortcuts') return verifyShortcuts(a);

  const B = BOARDS[board];
  let want;
  if (board === 'daily') {
    if (a.meta.day !== utcDay(a.ts) || now - Date.parse(a.meta.day) > 2 * DAY_MS) return { error: 'not today’s challenge' };
    want = new Set(dailySet(a.meta.day, C.length));
    const act = Array.isArray(a.active) ? a.active.map((id) => data.idx[id]) : [];
    if (act.length !== DAILY_N || act.some((i) => !want.has(i))) return { error: 'not today’s countries' };
  } else want = new Set(B.ids || ALL);
  if (!B.timed && (a.done !== true || a.end !== 'complete')) return { error: 'run not completed' };
  if (a.total !== want.size) return { error: 'wrong total' };
  if (!Array.isArray(a.pre) || !Array.isArray(a.ev)) return { error: 'missing events' };
  const pre = a.pre.map((id) => data.idx[id]);
  if (pre.some((i) => i == null || want.has(i))) return { error: 'bad pre-guessed list' };
  if (board !== 'all' && !B.ids && pre.length) return { error: 'bad pre-guessed list' };
  if (board === 'all' && pre.length) return { error: 'bad pre-guessed list' };

  const r = replayQuiz(a, want, pre);
  if (r.error) return r;
  let dur;
  if (B.timed) {
    const limit = B.timed * 1000;
    if (!r.found) return { error: 'no countries named' };
    if (r.last > limit + 50) return { error: 'answer after the time ran out' };
    const ks = kdSum(a);
    if (ks != null && a.kd.length > r.found && ks > limit + 1000) return { error: 'keystroke timing does not match' };
    dur = r.last;
  } else {
    if (r.found !== want.size) return { error: 'not every country credited' };
    if (Math.abs(a.dur - r.last) > 2) return { error: 'duration does not match last answer' };
    // Keystroke log (absent on keyboards that send no key events): its gaps must add up to the run.
    const ks = kdSum(a);
    if (ks != null && a.kd.length > want.size && (ks > a.dur + 1000 || ks < a.dur - 5000)) return { error: 'keystroke timing does not match' };
    dur = a.dur;
  }
  const s = summarize(a, data);
  if (s.found !== r.found) return { error: 'count does not match' };
  if (r.last < s.opt * MIN_MS_PER_KEY) return { error: 'faster than humanly possible' };
  return { board, found: r.found, dur: Math.round(dur), ts: Math.round(a.ts), wpm: +s.wpm.toFixed(1), eff: +s.eff.toFixed(3), keys: s.keys };
}

// Ranked shortcuts: 25 distinct countries, each answered with a string that credits it (every other
// country pre-guessed, so prefixes never collide). Score: time + 2 s per answer longer than the shortest.
function verifyShortcuts(a) {
  if (a.done !== true || a.end !== 'complete' || !Array.isArray(a.items) || a.items.length !== SHORTCUTS_N || a.total !== SHORTCUTS_N) return { error: 'run not completed' };
  const m = new Matcher(C), seen = new Set();
  let prev = 0, imperfect = 0, keys = 0, opt = 0;
  for (const it of a.items) {
    if (!Array.isArray(it) || it.length < 8) return { error: 'bad item' };
    const [id, t0, tf, t1, k, bs, res, typed] = it;
    const i = data.idx[id];
    if (i == null || seen.has(i) || !SHORTCUT_POOL.has(i)) return { error: 'bad country list' };
    seen.add(i);
    if (![t0, tf, t1, k, bs].every(Number.isFinite) || t0 < prev - 1 || t1 < t0) return { error: 'bad item timing' };
    if (res === 's' || res === 'x' || typeof typed !== 'string' || !typed || normalize(typed) !== typed) return { error: 'skipped answer' };
    m.reset(ALL.filter((j) => j !== i));
    if (!m.test(typed).includes(i)) return { error: `“${typed}” is not ${C[i].name}` };
    if (typed.length > minK(i) || bs > 0) imperfect++;
    keys += Math.max(k, typed.length);
    opt += minK(i);
    prev = t1;
  }
  if (Math.abs(a.dur - prev) > 50) return { error: 'duration does not match last answer' };
  if (prev < opt * MIN_MS_PER_KEY) return { error: 'faster than humanly possible' };
  return { board: 'shortcuts', found: SHORTCUTS_N, imperfect, dur: Math.round(prev + imperfect * SHORTCUT_PENALTY), ts: Math.round(a.ts), wpm: +((opt / 5) / (prev / 60000)).toFixed(1), eff: +(opt / Math.max(1, keys)).toFixed(3), keys };
}

// ---- routes ----
// GET    /lb?board=&period=all|week|day   -> { rows: [{rank, name, found, dur, wpm, eff, ts, id, you}], you, total, resetsAt }
// POST   /lb/submit {attempt}             -> { board, alltime, weekly, daily: {rank, total, improved} } or { skipped }
// GET    /lb/profile?name=                -> { name, created, runs, timeMs, bests: {board: {...}}, recent: [...], trend: [...] }
// GET    /lb/run?id=                      -> { name, board, attempt } (a verified run's full data, for replays)
// DELETE /lb/admin/run {id}               -> admin: remove a run from every board
// POST   /lb/admin/ban {name, banned}     -> admin: ban (removes all scores, blocks submissions) or unban
// PUT    /lb/admin/rename {name, newName} -> admin: rename a player
const ORDER = 'found DESC, dur ASC, ts ASC';
const better = 'excluded.found > scores.found OR (excluded.found = scores.found AND excluded.dur < scores.dur)';
function periodKey(period, ms) { return period === 'day' ? utcDay(ms) : period === 'week' ? isoWeek(ms) : ''; }

async function rankIn(db, board, period, pkey, uid) {
  const mine = await db.prepare('SELECT found, dur, ts FROM scores WHERE board = ? AND period = ? AND pkey = ? AND uid = ?').bind(board, period, pkey, uid).first();
  if (!mine) return null;
  const ahead = await db.prepare('SELECT COUNT(*) AS n FROM scores WHERE board = ? AND period = ? AND pkey = ? AND (found > ? OR (found = ? AND (dur < ? OR (dur = ? AND ts < ?))))').bind(board, period, pkey, mine.found, mine.found, mine.dur, mine.dur, mine.ts).first('n');
  const total = await db.prepare('SELECT COUNT(*) AS n FROM scores WHERE board = ? AND period = ? AND pkey = ?').bind(board, period, pkey).first('n');
  return { rank: ahead + 1, total, found: mine.found, dur: mine.dur };
}

export async function handle(req, env, path, k, json) {
  const db = env.DB;
  const url = new URL(req.url);
  const me = await sessionAccount(req, env);

  if (req.method === 'GET' && path === '/lb') {
    const board = url.searchParams.get('board') || 'all';
    if (!BOARDS[board]) return json({ error: 'unknown board' }, 400);
    let period = url.searchParams.get('period');
    if (!['all', 'week', 'day'].includes(period)) period = 'all';
    if (BOARDS[board].dailyOnly) period = 'day';
    const now = Date.now(), pkey = periodKey(period, now);
    const { results } = await db.prepare(`SELECT s.uid, s.id, s.found, s.dur, s.ts, s.wpm, s.eff, a.name FROM scores s JOIN accounts a ON a.uid = s.uid WHERE s.board = ? AND s.period = ? AND s.pkey = ? ORDER BY s.${ORDER.replace(/, /g, ', s.')} LIMIT ?`).bind(board, period, pkey, TOP).all();
    const total = await db.prepare('SELECT COUNT(*) AS n FROM scores WHERE board = ? AND period = ? AND pkey = ?').bind(board, period, pkey).first('n');
    const row = (r, rank) => ({ rank, name: r.name, found: r.found, dur: r.dur, ts: r.ts, wpm: r.wpm, eff: r.eff, id: r.id, you: (me && r.uid === me.uid) || undefined });
    const rows = results.map((r, n) => row(r, n + 1));
    let you = null;
    if (me && !rows.some((r) => r.you)) {
      const rk = await rankIn(db, board, period, pkey, me.uid);
      if (rk) {
        const r = await db.prepare('SELECT * FROM scores WHERE board = ? AND period = ? AND pkey = ? AND uid = ?').bind(board, period, pkey, me.uid).first();
        you = row({ ...r, name: me.name }, rk.rank);
      }
    }
    const resetsAt = period === 'day' ? Date.parse(utcDay(now)) + DAY_MS : period === 'week' ? weekEnd(now) : null;
    return json({ board, period, pkey, resetsAt, rows, you, total, signedIn: !!me });
  }

  if (req.method === 'GET' && path === '/lb/profile') {
    const name = String(url.searchParams.get('name') || '').toLowerCase();
    const acc = await db.prepare('SELECT * FROM accounts WHERE name_lc = ?').bind(name).first();
    if (!acc) return json({ error: 'No such player.' }, 404);
    const agg = await db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN board LIKE \'time%\' THEN CAST(substr(board, 5) AS INTEGER) * 1000 ELSE dur END), 0) AS t FROM runs WHERE uid = ?').bind(acc.uid).first();
    const all = await db.prepare('SELECT COUNT(*) AS n FROM attempts WHERE k = ?').bind(acc.k).first('n');
    const bests = {};
    const { results: mine } = await db.prepare("SELECT board, id, found, dur, ts, wpm FROM scores WHERE uid = ? AND period = 'all'").bind(acc.uid).all();
    for (const s of mine) bests[s.board] = { ...s, rank: (await rankIn(db, s.board, 'all', '', acc.uid))?.rank };
    const { results: recent } = await db.prepare('SELECT id, board, found, dur, ts, wpm, eff FROM runs WHERE uid = ? ORDER BY ts DESC LIMIT 25').bind(acc.uid).all();
    const { results: trend } = await db.prepare("SELECT dur, ts FROM runs WHERE uid = ? AND board = 'all' ORDER BY ts LIMIT 500").bind(acc.uid).all();
    return json({ name: acc.name, created: acc.created, banned: acc.banned ? true : undefined, ranked: agg.n, attempts: all, timeMs: agg.t, bests, recent, trend, you: (me && me.uid === acc.uid) || undefined });
  }

  if (req.method === 'GET' && path === '/lb/run') {
    const id = url.searchParams.get('id') || '';
    const r = await db.prepare('SELECT r.board, r.found, r.dur, r.uid, a.name, a.k FROM runs r JOIN accounts a ON a.uid = r.uid WHERE r.id = ?').bind(id).first();
    if (!r) return json({ error: 'No such run.' }, 404);
    const att = await db.prepare('SELECT data FROM attempts WHERE k = ? AND id = ?').bind(r.k, id).first('data');
    if (!att) return json({ error: 'Run data missing.' }, 404);
    return json({ name: r.name, board: r.board, found: r.found, dur: r.dur, attempt: JSON.parse(att) });
  }

  if (path.startsWith('/lb/admin/')) {
    if (!(await isAdmin(env, me))) return json({ error: 'Admins only.' }, 403);
    const body = await req.json().catch(() => ({}));
    if (req.method === 'DELETE' && path === '/lb/admin/run') {
      await db.batch([db.prepare('DELETE FROM scores WHERE id = ?').bind(String(body.id)), db.prepare('DELETE FROM runs WHERE id = ?').bind(String(body.id))]);
      return json({ ok: true });
    }
    const acc = await db.prepare('SELECT * FROM accounts WHERE name_lc = ?').bind(String(body.name || '').toLowerCase()).first();
    if (!acc) return json({ error: 'No such player.' }, 404);
    if (req.method === 'POST' && path === '/lb/admin/ban') {
      const stmts = [db.prepare('UPDATE accounts SET banned = ? WHERE uid = ?').bind(body.banned === false ? 0 : 1, acc.uid)];
      if (body.banned !== false) stmts.push(db.prepare('DELETE FROM scores WHERE uid = ?').bind(acc.uid), db.prepare('DELETE FROM runs WHERE uid = ?').bind(acc.uid));
      await db.batch(stmts);
      return json({ ok: true });
    }
    if (req.method === 'PUT' && path === '/lb/admin/rename') {
      const c = checkName(body.newName);
      if (c.error) return json({ error: c.error }, 400);
      if (await db.prepare('SELECT 1 FROM accounts WHERE name_lc = ? AND uid != ?').bind(c.name.toLowerCase(), acc.uid).first()) return json({ error: 'That name is taken.' }, 409);
      await db.prepare('UPDATE accounts SET name = ?, name_lc = ? WHERE uid = ?').bind(c.name, c.name.toLowerCase(), acc.uid).run();
      return json({ ok: true, name: c.name });
    }
    return null;
  }

  if (req.method === 'POST' && path === '/lb/submit') {
    if (!me) return json({ error: 'Sign in to be on the leaderboard.' }, 401);
    if (me.banned) return json({ skipped: 'banned' });
    const body = await req.json().catch(() => ({}));
    const now = Date.now();
    const a = body.attempt;
    const v = verifyRun(a, now);
    if (v.error) return json({ skipped: v.error });
    // Keep the run's full data in the account's history, so it can be replayed.
    const data = JSON.stringify(a);
    const stmts = [];
    if (data.length <= 256 * 1024) stmts.push(db.prepare('INSERT INTO attempts (k, id, ts, mode, rcv, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (k, id) DO NOTHING').bind(me.k, a.id, v.ts, a.mode.slice(0, 20), now * 1000, data));
    stmts.push(db.prepare('INSERT INTO runs (uid, id, board, found, dur, ts, wpm, eff, keys) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (uid, id) DO NOTHING').bind(me.uid, a.id, v.board, v.found, v.dur, v.ts, v.wpm, v.eff, v.keys));
    // A run counts for the day and week it was played in, if that was in the last day and a half / 8 days.
    const periods = BOARDS[v.board].dailyOnly ? ['day'] : ['all', 'week', 'day'];
    const live = { all: true, week: now - v.ts < 8 * DAY_MS, day: now - v.ts < 1.5 * DAY_MS };
    const keyOf = (p) => (v.board === 'daily' ? a.meta.day : periodKey(p, v.ts));
    const prev = {};
    for (const p of periods) if (live[p]) {
      prev[p] = await db.prepare('SELECT found, dur FROM scores WHERE board = ? AND period = ? AND pkey = ? AND uid = ?').bind(v.board, p, keyOf(p), me.uid).first();
      stmts.push(db.prepare(`INSERT INTO scores (board, period, pkey, uid, id, found, dur, ts, wpm, eff, keys) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (board, period, pkey, uid) DO UPDATE SET id = excluded.id, found = excluded.found, dur = excluded.dur, ts = excluded.ts, wpm = excluded.wpm, eff = excluded.eff, keys = excluded.keys WHERE ${better}`).bind(v.board, p, keyOf(p), me.uid, a.id, v.found, v.dur, v.ts, v.wpm, v.eff, v.keys));
    }
    await db.batch(stmts);
    const out = { board: v.board, found: v.found, dur: v.dur, name: me.name };
    const current = { all: '', week: isoWeek(now), day: utcDay(now) };
    for (const [p, label] of [['all', 'alltime'], ['week', 'weekly'], ['day', 'daily']]) {
      if (!live[p] || !periods.includes(p) || keyOf(p) !== current[p]) { out[label] = null; continue; }
      const rk = await rankIn(db, v.board, p, keyOf(p), me.uid);
      const was = prev[p];
      if (rk) rk.improved = !was || v.found > was.found || (v.found === was.found && v.dur < was.dur);
      out[label] = rk;
    }
    return json(out);
  }
  return null;
}
