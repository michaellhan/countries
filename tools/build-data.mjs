// Builds site/data/countries.json: roster, regions, accepted answers, every short valid type-in with its
// prefix-collision blockers and co-credits (verified with the real RegExp engine), minimum keystrokes,
// and a default geographic recall sequence. Run after build-map.mjs:  node tools/build-data.mjs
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

// Default recall order: regions in a geographic loop, each walked as a nearest-neighbour path from a
// fixed start, then improved with 2-opt (open path) on great-circle distance between centroids.
const rad = Math.PI / 180;
const dist = (a, b) => {
  const p = countries[a], q = countries[b];
  const h = Math.sin(((q.lat - p.lat) * rad) / 2) ** 2 + Math.cos(p.lat * rad) * Math.cos(q.lat * rad) * Math.sin(((q.lon - p.lon) * rad) / 2) ** 2;
  return 2 * Math.asin(Math.sqrt(h));
};
const byId = Object.fromEntries(countries.map((c) => [c.id, c.idx]));
const REGION_ORDER = [['Europe', 'is'], ['Asia', 'tr'], ['Oceania', 'au'], ['North America', 'ca'], ['South America', 'co'], ['Africa', 'eg']];
function tour(ids, start) {
  const left = new Set(ids); left.delete(start);
  const path = [start];
  while (left.size) {
    const last = path[path.length - 1];
    let best = null, bd = Infinity;
    for (const j of left) { const d = dist(last, j); if (d < bd) { bd = d; best = j; } }
    path.push(best); left.delete(best);
  }
  for (let improved = true; improved;) {
    improved = false;
    for (let i = 1; i < path.length - 1; i++) for (let j = i + 1; j < path.length; j++) {
      const a = path[i - 1], b = path[i], c = path[j], d = path[j + 1];
      const before = dist(a, b) + (d !== undefined ? dist(c, d) : 0);
      const after = dist(a, c) + (d !== undefined ? dist(b, d) : 0);
      if (after < before - 1e-9) { path.splice(i, j - i + 1, ...path.slice(i, j + 1).reverse()); improved = true; }
    }
  }
  return path;
}
const order = REGION_ORDER.flatMap(([r, s]) => tour(src.regions[r], byId[s]));
const plan = planSequence(order, countries, model);

const out = {
  version: 1,
  source: src.source,
  extracted: src.extracted,
  seconds: src.seconds,
  regions: Object.entries(src.regions).map(([name, ids]) => ({ name, ids })),
  regionOrder: REGION_ORDER.map(([r]) => r),
  countries: countries.map(({ idx, id, name, region, lat, lon, typeins, accepted, full, minKeys, freeKeys, options }) => ({ idx, id, name, region, lat, lon, typeins, accepted, full, minKeys, freeKeys, options })),
  sequence: { order: plan.steps.map((s) => s.i), steps: plan.steps.map((s) => ({ t: s.t, ids: s.ids })), keys: plan.keys },
};
writeFileSync(new URL('../site/data/countries.json', import.meta.url), JSON.stringify(out));
const naive = countries.reduce((s, c) => s + (c.full ? c.full.length : 99), 0);
console.log(`countries.json: ${countries.length} countries, ${plan.steps.length} steps, ${plan.keys} keys for a full run (full names: ${naive}); predicted pure typing ${(plan.ms / 1000).toFixed(1)}s at default speed`);
console.log('Blocked minima:', countries.filter((c) => c.freeKeys !== c.minKeys).map((c) => `${c.id}:${c.options[0].t}<-${c.options[0].b.map((i) => countries[i].id)}`).join(' '));
console.log('Co-credits:', countries.flatMap((c) => c.options.filter((o) => o.c.length).map((o) => `${c.id}:${o.t}+${o.c.map((i) => countries[i].id)}`)).join(' '));
