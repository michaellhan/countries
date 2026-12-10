import { normalize, Matcher } from './engine.js';
import { planSequence } from './plan.js';
import { loadSettings, saveSettings, allAttempts, saveAttempt, putAttempts, deleteAllLocal, pull, pushOutbox, onSync, syncStatus, syncKey, setSyncKey, validKey, DEFAULT_SETTINGS, lbBoardOf, lbSubmit, lbBackfill, lbBoard, lbProfile, lbRun, adminRemoveRun, adminBan, adminRename, account, refreshAccount, signup, login, logout, setName, changePassword, deleteAccount } from './store.js';
import { dailySet, utcDay } from './daily.js';
import { buildModel, countryStats, prs, summarize, analysis, events, fmt, QUIZ_MODES } from './stats.js';
import { WorldMap } from './map.js';
import { TypingRun, typingOptions, typingPath } from './typemode.js';

const V = new URL(import.meta.url).searchParams.get('v') || 'dev';
const app = document.getElementById('app');
const S = { view: 'menu', run: null, keys: {} };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// Run clock: always m:ss.t so the digits never jump as a minute passes.
const clock = (ms) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(1).padStart(4, '0')}`;
const pct = (x) => (x == null || !isFinite(x) ? '–' : Math.round(x * 100) + '%');
const sec = (ms) => (ms == null || !isFinite(ms) ? '–' : (ms / 1000).toFixed(ms < 10000 ? 2 : 1) + 's');
const TABLE_GROUPS = [['Europe'], ['Asia'], ['Africa'], ['North America'], ['South America', 'Oceania']];
const REGION_KEYS = ['Europe', 'Asia', 'Africa', 'North America', 'South America', 'Oceania'];

// ---------- pages ----------
// Every screen has its own URL under the site root (index.html sets <base href> to it). The deploy
// copies index.html into each folder, so any of these URLs can be loaded, bookmarked or opened in a tab.
const BASE = new URL('.', document.baseURI).pathname;
const slug = (r) => r.toLowerCase().replace(/ /g, '-');
const PAGE = { menu: '', stats: 'stats/', study: 'route/', settings: 'settings/', help: 'help/', pickRegion: 'regional/', pickChunk: 'sequence/', leaderboard: 'leaderboard/', login: 'login/', profile: 'u/', replay: 'replay/' };
const TITLE = { leaderboard: 'Leaderboard', login: 'Sign in', profile: 'Profile', replay: 'Replay', stats: 'Stats', study: 'Route', settings: 'Settings', help: 'Keys & rules', pickRegion: 'Regional practice', pickChunk: 'Sequence' };
function runPath(o) {
  if (o.drill) return o.ranked ? 'shortcuts/' : o.drill === 'abbrev' ? 'abbreviations/' : 'weakness/';
  if (o.mode === 'timed') return 'time/?s=' + o.secs;
  if (o.mode === 'daily') return 'daily/';
  if (o.mode === 'region') return 'regional/?region=' + slug(o.region);
  if (o.mode === 'sequence') return 'sequence/?part=' + (o.chunk || 'full');
  return o.mode + '/'; // standard/, cumulative/
}
function setPage(rel, title) {
  document.title = title ? `${title} · Countries Speedrun` : 'Countries Speedrun Trainer';
  const url = BASE + rel;
  if (location.pathname + location.search + location.hash === url) return;
  history[S.restoring ? 'replaceState' : 'pushState'](null, '', url);
}
// Open whatever the address bar points at (first load, back/forward).
function openPath() {
  S.restoring = true;
  try {
    const rel = location.pathname.startsWith(BASE) ? location.pathname.slice(BASE.length) : '';
    const seg = rel.split('/')[0] || { study: 'route' }[location.hash.slice(1)] || location.hash.slice(1); // old #stats links
    const q = new URLSearchParams(location.search);
    if (seg === 'regional' && q.get('region')) {
      const r = REGION_KEYS.find((x) => slug(x) === q.get('region'));
      if (r) return startQuiz({ mode: 'region', region: r });
    }
    if (seg === 'sequence' && q.get('part')) {
      const n = q.get('part') === 'full' ? 0 : +q.get('part');
      if (n === 0 || chunks()[n - 1]) return startQuiz({ mode: 'sequence', chunk: n });
    }
    if (seg === 'leaderboard') { LB.board = ALL_BOARDS.some(([b]) => b === q.get('board')) ? q.get('board') : 'all'; LB.period = PERIODS.some(([p]) => p === q.get('period')) ? q.get('period') : 'all'; }
    if (seg === 'u') S.profileName = q.get('name') || '';
    if (seg === 'replay') S.replayId = q.get('id') || '';
    if (seg === 'time' && TIMED.includes(+q.get('s'))) return startQuiz({ mode: 'timed', secs: +q.get('s') });
    if (seg === 'daily') return startQuiz({ mode: 'daily', day: utcDay() });
    if (seg === 'shortcuts') return startDrill('abbrev', { ranked: true });
    if (seg === 'standard') return startQuiz({ mode: 'standard' });
    if (seg === 'cumulative') return startQuiz(cumulativeCfg());
    if (seg === 'abbreviations') return startDrill('abbrev');
    if (seg === 'typing') return startTyping(typingOptions(q));
    if (seg === 'weakness') return startDrill('weak');
    route(Object.keys(PAGE).find((v) => PAGE[v] === seg + '/') || 'menu');
  } finally { S.restoring = false; }
}
window.addEventListener('popstate', () => S.data && openPath());

// ---------- boot / derived state ----------
async function boot() {
  const [data, mapData] = await Promise.all([
    fetch(`data/countries.json?v=${V}`).then((r) => r.json()),
    fetch(`data/map.json?v=${V}`).then((r) => r.json()),
  ]);
  data.idx = Object.fromEntries(data.countries.map((c) => [c.id, c.idx]));
  S.data = data;
  S.C = data.countries;
  S.map = new WorldMap(document.getElementById('maphold'), mapData, S.C);
  S.settings = loadSettings();
  S.attempts = await allAttempts();
  recompute();
  openPath();
  onSync(drawSync);
  drawSync(syncStatus());
  const r = await pull();
  if (r.settings) S.settings = r.settings;
  if (r.added || r.settings) {
    S.attempts = await allAttempts();
    recompute();
    if (!S.run && ['menu', 'stats', 'study'].includes(S.view)) route(S.view);
  }
  drawAccount();
  await refreshAccount();
  drawAccount();
  lbBackfill(S.attempts);
}

function drawSync(st) {
  const el = document.getElementById('sync');
  el.className = 'sync ' + st.state;
  el.title = st.state === 'error' ? 'Sync error: ' + st.error : st.at ? 'Synced ' + new Date(st.at).toLocaleTimeString() : 'Sync';
}

function regionOrder() {
  const r = S.settings.regionOrder;
  return Array.isArray(r) && r.length === 6 && REGION_KEYS.every((k) => r.includes(k)) ? r : S.data.regionOrder;
}

function currentOrder() {
  const seq = S.settings.sequence;
  if (Array.isArray(seq) && seq.length === S.C.length && new Set(seq).size === seq.length && seq.every((id) => id in S.data.idx)) return seq.map((id) => S.data.idx[id]);
  const ro = regionOrder();
  return [...S.data.sequence.order].sort((a, b) => ro.indexOf(S.C[a].region) - ro.indexOf(S.C[b].region));
}

function recompute() {
  const st = S.settings;
  S.model = buildModel(S.attempts, st.unnaturalMs);
  S.pins = Object.fromEntries(Object.entries(st.pins || {}).filter(([id]) => id in S.data.idx).map(([id, t]) => [S.data.idx[id], t]));
  S.plan = planSequence(currentOrder(), S.C, S.model, S.pins);
  S.pos = new Int32Array(S.C.length);
  S.stepOf = [];
  S.plan.steps.forEach((s, k) => s.ids.forEach((i) => { S.pos[i] = k; S.stepOf[i] = s; }));
  S.cs = countryStats(S.attempts, S.data, st);
  S.prs = prs(S.attempts, S.data);
  S.regionMs = {};
  for (const s of S.plan.steps) S.regionMs[S.C[s.i].region] = (S.regionMs[S.C[s.i].region] || 0) + s.ms;
}
function chunks() {
  const n = S.plan.steps.length, size = Math.ceil(n / 8);
  return Array.from({ length: 8 }, (_, k) => S.plan.steps.slice(k * size, (k + 1) * size)).filter((c) => c.length);
}
const regionTarget = (r) => (S.settings.targetSec * 1000 * S.regionMs[r]) / S.plan.ms;
const regionIds = (r) => S.data.regions.find((x) => x.name === r).ids;
const mastered = (r) => { const b = S.prs.regions[r]; return b && b.dur <= regionTarget(r) * S.settings.masteryFactor; };

// ---------- routing & keys ----------
function pagePath(view) {
  if (view === 'leaderboard') return lbPath(LB.board, LB.period);
  if (view === 'profile') return 'u/?name=' + encodeURIComponent(S.profileName || '');
  if (view === 'replay') return 'replay/?id=' + encodeURIComponent(S.replayId || '');
  return PAGE[view];
}
function route(view, arg) {
  if (S.replay) { S.replay.stop(); S.replay = null; }
  if (S.run) S.run.dispose();
  S.run = null;
  S.view = view;
  S.keys = {};
  S.map.clear();
  S.map.reset();
  document.getElementById('maphold').appendChild(S.map.el);
  (VIEWS[view] || VIEWS.menu)(arg);
  if (view in PAGE) setPage(pagePath(view), view === 'profile' ? S.profileName : TITLE[view]);
  window.scrollTo(0, 0);
}
document.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; // let the browser open links in a new tab
  const a = e.target.closest('[data-nav]');
  if (a) { e.preventDefault(); if (a.dataset.nav === 'login' && S.view === 'leaderboard') S.loginBack = [LB.board, LB.period]; route(a.dataset.nav); }
  const m = e.target.closest('[data-key]');
  if (m && S.keys[m.dataset.key]) { e.preventDefault(); S.keys[m.dataset.key](); }
});
document.addEventListener('keydown', (e) => {
  if (S.run) return S.run.key(e);
  const t = e.target;
  if (t.matches?.('input, textarea, select')) { if (e.key === 'Escape') t.blur(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const fn = S.keys[k] || GLOBAL[k];
  if (fn) { e.preventDefault(); fn(); }
});
const GLOBAL = { Escape: () => route('menu') };

// ---------- menu ----------
const MODES = [
  ['1', 'standard/', 'All countries', 'All 196, 15:00 on the clock.', () => startQuiz({ mode: 'standard', go: true })],
  ['2', 'regional/', 'One continent', 'A single continent, with a target time.', () => route('pickRegion')],
  ['3', 'abbreviations/', 'Shortcuts', 'See a country, type its shortest accepted answer.', () => startDrill('abbrev')],
  ['4', 'sequence/', 'Route', 'Type the fastest order, with hints when you stall.', () => route('pickChunk')],
  ['5', 'weakness/', 'Weak spots', 'Your slowest and most-forgotten countries, on the map.', () => startDrill('weak')],
  ['6', 'cumulative/', 'Build up', 'Add a continent each time you master the last.', () => startQuiz(cumulativeCfg())],
  ['7', 'typing/', 'Typing', 'Your route type-ins as a word stream: nothing to recall, just the keys.', () => startTyping(typingOptions())],
];
const modeCard = (id, href, name, desc) => `<a class="mode" href="${href}" data-key="${id}"><b>${name}</b><p>${desc}</p></a>`;
function homeBar() {
  const sel = homeSel();
  const opt = (v, label) => `<button class="opt ${sel === v ? 'on' : ''}" data-key="sel:${v}">${label}</button>`;
  return `<div class="cfgwrap"><div class="cfg" role="toolbar" aria-label="Quiz">${opt('all', 'all countries')}<i></i>${REGION_KEYS.map((r) => opt(r, r.toLowerCase())).join('')}<i></i><span class="optlabel">time</span>${TIMED.map((s) => opt('t' + s, String(s))).join('')}<i></i><a class="opt" href="daily/" data-key="mode:daily">daily</a><i></i>${MODES.filter(([k]) => ['3', '4', '5', '7'].includes(k)).map(([k, h, nm]) => `<a class="opt" href="${h}" data-key="mode:${k}">${nm.toLowerCase()}</a>`).join('')}</div></div>`;
}
function bindHomeBar() {
  for (const v of ['all', ...REGION_KEYS, ...TIMED.map((s) => 't' + s)]) S.keys['sel:' + v] = () => { localStorage.setItem('ctr.homeSel', v); route('menu'); };
  S.keys['mode:daily'] = () => startQuiz({ mode: 'daily', day: utcDay(), go: true });
  for (const [k, , , , fn] of MODES) S.keys['mode:' + k] = fn;
}
const TIMED = [30, 60, 120];
const homeSel = () => { const r = localStorage.getItem('ctr.homeSel'); return REGION_KEYS.includes(r) || TIMED.some((s) => 't' + s === r) ? r : 'all'; };
function statCard(k, v, s = '', cls = '') { return `<div class="card ${cls}"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`; }

const VIEWS = {
  // Home is the quiz itself (like Monkeytype): ready to type, picker bar on top.
  menu() {
    const sel = homeSel();
    startQuiz(sel === 'all' ? { mode: 'standard', home: true } : sel[0] === 't' ? { mode: 'timed', secs: +sel.slice(1), home: true } : { mode: 'region', region: sel, home: true });
  },
  pickRegion() {
    const ro = regionOrder();
    app.innerHTML = `<h1>One continent</h1>
      <div class="sub">${REGION_KEYS.map((r, k) => { const b = S.prs.regions[r]; return modeCard('pick:' + k, 'regional/?region=' + slug(r), r, `${regionIds(r).length} countries · target ${fmt(regionTarget(r))} · PR ${b ? fmt(b.dur) : '–'} ${mastered(r) ? '✓ mastered' : ''}`); }).join('')}</div>
      `;
    REGION_KEYS.forEach((r, k) => (S.keys['pick:' + k] = () => startQuiz({ mode: 'region', region: r, go: true })));
  },
  pickChunk() {
    const n = S.plan.steps.length;
    app.innerHTML = `<h1>Route</h1>
      <div class="sub">${modeCard('part:0', 'sequence/?part=full', 'Full route', `${n} steps · ${S.plan.keys} keys`)}
      ${chunks().map((c, k) => modeCard('part:' + (k + 1), 'sequence/?part=' + (k + 1), `Segment ${k + 1}`, `${esc(S.C[c[0].i].name)} → ${esc(S.C[c[c.length - 1].i].name)} · ${c.length} steps`)).join('')}</div>`;
    S.keys['part:0'] = () => startQuiz({ mode: 'sequence', chunk: 0, go: true });
    chunks().forEach((_, k) => (S.keys['part:' + (k + 1)] = () => startQuiz({ mode: 'sequence', chunk: k + 1, go: true })));
  },
  quiz() {},
  drill() {},
  stats() { renderStats(); },
  leaderboard() { renderLeaderboard(); },
  login() { renderLogin(); },
  profile() { renderProfile(); },
  replay() { renderReplay(); },
  study() { renderStudy(); },
  settings() { renderSettings(); },
  help() {
    app.innerHTML = `<h1>Keys & rules</h1><div class="keys">
      <div>Home page: just start typing</div><div>Pick a continent or practice mode: click</div>
      <div><kbd>esc</kbd> in a run: restart instantly (not saved)</div><div><kbd>shift</kbd> <kbd>esc</kbd> in a run: give up (saved)</div>
      <div><kbd>enter</kbd> or <kbd>r</kbd> after a run: play again</div><div><kbd>esc</kbd> anywhere else: home</div>
      <div><kbd>ctrl</kbd> <kbd>h</kbd> show or hide hints in a run</div><div><kbd>tab</kbd> in a run: reveal the nearest missing country (or click one on the map or in the lists); in drills: skip and reveal</div></div>
      <h2>Answers</h2><p>Matched like JetPunk: case, accents, spaces and punctuation ignored. A country counts the moment you finish an accepted spelling, so short ones fire inside long ones (<code>NIGER</code> → <code>NIGERIA</code>, <code>UK</code> → <code>UKRAINE</code>). The route orders around this.</p>

      <p class="mute small">Map: Natural Earth (public domain) · <a href="data/countries.json">dataset</a></p>`;
  },
};

// ---------- runs ----------
function cumulativeCfg() {
  const ro = regionOrder();
  const regs = [];
  for (const r of ro) { regs.push(r); if (!mastered(r)) break; }
  return { mode: 'cumulative', regions: regs };
}
function preBefore(activeSet) {
  // Pre-guess everything outside the drill that comes before its last country in the route.
  let last = -1;
  for (const i of activeSet) last = Math.max(last, S.pos[i]);
  return S.C.map((c) => c.idx).filter((i) => !activeSet.has(i) && S.pos[i] < last && S.settings.contextual);
}

function startQuiz(o) {
  let active, title, meta = {};
  if (o.mode === 'standard') { active = new Set(S.C.map((c) => c.idx)); title = 'Countries of the World'; }
  else if (o.mode === 'region') { active = new Set(regionIds(o.region)); title = o.region; meta.region = o.region; }
  else if (o.mode === 'cumulative') { active = new Set(o.regions.flatMap(regionIds)); title = 'Cumulative: ' + o.regions.join(' + '); meta.regions = o.regions; }
  else if (o.mode === 'sequence') {
    const steps = o.chunk ? chunks()[o.chunk - 1] : S.plan.steps;
    active = new Set(steps.flatMap((s) => s.ids));
    title = o.chunk ? `Sequence — segment ${o.chunk}` : 'Sequence — full route';
    meta.chunk = o.chunk;
  } else if (o.mode === 'timed') { active = new Set(S.C.map((c) => c.idx)); title = `Time ${o.secs < 60 ? o.secs + ' s' : o.secs / 60 + ' min'}`; meta.secs = o.secs; }
  else if (o.mode === 'daily') { active = new Set(dailySet(o.day, S.C.length)); title = 'Daily challenge · ' + o.day; meta.day = o.day; }
  const first = Math.min(...[...active].map((i) => S.pos[i]));
  const pre = ['standard', 'timed', 'daily'].includes(o.mode) || (o.mode === 'sequence' && !o.chunk) ? [] : o.mode === 'sequence' ? S.C.map((c) => c.idx).filter((i) => !active.has(i) && S.pos[i] < first) : preBefore(active);
  route('quiz');
  if (o.home) { setPage('', null); bindHomeBar(); } else setPage(runPath(o), title);
  S.run = new QuizRun({ ...o, title, meta, active, pre, seconds: o.mode === 'timed' ? o.secs : S.data.seconds });
}

class QuizRun {
  constructor(cfg) {
    Object.assign(this, cfg);
    this.cfg = cfg;
    this.total = this.active.size;
    this.m = new Matcher(S.C);
    this.m.reset(this.pre);
    this.found = 0; this.ev = []; this.col = []; this.kl = ''; this.kd = []; this.ooo = 0;
    this.seg = { keys: 0, bs: 0, first: 0 };
    this.started = false; this.over = false; this.hintForce = null;
    this.peeked = new Set(); this.lastIdx = null;
    this.steps = S.plan.steps.filter((s) => s.ids.some((i) => this.active.has(i)));
    this.expect = 0;
    this.ref = this.referencePace();
    this.render();
    this.box.focus();
  }
  referencePace() {
    // Run to compare splits against: a ghost you chose to race, else your PR for this mode.
    let pr = null;
    this.refLabel = this.cfg.ghost ? 'ghost' : 'PR';
    if (this.cfg.ghost) pr = this.cfg.ghost;
    else if (this.mode === 'standard' || (this.mode === 'sequence' && !this.meta.chunk)) pr = S.prs.standard;
    else if (this.mode === 'region') pr = S.prs.regions[this.meta.region];
    else if (this.mode === 'timed') pr = bestTimed(this.meta.secs);
    if (!pr) return null;
    const at = [0];
    for (const e of events(pr, S.data)) for (const _ of e.ids) at.push(e.t);
    return at;
  }
  render() {
    const groups = this.mode === 'standard' || this.mode === 'timed' || this.mode === 'sequence' && !this.meta.chunk ? TABLE_GROUPS : null;
    const tables = groups
      ? groups.map((g) => `<div class="rt">${g.map((r) => `<h4>${r}</h4><ol>${regionIds(r).map((i) => `<li id="t-${S.C[i].id}"></li>`).join('')}</ol>`).join('')}</div>`).join('')
      : REGION_KEYS.filter((r) => regionIds(r).some((i) => this.active.has(i))).map((r) => `<div class="rt"><h4>${r}</h4><ol>${regionIds(r).filter((i) => this.active.has(i)).map((i) => `<li id="t-${S.C[i].id}"></li>`).join('')}</ol></div>`).join('');
    app.innerHTML = `${this.cfg.home ? homeBar() : ''}
      <div class="quizhead">
        <div class="timer" id="timer">${this.mode === 'timed' ? clock(this.seconds * 1000) : S.settings.timer === 'elapsed' ? clock(0) : fmt(this.seconds * 1000, false)}<span class="el" id="el">${S.settings.timer === 'elapsed' || this.mode === 'timed' ? '' : '0.0'}</span></div>
        <div class="answer"><label for="box">Enter country's name here</label><input id="box" class="runbox" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="start typing"></div>
        <div class="status"><div><b id="count">0</b> / ${this.total}</div>${this.cfg.ghost ? `<div class="small ghostct">ghost <b id="ghostct">0</b> · ${esc(this.cfg.ghostName || '')}</div>` : ''}</div>
        <div class="status" id="splitbox">${S.settings.showSplits ? '<div class="split" id="split"></div><div class="mute small" id="split2"></div>' : ''}</div>
      </div>
      <div class="msg" id="msg"></div>
      <div class="peeks" id="peeks"></div>
      <p class="keyline run"><kbd>esc</kbd> restart <span>·</span> <kbd>shift</kbd> <kbd>esc</kbd> give up <span>·</span> <kbd>tab</kbd> or click a country: reveal</p>
      <div class="overlay">
        <div class="mapwrap" id="mapwrap" ${S.settings.showMap ? '' : 'hidden'}></div>
        <div class="tables ${groups ? '' : 'cols1'}" id="tables" ${S.settings.showTables ? '' : 'hidden'}>${tables}</div>
      </div>
      <div class="hint ${this.mode === 'sequence' ? '' : 'hidden'}" id="hint"></div>`;
    document.getElementById('mapwrap').appendChild(S.map.el);
    if (this.mode !== 'standard' && this.mode !== 'timed') {
      S.map.dim(this.active);
      for (const i of this.pre) S.map.set(i, 'found');
      if (this.mode !== 'sequence' || this.meta.chunk) S.map.fit([...this.active], 50);
    }
    this.box = document.getElementById('box');
    this.timerEl = document.getElementById('timer').firstChild;
    this.elEl = document.getElementById('el');
    this.countEl = document.getElementById('count');
    this.msgEl = document.getElementById('msg');
    this.hintEl = document.getElementById('hint');
    this.splitEl = document.getElementById('split');
    this.split2El = document.getElementById('split2');
    this.peeksEl = document.getElementById('peeks');
    this.box.addEventListener('input', () => this.onInput());
    this.box.addEventListener('beforeinput', (e) => this.beforeInput(e));
    this.ghostEl = document.getElementById('ghostct');
    S.map.onPick = (i) => { if (S.run === this) this.peek(i); };
    const tablesEl = document.getElementById('tables');
    tablesEl.addEventListener('mousedown', (e) => e.preventDefault()); // keep typing focus in the box
    tablesEl.addEventListener('click', (e) => {
      const li = e.target.closest('li[id^="t-"]');
      if (li) this.peek(S.data.idx[li.id.slice(2)], true);
    });
    this.drawHint(false);
  }
  // Reveal a country you can't remember: its name and shortest type-in show, and it still has to be typed.
  // Any reveal makes the run "assisted" (saved, counts toward weak spots, but never a PR).
  peek(i, pan = false) {
    if (this.over || i == null || !this.active.has(i) || this.m.guessed[i]) return;
    this.peeked.add(i);
    S.map.set(i, 'peek');
    S.map.pulse(i);
    if (pan) S.map.show(i);
    const li = document.getElementById('t-' + S.C[i].id);
    if (li) { li.textContent = S.C[i].name; li.className = 'peek'; }
    this.drawPeeks();
    if (document.activeElement !== this.box) this.box.focus();
  }
  // Tab: the missing country nearest the last one you typed (or the first missing one on the route).
  peekNearest() {
    const left = [...this.active].filter((i) => !this.m.guessed[i]);
    if (!left.length) return;
    const fresh = left.filter((i) => !this.peeked.has(i)), pool = fresh.length ? fresh : left;
    let pick;
    if (this.lastIdx == null) pick = pool.reduce((a, b) => (S.pos[b] < S.pos[a] ? b : a));
    else {
      const c = S.C[this.lastIdx], d = (j) => (S.C[j].lat - c.lat) ** 2 + (((((S.C[j].lon - c.lon) % 360) + 540) % 360 - 180) * Math.cos((c.lat * Math.PI) / 180)) ** 2;
      pick = pool.reduce((a, b) => (d(b) < d(a) ? b : a));
    }
    this.peek(pick, true);
  }
  drawPeeks() {
    const open = [...this.peeked].filter((i) => !this.m.guessed[i]);
    this.peeksEl.innerHTML = open.map((i) => `<span class="peekchip">${esc(S.C[i].name)} <code>${esc(S.stepOf[i].t.toLowerCase())}</code></span>`).join('');
    if (!open.length) S.map.pulse(null);
  }
  msg(text, cls = '') { this.msgEl.textContent = text; this.msgEl.className = 'msg ' + cls; }
  start() {
    this.started = true;
    this.t0 = performance.now();
    this.ts = Date.now();
    this.lastKeyT = this.t0;
    this.lastAct = 0;
    this.box.disabled = false;
    this.box.focus();
    this.msg('');
    const tick = () => { if (!this.over && S.run === this) { this.tick(); requestAnimationFrame(tick); } };
    requestAnimationFrame(tick);
  }
  tick() {
    const el = performance.now() - this.t0, left = this.seconds * 1000 - el;
    const timed = this.mode === 'timed';
    if (left <= 0 && (timed || S.settings.timer !== 'elapsed')) return this.finish('time'); // counting up has no limit
    if (this.ghostEl && this.ref) { let n = this.ghostN || 0; while (n + 1 < this.ref.length && this.ref[n + 1] <= el) n++; if (n !== this.ghostN) { this.ghostN = n; this.ghostEl.textContent = n; } }
    if (timed) { const m = clock(Math.max(0, left)); if (m !== this.timerEl.data) this.timerEl.data = m; return; }
    const main = S.settings.timer === 'elapsed' ? clock(el) : fmt(Math.ceil(left / 1000) * 1000, false);
    if (main !== this.timerEl.data) this.timerEl.data = main;
    const sub = S.settings.timer === 'elapsed' ? (left <= 0 ? "past JetPunk's 15:00" : '') : fmt(el);
    if (sub !== this.elEl.textContent) this.elEl.textContent = sub;
    if (this.mode === 'sequence' && S.settings.hints === 'hesitate' && this.hintForce == null) {
      const show = el - this.lastAct > 1500;
      if (show !== this.hintShown) this.drawHint(show);
    }
  }
  drawHint(show) {
    if (this.mode !== 'sequence') return;
    this.hintShown = show;
    const vis = this.hintForce ?? (S.settings.hints === 'always' || (S.settings.hints === 'hesitate' && show));
    const next = this.steps.slice(this.expect, this.expect + 4);
    this.hintEl.innerHTML = `<div class="mute small">Next (${this.expect + 1}/${this.steps.length})</div>` + (vis ? next.map((s) => `<div class="row"><span>${esc(s.ids.map((i) => S.C[i].name).join(' + '))}</span><code>${s.t}</code></div>`).join('') : '<div class="mute small">shows after 1.5 s idle</div>');
    if (vis && next[0]) S.map.pulse(next[0].i); else S.map.pulse(null);
  }
  key(e) {
    if (!this.started) {
      if (e.key === 'Escape') { e.preventDefault(); return this.cfg.home ? undefined : route('menu'); }
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
      this.start(); // like Monkeytype: the clock starts on the first typed key
    }
    if (this.over) return;
    if (e.key === 'Escape') { e.preventDefault(); return e.shiftKey ? this.finish('giveup') : this.restart(); }
    if (e.ctrlKey && (e.key === 'h' || e.key === 'H')) {
      e.preventDefault();
      this.hintForce = !(this.hintForce ?? (S.settings.hints === 'always'));
      return this.drawHint(true);
    }
    if (e.key === 'Tab') { e.preventDefault(); return this.peekNearest(); }
    if (e.key === 'Enter') {
      e.preventDefault();
      const norm = normalize(this.box.value);
      if (!norm) return;
      const g = this.m.testGuessed(norm);
      return this.msg(g.length ? 'Already guessed! (' + g.map((i) => S.C[i].name).join(', ') + ')' : 'Not a correct answer', 'bad');
    }
    if (e.metaKey || (e.ctrlKey && e.key !== 'Backspace')) return;
    this.keyed = recordKey(this, e);
    if (document.activeElement !== this.box) this.box.focus();
  }
  // Keyboards that send no key events (most phones, autocomplete) still type: start the run and log
  // what was typed from the input itself.
  beforeInput(e) {
    if (this.over) return;
    if (!this.started) { this.start(); this.keyed = false; }
    if (this.keyed) { this.keyed = false; return; }
    recordInput(this, e);
  }
  onInput() {
    if (!this.started || this.over) return;
    const norm = normalize(this.box.value);
    if (!norm) return;
    const hits = this.m.test(norm);
    if (!hits.length) return;
    this.box.value = '';
    const t = performance.now() - this.t0;
    this.kl += '|'; this.kd.push(0);
    this.m.mark(hits);
    const act = hits.filter((i) => this.active.has(i)), out = hits.filter((i) => !this.active.has(i));
    if (out.length) {
      this.col.push([Math.round(t), ...out.map((i) => S.C[i].id)]);
      for (const i of out) { S.map.set(i, 'flash'); setTimeout(() => S.map.set(i, 'flash', false), 600); }
      this.msg(`“${norm}” fired ${out.map((i) => S.C[i].name).join(', ')} — outside this drill`, 'bad');
    } else this.msg('');
    if (act.length) {
      this.ev.push([Math.round(t), Math.round(this.seg.first || t), this.seg.keys, this.seg.bs, norm, ...act.map((i) => S.C[i].id)]);
      for (const i of act) {
        S.map.set(i, 'found');
        const li = document.getElementById('t-' + S.C[i].id);
        if (li) { li.textContent = S.C[i].name; li.className = this.peeked.has(i) ? 'found peek' : 'found'; }
      }
      this.lastIdx = act[act.length - 1];
      if (act.some((i) => this.peeked.has(i))) this.drawPeeks();
      this.found += act.length;
      this.countEl.textContent = this.found;
      this.lastCredit = t;
      if (this.mode === 'sequence') this.advance(act);
      if (this.splitEl) this.drawSplit(t);
    }
    this.seg = { keys: 0, bs: 0, first: 0 };
    this.lastAct = t;
    if (this.found >= this.total) this.finish('complete');
  }
  advance(act) {
    const exp = this.steps[this.expect];
    if (exp && !act.some((i) => exp.ids.includes(i))) { this.ooo++; this.msg(`Out of order — route says ${exp.ids.map((i) => S.C[i].name).join(' + ')} (${exp.t})`, 'bad'); }
    while (this.expect < this.steps.length && this.steps[this.expect].ids.every((i) => this.m.guessed[i])) this.expect++;
    this.drawHint(false);
  }
  drawSplit(t) {
    const regionScale = this.mode === 'region' ? regionTarget(this.meta.region) / this.total : S.settings.targetSec * 1000 / 196;
    const dT = t - regionScale * this.found;
    if (this.ref && this.ref[this.found] != null) {
      const d = t - this.ref[this.found];
      this.splitEl.textContent = (d > 0 ? '+' : '−') + Math.abs(d / 1000).toFixed(1) + ' ' + this.refLabel;
      this.splitEl.className = 'split ' + (d > 0 ? 'behind' : 'ahead');
      this.split2El.textContent = `${dT > 0 ? '+' : '−'}${Math.abs(dT / 1000).toFixed(1)} vs ${fmt(S.settings.targetSec * 1000)} pace`;
    }
  }
  restart() { const cfg = this.cfg; this.dispose(); S.run = null; startQuiz({ ...cfg, go: true }); }
  dispose() { this.over = true; S.map.pulse(null); S.map.onPick = null; }
  finish(reason) {
    if (this.over) return;
    this.over = true;
    S.map.onPick = null; S.map.pulse(null);
    const el = performance.now() - this.t0;
    const done = this.found >= this.total;
    const a = {
      id: crypto.randomUUID(), v: 1, ts: this.ts, mode: this.mode, meta: this.meta,
      active: this.mode === 'standard' || this.mode === 'timed' ? 'all' : [...this.active].map((i) => S.C[i].id),
      pre: this.pre.map((i) => S.C[i].id), total: this.total,
      dur: Math.round(done ? this.lastCredit : Math.min(el, this.seconds * 1000)), done, end: reason,
      ev: this.ev, col: this.col, ooo: this.ooo, kl: this.kl, kd: this.kd, tailKeys: this.seg.keys,
      ua: navigator.userAgent.includes('Mac') ? 'mac' : 'other',
    };
    if (this.peeked.size) a.peeked = [...this.peeked].map((i) => S.C[i].id);
    a.sum = summarize(a, S.data);
    const prevPrs = S.prs;
    S.attempts.push(a);
    saveAttempt(a);
    recompute();
    const cfg = this.cfg, missed = [...this.active].filter((i) => !this.m.guessed[i]);
    S.run = null;
    S.view = 'results';
    S.keys = {};
    renderResults({ a, cfg, missed, prevPrs, title: this.title });
    submitRun(a);
  }
}

const keyChar = (k) => (/[a-z0-9]/i.test(k) ? k.toLowerCase() : k === ' ' ? '_' : '.');
// Logs a key from its keydown; returns true when it did (an input event follows).
function recordKey(run, e) {
  if (e.key.length === 1) pushKey(run, keyChar(e.key));
  else if (e.key === 'Backspace' || e.key === 'Delete') pushKey(run, '-');
  else return false;
  return true;
}
function recordInput(run, e) {
  if ((e.inputType || '').startsWith('delete')) return pushKey(run, '-');
  for (const ch of e.data || '') pushKey(run, keyChar(ch));
}
function pushKey(run, ch) {
  const now = performance.now();
  run.kl += ch;
  run.kd.push(Math.round(now - run.lastKeyT));
  run.lastKeyT = now;
  if (!run.seg.keys) run.seg.first = now - run.t0;
  run.seg.keys++;
  if (ch === '-') run.seg.bs++;
  run.lastAct = now - run.t0;
}

// ---------- typing mode (site/typemode.js) ----------
function startTyping(o) {
  route('drill');
  setPage(typingPath(o), 'Typing');
  S.run = new TypingRun({ S, app, esc, fmt, saveAttempt, recompute, restart: (x) => { if (S.run) S.run.dispose(); S.run = null; startTyping(x); } }, o);
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-typing]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault();
  const [k, v] = a.dataset.typing.split(':');
  startTyping({ ...typingOptions(), [k]: v });
});

// ---------- drills ----------
function startDrill(mode, opts = {}) {
  const n = S.settings.drillSize;
  let items;
  if (opts && opts.ranked) {
    // Ranked: 25 random countries that have a shortcut (shortest answer shorter than the name), the same
    // rules for everyone (no route context, no hints).
    items = S.C.filter((c) => shortestOption(c.idx).k < normalize(c.name).length).map((c) => c.idx);
    for (let k = items.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [items[k], items[j]] = [items[j], items[k]]; }
    items = items.slice(0, SHORTCUTS_N);
  } else if (opts && opts.items) items = [...opts.items];
  else if (mode === 'abbrev') {
    // Only real shortcuts: skip countries whose route type-in is just the name typed out (FRANCE, CHAD).
    // Priority: never drilled, then low perfect-rate / extra keys / slow; a little shuffle for variety.
    items = S.cs.filter((s) => S.stepOf[s.i].t !== normalize(S.C[s.i].name)).map((s) => ({ i: s.i, p: (s.drills ? 0 : 3) + (1 - (s.perfect ?? 0)) * 2 + (s.extra ?? 0) + (s.time && s.time > s.target ? 1 : 0) + Math.random() * 0.8 }))
      .sort((a, b) => b.p - a.p).slice(0, n).map((x) => x.i);
  } else {
    items = [...S.cs].sort((a, b) => b.weak - a.weak).slice(0, n).map((s) => s.i);
    for (let k = items.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [items[k], items[j]] = [items[j], items[k]]; }
  }
  route('drill');
  setPage(runPath({ drill: mode, ranked: opts?.ranked }), opts?.ranked ? 'Ranked shortcuts' : mode === 'abbrev' ? 'Abbreviations' : 'Weakness');
  S.run = new DrillRun({ mode, items, cfgMode: mode, ranked: !!opts?.ranked });
  S.run.start(); // after S.run is set: the clock loop stops when S.run is another run
}

class DrillRun {
  constructor(cfg) {
    Object.assign(this, cfg);
    this.cfg = cfg;
    this.m = new Matcher(S.C);
    this.k = 0; this.out = []; this.kl = ''; this.kd = [];
    this.seg = { keys: 0, bs: 0, first: 0 };
    this.started = false; this.over = false; this.hintForce = false;
    this.render();
  }
  render() {
    const weak = this.mode === 'weak';
    app.innerHTML = `
      <h1>${weak ? 'Weak spots' : this.ranked ? 'Ranked shortcuts' : 'Shortcuts'} <span class="mute small">${this.items.length} items${this.ranked ? ` · shortest answer for each · +${SHORTCUT_PENALTY / 1000} s per longer one · <a href="${lbPath('shortcuts', 'all')}" data-lb="shortcuts:all">leaderboard</a>` : ''}</span></h1>
      <div class="drill">
        <div>
          <div class="prompt overlay">
            <div class="region" id="pregion"></div><div class="name" id="pname"></div>
            <div class="expect" id="pexpect"></div><div class="meta" id="pmeta"></div>
            <div class="answer" style="margin-top:14px"><input id="box" class="runbox" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" disabled></div>
            <div class="msg" id="msg"></div>
            <div class="progress"><i id="prog"></i></div>
            <div class="mute small"><span id="clock">0.0</span> · <kbd>esc</kbd> restart · <kbd>shift</kbd> <kbd>esc</kbd> end · <kbd>ctrl</kbd> <kbd>h</kbd> ${weak ? 'name' : 'type-in'} hint</div>
          </div>
          <div class="log" id="log"></div>
        </div>
        <div class="mapwrap" id="mapwrap"></div>
      </div>`;
    document.getElementById('mapwrap').appendChild(S.map.el);
    this.box = document.getElementById('box');
    this.box.addEventListener('input', () => this.onInput());
    this.box.addEventListener('beforeinput', (e) => { if (this.over) return; if (this.keyed) { this.keyed = false; return; } recordInput(this, e); });
    this.msgEl = document.getElementById('msg');
  }
  start() {
    this.started = true;
    this.t0 = performance.now();
    this.ts = Date.now();
    this.lastKeyT = this.t0;
    this.box.disabled = false;
    this.box.focus();
    this.next();
    const clock = document.getElementById('clock');
    const tick = () => {
      if (this.over || S.run !== this) return;
      const el = performance.now() - this.t0;
      clock.textContent = fmt(el);
      if (this.mode === 'weak' && !this.revealed && el - this.tPrompt > 5000) this.showName(true);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  next() {
    if (this.k >= this.items.length) return this.finish('complete');
    const i = this.items[this.k];
    this.cur = i;
    this.step = S.stepOf[i];
    this.expK = this.step.k;
    // Ranked: every other country counts as guessed, so any accepted answer works and the target is
    // simply the shortest one.
    if (this.ranked) { const o = shortestOption(i); this.step = { t: o.t, k: o.k, ids: [i] }; this.expK = o.k; }
    this.tPrompt = performance.now() - this.t0;
    this.result = null;
    this.revealed = false;
    const pre = this.ranked ? S.C.map((c) => c.idx).filter((j) => j !== i) : S.settings.contextual ? S.C.map((c) => c.idx).filter((j) => S.pos[j] < S.pos[i]) : [];
    this.m.reset(pre);
    const c = S.C[i], st = S.cs[i];
    document.getElementById('pregion').textContent = c.region;
    const seen = (st.drills || 0) >= 2;
    const exp = document.getElementById('pexpect');
    exp.textContent = this.mode === 'weak' || this.ranked ? '' : this.step.t;
    exp.className = 'expect' + (seen && !this.hintForce ? ' hide' : '');
    document.getElementById('pmeta').textContent = this.ranked ? `shortest: ${this.expK} keys` : `${this.expK} keys · route step ${S.pos[i] + 1}${this.step.ids.length > 1 ? ' · also credits ' + this.step.ids.filter((j) => j !== i).map((j) => S.C[j].name).join(', ') : ''}`;
    S.map.clear();
    if (this.mode === 'weak') {
      this.showName(false);
      S.map.set(i, 'target');
      S.map.pulse(i);
      S.map.fit([i, ...nearest(i, 6)], 40, 200, true);
    } else {
      document.getElementById('pname').textContent = c.name;
      S.map.set(i, 'target');
      S.map.fit([i, ...nearest(i, 10)], 60, 300, true);
    }
    document.getElementById('prog').style.width = (100 * this.k) / this.items.length + '%';
  }
  showName(on) {
    this.revealed = on;
    const c = S.C[this.cur];
    document.getElementById('pname').textContent = on || this.hintForce ? c.name : c.name[0] + ' ' + '·'.repeat(Math.max(0, c.name.length - 1));
  }
  msg(t, cls = '') { this.msgEl.textContent = t; this.msgEl.className = 'msg ' + cls; }
  key(e) {
    if (!this.started) { if (e.key === 'Enter') { e.preventDefault(); this.start(); } else if (e.key === 'Escape') route('menu'); return; }
    if (this.over) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (e.shiftKey) return this.finish('giveup');
      this.dispose(); S.run = null; return startDrill(this.mode, { ranked: this.ranked });
    }
    if (e.key === 'Tab') { e.preventDefault(); return this.record('s', ''); }
    if (e.ctrlKey && (e.key === 'h' || e.key === 'H')) {
      e.preventDefault();
      if (this.ranked) return;
      this.hintForce = !this.hintForce;
      if (this.mode === 'abbrev') document.getElementById('pexpect').classList.toggle('hide', !this.hintForce);
      else this.showName(this.revealed);
      return;
    }
    if (e.key === 'Enter') return e.preventDefault();
    if (e.metaKey || (e.ctrlKey && e.key !== 'Backspace')) return;
    this.keyed = recordKey(this, e);
    if (document.activeElement !== this.box) this.box.focus();
  }
  onInput() {
    if (!this.started || this.over) return;
    const norm = normalize(this.box.value);
    if (!norm) return;
    const hits = this.m.test(norm);
    if (!hits.length) return;
    this.box.value = '';
    this.kl += '|'; this.kd.push(0);
    this.m.mark(hits);
    if (hits.includes(this.cur)) {
      const res = this.result === 'c' ? 'c' : this.seg.keys <= this.expK && this.seg.bs === 0 ? 'p' : 'o';
      this.record(res, norm);
    } else {
      this.result = 'c';
      this.msg(`“${norm}” is ${hits.map((i) => S.C[i].name).join(', ')} — try again`, 'bad');
      this.seg = { keys: 0, bs: 0, first: 0 };
    }
  }
  record(res, typed) {
    const t = performance.now() - this.t0, i = this.cur;
    this.out.push([S.C[i].id, Math.round(this.tPrompt), Math.round(this.seg.first || t), Math.round(t), this.seg.keys, this.seg.bs, res, typed]);
    const sym = { p: '✓', o: '~', c: '✗', s: '→', x: '✗' }[res];
    const note = res === 'p' ? '' : `${this.ranked ? 'shortest' : 'route'}: <code>${this.step.t}</code>`;
    document.getElementById('log').insertAdjacentHTML('afterbegin', `<div><span class="r ${res}">${sym}</span><span style="flex:1">${esc(S.C[i].name)}</span><code>${esc(typed || '—')}</code><span class="num mute">${sec(t - this.tPrompt)}</span><span class="small">${note}</span></div>`);
    this.msg(res === 'p' ? '' : res === 'o' ? `Valid, but ${this.seg.keys - this.expK > 0 ? '+' + (this.seg.keys - this.expK) + ' keys' : 'corrected'} — ${this.ranked ? 'shortest' : 'route'}: ${this.step.t}` : res === 's' ? `${S.C[i].name}: ${this.step.t}` : '', res === 'p' ? 'good' : 'bad');
    this.seg = { keys: 0, bs: 0, first: 0 };
    this.k++;
    this.next();
  }
  dispose() { this.over = true; S.map.pulse(null); }
  finish(reason) {
    if (this.over) return;
    this.over = true;
    const a = { id: crypto.randomUUID(), v: 1, ts: this.ts, mode: this.mode, meta: this.ranked ? { ranked: true } : {}, dur: Math.round(performance.now() - this.t0), end: reason, items: this.out, kl: this.kl, kd: this.kd, total: this.items.length, done: this.out.length === this.items.length };
    a.sum = summarize(a, S.data);
    if (this.out.length) { S.attempts.push(a); saveAttempt(a); recompute(); }
    S.run = null; S.view = 'results'; S.keys = {};
    renderResults({ a, cfg: { drill: this.mode, ranked: this.ranked } });
    if (this.ranked && this.out.length) submitRun(a);
  }
}

function nearest(i, n) {
  const c = S.C[i];
  return S.C.filter((d) => d.idx !== i).map((d) => [d.idx, (d.lat - c.lat) ** 2 + ((d.lon - c.lon) * Math.cos((c.lat * Math.PI) / 180)) ** 2]).sort((a, b) => a[1] - b[1]).slice(0, n).map((x) => x[0]);
}

// ---------- results ----------
function renderResults({ a, cfg, missed = [], prevPrs, title }) {
  const retry = () => (cfg.drill ? startDrill(cfg.drill, { ranked: cfg.ranked }) : startQuiz({ ...cfg, go: true }));
  S.keys = { Enter: retry, r: retry };
  const s = a.sum;
  if (cfg.drill) {
    const sc = cfg.ranked ? shortcutScore(a) : null;
    app.innerHTML = `${sc ? `<div class="result"><div class="big"><div class="k">${a.done ? 'score' : 'not finished'}</div><div class="v">${fmt(sc.score)}</div></div><div class="big small"><div class="k">ranked shortcuts</div><div class="v">${fmt(sc.time)}<span> + ${sc.imperfect} × ${SHORTCUT_PENALTY / 1000} s</span></div></div></div>
      <div class="lbline" id="lbline">${lbBoardOf(a) ? '<span class="mute">leaderboard…</span>' : ''}</div>` : `<h1>${cfg.drill === 'weak' ? 'Weak spots' : 'Shortcuts'} — ${s.found}/${s.total}</h1>`}
      <div class="cards">${statCard('Perfect', pct(s.perfect / Math.max(1, s.total)), `${s.perfect}/${s.total}`)}${statCard('Avg time', sec(s.avgMs))}${statCard('Keys', s.keys, s.bs ? s.bs + ' backspaces' : '')}${statCard('Duration', fmt(a.dur))}</div>
      <table class="t"><tr><th></th><th>Country</th><th>Typed</th><th>${cfg.ranked ? 'Shortest' : 'Route'}</th><th class="r">Time</th><th class="r">Keys</th></tr>
      ${a.items.map(([id, t0, tf, t1, k, bs, res, typed]) => { const c = S.C[S.data.idx[id]]; return `<tr><td class="log"><span class="r ${res}">${{ p: '✓', o: '~', c: '✗', s: '→', x: '✗' }[res]}</span></td><td>${esc(c.name)}</td><td><code>${esc(typed)}</code></td><td><code>${cfg.ranked ? shortestOption(c.idx).t : S.stepOf[c.idx].t}</code></td><td class="r">${sec(t1 - t0)}</td><td class="r">${k}${bs ? ` (${bs}⌫)` : ''}</td></tr>`; }).join('')}</table>
      <div class="again"><a class="startbar" href="${location.pathname}" data-key="Enter">press <kbd>enter</kbd> to go again</a><a href="./" data-nav="menu" class="home-link"><kbd>esc</kbd> home</a></div>`;
    return;
  }
  const target = S.settings.targetSec * 1000;
  const an = analysis(a, S.data, S.model);
  const peeked = (a.peeked || []).map((id) => S.data.idx[id]);
  const isPR = !peeked.length && a.mode === 'standard' && a.done && (!prevPrs.standard || a.dur < prevPrs.standard.dur);
  const isRegionPR = !peeked.length && a.mode === 'region' && a.done && (!prevPrs.regions[a.meta.region] || a.dur < prevPrs.regions[a.meta.region].dur);
  const timed = a.mode === 'timed', prevTimed = timed ? bestTimed(a.meta.secs, a.id) : null;
  const isTimedPR = timed && !peeked.length && s.found > 0 && (!prevTimed || s.found > prevTimed.sum.found || (s.found === prevTimed.sum.found && lastCredit(a) < lastCredit(prevTimed)));
  const ref = cfg.ghost || (a.mode === 'standard' ? prevPrs.standard : a.mode === 'region' ? prevPrs.regions[a.meta.region] : prevTimed);
  if (peeked.length) S.keys['drill:peeked'] = () => startDrill('weak', { items: peeked });
  const tgt = a.mode === 'region' ? regionTarget(a.meta.region) : a.mode === 'standard' || (a.mode === 'sequence' && !a.meta.chunk) ? target : null;
  app.innerHTML = `
    <div class="result">
      ${timed ? `<div class="big"><div class="k">${isTimedPR ? 'new best' : 'countries'}</div><div class="v ${isTimedPR ? 'pr' : ''}">${s.found}<span> in ${fmt(a.meta.secs * 1000, false)}</span></div></div>`
      : `<div class="big"><div class="k">${a.done ? (isPR || isRegionPR ? 'new best' : peeked.length ? 'time · assisted' : 'time') : a.end === 'time' ? 'time up' : 'gave up at'}</div><div class="v ${isPR || isRegionPR ? 'pr' : ''}">${fmt(a.dur)}</div></div>
      <div class="big"><div class="k">found</div><div class="v">${s.found}<span>/${a.total}</span></div></div>`}
      <div class="big small"><div class="k">${esc(title || a.mode)}</div><div class="v">${s.wpm.toFixed(0)}<span> wpm</span></div></div>
    </div>
    <div class="lbline" id="lbline">${lbBoardOf(a) ? '<span class="mute">leaderboard…</span>' : ''}</div>
    <div class="again"><a class="startbar" href="${location.pathname}${location.search}" data-key="Enter">press <kbd>enter</kbd> to play again</a><a href="./" data-nav="menu" class="home-link"><kbd>esc</kbd> home</a></div>
    ${an.ev.length ? resultChart(a, an, ref, cfg.ghost ? 'ghost · ' + (cfg.ghostName || '') : 'PR') : ''}
    <div class="mapwrap" id="mapwrap"></div>
    ${missed.length ? `<h2>Missed (${missed.length})</h2><p class="missed">${missed.map((i) => esc(S.C[i].name)).join(' · ')}</p>` : ''}
    ${peeked.length ? `<h2>Peeked (${peeked.length})</h2><p class="peeked">${peeked.map((i) => `${esc(S.C[i].name)} <code>${esc(S.stepOf[i].t.toLowerCase())}</code>`).join(' · ')}</p><p><button class="btn" data-key="drill:peeked">drill these</button> <span class="mute small">they also go to the top of weak spots</span></p>` : ''}
    <details class="more"><summary>More stats</summary>
    <div class="cards">
      ${statCard('Time', fmt(a.dur), tgt ? `target ${fmt(tgt)} · ${a.dur <= tgt ? 'under' : '+' + fmt(a.dur - tgt)}` : '', tgt && a.done && a.dur <= tgt ? 'good' : '')}
      ${statCard('Keystrokes', s.keys, `best possible ${s.opt}`)}
      ${statCard('Efficiency', pct(s.eff), '', s.eff > 0.95 ? 'good' : '')}
      ${statCard('WPM', s.wpm.toFixed(0), `${s.rawWpm.toFixed(0)} while typing`)}
      ${statCard('Thinking', sec(s.hes))}
      ${statCard('Mistakes', s.bs + s.col + s.ooo)}
    </div>
    ${breakdownHtml(a, an, tgt)}
    ${missed.length ? `<h3>Missed: shortest answers</h3><p>${missed.map((i) => `${esc(S.C[i].name)} <code>${S.stepOf[i].t}</code>`).join(' · ')}</p>` : ''}
    <h2>Biggest hesitations</h2>${hesTable(an)}
    </details>`;
  document.getElementById('mapwrap').appendChild(S.map.el);
  if (a.active !== 'all') S.map.dim(new Set(a.active.map((id) => S.data.idx[id])));
  for (const e of an.ev) for (const i of e.ids) S.map.set(i, 'found');
  for (const i of missed) S.map.set(i, 'missed');
}

function breakdownHtml(a, an, tgt) {
  const parts = [
    ['Thinking', an.recall, '#e2b714'],
    ['Typing', an.optTyping, '#8cbf5f'],
    ['Extra keys', an.extraTyping, '#ca4754'],
    ['Unfinished', an.tail, '#6b6e72'],
  ];
  const total = Math.max(a.dur, 1);
  const theo = S.plan.ms * (a.total / 196);
  return `<h2>Where the time went</h2><div class="breakdown">
    ${parts.map(([n, v, c]) => `<div>${n}</div><div class="bar"><i style="width:${(100 * v) / total}%;background:${c}"></i></div><div class="num r">${sec(v)}</div>`).join('')}
    </div><p class="small mute">Fastest possible at your typing speed: <b>${fmt(theo)}</b></p>`;
}

function hesTable(an) {
  return `<table class="t"><tr><th>Before</th><th>Gap</th><th>Then typed</th><th>Country</th><th class="r">At</th></tr>${an.hesPoints.map(({ e, prev }) => `<tr><td class="mute">${prev ? esc(prev.ids.map((i) => S.C[i].name).join(' + ')) : 'start'}</td><td class="r num">${sec(e.hes)}</td><td><code>${esc(e.typed)}</code></td><td>${esc(e.ids.map((i) => S.C[i].name).join(' + '))}</td><td class="r num">${fmt(e.t)}</td></tr>`).join('')}</table>`;
}

// ---------- leaderboards, accounts, profiles, replays ----------
const SHORTCUTS_N = 25, SHORTCUT_PENALTY = 2000;
const LB_BOARDS = [['all', 'all countries'], ...REGION_KEYS.map((r) => [slug(r), r.toLowerCase()])];
const LB_MODES = [['time30', 'time 30'], ['time60', 'time 60'], ['time120', 'time 120'], ['shortcuts', 'shortcuts'], ['daily', 'daily']];
const ALL_BOARDS = [...LB_BOARDS, ...LB_MODES];
const BOARD_LABEL = Object.fromEntries(ALL_BOARDS);
const PERIODS = [['all', 'all-time'], ['week', 'weekly'], ['day', 'today']];
const LB = { board: 'all', period: 'all' };
const isTimedBoard = (b) => /^time\d+$/.test(b);
function lbPath(board, period) {
  const q = new URLSearchParams();
  if (board !== 'all') q.set('board', board);
  if (period !== 'all' && board !== 'daily') q.set('period', period);
  return 'leaderboard/' + (q.size ? '?' + q : '');
}
function playPath(board) {
  if (board === 'all') return 'standard/';
  if (isTimedBoard(board)) return 'time/?s=' + board.slice(4);
  if (board === 'shortcuts') return 'shortcuts/';
  if (board === 'daily') return 'daily/';
  return 'regional/?region=' + board;
}
function playBoard(board) {
  if (board === 'all') return startQuiz({ mode: 'standard', go: true });
  if (isTimedBoard(board)) return startQuiz({ mode: 'timed', secs: +board.slice(4), go: true });
  if (board === 'shortcuts') return startDrill('abbrev', { ranked: true });
  if (board === 'daily') return startQuiz({ mode: 'daily', day: utcDay(), go: true });
  startQuiz({ mode: 'region', region: REGION_KEYS.find((r) => slug(r) === board), go: true });
}
const scoreOf = (board, x) => (isTimedBoard(board) ? `${x.found}` : fmt(x.dur));
const lastCredit = (a) => (a.ev && a.ev.length ? a.ev[a.ev.length - 1][0] : Infinity);
// Best timed run in this browser: most countries, then the earliest last answer.
function bestTimed(secs, except) {
  let best = null;
  for (const a of S.attempts) {
    if (a.mode !== 'timed' || a.meta?.secs !== secs || a.id === except || (a.peeked && a.peeked.length) || !a.ev?.length) continue;
    if (!best || a.sum.found > best.sum.found || (a.sum.found === best.sum.found && lastCredit(a) < lastCredit(best))) best = a;
  }
  return best;
}
const shortestOption = (i) => S.C[i].options.reduce((a, b) => (b.k < a.k ? b : a));
function shortcutScore(a) {
  const items = a.items || [];
  const time = items.length ? items[items.length - 1][3] : 0;
  const imperfect = items.filter(([id, , , , , bs, res, typed]) => res === 's' || bs > 0 || (typed || '').length > shortestOption(S.data.idx[id]).k).length;
  return { time, imperfect, score: time + imperfect * SHORTCUT_PENALTY };
}

// Results: pace (countries over time) for this run against your PR or the ghost you raced.
function resultChart(a, an, ref, refLabel) {
  let maxT = a.mode === 'timed' ? a.meta.secs * 1000 : a.dur;
  const toEnd = (pts) => (a.mode === 'timed' && pts.length ? [...pts, [maxT, pts[pts.length - 1][1]]] : pts);
  const series = [{ pts: toEnd(an.pace), color: '#e2b714', label: 'this run' }];
  if (ref && ref.id !== a.id && ref.ev?.length) {
    const pace = analysis(ref, S.data, S.model).pace;
    series.push({ pts: toEnd(pace), color: '#9b9d9f', label: refLabel + ' ' + (ref.mode === 'timed' ? ref.sum.found : fmt(ref.dur)) });
    if (a.mode !== 'timed') maxT = Math.max(maxT, ref.dur);
  }
  return `<div class="rchart">${paceChart(series, maxT * 1.02, a.total === 196 && a.mode === 'timed' ? Math.max(10, ...series.map((x) => x.pts[x.pts.length - 1][1])) : a.total)}</div>`;
}

// Sends a finished run to the leaderboard (signed in) and shows where it landed.
function submitRun(a) {
  if (!lbBoardOf(a)) return;
  lbSubmit(a).then((r) => drawLbLine(a, r)).catch((e) => drawLbLine(a, { error: e.message }));
}
function drawLbLine(a, r) {
  const el = document.getElementById('lbline');
  if (!el || S.view !== 'results') return;
  if (r.guest) { el.innerHTML = `<a href="login/" data-nav="login"><b>sign in</b></a><span class="mute">to save your runs to the leaderboard</span>`; return; }
  if (r.error || r.skipped) { el.innerHTML = `<span class="mute">not on the leaderboard: ${esc(r.error || r.skipped)}</span>`; return; }
  const b = r.board;
  const part = (x, period, label) => (x ? `<a href="${lbPath(b, period)}" data-lb="${b}:${period}" class="${x.improved ? 'up' : ''}"><b>#${x.rank}</b> ${label}</a>` : '');
  el.innerHTML = `${part(r.alltime, 'all', 'all-time')}${part(r.weekly, 'week', 'weekly')}${part(r.daily, 'day', 'today')}${b !== 'shortcuts' ? `<a href="replay/?id=${encodeURIComponent(a.id)}" data-replay="${esc(a.id)}">watch replay</a>` : ''}`;
}

