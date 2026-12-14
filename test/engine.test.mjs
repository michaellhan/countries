import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalize, compile, Matcher } from '../site/engine.js';
import { planSequence } from '../site/plan.js';
import { TypingModel } from '../site/typing.js';

const data = JSON.parse(readFileSync(new URL('../site/data/countries.json', import.meta.url)));
const C = data.countries;
const byId = Object.fromEntries(C.map((c) => [c.id, c.idx]));
const ids = (list) => list.map((i) => C[i].id).sort();

// Type `raw` one character at a time like a player; returns [{at, credited:[ids]}] and leftover box text.
function typeInto(m, raw) {
  let box = '';
  const events = [];
  for (const ch of raw) {
    box += ch;
    const hit = m.test(normalize(box));
    if (hit.length) { m.mark(hit); events.push({ at: box, credited: ids(hit) }); box = ''; }
  }
  return { events, box };
}

test('normalization folds case, accents, punctuation and spaces like JetPunk', () => {
  assert.equal(normalize("Côte d'Ivoire"), 'COTEDIVOIRE');
  assert.equal(normalize('São Tomé & Príncipe'), 'SAOTOMEPRINCIPE');
  assert.equal(normalize('  st. lucia '), 'STLUCIA');
  assert.equal(normalize('U.S.A.'), 'USA');
  assert.equal(normalize('Guinea-Bissau'), 'GUINEABISSAU');
  assert.equal(normalize('Straße'), 'STRASSE');
  assert.equal(normalize('Türkiye'), 'TURKIYE');
});

test('roster: 196 answers, JetPunk regions 45/48/54/23/12/14, every display name accepted', () => {
  assert.equal(C.length, 196);
  assert.deepEqual(data.regions.map((r) => [r.name, r.ids.length]), [['Europe', 45], ['Asia', 48], ['Africa', 54], ['North America', 23], ['South America', 12], ['Oceania', 14]]);
  const m = new Matcher(C);
  for (const c of C) {
    m.reset();
    const hit = m.test(normalize(c.name));
    assert.ok(hit.includes(c.idx), `${c.name} not accepted`);
  }
});

test('all 196 answers have nonempty, distinct pattern lists', () => {
  assert.equal(C.length, 196);
  const patternLists = new Map();
  for (const c of C) {
    assert.ok(Array.isArray(c.typeins) && c.typeins.length > 0, `${c.name} has no patterns`);
    const patternList = JSON.stringify(c.typeins.map(({ mode, val }) => [mode, val]));
    assert.ok(!patternLists.has(patternList), `${c.name} has the same pattern list as ${patternLists.get(patternList)}`);
    patternLists.set(patternList, c.name);
  }
});

test('JetPunk behaviours observed on the live quiz', () => {
  const m = new Matcher(C);
  m.reset();
  // NIGERIA typed before Niger is guessed: Niger fires at NIGER, then "IA" is left in the box.
  let r = typeInto(m, 'nigeria');
  assert.deepEqual(r.events, [{ at: 'niger', credited: ['ne'] }]);
  assert.equal(r.box, 'ia');
  m.reset([byId.ne]);
  assert.deepEqual(typeInto(m, 'nigeria').events, [{ at: 'nigeria', credited: ['ng'] }]);
  // CONGO credits both Congos at once.
  m.reset();
  assert.deepEqual(typeInto(m, 'congo').events, [{ at: 'congo', credited: ['cd', 'cg'] }]);
  // DR is the Dominican Republic, so DRC only works once it is guessed.
  m.reset();
  assert.deepEqual(typeInto(m, 'drc').events, [{ at: 'dr', credited: ['do'] }]);
  m.reset([byId.do]);
  assert.deepEqual(typeInto(m, 'drc').events, [{ at: 'drc', credited: ['cd'] }]);
  // UK fires inside UKRAINE (and THEUKRAINE), so the United Kingdom must come first.
  m.reset();
  assert.deepEqual(typeInto(m, 'ukraine').events[0], { at: 'uk', credited: ['gb'] });
  m.reset();
  assert.deepEqual(typeInto(m, 'the ukraine').events[0], { at: 'the uk', credited: ['gb'] });
  // Wildcard regexes and alternates.
  m.reset();
  for (const [typed, id] of [['kazastan', 'kz'], ['kyrgistan', 'kg'], ['the bahamas', 'bs'], ['st. lucia', 'lc'], ['Côte d’Ivoire', 'ci'], ['burma', 'mm'], ['holland', 'nl'], ['ceylon', 'lk'], ['holy see', 'va'], ['fsm', 'fm'], ['nz', 'nz'], ['usa', 'us'], ['gb', 'gb']]) {
    m.reset();
    assert.deepEqual(typeInto(m, typed).events.at(-1)?.credited, [id], typed);
  }
  // Not accepted: USSR-era and partial names, prefixes that are too short.
  for (const typed of ['england', 'scotland', 'zaire', 'congo republic'.slice(0, 4), 'us', 'kaz', 'swazi']) {
    m.reset();
    assert.equal(typeInto(m, typed).events.length, 0, typed);
  }
  // Prefix matching: extra letters after a complete answer never matter (it fired already).
  m.reset();
  assert.deepEqual(typeInto(m, 'chinatown').events[0], { at: 'china', credited: ['cn'] });
});

