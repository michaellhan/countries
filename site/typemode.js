// Typing mode: Monkeytype-style word stream of route type-ins (KSA, MOROCO, UK...). Nothing to recall,
// just the keys of a real run. A word completes the moment it is typed correctly (like the quiz, no
// space needed); space skips a word you got wrong. Options: route order or random, whole route or 30/60 s,
// all countries or one continent. Practice only: no leaderboard, no effect on recall stats, but its
// keystrokes feed the typing model the route planner uses.
const REGIONS = ['Europe', 'Asia', 'Africa', 'North America', 'South America', 'Oceania'];
const LS = 'ctr.typing';
const slug = (r) => r.toLowerCase().replace(/ /g, '-');

export function typingOptions(q) {
  let o = {};
  try { o = JSON.parse(localStorage.getItem(LS) || '{}'); } catch {}
  if (q && [...q.keys()].length) o = { order: q.get('order'), time: q.get('time'), region: q.get('region') };
  return {
    order: o.order === 'random' ? 'random' : 'route',
    time: ['30', '60'].includes(String(o.time)) ? String(o.time) : 'full',
    region: REGIONS.map(slug).includes(o.region) ? o.region : 'all',
  };
}
export const typingPath = (o) => {
  const q = new URLSearchParams();
  if (o.order !== 'route') q.set('order', o.order);
  if (o.time !== 'full') q.set('time', o.time);
  if (o.region !== 'all') q.set('region', o.region);
  return 'typing/' + (q.size ? '?' + q : '');
};

