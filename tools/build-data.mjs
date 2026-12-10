// Builds site/data/countries.json: roster, regions, accepted answers, every short valid type-in with its
// prefix-collision blockers and co-credits (verified with the real RegExp engine), minimum keystrokes,
// and the default recall sequence (the world-record route). Run after build-map.mjs:  node tools/build-data.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { compile, normalize, typeinSource } from '../site/engine.js';
import { enumerate } from './regex-nfa.mjs';
import { TypingModel } from '../site/typing.js';
import { planSequence } from '../site/plan.js';

const src = JSON.parse(readFileSync(new URL('../data/jetpunk-source.json', import.meta.url)));
const geo = JSON.parse(readFileSync(new URL('../data/geo.json', import.meta.url)));
const model = new TypingModel();

const stripHtml = (s) => s.replace(/<br\s*\/?>/g, ' ').replace(/<\/div><div>/g, ' ').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const regionOf = {};
for (const [r, ids] of Object.entries(src.regions)) for (const i of ids) regionOf[i] = r;

const countries = src.answers.map(([display, id, ti], idx) => {
  const typeins = ti.split(/\|(?=[scre]:)/).map((x) => ({ mode: x[0], val: x.slice(2) }));
  return { idx, id, name: stripHtml(display), typeins, region: regionOf[idx], ...geo[id] };
});
const res = countries.map((c) => compile(c.typeins));

// For each candidate string: does it credit X at exactly its last key, and who else is involved?
function analyse(x, s) {
  if (!res[x].test(s)) return null;
  for (let L = 1; L < s.length; L++) if (res[x].test(s.slice(0, L))) return null; // X fires earlier: not minimal
  const b = [], c = [];
  for (let y = 0; y < countries.length; y++) {
    if (y === x) continue;
    let blocked = false;
    for (let L = 1; L < s.length; L++) if (res[y].test(s.slice(0, L))) { blocked = true; break; }
    if (blocked) b.push(y);
    else if (res[y].test(s)) c.push(y);
  }
  return { t: s, k: s.length, b, c };
}

// "Natural" = a real spelling with a few letters dropped (two, or one per four typed): the string is a
// subsequence of the start of the real name or an accepted alternate, ending at most that many letters
// late. Invented or swapped letters are misspellings. The planner prefers natural strings unless a
// misspelling is clearly faster, and the enumeration beam keeps natural prefixes first.
const ALIASES = { gb: ['UK', 'GB', 'BRITAIN', 'GREATBRITAIN'], us: ['USA', 'UNITEDSTATESOFAMERICA'], kn: ['STKITTS'], lc: ['STLUCIA'], vc: ['STVINCENT'], va: ['HOLYSEE'], ci: ['COTEDIVOIRE'], mk: ['MACEDONIA', 'NORTHERNMACEDONIA'], pg: ['NEWGUINEA'], ag: ['BARBUDA'], ss: ['SOUTHERNSUDAN'], nr: ['NAURU'] };
const dropped = (s, n) => { let j = 0, i = 0; for (; i < n.length && j < s.length; i++) if (n[i] === s[j]) j++; return j === s.length ? i - s.length : Infinity; };
for (const c of countries) {
  const names = [normalize(c.name), 'THE' + normalize(c.name), ...c.typeins.filter((t) => t.mode !== 'r').map((t) => t.val), ...(ALIASES[c.id] || [])];
  const natural = (s) => names.some((n) => dropped(s, n) <= Math.max(2, Math.floor(s.length / 4)));
  const cands = new Set();
  for (const t of c.typeins) for (const s of enumerate(typeinSource(t), { slack: 2, cost: (s) => model.stringMs(s) + (natural(s) ? 0 : 1000) })) cands.add(s);
  let opts = [...cands].map((s) => analyse(c.idx, s)).filter(Boolean);
  if (!opts.length) throw new Error('no valid type-in for ' + c.id);
  const minK = Math.min(...opts.map((o) => o.k));
  opts.forEach((o) => { o.ms = model.stringMs(o.t); if (natural(o.t)) o.n = 1; });
  opts.sort((a, b) => a.k - b.k || a.b.length - b.b.length || a.ms - b.ms);
  // Keep a compact, useful set: per length, the fastest few natural and misspelled strings (blocked and
  // unblocked kept apart), and always the shortest unblocked one.
  const keep = [], seen = {};
  const free = opts.find((o) => !o.b.length);
  for (const o of opts) {
    const key = o.k + (o.n ? 'n' : 'm') + (o.b.length ? 'b' : '');
    seen[key] = (seen[key] || 0) + 1;
    if (seen[key] <= (o.k === minK ? 6 : 3)) keep.push(o);
  }
  if (free && !keep.includes(free)) keep.push(free);
  c.options = keep.map(({ t, k, b, c, n }) => ({ t, k, b, c, ...(n ? { n } : {}) }));
  c.minKeys = minK;
  c.freeKeys = free ? free.k : null;
  const full = normalize(c.name);
  c.full = res[c.idx].test(full) ? full : null;
  c.accepted = c.typeins.map((t) => (t.mode === 's' ? t.val + '…' : t.mode === 'c' ? '…' + t.val + '…' : t.mode === 'e' ? '…' + t.val : t.val.replace(/^\^/, '')));
}

