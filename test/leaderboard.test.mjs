import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalize, Matcher } from '../site/engine.js';
import { verifyRun, checkName, BOARDS } from '../worker/leaderboard.js';
import worker from '../worker/worker.js';
import { fakeD1 } from '../tools/fake-d1.mjs';

const data = JSON.parse(readFileSync(new URL('../site/data/countries.json', import.meta.url)));
const C = data.countries;
const steps = data.sequence.steps;
const pos = new Map();
steps.forEach((s, k) => s.ids.forEach((i) => pos.set(i, k)));

// Play the default route like the page does (one key every `ms`), producing a stored attempt.
function play({ region = null, ms = 150, ts = Date.now() - 60000 } = {}) {
  const active = new Set(region ? data.regions.find((r) => r.name === region).ids : C.map((c) => c.idx));
  let last = -1;
  for (const i of active) last = Math.max(last, pos.get(i));
  const pre = region ? C.map((c) => c.idx).filter((i) => !active.has(i) && pos.get(i) < last) : [];
  const m = new Matcher(C);
  m.reset(pre);
  let t = 0, kl = '', kd = [], ev = [], found = 0, first = 0, keys = 0;
  for (const s of steps) {
    if (!s.ids.some((i) => active.has(i)) || s.ids.every((i) => m.guessed[i])) continue;
    let box = '';
    for (const ch of s.t) {
      t += ms; kl += ch.toLowerCase(); kd.push(ms);
      if (!keys) first = t;
      keys++;
      box += ch;
      const hits = m.test(normalize(box));
      if (!hits.length) continue;
      m.mark(hits);
      kl += '|'; kd.push(0);
      const act = hits.filter((i) => active.has(i));
      assert.equal(act.length, hits.length, `route collides outside the drill at ${box}`);
      ev.push([t, first, keys, 0, normalize(box), ...act.map((i) => C[i].id)]);
      found += act.length; box = ''; keys = 0;
    }
  }
  assert.equal(found, active.size);
  return {
    id: crypto.randomUUID(), v: 1, ts, mode: region ? 'region' : 'standard', meta: region ? { region } : {},
    active: region ? [...active].map((i) => C[i].id) : 'all', pre: pre.map((i) => C[i].id), total: active.size,
    dur: t, done: true, end: 'complete', ev, col: [], ooo: 0, kl, kd, tailKeys: 0, ua: 'mac',
  };
}

test('a real run of the route verifies, on every board', () => {
  const v = verifyRun(play());
  assert.equal(v.error, undefined);
  assert.equal(v.board, 'all');
  for (const r of data.regions) {
    const a = play({ region: r.name });
    const rv = verifyRun(a);
    assert.equal(rv.error, undefined, r.name + ': ' + rv.error);
    assert.ok(BOARDS[rv.board]);
  }
});

test('forged, assisted, unfinished and impossible runs are rejected', () => {
  const a = play();
  assert.match(verifyRun({ ...a, peeked: ['fr'] }).error, /assisted/);
  assert.match(verifyRun({ ...a, done: false, end: 'giveup' }).error, /completed/);
  assert.match(verifyRun({ ...a, dur: a.dur - 5000 }).error, /duration/);
  const ev = a.ev.map((e) => [...e]);
  ev[3][5] = ev[3][5] === 'fr' ? 'de' : 'fr'; // claim the wrong country for an answer
  assert.match(verifyRun({ ...a, ev }).error, /does not credit/);
  const dropped = { ...a, ev: a.ev.slice(0, -1) };
  dropped.dur = dropped.ev.at(-1)[0];
  assert.match(verifyRun(dropped).error, /every country/);
  assert.match(verifyRun(play({ ms: 10 })).error, /humanly/);
  assert.match(verifyRun({ ...a, ts: Date.now() + 3600000 }).error, /timestamp/);
  assert.match(verifyRun({ ...a, mode: 'sequence' }).error, /mode/);
  assert.match(verifyRun({ ...a, kd: a.kd.map((x) => x * 2) }).error, /keystroke/);
});

test('names: length, characters, reserved and rude ones', () => {
  assert.equal(checkName('  Mike  H ').name, 'Mike H');
  assert.ok(checkName('a').error);
  assert.ok(checkName('x'.repeat(21)).error);
  assert.ok(checkName('<script>').error);
  assert.ok(checkName('guest-1234').error);
  assert.ok(checkName('fuckface').error);
});

const KEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaa', KEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
async function call(env, method, path, key, body) {
  const headers = { 'content-type': 'application/json' };
  if (key) headers['x-sync-key'] = key;
  const r = await worker.fetch(new Request('https://x/countries/api' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return { status: r.status, body: await r.json() };
}

test('submit, rank, rename and read the boards through the Worker', async () => {
  const env = { DB: fakeD1() };
  let r = await call(env, 'POST', '/lb/submit', KEY_A, { attempt: play({ ms: 160 }) });
  assert.equal(r.body.alltime.rank, 1);
  assert.equal(r.body.alltime.improved, true);
  assert.equal(r.body.daily.rank, 1);
  assert.match(r.body.name, /^guest-/);
  r = await call(env, 'POST', '/lb/submit', KEY_B, { attempt: play({ ms: 140 }) });
  assert.equal(r.body.alltime.rank, 1);
  assert.equal(r.body.alltime.total, 2);
  // A slower run does not replace a best.
  r = await call(env, 'POST', '/lb/submit', KEY_B, { attempt: play({ ms: 190 }) });
  assert.equal(r.body.alltime.improved, false);
  assert.equal(r.body.alltime.rank, 1);
  // An old run counts all-time, not today.
  r = await call(env, 'POST', '/lb/submit', KEY_A, { attempt: play({ ms: 120, ts: Date.now() - 3 * 86400000 }) });
  assert.equal(r.body.alltime.rank, 1);
  assert.equal(r.body.daily, null);
  // Forged runs are skipped, not stored.
  r = await call(env, 'POST', '/lb/submit', KEY_A, { attempt: { ...play(), peeked: ['fr'] } });
  assert.match(r.body.skipped, /assisted/);

  assert.equal((await call(env, 'PUT', '/lb/name', KEY_A, { name: 'Mike' })).body.name, 'Mike');
  assert.equal((await call(env, 'PUT', '/lb/name', KEY_B, { name: 'mike' })).status, 409);
  assert.equal((await call(env, 'PUT', '/lb/name', KEY_B, { name: 'Sam' })).body.name, 'Sam');

  r = await call(env, 'GET', '/lb?board=all', null);
  assert.deepEqual(r.body.rows.map((x) => x.name), ['Mike', 'Sam']);
  r = await call(env, 'GET', '/lb?board=all&period=daily', KEY_A);
  assert.deepEqual(r.body.rows.map((x) => [x.name, !!x.you]), [['Sam', false], ['Mike', true]]);
  r = await call(env, 'GET', '/lb?board=europe', KEY_A);
  assert.equal(r.body.rows.length, 0);
  assert.equal(r.body.you, null);
  assert.equal((await call(env, 'GET', '/lb?board=mars', null)).status, 400);
  assert.equal((await call(env, 'POST', '/lb/submit', null, {})).status, 401);
  assert.equal((await call(env, 'GET', '/sync', null)).status, 401);
});
