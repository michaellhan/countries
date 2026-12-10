// Leaderboards for the countries speedrun trainer. Boards: 'all' (all 196, standard mode) and one per
// continent ('europe', 'asia', 'africa', 'north-america', 'south-america', 'oceania'). Periods: all-time
// and daily (UTC day, like Monkeytype). Every submitted run is re-played through the same matching
// engine the page uses, so a run only counts if its typed answers really credit every country.
import { normalize, Matcher } from '../site/engine.js';
import { summarize } from '../site/stats.js';
import data from '../site/data/countries.json' with { type: 'json' };

data.idx = Object.fromEntries(data.countries.map((c) => [c.id, c.idx]));
const C = data.countries;
const slug = (r) => r.toLowerCase().replace(/ /g, '-');
export const BOARDS = { all: { name: 'All countries', ids: C.map((c) => c.idx) } };
for (const r of data.regions) BOARDS[slug(r.name)] = { name: r.name, ids: r.ids };

const TOP = 100;
const DAY_MS = 86400000;
const MIN_TS = Date.UTC(2026, 11, 1);
const MIN_MS_PER_KEY = 60; // 200 wpm sustained over a whole run, recall included, is not a human
export const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export function boardOf(a) {
  if (a?.mode === 'standard' && a.active === 'all') return 'all';
  if (a?.mode === 'region' && a.meta && typeof a.meta.region === 'string') {
    const b = slug(a.meta.region);
    if (b !== 'all' && BOARDS[b]) return b;
  }
  return null;
}

// Returns { board, dur, ts, wpm, eff, keys } or { error }.
export function verifyRun(a, now = Date.now()) {
  const board = boardOf(a);
  if (!board) return { error: 'not a leaderboard mode' };
  if (a.done !== true || a.end !== 'complete') return { error: 'run not completed' };
  if (Array.isArray(a.peeked) && a.peeked.length) return { error: 'assisted run (peeked)' };
  if (typeof a.id !== 'string' || a.id.length > 64) return { error: 'bad id' };
  if (!Number.isFinite(a.ts) || a.ts < MIN_TS || a.ts > now + 5 * 60000) return { error: 'bad timestamp' };
  if (!Number.isFinite(a.dur) || a.dur <= 0 || a.dur > 3 * 3600000) return { error: 'bad duration' };
  const want = new Set(BOARDS[board].ids);
  if (a.total !== want.size) return { error: 'wrong total' };
  if (!Array.isArray(a.pre) || !Array.isArray(a.ev)) return { error: 'missing events' };
  const pre = a.pre.map((id) => data.idx[id]);
  if (pre.some((i) => i == null || want.has(i))) return { error: 'bad pre-guessed list' };
  if (board === 'all' && pre.length) return { error: 'bad pre-guessed list' };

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
  if (got.size !== want.size) return { error: 'not every country credited' };
  if (Math.abs(a.dur - prevT) > 2) return { error: 'duration does not match last answer' };
  // Keystroke log (absent on keyboards that send no key events): its gaps must add up to the run.
  if (Array.isArray(a.kd) && a.kd.length > want.size) {
    const sum = a.kd.reduce((s, x) => s + (+x || 0), 0);
    if (sum > a.dur + 1000 || sum < a.dur - 5000) return { error: 'keystroke timing does not match' };
  }
  const s = summarize(a, data);
  if (s.found !== want.size) return { error: 'not every country credited' };
  if (a.dur < s.opt * MIN_MS_PER_KEY) return { error: 'faster than humanly possible' };
  return { board, dur: Math.round(a.dur), ts: Math.round(a.ts), wpm: +s.wpm.toFixed(1), eff: +s.eff.toFixed(3), keys: s.keys };
}

// ---- names ----
const BLOCK = /(fuck|shit|cunt|nigg|fag|bitch|whore|slut|rape|nazi|hitler|retard|kike|spic|chink|penis|vagina|porn|cock|dick|pussy|admin|moderator|jetpunk)/i;
export function checkName(raw) {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 20) return { error: 'Names are 2–20 characters.' };
  if (!/^[A-Za-z0-9 _.\-]+$/.test(name)) return { error: 'Letters, digits, spaces, _ . - only.' };
  if (/^guest[-_ ]/i.test(name)) return { error: 'Pick a name that is not guest-…' };
  if (BLOCK.test(name.replace(/[^A-Za-z]/g, ''))) return { error: 'Pick another name.' };
  return { name };
}
const guest = (k) => 'guest-' + k.slice(0, 4);
const display = (k, name) => name || guest(k);

async function ensurePlayer(db, k) {
  await db.prepare('INSERT INTO players (k, created) VALUES (?, ?) ON CONFLICT (k) DO NOTHING').bind(k, Date.now()).run();
}

