// Analytics derived from stored attempts: typing model, per-country mastery and weakness, personal
// records, and a time-loss breakdown of a run against your theoretical minimum and the target.
import { TypingModel } from './typing.js';

export const QUIZ_MODES = ['standard', 'region', 'cumulative', 'sequence', 'timed', 'daily'];
export const DRILL_MODES = ['abbrev', 'weak'];

// Keylog: one char per key event: a-z/0-9 letters, '-' backspace, '_' space, '.' other, '|' box cleared
// by a credit (dt 0). Bigram latencies come only from consecutive letters inside one answer.
export function buildModel(attempts, unnaturalMs = 400) {
  const m = new TypingModel();
  for (const a of attempts) {
    if (!a.kl) continue;
    let prev = '';
    for (let i = 0; i < a.kl.length; i++) {
      const ch = a.kl[i];
      if (/[a-z0-9]/.test(ch)) {
        const up = ch.toUpperCase();
        if (prev) m.observe(prev, up, a.kd[i]);
        prev = up;
      } else prev = '';
    }
  }
  m.recomputeScale();
  m.unnaturalMs = unnaturalMs;
  return m;
}

// Fewest keys that could have produced this credit event, given what was guessed just before it.
function optimalFor(ids, guessed, data) {
  const C = data.countries;
  const avail = (i) => C[i].options.filter((o) => o.b.every((b) => guessed[b]));
  const minOf = (i) => avail(i).reduce((best, o) => (o.k < best.k ? o : best), { k: 99, t: '' });
  let best = { k: 0, t: '' };
  for (const i of ids) { const o = minOf(i); best = { k: best.k + o.k, t: best.t ? best.t + '+' + o.t : o.t }; }
  if (ids.length > 1) for (const i of ids) for (const o of avail(i)) if (ids.every((j) => j === i || o.c.includes(j)) && o.k < best.k) best = { k: o.k, t: o.t };
  return best;
}

// Expand a quiz attempt's compact events: ev = [t, tFirst, keys, bs, typed, ...countryIds].
export function events(att, data) {
  const idx = data.idx;
  const guessed = new Uint8Array(data.countries.length);
  for (const id of att.pre || []) guessed[idx[id]] = 1;
  let prevT = 0;
  return (att.ev || []).map(([t, tFirst, keys, bs, typed, ...ids]) => {
    const ii = ids.map((id) => idx[id]);
    const opt = optimalFor(ii, guessed, data);
    for (const i of ii) guessed[i] = 1;
    const e = { t, tFirst, keys, bs, typed, ids: ii, hes: Math.max(0, tFirst - prevT), typ: Math.max(0, t - tFirst), opt: opt.k, optT: opt.t };
    prevT = t;
    return e;
  });
}

export function summarize(att, data) {
  if (DRILL_MODES.includes(att.mode)) {
    const it = att.items || [];
    const ok = it.filter((x) => x[6] !== 'x' && x[6] !== 's');
    return { found: ok.length, total: it.length, perfect: it.filter((x) => x[6] === 'p').length, avgMs: ok.length ? ok.reduce((s, x) => s + (x[3] - x[1]), 0) / ok.length : 0, keys: it.reduce((s, x) => s + x[4], 0), bs: it.reduce((s, x) => s + x[5], 0) };
  }
  const ev = events(att, data);
  const keys = ev.reduce((s, e) => s + e.keys, 0) + (att.tailKeys || 0);
  const opt = ev.reduce((s, e) => s + e.opt, 0);
  const typing = ev.reduce((s, e) => s + e.typ, 0);
  const dur = att.dur || 1;
  return {
    found: ev.reduce((s, e) => s + e.ids.length, 0),
    total: att.total,
    keys, opt,
    bs: ev.reduce((s, e) => s + e.bs, 0),
    eff: keys ? opt / keys : 0,
    wpm: (opt / 5) / (dur / 60000), // effective: optimal characters per minute of run time
    rawWpm: typing ? (keys / 5) / (typing / 60000) : 0, // typing speed while actually typing
    hes: ev.reduce((s, e) => s + e.hes, 0),
    typing,
    col: (att.col || []).length,
    ooo: att.ooo || 0,
  };
}