// Header: your name (to your profile) or a sign-in link.
function drawAccount() {
  const el = document.getElementById('acct');
  if (!el) return;
  const acc = account();
  el.textContent = acc ? acc.name : 'sign in';
  el.href = acc ? 'u/?name=' + encodeURIComponent(acc.name) : 'login/';
  if (acc) { el.dataset.profile = acc.name; delete el.dataset.nav; } else { el.dataset.nav = 'login'; delete el.dataset.profile; }
}

document.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  const t = e.target.closest('[data-lb], [data-profile], [data-replay], [data-play], [data-rm]');
  if (!t) return;
  e.preventDefault();
  if (t.dataset.lb) { [LB.board, LB.period] = t.dataset.lb.split(':'); route('leaderboard'); }
  else if (t.dataset.profile) { S.profileName = t.dataset.profile; route('profile'); }
  else if (t.dataset.replay) { S.replayId = t.dataset.replay; route('replay'); }
  else if (t.dataset.play) playBoard(t.dataset.play);
  else if (t.dataset.rm && confirm('Remove this run from every leaderboard?')) adminRemoveRun(t.dataset.rm).then(() => S.view === 'leaderboard' && renderLeaderboard(), (err) => alert(err.message));
});

async function renderLeaderboard() {
  const b = LB.board, daily = b === 'daily', period = daily ? 'day' : LB.period;
  const acc = account();
  const opt = (bb, p, label, on) => `<a class="opt ${on ? 'on' : ''}" href="${lbPath(bb, p)}" data-lb="${bb}:${p}">${label}</a>`;
  app.innerHTML = `<h1>Leaderboard</h1>
    <div class="cfgwrap lbbars"><div class="cfg" role="toolbar" aria-label="Board">${LB_BOARDS.map(([bb, l]) => opt(bb, LB.period, l, b === bb)).join('')}</div>
    <div class="cfg" role="toolbar" aria-label="Mode">${LB_MODES.map(([bb, l]) => opt(bb, LB.period, l, b === bb)).join('')}${daily ? '' : `<i></i>${PERIODS.map(([p, l]) => opt(b, p, l, period === p)).join('')}`}</div></div>
    <div class="lbhead"><h2>${esc(BOARD_LABEL[b])}${daily ? ' · ' + utcDay() : ''}</h2><a class="opt" href="${playPath(b)}" data-play="${b}">play →</a>${acc ? '' : `<span class="mute"><a href="login/" data-nav="login">sign in</a> to get on the leaderboard</span>`}</div>
    <div id="lb"><p class="mute">Loading…</p></div>`;
  const want = `${b}:${period}`;
  let r;
  try { r = await lbBoard(b, period); } catch { r = null; }
  if (S.view !== 'leaderboard' || `${LB.board}:${daily ? 'day' : LB.period}` !== want) return;
  const el = document.getElementById('lb');
  if (!r) { el.innerHTML = '<p class="err">Leaderboard unavailable.</p>'; return; }
  const timed = isTimedBoard(b), admin = acc?.admin;
  const when = (ts) => (period === 'day' ? new Date(ts).toLocaleTimeString([], { timeStyle: 'short' }) : new Date(ts).toLocaleDateString([], { dateStyle: 'medium' }));
  const row = (x) => `<tr class="${x.you ? 'you' : ''}"><td class="r num">${x.rank}</td><td><a href="u/?name=${encodeURIComponent(x.name)}" data-profile="${esc(x.name)}">${esc(x.name)}</a></td>
    <td class="r num">${timed ? x.found : fmt(x.dur)}</td>${timed ? `<td class="r num mute">${fmt(x.dur)}</td>` : ''}<td class="r num">${x.wpm != null ? Math.round(x.wpm) : ''}</td><td class="r num">${x.eff != null ? pct(x.eff) : ''}</td><td class="r mute">${when(x.ts)}</td>
    <td class="r">${b !== 'shortcuts' ? `<a class="watch" href="replay/?id=${encodeURIComponent(x.id)}" data-replay="${esc(x.id)}" title="watch">▶</a>` : ''}${admin ? `<button class="x" data-rm="${esc(x.id)}" title="remove run">×</button>` : ''}</td></tr>`;
  const left = r.resetsAt ? r.resetsAt - Date.now() : 0, h = Math.floor(left / 3600000), m = Math.floor((left % 3600000) / 60000);
  const resets = r.resetsAt ? ` · resets in ${h >= 24 ? Math.floor(h / 24) + 'd ' + (h % 24) + 'h' : h + 'h ' + m + 'm'} (UTC)` : '';
  el.innerHTML = (r.rows.length
    ? `<table class="t lbt"><tr><th class="r">#</th><th>name</th><th class="r">${timed ? 'countries' : b === 'shortcuts' ? 'score' : 'time'}</th>${timed ? '<th class="r">last at</th>' : ''}<th class="r">wpm</th><th class="r" title="keystroke efficiency">eff</th><th class="r">${period === 'day' ? 'at' : 'date'}</th><th></th></tr>${r.rows.map(row).join('')}${r.you ? `<tr class="gap"><td colspan="${timed ? 8 : 7}">⋯</td></tr>${row(r.you)}` : ''}</table>`
    : `<p class="mute">No runs ${period === 'day' ? 'today' : period === 'week' ? 'this week' : 'yet'}.</p>`) +
    `<p class="small mute">${r.total} ${r.total === 1 ? 'player' : 'players'}${resets}</p>`;
}