// ---- routes ----
// POST /lb/submit {attempt}            -> { board, alltime: {rank, best, improved}, daily: {...} } or { skipped }
// GET  /lb?board=all&period=alltime|daily -> { board, period, day, rows: [{rank, name, dur, wpm, eff, ts, you}], you, total }
// GET  /lb/me                          -> { name, guest, bests: {board: {dur, rank}} }
// PUT  /lb/name {name}                 -> { name } or { error }
export async function handle(req, env, path, k, json) {
  const db = env.DB;
  const url = new URL(req.url);
  if (req.method === 'GET' && path === '/lb') {
    const board = url.searchParams.get('board') || 'all';
    if (!BOARDS[board]) return json({ error: 'unknown board' }, 400);
    const daily = url.searchParams.get('period') === 'daily';
    const day = utcDay(Date.now());
    const from = daily ? 'lb_daily b' : 'lb_best b';
    const where = daily ? 'b.board = ? AND b.day = ?' : 'b.board = ?';
    const args = daily ? [board, day] : [board];
    const { results } = await db.prepare(`SELECT b.k, b.dur, b.ts, b.wpm, b.eff, p.name FROM ${from} LEFT JOIN players p ON p.k = b.k WHERE ${where} ORDER BY b.dur, b.ts LIMIT ?`).bind(...args, TOP).all();
    const total = await db.prepare(`SELECT COUNT(*) AS n FROM ${from} WHERE ${where}`).bind(...args).first('n');
    const rows = results.map((r, n) => ({ rank: n + 1, name: display(r.k, r.name), guest: !r.name, dur: r.dur, ts: r.ts, wpm: r.wpm, eff: r.eff, you: r.k === k || undefined }));
    let you = null;
    if (k && !rows.some((r) => r.you)) {
      const mine = await db.prepare(`SELECT b.k, b.dur, b.ts, b.wpm, b.eff, p.name FROM ${from} LEFT JOIN players p ON p.k = b.k WHERE ${where} AND b.k = ?`).bind(...args, k).first();
      if (mine) {
        const ahead = await db.prepare(`SELECT COUNT(*) AS n FROM ${from} WHERE ${where} AND (b.dur < ? OR (b.dur = ? AND b.ts < ?))`).bind(...args, mine.dur, mine.dur, mine.ts).first('n');
        you = { rank: ahead + 1, name: display(k, mine.name), guest: !mine.name, dur: mine.dur, ts: mine.ts, wpm: mine.wpm, eff: mine.eff, you: true };
      }
    }
    return json({ board, period: daily ? 'daily' : 'alltime', day, resetsAt: Date.parse(day) + DAY_MS, rows, you, total });
  }
  if (!k) return json({ error: 'missing or malformed x-sync-key' }, 401);

  if (req.method === 'GET' && path === '/lb/me') {
    const p = await db.prepare('SELECT name FROM players WHERE k = ?').bind(k).first();
    return json({ name: display(k, p?.name), guest: !p?.name });
  }
  if (req.method === 'PUT' && path === '/lb/name') {
    const body = await req.json().catch(() => ({}));
    const c = checkName(body.name);
    if (c.error) return json({ error: c.error }, 400);
    await ensurePlayer(db, k);
    const taken = await db.prepare('SELECT k FROM players WHERE name_lc = ? AND k != ?').bind(c.name.toLowerCase(), k).first();
    if (taken) return json({ error: 'That name is taken.' }, 409);
    await db.prepare('UPDATE players SET name = ?, name_lc = ? WHERE k = ?').bind(c.name, c.name.toLowerCase(), k).run();
    return json({ name: c.name });
  }
  if (req.method === 'POST' && path === '/lb/submit') {
    const body = await req.json().catch(() => ({}));
    const now = Date.now();
    const v = verifyRun(body.attempt, now);
    if (v.error) return json({ skipped: v.error });
    await ensurePlayer(db, k);
    const a = body.attempt, day = utcDay(v.ts);
    const cols = '(board, k, id, dur, ts, wpm, eff, keys)';
    const upd = 'DO UPDATE SET id = excluded.id, dur = excluded.dur, ts = excluded.ts, wpm = excluded.wpm, eff = excluded.eff, keys = excluded.keys';
    const prevBest = await db.prepare('SELECT dur FROM lb_best WHERE board = ? AND k = ?').bind(v.board, k).first('dur');
    const prevDay = await db.prepare('SELECT dur FROM lb_daily WHERE board = ? AND day = ? AND k = ?').bind(v.board, day, k).first('dur');
    const stmts = [db.prepare(`INSERT INTO lb_best ${cols} VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (board, k) ${upd} WHERE excluded.dur < lb_best.dur`).bind(v.board, k, a.id, v.dur, v.ts, v.wpm, v.eff, v.keys)];
    // A run counts for the day it was played, and only if it was played in the last day and a half.
    const dailyOk = now - v.ts < 1.5 * DAY_MS;
    if (dailyOk) stmts.push(db.prepare(`INSERT INTO lb_daily (board, day, k, id, dur, ts, wpm, eff, keys) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (board, day, k) ${upd} WHERE excluded.dur < lb_daily.dur`).bind(v.board, day, k, a.id, v.dur, v.ts, v.wpm, v.eff, v.keys));
    await db.batch(stmts);
    const rankOf = async (table, where, args) => {
      const mine = await db.prepare(`SELECT dur, ts FROM ${table} WHERE ${where} AND k = ?`).bind(...args, k).first();
      if (!mine) return null;
      const ahead = await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where} AND (dur < ? OR (dur = ? AND ts < ?))`).bind(...args, mine.dur, mine.dur, mine.ts).first('n');
      const total = await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).bind(...args).first('n');
      return { rank: ahead + 1, total, best: mine.dur };
    };
    const alltime = await rankOf('lb_best', 'board = ?', [v.board]);
    const today = dailyOk && day === utcDay(now) ? await rankOf('lb_daily', 'board = ? AND day = ?', [v.board, day]) : null;
    if (alltime) alltime.improved = prevBest == null || v.dur < prevBest;
    if (today) today.improved = prevDay == null || v.dur < prevDay;
    const p = await db.prepare('SELECT name FROM players WHERE k = ?').bind(k).first();
    return json({ board: v.board, dur: v.dur, alltime, daily: today, name: display(k, p?.name), guest: !p?.name });
  }
  return null;
}