// Default recall order: the 1:47 world record (mythicalrocket, 2023-04-07,
// https://www.youtube.com/watch?v=rKmL4o3UL_M), read off the video. A map sweep: Equatorial Guinea and the
// five stans as an opener, then Oceania, Africa (north, west, central, east, south, islands), North America
// (mainland, then the Caribbean), South America, Europe (north-west, centre, Baltics to Balkans, Iberia,
// Greece) and the rest of Asia (Turkey, Russia, Caucasus, Middle East, south, east, south-east). USA (not
// legible in the video) follows Canada; Taiwan sits where the video shows one unread answer. The planner
// still picks each type-in (fewest keys at the default speed), so only the recall order is copied.
const WR_ROUTE = `gq uz kz kg tj tm
  au pg fm nz sb pw nr mh ki vu tv fj to ws
  eg ly tn dz ma mr ml ne td sd cv sn gm gn gw sl lr ci bf gh tg bj ng cm cf ss er dj et so ke ug rw bi tz st ga cg cd ao zm mw mz zw bw na za ls sz mg km sc mu
  ca us mx gt bz hn sv ni cr pa cu bs ht do jm ag dm kn lc vc bb gd tt
  co ve gy sr ec pe br bo py ar cl uy
  is ie gb no se fi dk de nl be lu fr ad ch li at pl cz sk hu si it mc sm va mt ee lv lt by ua md ro bg hr ba rs me xk al mk es pt gr
  tr ru ge am az cy sy lb il jo sa ye om ae qa bh kw iq ir af pk mn cn in np mv lk bt bd mm th la kh vn kp kr jp tw ph my sg bn id tl`.split(/\s+/);
const REGION_ORDER = ['Oceania', 'Africa', 'North America', 'South America', 'Europe', 'Asia'];
const byId = Object.fromEntries(countries.map((c) => [c.id, c.idx]));
if (new Set(WR_ROUTE).size !== countries.length || WR_ROUTE.some((id) => !(id in byId))) throw new Error('WR_ROUTE must list every country once');
const order = WR_ROUTE.map((id) => byId[id]);
const plan = planSequence(order, countries, model);

const out = {
  version: 1,
  source: src.source,
  extracted: src.extracted,
  seconds: src.seconds,
  regions: Object.entries(src.regions).map(([name, ids]) => ({ name, ids })),
  regionOrder: REGION_ORDER,
  countries: countries.map(({ idx, id, name, region, lat, lon, typeins, accepted, full, minKeys, freeKeys, options }) => ({ idx, id, name, region, lat, lon, typeins, accepted, full, minKeys, freeKeys, options })),
  sequence: { order: plan.steps.map((s) => s.i), steps: plan.steps.map((s) => ({ t: s.t, ids: s.ids })), keys: plan.keys },
};
writeFileSync(new URL('../site/data/countries.json', import.meta.url), JSON.stringify(out));
const naive = countries.reduce((s, c) => s + (c.full ? c.full.length : 99), 0);
console.log(`countries.json: ${countries.length} countries, ${plan.steps.length} steps, ${plan.keys} keys for a full run (full names: ${naive}); predicted pure typing ${(plan.ms / 1000).toFixed(1)}s at default speed`);
console.log('Blocked minima:', countries.filter((c) => c.freeKeys !== c.minKeys).map((c) => `${c.id}:${c.options[0].t}<-${c.options[0].b.map((i) => countries[i].id)}`).join(' '));
console.log('Co-credits:', countries.flatMap((c) => c.options.filter((o) => o.c.length).map((o) => `${c.id}:${o.t}+${o.c.map((i) => countries[i].id)}`)).join(' '));