async function renderProfile() {
  const name = S.profileName || '';
  app.innerHTML = `<h1>${esc(name)}</h1><div id="prof"><p class="mute">Loading…</p></div>`;
  let p;
  try { p = await lbProfile(name); } catch (e) { if (S.view === 'profile') document.getElementById('prof').innerHTML = `<p class="mute">${esc(e.message)}</p>`; return; }
  if (S.view !== 'profile' || S.profileName !== name) return;
  const acc = account();
  const hours = p.timeMs / 3600000;
  const bests = ALL_BOARDS.filter(([b]) => p.bests[b]).map(([b, label]) => {
    const x = p.bests[b];
    const card = statCard(label, scoreOf(b, x), `#${x.rank ?? '–'} · ${new Date(x.ts).toLocaleDateString([], { dateStyle: 'medium' })}`);
    return b === 'shortcuts' ? card : `<a class="cardlink" href="replay/?id=${encodeURIComponent(x.id)}" data-replay="${esc(x.id)}" title="watch">${card}</a>`;
  }).join('');
  const admin = acc?.admin && !p.you;
  document.querySelector('h1').innerHTML = `${esc(p.name)}${p.banned ? ' <span class="tag bad">banned</span>' : ''}${p.you ? ' <a class="small" href="settings/" data-nav="settings">edit account</a>' : ''}`;
  document.getElementById('prof').innerHTML = `
    <p class="mute">joined ${new Date(p.created).toLocaleDateString([], { dateStyle: 'medium' })} · ${p.attempts} runs · ${p.ranked} ranked · ${hours >= 1 ? hours.toFixed(1) + ' h' : Math.round(hours * 60) + ' min'} on ranked runs</p>
    ${admin ? `<p class="row"><button id="adBan">${p.banned ? 'unban' : 'ban'}</button><button id="adRename">rename</button><span class="err" id="adErr"></span></p>` : ''}
    <h2>Personal bests</h2>${bests ? `<div class="cards">${bests}</div>` : '<p class="mute">No ranked runs yet.</p>'}
    ${p.trend.length > 1 ? `<h2>All countries over time</h2>${trendChart(p.trend.map((t) => t.dur), (v) => fmt(v))}` : ''}
    <h2>Recent ranked runs</h2>${p.recent.length ? `<table class="t"><tr><th>when</th><th>board</th><th class="r">result</th><th class="r">wpm</th><th></th></tr>${p.recent.map((x) => `<tr><td>${new Date(x.ts).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</td><td>${esc(BOARD_LABEL[x.board] || x.board)}</td><td class="r num">${isTimedBoard(x.board) ? x.found + ' countries' : fmt(x.dur)}</td><td class="r num">${x.wpm != null ? Math.round(x.wpm) : ''}</td><td class="r">${x.board !== 'shortcuts' ? `<a class="watch" href="replay/?id=${encodeURIComponent(x.id)}" data-replay="${esc(x.id)}" title="watch">▶</a>` : ''}</td></tr>`).join('')}</table>` : '<p class="mute">None yet.</p>'}`;
  if (admin) {
    const err = document.getElementById('adErr');
    document.getElementById('adBan').onclick = async () => {
      if (!p.banned && !confirm(`Ban ${p.name}? Their leaderboard runs are removed and new ones are refused.`)) return;
      try { await adminBan(p.name, !p.banned); renderProfile(); } catch (e) { err.textContent = e.message; }
    };
    document.getElementById('adRename').onclick = async () => {
      const nn = prompt('New name for ' + p.name, p.name);
      if (!nn) return;
      try { const r = await adminRename(p.name, nn); S.profileName = r.name; route('profile'); } catch (e) { err.textContent = e.message; }
    };
  }
}

