import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalize, Matcher } from '../site/engine.js';
import { dailySet, utcDay } from '../site/daily.js';
import { verifyRun, BOARDS, isoWeek, SHORTCUT_POOL } from '../worker/leaderboard.js';
import { checkName, sha256 } from '../worker/auth.js';
import worker from '../worker/worker.js';
import { fakeD1 } from '../tools/fake-d1.mjs';

const data = JSON.parse(readFileSync(new URL('../site/data/countries.json', import.meta.url)));
const C = data.countries;
const steps = data.sequence.steps;
const pos = new Map();
steps.forEach((s, k) => s.ids.forEach((i) => pos.set(i, k)));

// Play the default route like the page does (one key every `ms`), producing a stored attempt.
// Options: region, timed (seconds), daily (day string), ms per key, ts.
function play({ region = null, timed = 0, daily = null, ms = 150, ts = Date.now() - 60000 } = {}) {
  const set = daily ? dailySet(daily) : region ? data.regions.find((r) => r.name === region).ids : C.map((c) => c.idx);
  const active = new Set(set);
  let last = -1;
  for (const i of active) last = Math.max(last, pos.get(i));
  const pre = region ? C.map((c) => c.idx).filter((i) => !active.has(i) && pos.get(i) < last) : [];
  const m = new Matcher(C);
  m.reset(pre);
  let t = 0, kl = '', kd = [], ev = [], col = [], found = 0, first = 0, keys = 0, over = false;
  const order = daily ? set.map((i) => ({ t: normalize(C[i].name), ids: [i] })) : steps;
  for (const s of order) {
    if (over || !s.ids.some((i) => active.has(i)) || s.ids.every((i) => m.guessed[i])) continue;
    let box = '', tries = 0;
    retry: while (tries++ < 3 && !s.ids.every((i) => m.guessed[i] || !active.has(i))) for (const ch of (box = '', s.t)) {
      if (timed && t + ms > timed * 1000) { over = true; break; }
      t += ms; kl += ch.toLowerCase(); kd.push(ms);
      if (!keys) first = t;
      keys++;
      box += ch;
      const hits = m.test(normalize(box));
      if (!hits.length) continue;
      m.mark(hits);
      kl += '|'; kd.push(0);
      const act = hits.filter((i) => active.has(i)), out = hits.filter((i) => !active.has(i));
      if (out.length) col.push([t, ...out.map((i) => C[i].id)]);
      if (act.length) { ev.push([t, first, keys, 0, normalize(box), ...act.map((i) => C[i].id)]); found += act.length; }
      box = ''; keys = 0;
      if (!act.length) continue retry; // a collision outside the set ate the answer: type it again
    }
  }
  const mode = daily ? 'daily' : timed ? 'timed' : region ? 'region' : 'standard';
  const done = found === active.size;
  return {
    id: crypto.randomUUID(), v: 1, ts, mode, meta: daily ? { day: daily } : timed ? { secs: timed } : region ? { region } : {},
    active: mode === 'standard' || mode === 'timed' ? 'all' : [...active].map((i) => C[i].id), pre: pre.map((i) => C[i].id), total: active.size,
    dur: timed && !done ? timed * 1000 : t, done, end: done ? 'complete' : 'time', ev, col, ooo: 0, kl, kd, tailKeys: 0, ua: 'mac',
  };
}
// A ranked shortcuts drill: 25 countries, each typed with its shortest answer (`sloppy` adds a letter).
function shortcuts({ ms = 150, sloppy = 0, ts = Date.now() - 60000 } = {}) {
  const ids = [...SHORTCUT_POOL].slice(0, 25);
  let t = 0;
  const items = ids.map((i, n) => {
    const o = C[i].options.reduce((a, b) => (b.k < a.k ? b : a));
    const typed = n < sloppy ? normalize(C[i].name) : o.t;
    const t0 = t;
    t += ms * typed.length;
    return [C[i].id, t0, t0 + ms, t, typed.length, 0, n < sloppy ? 'o' : 'p', typed];
  });
  return { id: crypto.randomUUID(), v: 1, ts, mode: 'abbrev', meta: { ranked: true }, dur: t, end: 'complete', items, kl: '', kd: [], total: 25, done: true };
}