test('every stored type-in credits exactly its country (plus listed co-credits) at its last key', () => {
  const m = new Matcher(C);
  for (const c of C) for (const o of c.options) {
    m.reset(o.b);
    const r = typeInto(m, o.t);
    assert.equal(r.events.length, 1, `${c.id} ${o.t}: ${JSON.stringify(r.events)}`);
    assert.equal(r.events[0].at, o.t, `${c.id} ${o.t} fired early`);
    assert.deepEqual(r.events[0].credited, ids([c.idx, ...o.c]), `${c.id} ${o.t}`);
    assert.equal(o.k, o.t.length);
    // Each listed blocker really fires on a proper prefix when unguessed.
    for (const b of o.b) {
      m.reset(o.b.filter((x) => x !== b));
      assert.ok(typeInto(m, o.t).events[0].credited.includes(C[b].id), `${c.id} ${o.t} blocker ${C[b].id}`);
    }
  }
});

test('brute force: no string of 1-4 letters beats the computed minimum for any country', () => {
  const re = C.map((c) => compile(c.typeins));
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  // first[x] = shortest length at which some string first fires x (proper prefixes never firing x)
  const best = new Array(C.length).fill(Infinity);
  const walk = (s, alive) => {
    for (const ch of A) {
      const t = s + ch;
      const still = [];
      for (const x of alive) { if (re[x].test(t)) { if (t.length < best[x]) best[x] = t.length; } else still.push(x); }
      if (t.length < 4) walk(t, still);
    }
  };
  walk('', C.map((c) => c.idx));
  for (const c of C) if (best[c.idx] <= 4) assert.ok(c.minKeys <= best[c.idx], `${c.id}: brute ${best[c.idx]} < min ${c.minKeys}`);
  assert.deepEqual(C.filter((c) => c.minKeys <= 3).map((c) => c.id + ':' + c.options[0].t).sort(),
    ['ae:UAE', 'cd:DRC', 'cf:CAR', 'cn:PRC', 'do:DR', 'fm:FSM', 'gb:UK', 'kr:ROK', 'nz:NZ', 'pg:PNG', 'sa:KSA', 'tw:ROC', 'us:USA'].sort());
});

test('the recommended route includes every country exactly once', () => {
  const route = data.sequence.steps.flatMap((step) => step.ids);
  assert.deepEqual(route.sort((a, b) => a - b), C.map((c) => c.idx).sort((a, b) => a - b));
});

test('the recommended sequence completes the quiz with exactly the planned keystrokes', () => {
  const m = new Matcher(C);
  m.reset();
  let keys = 0;
  for (const step of data.sequence.steps) {
    const r = typeInto(m, step.t);
    keys += step.t.length;
    assert.equal(r.events.length, 1, step.t);
    assert.deepEqual(r.events[0].credited, ids(step.ids), step.t);
  }
  assert.equal(m.guessed.reduce((a, b) => a + b, 0), 196);
  assert.equal(keys, data.sequence.keys);
  // Replanning the same order with a fresh model reproduces it.
  const p = planSequence(data.sequence.order, C, new TypingModel());
  assert.equal(p.keys, data.sequence.keys);
});

test('geography: centroids sit near known capitals (catches swapped shapes)', () => {
  const capitals = { cg: [-4.27, 15.28], cd: [-4.32, 15.31], ne: [13.51, 2.11], ng: [9.06, 7.49], gn: [9.64, -13.58], gw: [11.86, -15.6], gq: [3.75, 8.78],
    dm: [15.3, -61.39], do: [18.49, -69.93], sd: [15.5, 32.56], ss: [4.85, 31.58], fm: [6.92, 158.16], ws: [-13.83, -171.76], tv: [-8.52, 179.2], ki: [1.45, 173.0],
    at: [48.21, 16.37], au: [-35.28, 149.13], sk: [48.15, 17.11], si: [46.05, 14.51], xk: [42.66, 21.17], tw: [25.03, 121.57], kp: [39.03, 125.75], kr: [37.57, 126.98],
    mk: [41.99, 21.43], sz: [-26.32, 31.14], tl: [-8.56, 125.57], cv: [14.93, -23.51], st: [0.34, 6.73], km: [-11.7, 43.26], mh: [7.09, 171.38], nr: [-0.55, 166.92], pw: [7.5, 134.62] };
  const rad = Math.PI / 180;
  const km = (a, b) => 6371 * 2 * Math.asin(Math.sqrt(Math.sin(((b[0] - a[0]) * rad) / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(((b[1] - a[1]) * rad) / 2) ** 2));
  const limit = { cd: 1300, cg: 600, ne: 1200, ng: 700, sd: 900, ss: 600, au: 3000, ki: 2500, fm: 1500 };
  for (const [id, cap] of Object.entries(capitals)) {
    const c = C[byId[id]];
    assert.ok(km([c.lat, c.lon], cap) < (limit[id] ?? 450), `${id} centroid ${c.lat},${c.lon} is ${km([c.lat, c.lon], cap) | 0} km from capital`);
  }
});