function renderLogin() {
  const acc = account();
  if (acc) {
    app.innerHTML = `<h1>Signed in</h1><p>as <a href="u/?name=${encodeURIComponent(acc.name)}" data-profile="${esc(acc.name)}">${esc(acc.name)}</a> · <a href="settings/" data-nav="settings">account settings</a> · <a href="${lbPath('all', 'all')}" data-lb="all:all">leaderboard</a></p>`;
    return;
  }
  app.innerHTML = `<div class="auth">
    <form class="authbox" id="reg" autocomplete="on"><h2>register</h2>
      <input name="name" placeholder="username" autocomplete="username" maxlength="20" required>
      <input name="email" type="email" placeholder="email" autocomplete="email" required>
      <input name="password" type="password" placeholder="password" autocomplete="new-password" minlength="8" required>
      <input name="password2" type="password" placeholder="verify password" autocomplete="new-password" minlength="8" required>
      <button class="primary">sign up</button><div class="err"></div></form>
    <form class="authbox" id="log" autocomplete="on"><h2>login</h2>
      <input name="email" type="email" placeholder="email" autocomplete="email" required>
      <input name="password" type="password" placeholder="password" autocomplete="current-password" required>
      <button class="primary">sign in</button><div class="err"></div></form>
    </div>
    <p class="small mute">An account puts your runs on the leaderboards and keeps your history on every device. There is no password reset yet, so keep your password safe.</p>`;
  const done = async () => {
    drawAccount();
    const r = await pull();
    if (r.settings) S.settings = r.settings;
    S.attempts = await allAttempts();
    recompute();
    lbBackfill(S.attempts);
    const back = S.loginBack;
    S.loginBack = null;
    if (back) { [LB.board, LB.period] = back; route('leaderboard'); } else route('login');
  };
  const wire = (id, fn) => {
    const f = document.getElementById(id), err = f.querySelector('.err'), btn = f.querySelector('button');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true;
      try { await fn(Object.fromEntries(new FormData(f))); await done(); } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
    });
  };
  wire('reg', (v) => { if (v.password !== v.password2) throw new Error('Passwords do not match.'); return signup(v.email, v.password, v.name); });
  wire('log', (v) => login(v.email, v.password));
}

