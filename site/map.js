// World map (Natural Earth 1:50m, public domain), drawn once as inline SVG. Countries are toggled by
// class only, so crediting an answer costs one classList change.
// Interaction: wheel / trackpad pinch zooms toward the cursor (smoothly), drag pans, touch pinch zooms,
// double-click zooms in (shift: out), corner buttons zoom and re-fit. Hovering a country that is already
// shown (found, missed, highlighted, heat-coloured) names it; unanswered countries stay anonymous.
const NS = 'http://www.w3.org/2000/svg';
const MAX_ZOOM = 40;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class WorldMap {
  constructor(container, map, countries) {
    this.map = map;
    this.countries = countries;
    this.ar = map.w / map.h;
    // Whole-world view: the edge falls at 168.5°W (Bering Strait) instead of the date line, so Fiji, Tonga,
    // Samoa and Tuvalu stay with the rest of Oceania. x is linear in longitude (Miller), period map.w.
    this.full = { cx: map.w / 2 + (11.5 / 360) * map.w, cy: map.h / 2, w: map.w };
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${map.w} ${map.h}`);
    svg.setAttribute('class', 'world');
    svg.setAttribute('aria-label', 'World map');
    // The world is drawn once in #wg; <use> copies left and right let views cross the date line (Oceania),
    // and are shown only when the view reaches past an edge.
    let html = `<rect class="ocean" x="-${map.w + 2000}" y="-2000" width="${3 * map.w + 4000}" height="${map.h + 4000}"/><g id="wg"><path class="other" d="${map.other}"/>`;
    // Small countries get dot markers drawn above the land. While the whole country is small on screen, one
    // dot marks all of it; once it spreads out, each island still too small to see gets its own dot.
    // Each dot sits on a larger transparent hit circle so tiny countries are easy to point at.
    const marks = [];
    const mark = (i, cx, cy, kind, w, h) => marks.push({ i, cx, cy, kind, w, h });
    countries.forEach((c, i) => {
      const m = map.countries[c.id];
      if (!m.dot && (m.a ?? 0) >= 20) return; // big enough to always see
      const isl = [];
      for (const sub of (m.d || '').split('M').filter(Boolean)) {
        const n = sub.match(/-?\d+(\.\d+)?/g)?.map(Number) || [];
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let k = 0; k + 1 < n.length; k += 2) { x0 = Math.min(x0, n[k]); x1 = Math.max(x1, n[k]); y0 = Math.min(y0, n[k + 1]); y1 = Math.max(y1, n[k + 1]); }
        if (x0 < Infinity) isl.push([x0, y0, x1, y1]);
      }
      // Merge islands that touch (within 1.5 map units) so a cluster gets one dot, not ten.
      for (let again = true; again;) {
        again = false;
        for (let p = 0; p < isl.length && !again; p++) for (let q = p + 1; q < isl.length; q++) {
          const A = isl[p], B = isl[q];
          if (A[0] - 1.5 <= B[2] && B[0] - 1.5 <= A[2] && A[1] - 1.5 <= B[3] && B[1] - 1.5 <= A[3]) {
            isl[p] = [Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[2], B[2]), Math.max(A[3], B[3])]; isl.splice(q, 1); again = true; break;
          }
        }
      }
      if (!isl.length) return mark(i, m.x, m.y, 'c', 0, 0);
      const X0 = Math.min(...isl.map((b) => b[0])), X1 = Math.max(...isl.map((b) => b[2]));
      const Y0 = Math.min(...isl.map((b) => b[1])), Y1 = Math.max(...isl.map((b) => b[3]));
      if (X1 - X0 < 60) mark(i, (X0 + X1) / 2, (Y0 + Y1) / 2, 'c', X1 - X0, Y1 - Y0);
      if (isl.length > 1 || X1 - X0 >= 60) for (const [x0, y0, x1, y1] of isl) mark(i, (x0 + x1) / 2, (y0 + y1) / 2, 'i', x1 - x0, y1 - y0);
    });
    // Smallest on top, so a microstate's dot is never hidden under a neighbour's.
    marks.sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h));
    const at = (d) => `data-i="${d.i}" data-k="${d.kind}" data-w="${d.w.toFixed(2)}" data-h="${d.h.toFixed(2)}" cx="${d.cx.toFixed(2)}" cy="${d.cy.toFixed(2)}" r="3"`;
    let top = marks.map((d) => `<circle class="ctry dot" data-base="ctry dot" ${at(d)}/>`).join('');
    top += marks.map((d) => `<circle class="hit" ${at(d)}/>`).join('');
    countries.forEach((c, i) => {
      const m = map.countries[c.id];
      if (m.d) html += `<path class="ctry" id="m-${c.id}" data-i="${i}" d="${m.d}"/>`;
    });
    html += top;
    html += `<circle class="pulse" r="10" cx="-99" cy="-99"/></g>`;
    svg.innerHTML = html;
    // Real clones (not <use>, whose shadow copies don't pick up the page's CSS); every state change below
    // goes to all three copies.
    const wg = svg.getElementById('wg');
    this.wraps = [-map.w, map.w].map((dx) => {
      const g = wg.cloneNode(true);
      g.removeAttribute('id');
      for (const e of g.querySelectorAll('[id]')) e.removeAttribute('id');
      g.setAttribute('transform', `translate(${dx} 0)`);
      g.setAttribute('display', 'none');
      svg.appendChild(g);
      return g;
    });

    const el = document.createElement('div');
    el.className = 'mapbox';
    const ic = (d) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
    el.innerHTML = `<div class="mapctl"><button type="button" tabindex="-1" data-z="in" aria-label="Zoom in" title="Zoom in">${ic('M8 3.5v9M3.5 8h9')}</button><button type="button" tabindex="-1" data-z="out" aria-label="Zoom out" title="Zoom out">${ic('M3.5 8h9')}</button><button type="button" tabindex="-1" data-z="fit" aria-label="Fit map" title="Fit">${ic('M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3')}</button></div><div class="maptip" hidden></div>`;
    el.prepend(svg);
    container.replaceChildren(el);
    this.el = el;
    this.svg = svg;
    this.tip = el.querySelector('.maptip');
    this.els = countries.map(() => []);
    for (const e of svg.querySelectorAll('.ctry')) this.els[+e.dataset.i].push(e);
    this.dots = [...svg.querySelectorAll('circle.dot, circle.hit')].map((e) => ({ e, hit: e.classList.contains('hit'), i: +e.dataset.i, k: e.dataset.k, w: +e.dataset.w, h: +e.dataset.h }));
    // Per country: does it have a whole-country ring (its size decides when island rings take over)?
    this.whole = new Map();
    for (const d of this.dots) if (d.k === 'c') this.whole.set(d.i, Math.max(d.w, d.h));
    // Largest single island per country: once that is clearly visible, the country needs no ring at all.
    this.big = new Map();
    for (const d of this.dots) if (d.k === 'i') this.big.set(d.i, Math.max(this.big.get(d.i) || 0, d.w, d.h));
    for (const [i, W] of this.whole) if (!this.big.has(i)) this.big.set(i, W);
    this.pulses = [...svg.querySelectorAll('.pulse')];
    this.cur = { ...this.full };
    this.goal = { ...this.full };
    this.home = { ...this.full };
    this.ptrs = new Map();
    this.bind();
    new ResizeObserver(() => { this.lastPpu = null; this.apply(); }).observe(svg);
    this.apply();
  }

  // ---- country state ----
  set(idx, cls, on = true) { for (const el of this.els[idx]) el.classList.toggle(cls, on); }
  clear() {
    for (const list of this.els) for (const el of list) { el.setAttribute('class', el.dataset.base || 'ctry'); el.removeAttribute('style'); }
    this.hotI = null;
    this.pulse(null);
  }
  heat(idx, color) { for (const el of this.els[idx]) el.style.fill = color; }
  dim(activeSet) { this.countries.forEach((c, i) => this.set(i, 'off', !activeSet.has(i))); }
  pulse(idx) {
    const m = idx == null ? { x: -99, y: -99 } : this.map.countries[this.countries[idx].id];
    for (const p of this.pulses) { p.setAttribute('cx', m.x); p.setAttribute('cy', m.y); }
  }

  // ---- view ----
  get zoomed() { return this.cur.w < this.full.w - 0.5; }
  clamp(v) {
    const w = Math.min(this.full.w, Math.max(this.full.w / MAX_ZOOM, v.w)), h = w / this.ar;
    // Horizontally the world repeats, so any centre works; keep it within one world-width of the original.
    let cx = v.cx;
    const W = this.map.w;
    if (w >= W - 0.5) cx = this.full.cx;
    const cy = Math.min(this.map.h - h / 2, Math.max(h / 2, v.cy));
    return { cx, cy, w };
  }
  apply() {
    const { cx, cy, w } = this.cur, h = w / this.ar;
    const W = this.map.w;
    const left = cx - w / 2 < -0.5, right = cx + w / 2 > W + 0.5;
    if (left !== this.wl) { this.wl = left; this.wraps[0].setAttribute('display', left ? 'inline' : 'none'); }
    if (right !== this.wr) { this.wr = right; this.wraps[1].setAttribute('display', right ? 'inline' : 'none'); }
    this.svg.setAttribute('viewBox', `${(cx - w / 2).toFixed(2)} ${(cy - h / 2).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}`);
    // Small-country dots: a fixed few pixels on screen (a little smaller on a narrow map), hidden once the
    // real shape is big enough to see.
    const px = this.svg.clientWidth || 1000, ppu = px / w;
    const key = ppu.toFixed(3) + '/' + px;
    if (key !== this.lastPpu) {
      this.lastPpu = key;
      const R = Math.min(3.2, Math.max(2.4, px / 380)), HIT = R + 6, WHOLE_MAX = 16, SEEN = 2 * R + 4; // screen pixels
      for (const d of this.dots) {
        const W = this.whole.get(d.i), size = Math.max(d.w, d.h) * ppu;
        const wholeOn = W != null && W * ppu <= WHOLE_MAX && (this.big.get(d.i) || 0) * ppu < SEEN;
        const show = d.k === 'c' ? wholeOn : !wholeOn && size < SEEN;
        d.e.setAttribute('display', show ? 'inline' : 'none');
        if (show) d.e.setAttribute('r', ((d.hit ? HIT : R) / ppu).toFixed(3));
      }
      const k = Math.pow(this.full.w / w, 0.7);
      for (const p of this.pulses) p.setAttribute('r', (10 / k).toFixed(3));
    }
    this.el.classList.toggle('zoomed', this.zoomed);
  }
  // Snap: set the view now. Otherwise ease toward it (wheel, buttons, double-click, drill fits).
  go(v, snap = false) {
    this.goal = this.clamp(v);
    // Past half a world either way: shift everything by one world-width (seamless thanks to the copies).
    const W = this.map.w, sh = this.goal.cx > 1.5 * W ? -W : this.goal.cx < -0.5 * W ? W : 0;
    if (sh) {
      this.goal.cx += sh; this.cur.cx += sh;
      if (this.g) { this.g.anchor[0] += sh; this.g.v.cx += sh; }
    }
    if (snap || reduced()) { cancelAnimationFrame(this.raf); this.raf = 0; this.cur = { ...this.goal }; this.apply(); return; }
    if (!this.raf) this.raf = requestAnimationFrame(() => this.step());
  }
  step() {
    this.raf = 0;
    const a = this.cur, b = this.goal, t = 0.22;
    const lw = Math.log(a.w) + (Math.log(b.w) - Math.log(a.w)) * t;
    this.cur = { cx: a.cx + (b.cx - a.cx) * t, cy: a.cy + (b.cy - a.cy) * t, w: Math.exp(lw) };
    const done = Math.abs(b.w - this.cur.w) < b.w * 0.002 && Math.abs(b.cx - this.cur.cx) < b.w * 0.001 && Math.abs(b.cy - this.cur.cy) < b.w * 0.001;
    if (done) this.cur = { ...b };
    this.apply();
    if (!done) this.raf = requestAnimationFrame(() => this.step());
  }
  // Zoom by factor f (<1 zooms in) keeping map point (px, py) under the same spot on screen.
  zoomAt(f, px, py, from = this.goal, snap = false) {
    const w = Math.min(this.full.w, Math.max(this.full.w / MAX_ZOOM, from.w * f)), s = w / from.w;
    this.go({ cx: px + (from.cx - px) * s, cy: py + (from.cy - py) * s, w }, snap);
  }
  toMap(clientX, clientY, v = this.cur) {
    const r = this.svg.getBoundingClientRect(), h = v.w / this.ar;
    return [v.cx - v.w / 2 + ((clientX - r.left) / r.width) * v.w, v.cy - h / 2 + ((clientY - r.top) / r.height) * h];
  }
  // Bring a country into view if it's off-screen, keeping the zoom.
  show(idx) {
    const m = this.map.countries[this.countries[idx].id], v = this.goal, h = v.w / this.ar;
    let x = m.x;
    const W = this.map.w;
    if (Math.abs(x + W - v.cx) < Math.abs(x - v.cx)) x += W; else if (Math.abs(x - W - v.cx) < Math.abs(x - v.cx)) x -= W;
    if (Math.abs(x - v.cx) > v.w * 0.42 || Math.abs(m.y - v.cy) > h * 0.42) this.go({ cx: x, cy: m.y, w: v.w });
  }
  view(box) { this.go({ cx: box[0] + box[2] / 2, cy: box[1] + box[3] / 2, w: box[2] }, true); }
  reset() { this.home = { ...this.full }; this.go(this.full, true); }
  // Fit a set of countries (by their anchor points) with padding, keeping the map's aspect ratio.
  fit(idxs, pad = 40, minW = 160, animate = false) {
    if (!idxs.length) return this.reset();
    let y0 = Infinity, y1 = -Infinity;
    const W = this.map.w, xs = [];
    for (const i of idxs) {
      const m = this.map.countries[this.countries[i].id];
      xs.push(m.x); y0 = Math.min(y0, m.y); y1 = Math.max(y1, m.y);
    }
    // Narrowest span on a world that wraps: start just after the widest gap between neighbours.
    xs.sort((a, b) => a - b);
    let gap = xs[0] + W - xs[xs.length - 1], at = 0;
    for (let k = 1; k < xs.length; k++) if (xs[k] - xs[k - 1] > gap) { gap = xs[k] - xs[k - 1]; at = k; }
    const x0 = xs[at], x1 = at ? xs[at - 1] + W : xs[xs.length - 1];
    let w = Math.max(x1 - x0 + 2 * pad, minW), h = Math.max(y1 - y0 + 2 * pad, minW * 0.5);
    if (w / h < this.ar) w = h * this.ar;
    this.home = this.clamp({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w });
    this.go(this.home, !animate);
  }

  // ---- input ----
  bind() {
    const svg = this.svg, el = this.el;
    // Keep focus in the answer box: clicking or dragging the map must not blur it.
    el.addEventListener('mousedown', (e) => e.preventDefault());
    el.querySelector('.mapctl').addEventListener('click', (e) => {
      const z = e.target.closest('button')?.dataset.z;
      if (!z) return;
      if (z === 'fit') {
        const atHome = Math.abs(this.goal.w - this.home.w) < 1 && Math.abs(this.goal.cx - this.home.cx) < 1 && Math.abs(this.goal.cy - this.home.cy) < 1;
        return this.go(atHome ? this.full : this.home);
      }
      this.zoomAt(z === 'in' ? 0.5 : 2, this.goal.cx, this.goal.cy);
    });
    svg.addEventListener('wheel', (e) => {
      const lines = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      const dy = e.deltaY * lines;
      // Fully zoomed out and still scrolling down: let the page scroll instead of trapping it.
      if (dy > 0 && this.goal.w >= this.full.w - 0.5 && !e.ctrlKey) return;
      e.preventDefault();
      const f = Math.exp(dy * (e.ctrlKey ? 0.012 : 0.0022));
      const [px, py] = this.toMap(e.clientX, e.clientY, this.goal);
      this.zoomAt(Math.min(2, Math.max(0.5, f)), px, py);
    }, { passive: false });
    svg.addEventListener('dblclick', (e) => {
      e.preventDefault();
      const [px, py] = this.toMap(e.clientX, e.clientY, this.goal);
      this.zoomAt(e.shiftKey ? 2 : 0.4, px, py);
    });
    svg.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      svg.setPointerCapture(e.pointerId);
      this.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      this.startGesture();
    });
    const end = (e) => {
      if (!this.ptrs.has(e.pointerId)) return;
      // A click (no drag, one finger) on a country: tell whoever is listening (the run uses it to reveal).
      if (e.type === 'pointerup' && this.ptrs.size === 1 && this.g && !this.g.moved && this.onPick) {
        const t = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-i]');
        if (t && this.svg.contains(t)) this.onPick(+t.dataset.i);
      }
      this.ptrs.delete(e.pointerId);
      if (this.ptrs.size) this.startGesture(); else { this.g = null; el.classList.remove('dragging'); }
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
    svg.addEventListener('pointermove', (e) => {
      if (!this.ptrs.has(e.pointerId)) return this.hover(e);
      this.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      this.moveGesture();
    });
    svg.addEventListener('pointerleave', () => { this.tip.hidden = true; this.hot(null); });
  }
  startGesture() {
    cancelAnimationFrame(this.raf); this.raf = 0;
    this.goal = { ...this.cur };
    const pts = [...this.ptrs.values()];
    const mid = pts.length > 1 ? [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2] : pts[0];
    const dist = pts.length > 1 ? Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) : 0;
    this.g = { v: { ...this.cur }, mid, dist, anchor: this.toMap(mid[0], mid[1]), moved: false };
    this.tip.hidden = true;
    this.hot(null);
  }
  moveGesture() {
    const g = this.g;
    if (!g) return;
    const pts = [...this.ptrs.values()];
    const mid = pts.length > 1 ? [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2] : pts[0];
    if (!g.moved && pts.length < 2 && Math.hypot(mid[0] - g.mid[0], mid[1] - g.mid[1]) < 3) return;
    g.moved = true;
    this.el.classList.add('dragging');
    let w = g.v.w;
    if (pts.length > 1 && g.dist > 0) w = g.v.w * (g.dist / Math.max(1, Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1])));
    w = Math.min(this.full.w, Math.max(this.full.w / MAX_ZOOM, w));
    // Put the map point that was under the gesture's start midpoint under the current midpoint.
    const r = this.svg.getBoundingClientRect(), h = w / this.ar;
    const cx = g.anchor[0] - ((mid[0] - r.left) / r.width) * w + w / 2;
    const cy = g.anchor[1] - ((mid[1] - r.top) / r.height) * h + h / 2;
    this.go({ cx, cy, w }, true);
  }
  // Highlight every piece of the country under the pointer (its shape, and its dots or islands).
  hot(i) {
    if (i === this.hotI) return;
    if (this.hotI != null) this.set(this.hotI, 'hov', false);
    this.hotI = i;
    if (i != null) this.set(i, 'hov', true);
  }
  hover(e) {
    if (e.pointerType !== 'mouse') return;
    const t = e.target.closest?.('[data-i]');
    const i = t ? +t.dataset.i : null;
    this.hot(i);
    const s = i != null && this.els[i][0];
    const shown = s && (s.style.fill || /\b(found|missed|target|flash|peek)\b/.test(s.getAttribute('class')));
    if (!shown) { this.tip.hidden = true; return; }
    const r = this.el.getBoundingClientRect();
    this.tip.textContent = this.countries[i].name;
    this.tip.hidden = false;
    const x = e.clientX - r.left, y = e.clientY - r.top;
    this.tip.style.transform = `translate(${Math.min(x + 12, r.width - this.tip.offsetWidth - 6)}px, ${Math.max(6, y - 32)}px)`;
  }
}