test('real runs verify on every board', () => {
  assert.equal(verifyRun(play()).board, 'all');
  for (const r of data.regions) {
    const v = verifyRun(play({ region: r.name }));
    assert.equal(v.error, undefined, r.name + ': ' + v.error);
    assert.ok(BOARDS[v.board].ids);
  }
  for (const s of [30, 60, 120]) {
    const a = play({ timed: s, ms: 160 });
    const v = verifyRun(a);
    assert.equal(v.error, undefined, s + ': ' + v.error);
    assert.equal(v.board, 'time' + s);
    assert.ok(v.found > 3 && v.found < 196 && v.dur <= s * 1000, JSON.stringify(v));
  }
  const today = utcDay();
  const d = verifyRun(play({ daily: today }));
  assert.equal(d.error, undefined, d.error);
  assert.equal(d.found, 20);
  const sc = verifyRun(shortcuts({ sloppy: 3 }));
  assert.equal(sc.error, undefined, sc.error);
  const base = shortcuts({ sloppy: 3 }).dur;
  assert.ok(sc.dur > base && (sc.dur - base) % 2000 === 0, `${sc.dur} vs ${base}`);
});

test('forged, assisted, unfinished and impossible runs are rejected', () => {
  const a = play();
  assert.match(verifyRun({ ...a, peeked: ['fr'] }).error, /assisted/);
  assert.match(verifyRun({ ...a, done: false, end: 'giveup' }).error, /completed/);
  assert.match(verifyRun({ ...a, dur: a.dur - 5000 }).error, /duration/);
  const ev = a.ev.map((e) => [...e]);
  ev[3][5] = ev[3][5] === 'fr' ? 'de' : 'fr';
  assert.match(verifyRun({ ...a, ev }).error, /does not credit/);
  const dropped = { ...a, ev: a.ev.slice(0, -1) };
  dropped.dur = dropped.ev.at(-1)[0];
  assert.match(verifyRun(dropped).error, /every country/);
  assert.match(verifyRun(play({ ms: 30 })).error, /humanly/);
  assert.match(verifyRun({ ...a, ts: Date.now() + 3600000 }).error, /timestamp/);
  assert.match(verifyRun({ ...a, mode: 'sequence' }).error, /mode/);
  assert.match(verifyRun({ ...a, kd: a.kd.map((x) => x * 2) }).error, /keystroke/);
  const t = play({ timed: 30 });
  const late = { ...t, ev: [...t.ev.slice(0, -1), [...t.ev.at(-1)].map((x, i) => (i < 2 ? x + 5000 : x))] };
  assert.match(verifyRun(late).error, /time ran out/);
  // The daily challenge must be today's countries.
  const yday = utcDay(Date.now() - 3 * 86400000);
  assert.match(verifyRun(play({ daily: yday, ts: Date.parse(yday) + 1000 })).error, /today/);
  const wrong = play({ daily: utcDay() });
  wrong.active = C.slice(0, 20).map((c) => c.id);
  assert.ok(verifyRun(wrong).error);
  const sc = shortcuts();
  assert.match(verifyRun({ ...sc, items: sc.items.slice(1) }).error, /completed/);
  const bad = shortcuts();
  bad.items[2] = [...bad.items[2]]; bad.items[2][7] = 'XYZ';
  assert.match(verifyRun(bad).error, /is not/);
  assert.match(verifyRun(shortcuts({ ms: 20 })).error, /humanly/);
});

test('names and ISO weeks', () => {
  assert.equal(checkName('  Mike  H ').name, 'Mike H');
  assert.ok(checkName('a').error);
  assert.ok(checkName('x'.repeat(21)).error);
  assert.ok(checkName('<script>').error);
  assert.ok(checkName('fuckface').error);
  assert.equal(isoWeek(Date.UTC(2026, 11, 10)), '2026-W50');
  assert.equal(isoWeek(Date.UTC(2027, 0, 1)), '2026-W53');
  assert.equal(isoWeek(Date.UTC(2026, 0, 1)), '2026-W01');
});