// Replays a leaderboard run key by key, from its stored keystroke log; "race" starts the same mode
// with that run as a ghost to beat.
class Replay {
  constructor(run) {
    this.run = run;
    const a = (this.a = run.attempt);
    this.idx = S.data.idx;
    this.active = new Set(a.active === 'all' ? S.C.map((c) => c.idx) : a.active.map((id) => this.idx[id]));
    // Keystrokes with absolute times; credits from the events.
    let t = 0;
    this.keys = [...(a.kl || '')].map((ch, n) => ({ ch, t: (t += a.kd?.[n] || 0) }));
    this.credits = (a.ev || []).map((e) => ({ t: e[0], typed: e[4], ids: e.slice(5).map((id) => this.idx[id]) }));
    this.end = a.mode === 'timed' ? a.meta.secs * 1000 : a.dur;
    this.speed = 1; this.pos = 0; this.playing = false;
  }
  cfg() {
    const a = this.a;
    if (a.mode === 'standard') return { mode: 'standard' };
    if (a.mode === 'region') return { mode: 'region', region: a.meta.region };
    if (a.mode === 'timed') return { mode: 'timed', secs: a.meta.secs };
    if (a.mode === 'daily' && a.meta.day === utcDay()) return { mode: 'daily', day: a.meta.day };
    return null;
  }
  render() {
    const a = this.a, groups = a.active === 'all' ? TABLE_GROUPS : null, cfg = this.cfg();
    const tables = groups
      ? groups.map((g) => `<div class="rt">${g.map((r) => `<h4>${r}</h4><ol>${regionIds(r).map((i) => `<li id="t-${S.C[i].id}"></li>`).join('')}</ol>`).join('')}</div>`).join('')
      : REGION_KEYS.filter((r) => regionIds(r).some((i) => this.active.has(i))).map((r) => `<div class="rt"><h4>${r}</h4><ol>${regionIds(r).filter((i) => this.active.has(i)).map((i) => `<li id="t-${S.C[i].id}"></li>`).join('')}</ol></div>`).join('');
    app.innerHTML = `<h1><a href="u/?name=${encodeURIComponent(this.run.name)}" data-profile="${esc(this.run.name)}">${esc(this.run.name)}</a> <span class="mute">${esc(BOARD_LABEL[this.run.board] || this.run.board)} · ${isTimedBoard(this.run.board) ? this.run.found + ' countries' : fmt(this.run.dur)} · ${new Date(a.ts).toLocaleDateString([], { dateStyle: 'medium' })}</span></h1>
      <div class="cfgwrap"><div class="cfg"><button class="opt" data-key="rp:play" id="rpPlay">pause</button><button class="opt" data-key="rp:restart">restart</button><i></i>${[1, 2, 4].map((x) => `<button class="opt ${x === 1 ? 'on' : ''}" data-key="rp:x${x}" id="rpx${x}">${x}×</button>`).join('')}${cfg ? `<i></i><button class="opt" data-key="rp:race">race this run</button>` : ''}</div></div>
      <div class="quizhead">
        <div class="timer" id="timer">${clock(0)}</div>
        <div class="answer"><label>typing</label><div class="replaybox" id="rpbox"></div></div>
        <div class="status"><div><b id="count">0</b> / ${a.total}</div></div>
      </div>
      <p class="keyline run"><kbd>space</kbd> pause <span>·</span> <kbd>r</kbd> restart <span>·</span> <kbd>1</kbd> <kbd>2</kbd> <kbd>4</kbd> speed</p>
      <div class="overlay"><div class="mapwrap" id="mapwrap"></div><div class="tables ${groups ? '' : 'cols1'}" id="tables">${tables}</div></div>`;
    document.getElementById('mapwrap').appendChild(S.map.el);
    if (a.active !== 'all') { S.map.dim(this.active); S.map.fit([...this.active], 50); }
    for (const id of a.pre || []) S.map.set(this.idx[id], 'found');
    this.timerEl = document.getElementById('timer');
    this.boxEl = document.getElementById('rpbox');
    this.countEl = document.getElementById('count');
    const setSpeed = (x) => { this.seek(this.now()); this.speed = x; [1, 2, 4].forEach((y) => document.getElementById('rpx' + y).classList.toggle('on', y === x)); };
    S.keys = {
      ' ': () => this.toggle(), 'rp:play': () => this.toggle(), r: () => this.restart(), 'rp:restart': () => this.restart(),
      1: () => setSpeed(1), 2: () => setSpeed(2), 4: () => setSpeed(4), 'rp:x1': () => setSpeed(1), 'rp:x2': () => setSpeed(2), 'rp:x4': () => setSpeed(4),
      'rp:race': () => { const c = this.cfg(); if (c) startQuiz({ ...c, go: true, ghost: a, ghostName: this.run.name }); },
    };
    this.restart();
  }
  now() { return this.playing ? this.base + (performance.now() - this.wall) * this.speed : this.base; }
  seek(t) { this.base = t; this.wall = performance.now(); }
  toggle() { if (this.playing) { this.seek(this.now()); this.playing = false; } else { this.playing = true; this.seek(this.base >= this.end ? 0 : this.base); if (this.base === 0) this.reset(); this.loop(); } document.getElementById('rpPlay').textContent = this.playing ? 'pause' : 'play'; }
  reset() {
    this.kn = 0; this.cn = 0; this.box = ''; this.found = 0;
    for (const c of this.credits) for (const i of c.ids) { S.map.set(i, 'found', false); const li = document.getElementById('t-' + S.C[i].id); if (li) { li.textContent = ''; li.className = ''; } }
    this.countEl.textContent = 0; this.boxEl.textContent = '';
  }
  restart() { this.stop(); this.reset(); this.playing = true; this.seek(0); this.loop(); const b = document.getElementById('rpPlay'); if (b) b.textContent = 'pause'; }
  loop() {
    const step = () => {
      if (!this.playing || S.replay !== this) return;
      const t = Math.min(this.now(), this.end);
      while (this.kn < this.keys.length && this.keys[this.kn].t <= t) {
        const { ch } = this.keys[this.kn++];
        this.box = ch === '|' ? '' : ch === '-' ? this.box.slice(0, -1) : this.box + (ch === '_' ? ' ' : ch === '.' ? '·' : ch);
      }
      while (this.cn < this.credits.length && this.credits[this.cn].t <= t) {
        const c = this.credits[this.cn++];
        for (const i of c.ids) { S.map.set(i, 'found'); const li = document.getElementById('t-' + S.C[i].id); if (li) { li.textContent = S.C[i].name; li.className = 'found'; } }
        this.found += c.ids.length;
        this.countEl.textContent = this.found;
        if (!this.keys.length) this.box = '';
      }
      this.boxEl.textContent = this.box;
      this.timerEl.textContent = clock(this.a.mode === 'timed' ? Math.max(0, this.end - t) : t);
      if (t >= this.end) { this.playing = false; this.base = this.end; const b = document.getElementById('rpPlay'); if (b) b.textContent = 'replay'; return; }
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  stop() { this.playing = false; cancelAnimationFrame(this.raf); }
}
async function renderReplay() {
  const id = S.replayId;
  app.innerHTML = '<p class="mute">Loading…</p>';
  let run;
  try { run = await lbRun(id); } catch (e) { if (S.view === 'replay') app.innerHTML = `<p class="mute">${esc(e.message)}</p>`; return; }
  if (S.view !== 'replay' || S.replayId !== id) return;
  S.replay = new Replay(run);
  S.replay.render();
}

// ---------- charts ----------
function paceChart(series, maxT, total) {
  const W = 900, H = 260, L = 40, B = 24, T = 10, R = 10;
  const x = (t) => L + ((W - L - R) * t) / maxT, y = (n) => H - B - ((H - B - T) * n) / total;
  let g = '';
  for (let k = 0; k <= 4; k++) { const n = Math.round((total * k) / 4); g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(n)}" y2="${y(n)}"/><text x="${L - 6}" y="${y(n) + 4}" text-anchor="end">${n}</text>`; }
  const stepT = maxT > 300000 ? 60000 : maxT > 120000 ? 30000 : 15000;
  for (let t = 0; t <= maxT; t += stepT) g += `<text x="${x(t)}" y="${H - 6}" text-anchor="middle">${fmt(t, false)}</text>`;
  const lines = series.map((s) => `<polyline fill="none" stroke="${s.color}" stroke-width="2" ${s.dash ? 'stroke-dasharray="5 4"' : ''} points="${s.pts.map(([t, n]) => `${x(Math.min(t, maxT)).toFixed(1)},${y(n).toFixed(1)}`).join(' ')}"/>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">${g}${lines}</svg><div class="legend">${series.map((s) => `<span style="--c:${s.color}">${s.label}</span>`).join('')}</div>`;
}
function trendChart(vals, fmtV, color = '#e2b714') {
  if (vals.length < 2) return '<p class="mute small">Not enough runs yet.</p>';
  const W = 900, H = 150, L = 44, B = 18, T = 10, R = 10;
  const mn = Math.min(...vals), mx = Math.max(...vals), span = mx - mn || 1;
  const x = (k) => L + ((W - L - R) * k) / (vals.length - 1), y = (v) => T + ((H - B - T) * (v - mn)) / span;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}"><text x="${L - 6}" y="${T + 8}" text-anchor="end">${fmtV(mn)}</text><text x="${L - 6}" y="${H - B}" text-anchor="end">${fmtV(mx)}</text><polyline fill="none" stroke="${color}" stroke-width="2" points="${vals.map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>${vals.map((v, k) => `<circle cx="${x(k).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.5" fill="${color}"/>`).join('')}</svg>`;
}

// ---------- stats ----------
function renderStats() {
  const A = S.attempts, P = S.prs, target = S.settings.targetSec * 1000;
  const std = A.filter((a) => a.mode === 'standard');
  const done = std.filter((a) => a.done);
  const ref = P.standard || P.standardCount || [...A].reverse().find((a) => QUIZ_MODES.includes(a.mode));
  const an = ref ? analysis(ref, S.data, S.model) : null;
  const recent = std.slice(-5);
  const avg = (f, list) => (list.length ? list.reduce((s, a) => s + f(a), 0) / list.length : null);
  const cs = S.cs;
  const ranked = [...cs].filter((c) => c.time != null);
  const slow = [...ranked].sort((a, b) => b.time - b.target - (a.time - a.target)).slice(0, 15);
  const extra = [...cs].filter((c) => c.extra > 0.2).sort((a, b) => b.extra - a.extra).slice(0, 12);
  const forgot = [...cs].filter((c) => c.found != null && c.found < 1).sort((a, b) => a.found - b.found).slice(0, 12);
  const theo = S.plan.ms;
  const regionRows = REGION_KEYS.map((r) => {
    const ids = regionIds(r), m = ids.reduce((s, i) => s + cs[i].mastery, 0) / ids.length, b = P.regions[r];
    return `<tr><td>${r}</td><td class="r">${ids.length}</td><td style="width:40%"><div class="bar"><i style="width:${m}%;background:${heat(m)}"></i></div></td><td class="r">${m.toFixed(0)}</td><td class="r">${b ? fmt(b.dur) : '–'}</td><td class="r">${fmt(regionTarget(r))}</td><td>${mastered(r) ? '✓' : ''}</td></tr>`;
  }).join('');
  app.innerHTML = `
    <h1>Stats</h1>
    <div class="cards">
      ${statCard('Standard PR', P.standard ? fmt(P.standard.dur) : '–', P.standard ? new Date(P.standard.ts).toLocaleDateString() : `best ${P.standardCount ? P.standardCount.sum.found + '/196' : '–'}`, P.standard && P.standard.dur <= target ? 'good' : '')}
      ${statCard('Gap to ' + fmt(target), P.standard ? fmt(P.standard.dur - target) : '–')}
      ${statCard('Fastest possible', fmt(theo), 'at your typing speed')}
      ${statCard('Avg of last 5', done.length ? fmt(avg((a) => a.dur, done.slice(-5))) : '–')}
      ${statCard('Efficiency', pct(avg((a) => a.sum.eff, recent)), 'last 5')}
      ${statCard('WPM', avg((a) => a.sum.wpm, recent)?.toFixed(0) ?? '–', 'last 5')}

      ${statCard('Runs', A.length)}
    </div>
    ${an ? `<h2>${ref === P.standard ? 'PR run' : 'Best/latest run'} vs target</h2>${breakdownHtml(ref, an, ref.mode === 'standard' ? target : null)}
      <h3>Pace</h3>${paceChart([
        { pts: an.pace, color: '#e2b714', label: (ref === P.standard ? 'PR ' : 'Run ') + fmt(ref.dur) },
        ...(std.length && std[std.length - 1] !== ref ? [{ pts: analysis(std[std.length - 1], S.data, S.model).pace, color: '#9b9d9f', label: 'Latest standard' }] : []),
        { pts: [[0, 0], [target, 196]], color: '#8cbf5f', label: 'Target ' + fmt(target), dash: 1 },
        { pts: [[0, 0], [theo, 196]], color: '#6ea8d8', label: 'Theoretical (no recall)', dash: 1 },
      ], Math.max(ref.dur, target) * 1.05, 196)}
      <h3>Hesitation points</h3>${hesTable(an)}` : '<p class="mute">No runs yet.</p>'}
    <h2>Trend</h2>
    <div class="two"><div><h3>Standard completion time</h3>${trendChart(done.map((a) => a.dur), (v) => fmt(v))}</div><div><h3>Countries found per standard run</h3>${trendChart(std.map((a) => a.sum.found), (v) => String(Math.round(v)), '#2e9e46')}</div></div>
    <div class="two"><div><h3>Keystroke efficiency</h3>${trendChart(std.map((a) => a.sum.eff * 100), (v) => v.toFixed(0) + '%', '#6ea8d8')}</div><div><h3>Recall gaps per country</h3>${trendChart(std.filter((a) => a.ev.length).map((a) => a.sum.hes / a.ev.length), (v) => sec(v), '#d64545')}</div></div>
    <h2>Mastery</h2>
    <div class="mapwrap" id="mapwrap"></div>
    <div class="legend"><span style="--c:${heat(0)}">0</span><span style="--c:${heat(50)}">50</span><span style="--c:${heat(85)}">85+</span><span style="--c:#45484d">no data</span></div>
    <table class="t"><tr><th>Region</th><th class="r">#</th><th>Mastery</th><th class="r"></th><th class="r">PR</th><th class="r">Target</th><th>Mastered</th></tr>${regionRows}</table>
    <div class="two">
      <div><h2>Losing the most time</h2>${countryTable(slow, ['time', 'target', 'hes', 'typ'])}</div>
      <div><h2>Forgotten</h2>${forgot.length ? countryTable(forgot, ['found', 'mastery']) : '<p class="mute small">Nothing missed yet.</p>'}
      <h2>Extra keystrokes</h2>${extra.length ? countryTable(extra, ['extra', 'mist']) : '<p class="mute small">None.</p>'}</div>
    </div>
    <h2>History</h2>
    <div class="scroll"><table class="t"><tr><th>When</th><th>Mode</th><th class="r">Found</th><th class="r">Time</th><th class="r">Keys</th><th class="r">Eff.</th><th class="r">WPM</th><th class="r">Mistakes</th></tr>
    ${[...A].reverse().slice(0, 200).map((a) => `<tr><td>${new Date(a.ts).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</td><td>${a.mode}${a.meta?.region ? ' · ' + a.meta.region : a.meta?.chunk ? ' · seg ' + a.meta.chunk : ''}</td><td class="r">${a.sum.found}/${a.total}</td><td class="r">${fmt(a.dur)}</td><td class="r">${a.sum.keys ?? ''}</td><td class="r">${a.sum.eff != null ? pct(a.sum.eff) : a.sum.perfect != null ? pct(a.sum.perfect / Math.max(1, a.total)) + ' ✓' : ''}</td><td class="r">${a.sum.rawWpm != null ? a.sum.rawWpm.toFixed(0) : ''}</td><td class="r">${a.sum.bs != null ? a.sum.bs + (a.sum.col || 0) : ''}</td></tr>`).join('')}</table></div>
    `;
  document.getElementById('mapwrap').appendChild(S.map.el);
  for (const c of cs) S.map.heat(c.i, c.found == null ? '#45484d' : heat(c.mastery));
}
const heat = (m) => `hsl(${Math.round(Math.max(0, Math.min(100, m)) * 1.2)}, 48%, ${46 + (100 - m) * 0.06}%)`;
function countryTable(list, cols) {
  const H = { time: 'Avg', target: 'Target', hes: 'Recall', typ: 'Typing', found: 'Found', mastery: 'Mastery', extra: 'Extra keys', mist: 'Error rate' };
  const F = { time: sec, target: sec, hes: sec, typ: sec, found: pct, mastery: (v) => v, extra: (v) => v?.toFixed(1), mist: pct };
  return `<table class="t"><tr><th>Country</th><th>Route</th>${cols.map((c) => `<th class="r">${H[c]}</th>`).join('')}</tr>${list.map((s) => `<tr><td>${esc(S.C[s.i].name)}</td><td><code>${S.stepOf[s.i].t}</code></td>${cols.map((c) => `<td class="r">${F[c](s[c])}</td>`).join('')}</tr>`).join('')}</table>`;
}

// ---------- route / study ----------
function renderStudy() {
  let region = '', k = 0, rows = '';
  for (const st of S.plan.steps) {
    k++;
    const c = S.C[st.i];
    if (c.region !== region) { region = c.region; rows += `<tr class="reg"><td colspan="8">${region} · target ${fmt(regionTarget(region))}</td></tr>`; }
    const alts = c.options.filter((o) => o.t !== st.t && o.k <= st.k + 1).slice(0, 4).map((o) => o.t + (o.b.length ? '*' : '')).join(' ');
    const ok = c.options.find((o) => o.t === st.t);
    const note = ok?.b.length ? 'after ' + ok.b.map((i) => S.C[i].name).join(', ') : '';
    const cs = S.cs[st.i];
    rows += `<tr><td class="r mute">${k}</td><td>${esc(st.ids.map((i) => S.C[i].name).join(' + '))}${S.pins[st.i] ? ' 📌' : ''}</td><td><code>${st.t}</code></td><td class="r">${st.k}</td><td class="mute small">${alts}</td><td class="small mute">${note}</td><td class="r">${sec(st.ms)}</td><td class="r"><span class="mastery-dot" style="color:${cs.found == null ? '#aaa' : heat(cs.mastery)}">${cs.found == null ? '–' : cs.mastery}</span></td></tr>`;
  }
  app.innerHTML = `<h1>Your route</h1>
    <p class="mute">${S.plan.steps.length} steps · <b>${S.plan.keys}</b> keys · <b>${fmt(S.plan.ms)}</b> typing at your speed · * needs another answer first · <a href="settings/" data-nav="settings">edit</a></p>
    <div class="scroll" style="max-height:none"><table class="t"><tr><th class="r">#</th><th>Country</th><th>Type-in</th><th class="r">Keys</th><th>Alternatives</th><th>Constraint</th><th class="r">Predicted</th><th class="r">Mastery</th></tr>${rows}</table></div>`;
}

// ---------- settings ----------
function renderSettings() {
  const st = S.settings;
  const seqText = currentOrder().map((i) => S.C[i].name).join('\n');
  const pinText = Object.entries(st.pins || {}).map(([id, t]) => `${S.C[S.data.idx[id]]?.name ?? id} = ${t}`).join('\n');
  const acc = account();
  app.innerHTML = `<h1>Settings</h1>
  <div class="form" id="form">
    <label>Account</label>${acc ? `<div><div class="row"><span>signed in as <a href="u/?name=${encodeURIComponent(acc.name)}" data-profile="${esc(acc.name)}"><b>${esc(acc.name)}</b></a> <span class="mute">${esc(acc.email || '')}</span></span><button id="signOut">Sign out</button></div>
      <div class="row" style="margin-top:8px"><input type="text" id="newName" maxlength="20" value="${esc(acc.name)}" style="max-width:220px" autocomplete="username"><button id="saveName">Change name</button></div>
      <div class="row" style="margin-top:8px"><input type="password" id="curPw" placeholder="current password" autocomplete="current-password" style="max-width:220px"><input type="password" id="newPw" placeholder="new password" autocomplete="new-password" minlength="8" style="max-width:220px"><button id="savePw">Change password</button><button class="danger" id="delAcct">Delete account</button></div>
      <div class="err" id="acctErr"></div></div>` : `<div class="row"><a href="login/" data-nav="login"><b>sign in or register</b></a><span class="mute">to rank on the leaderboards and sync across devices</span></div>`}
    <label>Target time (seconds)</label><input type="number" id="targetSec" min="30" max="900" value="${st.targetSec}">
    <div class="help">1:47 = 107</div>
    <label>Main timer</label><select id="timer"><option value="countdown" ${st.timer === 'countdown' ? 'selected' : ''}>Count down from 15:00, ends at 0 (JetPunk)</option><option value="elapsed" ${st.timer === 'elapsed' ? 'selected' : ''}>Count up, no limit</option></select>
    <label>Show in runs</label><div class="row"><label><input type="checkbox" id="showSplits" ${st.showSplits ? 'checked' : ''}> live splits</label><label><input type="checkbox" id="showMap" ${st.showMap ? 'checked' : ''}> map</label><label><input type="checkbox" id="showTables" ${st.showTables ? 'checked' : ''}> tables</label></div>
    <label>Sequence hints</label><select id="hints">${['always', 'hesitate', 'never'].map((h) => `<option ${st.hints === h ? 'selected' : ''}>${h}</option>`).join('')}</select>
    <label>Run context in drills</label><label><input type="checkbox" id="contextual" ${st.contextual ? 'checked' : ''}> pre-guess countries earlier in the route</label>

    <label>Drill size</label><input type="number" id="drillSize" min="5" max="196" value="${st.drillSize}">
    <label>Mastery threshold</label><input type="number" id="masteryFactor" step="0.1" min="1" max="4" value="${st.masteryFactor}">
    <div class="help">PR within this × target counts as mastered</div>
    <label>Misspelling penalty (ms)</label><input type="number" id="unnaturalMs" min="0" max="2000" value="${st.unnaturalMs}">
    <div class="help">0 = always pick the fastest, even misspelled</div>
    <label>Region order</label><input type="text" id="regionOrder" value="${regionOrder().join(', ')}">

    <label>Custom sequence</label><div><textarea id="sequence" rows="10">${esc(seqText)}</textarea><div class="row" style="margin-top:6px"><button id="saveSeq">Save sequence</button><button id="resetSeq">Reset to recommended</button><span class="err" id="seqErr"></span></div></div>
    <div class="help">One per line, all 196</div>
    <label>Pinned type-ins</label><div><textarea id="pins" rows="4" placeholder="Kazakhstan = KAZASTAN">${esc(pinText)}</textarea><div class="row" style="margin-top:6px"><button id="savePins">Save pins</button><span class="err" id="pinErr"></span></div></div>

    ${acc ? '' : `<label>Sync key</label><div><div class="row"><input type="text" id="key" value="${esc(syncKey())}" style="max-width:340px;font-family:var(--mono)"><button id="useKey">Use this key</button><button id="copyKey">Copy</button><button id="syncNow">Sync now</button></div><div class="err" id="keyErr"></div></div>
    <div class="help">Paste on another device to share history. Anyone with the key can edit it.</div>`}
    <label>Data</label><div class="row"><button id="export">Export attempts (JSON)</button><label class="row"><input type="file" id="import" accept="application/json"></label><button class="danger" id="wipe">Delete local data</button></div>
  </div>`;
  const $ = (id) => document.getElementById(id);
  const save = () => { saveSettings(S.settings); recompute(); };
  for (const id of ['targetSec', 'drillSize', 'masteryFactor', 'unnaturalMs']) $(id).addEventListener('change', (e) => { const v = +e.target.value; if (isFinite(v)) { S.settings[id] = v; save(); } });
  for (const id of ['timer', 'hints']) $(id).addEventListener('change', (e) => { S.settings[id] = e.target.value; save(); });
  for (const id of ['showSplits', 'showMap', 'showTables', 'contextual']) $(id).addEventListener('change', (e) => { S.settings[id] = e.target.checked; save(); });
  $('regionOrder').addEventListener('change', (e) => {
    const list = e.target.value.split(',').map((s) => s.trim()).map((s) => REGION_KEYS.find((r) => r.toLowerCase() === s.toLowerCase()));
    if (list.length === 6 && new Set(list).size === 6 && !list.includes(undefined)) { S.settings.regionOrder = list; save(); e.target.style.borderColor = ''; } else e.target.style.borderColor = 'var(--red)';
  });
  $('saveSeq').onclick = () => {
    const m = new Matcher(S.C);
    const ids = [], errs = [];
    for (const line of $('sequence').value.split('\n').map((l) => l.trim()).filter(Boolean)) {
      m.reset();
      const hit = m.test(normalize(line));
      const exact = hit.find((i) => normalize(S.C[i].name) === normalize(line)) ?? (hit.length === 1 ? hit[0] : null);
      if (exact == null) errs.push(`“${line}”: ${hit.length ? 'ambiguous' : 'not a country'}`);
      else if (ids.includes(S.C[exact].id)) errs.push(`${S.C[exact].name} listed twice`);
      else ids.push(S.C[exact].id);
    }
    const missing = S.C.filter((c) => !ids.includes(c.id)).map((c) => c.name);
    if (missing.length) errs.push('Missing: ' + missing.join(', '));
    $('seqErr').textContent = errs.slice(0, 6).join('\n');
    if (!errs.length) { S.settings.sequence = ids; save(); $('seqErr').textContent = 'Saved.'; }
  };
  $('resetSeq').onclick = () => { S.settings.sequence = null; save(); renderSettings(); };
  $('savePins').onclick = () => {
    const pins = {}, errs = [];
    const m = new Matcher(S.C);
    for (const line of $('pins').value.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const [name, t] = line.split('=').map((s) => s.trim());
      m.reset();
      const hit = name ? m.test(normalize(name)) : [];
      const i = hit.find((j) => normalize(S.C[j].name) === normalize(name)) ?? (hit.length === 1 ? hit[0] : null);
      const tt = normalize(t || '');
      if (i == null) { errs.push(`“${name}”: not a country`); continue; }
      if (!S.C[i].options.some((o) => o.t === tt)) { errs.push(`${S.C[i].name}: “${tt}” is not one of ${S.C[i].options.map((o) => o.t).join(', ')}`); continue; }
      pins[S.C[i].id] = tt;
    }
    $('pinErr').textContent = errs.join('\n');
    if (!errs.length) { S.settings.pins = pins; save(); $('pinErr').textContent = 'Saved.'; }
  };
  if (acc) {
    const err = $('acctErr');
    $('signOut').onclick = async () => { if (await logout()) location.reload(); };
    $('saveName').onclick = async () => { try { const a = await setName($('newName').value.trim()); err.textContent = 'Name changed to ' + a.name + '.'; drawAccount(); } catch (x) { err.textContent = x.message; } };
    $('savePw').onclick = async () => { try { await changePassword($('curPw').value, $('newPw').value); $('curPw').value = $('newPw').value = ''; err.textContent = 'Password changed. Other devices were signed out.'; } catch (x) { err.textContent = x.message; } };
    $('delAcct').onclick = async () => {
      if (!$('curPw').value) { err.textContent = 'Enter your current password to delete the account.'; return; }
      if (!confirm('Delete your account, every run on the server and all leaderboard entries? This cannot be undone.')) return;
      try { await deleteAccount($('curPw').value); location.reload(); } catch (x) { err.textContent = x.message; }
    };
  }
  if (!acc) $('useKey').onclick = async () => {
    const k = $('key').value.trim();
    if (!validKey(k)) { $('keyErr').textContent = 'Keys are 20–64 letters, digits, - or _.'; return; }
    setSyncKey(k);
    $('keyErr').textContent = 'Pulling…';
    const r = await pull();
    if (r.settings) S.settings = r.settings;
    S.attempts = await allAttempts(); recompute();
    $('keyErr').textContent = `Done: ${r.added} attempts received.`;
  };
  if (!acc) $('copyKey').onclick = () => navigator.clipboard.writeText(syncKey()).then(() => ($('keyErr').textContent = 'Copied.'));
  if (!acc) $('syncNow').onclick = async () => { await pushOutbox(); const r = await pull(); S.attempts = await allAttempts(); recompute(); $('keyErr').textContent = `Synced (${r.added} new).`; };
  $('export').onclick = () => {
    const blob = new Blob([JSON.stringify({ exported: new Date().toISOString(), settings: S.settings, attempts: S.attempts })], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'countries-attempts.json'; a.click();
  };
  $('import').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      const list = (j.attempts || []).filter((a) => a && a.id && a.mode && a.ts);
      await putAttempts(list);
      for (const a of list) await saveAttempt(a);
      S.attempts = await allAttempts(); recompute();
      alert(`Imported ${list.length} attempts.`);
    } catch (err) { alert('Import failed: ' + err.message); }
  };
  $('wipe').onclick = async () => {
    if (!confirm('Delete all attempts stored in this browser? Synced copies on the server stay (use a new sync key to start fresh).')) return;
    await deleteAllLocal(); S.attempts = []; recompute(); renderSettings();
  };
}

boot().catch((e) => { app.innerHTML = `<p class="err">Failed to load: ${esc(e.message)}</p>`; console.error(e); });
void DEFAULT_SETTINGS;