// ctx: { S, app, esc, fmt, setPage, saveAttempt, recompute, restart(o) }
export class TypingRun {
  constructor(ctx, opts) {
    this.ctx = ctx; this.o = opts; this.cfg = { typing: opts };
    const { S } = ctx;
    localStorage.setItem(LS, JSON.stringify(opts));
    const region = REGIONS.find((r) => slug(r) === opts.region);
    const inScope = (s) => !region || s.ids.some((i) => S.C[i].region === region);
    this.pool = S.plan.steps.filter(inScope).map((s) => ({ t: s.t.toLowerCase(), ids: s.ids }));
    this.limit = opts.time === 'full' ? 0 : +opts.time * 1000;
    this.words = [];
    this.more(opts.time === 'full' ? this.pool.length : 60);
    this.k = 0; this.typed = ''; this.prev = '';
    this.done = []; // [type-in, ms at completion, ok 0/1, letters typed for it]
    this.kl = ''; this.kd = []; this.chars = { ok: 0, bad: 0, extra: 0, missed: 0 };
    this.started = false; this.over = false;
    this.render();
  }
  more(n) {
    for (let k = 0; k < n; k++) {
      if (this.o.order === 'random') this.words.push(this.pool[Math.floor(Math.random() * this.pool.length)]);
      else this.words.push(this.pool[this.words.length % this.pool.length]);
    }
  }
  render() {
    const { S, app, esc } = this.ctx, o = this.o;
    const opt = (key, v, label) => `<a class="opt ${o[key] === v ? 'on' : ''}" href="${typingPath({ ...o, [key]: v })}" data-typing="${key}:${v}">${label}</a>`;
    app.innerHTML = `<div class="cfgwrap"><div class="cfg" role="toolbar" aria-label="Typing options">
        ${opt('order', 'route', 'route')}${opt('order', 'random', 'random')}<i></i>
        ${opt('time', 'full', 'full')}${opt('time', '30', '30s')}${opt('time', '60', '60s')}<i></i>
        ${opt('region', 'all', 'all')}${REGIONS.map((r) => opt('region', slug(r), r.toLowerCase())).join('')}</div></div>
      <div class="typing">
        <div class="tyhead"><span class="typrog" id="typrog">${this.limit ? this.limit / 1000 : `0/${this.words.length}`}</span><span class="tyname" id="tyname"></span></div>
        <div class="words" id="words"><div class="wordsin" id="wordsin">${this.words.map((w, n) => `<span class="w" id="w${n}">${esc(w.t)}</span>`).join('')}</div></div>
        <input id="tybox" class="tybox" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Type the words">
        <p class="keyline run"><kbd>esc</kbd> or <kbd>tab</kbd> restart <span>·</span> <kbd>shift</kbd> <kbd>esc</kbd> end <span>·</span> space skips a wrong word</p>
      </div>
      <div class="mapwrap" id="mapwrap"></div>`;
    document.getElementById('mapwrap').appendChild(S.map.el);
    if (o.region !== 'all') {
      const ids = new Set(this.pool.flatMap((w) => w.ids));
      S.map.dim(ids);
      S.map.fit([...ids], 50);
    }
    this.box = document.getElementById('tybox');
    this.inner = document.getElementById('wordsin');
    this.progEl = document.getElementById('typrog');
    this.nameEl = document.getElementById('tyname');
    this.box.addEventListener('input', () => this.onInput());
    document.getElementById('words').addEventListener('mousedown', (e) => { e.preventDefault(); this.box.focus(); });
    this.box.focus();
    for (const i of this.words[0].ids) S.map.set(i, 'target');
    this.drawWord();
  }
  wordEl(n) { return document.getElementById('w' + n); }
  // Current word: letters green or red as typed, extras appended, caret before the next letter.
  drawWord() {
    const w = this.words[this.k], el = this.wordEl(this.k), { esc, S } = this.ctx;
    if (!w || !el) return;
    let h = '';
    for (let n = 0; n < Math.max(w.t.length, this.typed.length); n++) {
      const want = w.t[n], got = this.typed[n];
      const cls = got == null ? '' : n >= w.t.length ? 'x' : got === want ? 'ok' : 'bad';
      h += `<i class="${cls}${n === this.typed.length ? ' cur' : ''}">${esc(want ?? got)}</i>`;
    }
    el.innerHTML = h + (this.typed.length >= Math.max(w.t.length, 1) ? '<i class="cur end"></i>' : '');
    el.className = 'w now';
    this.nameEl.textContent = w.ids.map((i) => S.C[i].name).join(' + ');
  }
  // Keep the current word on the second line, like Monkeytype.
  scroll() {
    const el = this.wordEl(this.k);
    if (!el) return;
    const lh = this.wordEl(0).offsetHeight || 1;
    const line = Math.round(el.offsetTop / lh);
    this.inner.style.transform = `translateY(${-Math.max(0, line - 1) * lh}px)`;
  }
  start() {
    this.started = true;
    this.t0 = performance.now(); this.ts = Date.now(); this.lastKeyT = this.t0; this.lastWordT = 0;
    const tick = () => {
      if (this.over || this.ctx.S.run !== this) return;
      const el = performance.now() - this.t0;
      if (this.limit) {
        const left = Math.max(0, Math.ceil((this.limit - el) / 1000));
        if (String(left) !== this.progEl.textContent) this.progEl.textContent = left;
        if (el >= this.limit) return this.finish('time');
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  log(ch) {
    const now = performance.now();
    this.kl += ch; this.kd.push(Math.round(now - this.lastKeyT)); this.lastKeyT = now;
  }
  onInput() {
    if (this.over) return;
    const raw = this.box.value.toLowerCase();
    if (!this.started) { if (!raw.trim()) { this.box.value = ''; return; } this.start(); }
    const space = /\s/.test(raw);
    const val = raw.replace(/[^a-z0-9]/g, '');
    // Diff against the previous value: one more letter, or backspaces (mobile keyboards send no keys).
    if (val.length > this.prev.length && val.startsWith(this.prev)) for (const ch of val.slice(this.prev.length)) { this.log(ch); this.score(ch, this.prev.length); }
    else if (val.length < this.prev.length) for (let n = val.length; n < this.prev.length; n++) this.log('-');
    else if (val !== this.prev) { for (let n = 0; n < this.prev.length; n++) this.log('-'); for (const ch of val) this.log(ch); }
    this.typed = val; this.prev = val;
    const w = this.words[this.k];
    if (val === w.t) return this.next(true);
    if (space) { if (val) return this.next(false); this.box.value = ''; return; }
    this.drawWord();
  }
  score(ch, n) {
    const want = this.words[this.k].t[n];
    if (want == null) this.chars.extra++;
    else if (want === ch) this.chars.ok++;
    else this.chars.bad++;
  }
  next(ok) {
    const { S } = this.ctx, w = this.words[this.k], el = this.wordEl(this.k);
    const t = performance.now() - this.t0;
    this.kl += '|'; this.kd.push(0);
    if (!ok) this.chars.missed += Math.max(0, w.t.length - this.typed.length);
    this.done.push([w.t, Math.round(t), ok ? 1 : 0, Math.round(t - this.lastWordT)]);
    this.lastWordT = t;
    el.className = 'w ' + (ok ? 'done' : 'miss');
    el.textContent = w.t;
    for (const i of w.ids) { S.map.set(i, 'target', false); S.map.set(i, ok ? 'found' : 'missed'); }
    this.k++; this.typed = ''; this.prev = ''; this.box.value = '';
    if (!this.limit) this.progEl.textContent = `${this.k}/${this.words.length}`;
    if (this.k >= this.words.length) {
      if (!this.limit) return this.finish('complete');
      const n = this.words.length;
      this.more(40);
      this.inner.insertAdjacentHTML('beforeend', this.words.slice(n).map((x, j) => `<span class="w" id="w${n + j}">${this.ctx.esc(x.t)}</span>`).join(''));
    }
    for (const i of this.words[this.k].ids) S.map.set(i, 'target');
    this.drawWord();
    this.scroll();
  }
  key(e) {
    if (this.over) return;
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      if (e.key === 'Escape' && e.shiftKey) return this.started ? this.finish('giveup') : undefined;
      return this.ctx.restart(this.o);
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.activeElement !== this.box) this.box.focus();
  }
  dispose() { this.over = true; this.ctx.S.map.pulse(null); }
  finish(end) {
    if (this.over) return;
    this.over = true;
    const { S, app, esc, fmt } = this.ctx;
    const dur = Math.round(end === 'time' ? this.limit : performance.now() - this.t0);
    const okWords = this.done.filter((d) => d[2]);
    const okLetters = okWords.reduce((s, d) => s + d[0].length, 0);
    const typedLetters = this.chars.ok + this.chars.bad + this.chars.extra;
    const min = Math.max(dur, 1) / 60000;
    const acc = typedLetters ? this.chars.ok / typedLetters : 0;
    const sum = { found: okWords.length, total: this.done.length, keys: this.kl.replace(/\|/g, '').length, bs: (this.kl.match(/-/g) || []).length, col: 0, eff: acc, wpm: okLetters / 5 / min, rawWpm: typedLetters / 5 / min };
    const a = { id: crypto.randomUUID(), v: 1, ts: this.ts, mode: 'typing', meta: { ...this.o }, total: this.done.length, dur, done: end === 'complete', end, words: this.done, chars: this.chars, kl: this.kl, kd: this.kd, sum };
    if (this.done.length) { S.attempts.push(a); this.ctx.saveAttempt(a); this.ctx.recompute(); }
    S.run = null; S.view = 'results';
    const again = () => this.ctx.restart(this.o);
    S.keys = { Enter: again, r: again };
    // Slowest words per letter, first word excluded (it includes reaction time).
    const slow = okWords.slice(1).map((d) => ({ t: d[0], ms: d[3], per: d[3] / d[0].length })).sort((x, y) => y.per - x.per).slice(0, 10);
    const c = this.chars;
    app.innerHTML = `
      <div class="result">
        <div class="big"><div class="k">wpm</div><div class="v">${Math.round(sum.wpm)}</div></div>
        <div class="big"><div class="k">acc</div><div class="v">${Math.round(acc * 100)}<span>%</span></div></div>
        <div class="big small"><div class="k">raw</div><div class="v">${Math.round(sum.rawWpm)}</div></div>
        <div class="big small"><div class="k">words</div><div class="v">${okWords.length}<span>/${this.done.length}</span></div></div>
        <div class="big small"><div class="k">time</div><div class="v">${fmt(dur)}</div></div>
        <div class="big small"><div class="k" title="correct / incorrect / extra / missed">characters</div><div class="v">${c.ok}<span>/${c.bad}/${c.extra}/${c.missed}</span></div></div>
      </div>
      <div class="again"><a class="startbar" href="${typingPath(this.o)}" data-key="Enter">press <kbd>enter</kbd> to go again</a><a href="./" data-nav="menu" class="home-link"><kbd>esc</kbd> home</a></div>
      ${slow.length ? `<h2>Slowest type-ins</h2><table class="t"><tr><th>Type-in</th><th>Country</th><th class="r">Time</th><th class="r">Per letter</th></tr>${slow.map((x) => { const w = this.pool.find((p) => p.t === x.t); return `<tr><td><code>${esc(x.t)}</code></td><td>${esc(w ? w.ids.map((i) => S.C[i].name).join(' + ') : '')}</td><td class="r num">${(x.ms / 1000).toFixed(2)}s</td><td class="r num">${Math.round(x.per)} ms</td></tr>`; }).join('')}</table>` : ''}
      ${this.done.some((d) => !d[2]) ? `<h2>Mistyped</h2><p class="missed">${[...new Set(this.done.filter((d) => !d[2]).map((d) => d[0]))].map(esc).join(' · ')}</p>` : ''}`;
  }
}