async function call(env, method, path, { key, token, body } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (key) headers['x-sync-key'] = key;
  if (token) headers.authorization = 'Bearer ' + token;
  const r = await worker.fetch(new Request('https://x/countries/api' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return { status: r.status, body: await r.json() };
}
const KEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaa', KEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';

test('accounts: sign up, sign in, sync through the account, rename, password, delete', async () => {
  const env = { DB: fakeD1(), ADMIN_EMAIL_SHA256: await sha256('boss@example.com') };
  // Guest history under the browser's key comes along at sign-up.
  await call(env, 'POST', '/attempts', { key: KEY_A, body: { attempts: [{ id: 'g1', mode: 'standard', ts: Date.now() }] } });
  let r = await call(env, 'POST', '/auth/signup', { key: KEY_A, body: { email: 'Mike@Example.com', password: 'hunter22', name: 'Mike' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.adopted, true);
  const tokA = r.body.token;
  assert.equal((await call(env, 'POST', '/auth/signup', { key: KEY_B, body: { email: 'mike@example.com', password: 'hunter22', name: 'Other' } })).status, 409);
  assert.equal((await call(env, 'POST', '/auth/signup', { key: KEY_B, body: { email: 'x@example.com', password: 'hunter22', name: 'mike' } })).status, 409);
  assert.equal((await call(env, 'POST', '/auth/signup', { body: { email: 'x@example.com', password: 'short', name: 'X1' } })).status, 400);
  // Another device signs in and sees the history; its pushes land in the account's store.
  assert.equal((await call(env, 'POST', '/auth/login', { body: { email: 'mike@example.com', password: 'nope' } })).status, 401);
  r = await call(env, 'POST', '/auth/login', { body: { email: 'MIKE@example.com', password: 'hunter22' } });
  const tokA2 = r.body.token;
  assert.ok(tokA2 && tokA2 !== tokA);
  assert.deepEqual((await call(env, 'GET', '/sync', { key: KEY_B, token: tokA2 })).body.attempts.map((a) => a.id), ['g1']);
  await call(env, 'POST', '/attempts', { key: KEY_B, token: tokA2, body: { attempts: [{ id: 'p1', mode: 'standard', ts: Date.now() }] } });
  assert.deepEqual((await call(env, 'GET', '/sync', { token: tokA })).body.attempts.map((a) => a.id).sort(), ['g1', 'p1']);
  assert.equal((await call(env, 'GET', '/sync', { key: KEY_B })).body.attempts.length, 0);
  assert.equal((await call(env, 'GET', '/sync', { key: KEY_B, token: 'x'.repeat(30) })).status, 401);
  assert.equal((await call(env, 'GET', '/auth/me', { token: tokA })).body.account.name, 'Mike');
  assert.equal((await call(env, 'PUT', '/auth/name', { token: tokA, body: { name: 'Mikey' } })).body.account.name, 'Mikey');
  // Changing the password signs out other devices.
  assert.equal((await call(env, 'PUT', '/auth/password', { token: tokA, body: { password: 'wrong', newPassword: 'newpass99' } })).status, 401);
  assert.equal((await call(env, 'PUT', '/auth/password', { token: tokA, body: { password: 'hunter22', newPassword: 'newpass99' } })).status, 200);
  assert.equal((await call(env, 'GET', '/auth/me', { token: tokA2 })).status, 401);
  assert.equal((await call(env, 'POST', '/auth/login', { body: { email: 'mike@example.com', password: 'newpass99' } })).status, 200);
  // Throttling after 10 wrong passwords.
  for (let n = 0; n < 10; n++) await call(env, 'POST', '/auth/login', { body: { email: 'mike@example.com', password: 'bad' } });
  assert.equal((await call(env, 'POST', '/auth/login', { body: { email: 'mike@example.com', password: 'newpass99' } })).status, 429);
  await call(env, 'POST', '/auth/logout', { token: tokA });
  assert.equal((await call(env, 'GET', '/auth/me', { token: tokA })).status, 401);
  // Delete.
  r = await call(env, 'POST', '/auth/signup', { key: KEY_B, body: { email: 'del@example.com', password: 'hunter22', name: 'Gone' } });
  assert.equal((await call(env, 'DELETE', '/auth/account', { token: r.body.token, body: { password: 'hunter22' } })).status, 200);
  assert.equal((await call(env, 'GET', '/lb/profile?name=gone')).status, 404);
});

test('leaderboards: guests are not ranked; boards, periods, profiles, replays and admin', async () => {
  const env = { DB: fakeD1(), ADMIN_EMAIL_SHA256: await sha256('boss@example.com') };
  const sign = async (key, email, name) => (await call(env, 'POST', '/auth/signup', { key, body: { email, password: 'hunter22', name } })).body.token;
  const A = await sign(KEY_A, 'a@example.com', 'Ana'), B = await sign(KEY_B, 'boss@example.com', 'Boss');
  assert.equal((await call(env, 'POST', '/lb/submit', { key: KEY_A, body: { attempt: play() } })).status, 401);
  let r = await call(env, 'POST', '/lb/submit', { token: A, body: { attempt: play({ ms: 160 }) } });
  assert.ok(r.body.alltime, JSON.stringify(r.body));
  assert.equal(r.body.alltime.rank, 1);
  assert.equal(r.body.weekly.rank, 1);
  assert.equal(r.body.daily.rank, 1);
  r = await call(env, 'POST', '/lb/submit', { token: B, body: { attempt: play({ ms: 140 }) } });
  assert.equal(r.body.alltime.rank, 1);
  assert.equal(r.body.alltime.total, 2);
  r = await call(env, 'POST', '/lb/submit', { token: B, body: { attempt: play({ ms: 190 }) } });
  assert.equal(r.body.alltime.improved, false);
  // An old run counts all-time only.
  r = await call(env, 'POST', '/lb/submit', { token: A, body: { attempt: play({ ms: 120, ts: Date.now() - 8.5 * 86400000 }) } });
  assert.equal(r.body.alltime.rank, 1);
  assert.equal(r.body.weekly, null);
  assert.equal(r.body.daily, null);
  assert.match((await call(env, 'POST', '/lb/submit', { token: A, body: { attempt: { ...play(), peeked: ['fr'] } } })).body.skipped, /assisted/);
  // Timed: more countries wins, then the earlier last answer.
  await call(env, 'POST', '/lb/submit', { token: A, body: { attempt: play({ timed: 60, ms: 170 }) } });
  r = await call(env, 'POST', '/lb/submit', { token: B, body: { attempt: play({ timed: 60, ms: 150 }) } });
  assert.equal(r.body.alltime.rank, 1);
  // Daily challenge and shortcuts.
  r = await call(env, 'POST', '/lb/submit', { token: A, body: { attempt: play({ daily: utcDay() }) } });
  assert.equal(r.body.daily.rank, 1);
  assert.equal(r.body.alltime, null);
  r = await call(env, 'POST', '/lb/submit', { token: A, body: { attempt: shortcuts({ sloppy: 1 }) } });
  assert.equal(r.body.alltime.rank, 1);
  r = await call(env, 'POST', '/lb/submit', { token: B, body: { attempt: shortcuts() } });
  assert.equal(r.body.alltime.rank, 1);

  r = await call(env, 'GET', '/lb?board=all');
  assert.deepEqual(r.body.rows.map((x) => x.name), ['Ana', 'Boss']);
  assert.equal(r.body.signedIn, false);
  r = await call(env, 'GET', '/lb?board=all&period=week', { token: A });
  assert.deepEqual(r.body.rows.map((x) => [x.name, !!x.you]), [['Boss', false], ['Ana', true]]);
  assert.ok(r.body.resetsAt > Date.now());
  r = await call(env, 'GET', '/lb?board=time60');
  assert.deepEqual(r.body.rows.map((x) => x.name), ['Boss', 'Ana']);
  assert.ok(r.body.rows[0].found > r.body.rows[1].found);
  r = await call(env, 'GET', '/lb?board=daily&period=all');
  assert.equal(r.body.period, 'day');
  assert.equal(r.body.rows.length, 1);
  assert.equal((await call(env, 'GET', '/lb?board=mars')).status, 400);

  // Profile and replay.
  const p = (await call(env, 'GET', '/lb/profile?name=ANA')).body;
  assert.equal(p.name, 'Ana');
  assert.ok(p.bests.all.rank === 1 && p.bests.time60 && p.bests.shortcuts);
  assert.equal(p.trend.length, 2);
  assert.ok(p.recent.length >= 5);
  const run = (await call(env, 'GET', '/lb/run?id=' + p.bests.all.id)).body;
  assert.equal(run.name, 'Ana');
  assert.equal(run.attempt.ev.length > 100, true);
  assert.equal((await call(env, 'GET', '/lb/run?id=nope')).status, 404);

  // Admin: only the admin account; remove a run, rename, ban (and unban).
  assert.equal((await call(env, 'DELETE', '/lb/admin/run', { token: A, body: { id: p.bests.all.id } })).status, 403);
  assert.equal((await call(env, 'GET', '/auth/me', { token: B })).body.account.admin, true);
  await call(env, 'DELETE', '/lb/admin/run', { token: B, body: { id: p.bests.all.id } });
  assert.deepEqual((await call(env, 'GET', '/lb?board=all')).body.rows.map((x) => x.name), ['Boss']);
  assert.equal((await call(env, 'PUT', '/lb/admin/rename', { token: B, body: { name: 'ana', newName: 'Ana2' } })).body.name, 'Ana2');
  await call(env, 'POST', '/lb/admin/ban', { token: B, body: { name: 'ana2' } });
  assert.deepEqual((await call(env, 'GET', '/lb?board=time60')).body.rows.map((x) => x.name), ['Boss']);
  assert.equal((await call(env, 'POST', '/lb/submit', { token: A, body: { attempt: play() } })).body.skipped, 'banned');
  await call(env, 'POST', '/lb/admin/ban', { token: B, body: { name: 'ana2', banned: false } });
  assert.ok((await call(env, 'POST', '/lb/submit', { token: A, body: { attempt: play() } })).body.alltime);
});