// Per-country mastery from every attempt, recency-weighted (each new observation weighs 25%).
export function countryStats(attempts, data, settings) {
  const C = data.countries, idx = data.idx;
  const totalK = C.reduce((s, c) => s + c.minKeys + 3, 0);
  const st = C.map((c) => ({ i: c.idx, seen: 0, found: null, time: null, hes: null, typ: null, mist: null, extra: null, drills: 0, perfect: null, last: 0, target: (settings.targetSec * 1000 * (c.minKeys + 3)) / totalK }));
  const ew = (old, v, a = 0.25) => (old == null ? v : old + a * (v - old));
  for (const a of attempts) {
    if (QUIZ_MODES.includes(a.mode)) {
      const ev = events(a, data);
      const got = new Set();
      // Peeked countries were typed only after being revealed: they count as forgotten, and their time is ignored.
      const peeked = new Set((a.peeked || []).map((id) => idx[id]));
      for (const e of ev) {
        const share = 1 / e.ids.length;
        for (const i of e.ids) {
          if (peeked.has(i)) continue;
          got.add(i);
          const s = st[i];
          s.hes = ew(s.hes, e.hes * share); s.typ = ew(s.typ, e.typ * share); s.time = ew(s.time, (e.hes + e.typ) * share);
          s.mist = ew(s.mist, e.bs > 0 ? 1 : 0); s.extra = ew(s.extra, Math.max(0, e.keys - e.opt) * share);
          s.last = a.ts;
        }
      }
      const active = a.active === 'all' || !a.active ? C.map((c) => c.idx) : a.active.map((id) => idx[id]);
      // A run says you forgot a country only if it ran its course: finished, timed out, or given up late.
      // Timed runs stop at the clock, not at what you know: they never count as forgetting.
      if (a.mode !== 'timed' && (a.end === 'complete' || a.end === 'time' || got.size >= active.length / 2)) for (const i of active) { st[i].seen++; st[i].found = ew(st[i].found, got.has(i) ? 1 : 0); }
    } else if (DRILL_MODES.includes(a.mode)) {
      for (const [id, t0, tFirst, t1, keys, bs, res] of a.items || []) {
        const s = st[idx[id]];
        if (!s) continue;
        s.drills++;
        s.perfect = ew(s.perfect, res === 'p' ? 1 : 0);
        if (a.mode === 'weak') s.found = ew(s.found, res === 'x' || res === 's' ? 0 : 1, 0.15);
        if (res !== 's' && res !== 'x') { s.mist = ew(s.mist, bs > 0 || res === 'c' ? 1 : 0, 0.15); }
        s.last = Math.max(s.last, a.ts);
      }
    }
  }
  for (const s of st) {
    const speed = s.time ? Math.min(1, s.target / s.time) : 0;
    s.mastery = s.found == null ? 0 : Math.round(100 * s.found * Math.sqrt(speed) * (1 - 0.4 * (s.mist ?? 0)));
    s.weak = s.found == null && !s.drills ? 6 : (1 - (s.found ?? 1)) * 4 + Math.max(0, (s.time ?? s.target * 2) / s.target - 1) + (s.mist ?? 0) * 1.5 + (s.extra ?? 0) * 0.5 + (1 - (s.perfect ?? 0.5)) * 0.5;
  }
  return st;
}

export function prs(attempts, data) {
  const out = { standard: null, standardCount: null, regions: {}, sequence: null, abbrev: null, weak: null };
  for (const a of attempts) {
    const s = a.sum || {};
    if (a.peeked && a.peeked.length) continue; // assisted runs never set a PR
    if (a.mode === 'standard') {
      if (a.done && (!out.standard || a.dur < out.standard.dur)) out.standard = a;
      if (!out.standardCount || s.found > out.standardCount.sum.found || (s.found === out.standardCount.sum.found && a.dur < out.standardCount.dur)) out.standardCount = a;
    } else if (a.mode === 'region' && a.done) {
      const r = a.meta.region;
      if (!out.regions[r] || a.dur < out.regions[r].dur) out.regions[r] = a;
    } else if (a.mode === 'sequence' && a.done && !a.meta.chunk) {
      if (!out.sequence || a.dur < out.sequence.dur) out.sequence = a;
    } else if (a.mode === 'abbrev') out.abbrev = a;
    else if (a.mode === 'weak') out.weak = a;
  }
  return out;
}

// Where did the time go? Buckets (ms) for a quiz attempt, plus reference times.
export function analysis(att, data, model) {
  const ev = events(att, data);
  let optTyping = 0;
  for (const e of ev) {
    const t = e.optT.split('+')[0];
    optTyping += Math.max(0, model.stringMs(t, '') - model.ms('', t[0])); // keys after the first: the first key ends the recall gap
  }
  const recall = ev.reduce((s, e) => s + e.hes, 0);
  const typing = ev.reduce((s, e) => s + e.typ, 0);
  const lastT = ev.length ? ev[ev.length - 1].t : 0;
  const hesPoints = ev.map((e, k) => ({ k, e, prev: k ? ev[k - 1] : null })).sort((a, b) => b.e.hes - a.e.hes).slice(0, 10);
  const pace = [[0, 0]];
  let n = 0;
  for (const e of ev) { n += e.ids.length; pace.push([e.t, n]); }
  return { ev, recall, typing, optTyping, extraTyping: Math.max(0, typing - optTyping), tail: att.done ? 0 : Math.max(0, (att.dur || 0) - lastT), lastT, hesPoints, pace };
}

export const fmt = (ms, tenths = true) => {
  if (ms == null || !isFinite(ms)) return '–';
  const neg = ms < 0; ms = Math.abs(ms);
  const m = Math.floor(ms / 60000), s = (ms % 60000) / 1000;
  const ss = tenths ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0');
  return (neg ? '−' : '') + (m ? `${m}:${ss}` : tenths ? s.toFixed(1) : String(Math.floor(s)));
};
