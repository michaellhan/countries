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
    this.full = { cx: map.w / 2, cy: map.h / 2, w: map.w };
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${map.w} ${map.h}`);
    svg.setAttribute('class', 'world');
    svg.setAttribute('aria-label', 'World map');
    let html = `<rect class="ocean" x="-2000" y="-2000" width="${map.w + 4000}" height="${map.h + 4000}"/><path class="other" d="${map.other}"/>`;
    for (const c of countries) {
      const m = map.countries[c.id];
      if (m.d) html += `<path class="ctry" id="m-${c.id}" d="${m.d}"/>`;
    }
    for (const c of countries) {
      const m = map.countries[c.id];
      if (m.dot) html += `<circle class="ctry dot" id="d-${c.id}" cx="${m.x}" cy="${m.y}" r="3.2"/>`;
    }
    html += '<circle class="pulse" r="10" cx="-99" cy="-99"/>';
    svg.innerHTML = html;

    const el = document.createElement('div');
    el.className = 'mapbox';
    el.innerHTML = `<div class="mapctl"><button type="button" tabindex="-1" data-z="in" aria-label="Zoom in" title="Zoom in">+</button><button type="button" tabindex="-1" data-z="out" aria-label="Zoom out" title="Zoom out">−</button><button type="button" tabindex="-1" data-z="fit" aria-label="Fit map" title="Fit">⤢</button></div><div class="maptip" hidden></div>`;
    el.prepend(svg);
    container.replaceChildren(el);
    this.el = el;
    this.svg = svg;
    this.tip = el.querySelector('.maptip');
    this.els = countries.map((c) => [svg.getElementById('m-' + c.id), svg.getElementById('d-' + c.id)].filter(Boolean));
    this.byId = new Map(countries.map((c, i) => [c.id, i]));
    this.dots = [...svg.querySelectorAll('circle.dot')];
    this.pulseEl = svg.querySelector('.pulse');
    this.cur = { ...this.full };
    this.goal = { ...this.full };
    this.home = { ...this.full };
    this.ptrs = new Map();
    this.bind();
    this.apply();
  }

  // ---- country state ----
  set(idx, cls, on = true) { for (const el of this.els[idx]) el.classList.toggle(cls, on); }
  clear() {
    for (const list of this.els) for (const el of list) { el.setAttribute('class', el.tagName === 'circle' ? 'ctry dot' : 'ctry'); el.removeAttribute('style'); }
    this.pulse(null);
  }
  heat(idx, color) { for (const el of this.els[idx]) el.style.fill = color; }
  dim(activeSet) { this.countries.forEach((c, i) => this.set(i, 'off', !activeSet.has(i))); }
  pulse(idx) {
    if (idx == null) { this.pulseEl.setAttribute('cx', -99); this.pulseEl.setAttribute('cy', -99); return; }
    const m = this.map.countries[this.countries[idx].id];
    this.pulseEl.setAttribute('cx', m.x);
    this.pulseEl.setAttribute('cy', m.y);
  }

  // ---- view ----
  get zoomed() { return this.cur.w < this.full.w - 0.5; }
  clamp(v) {
    const w = Math.min(this.full.w, Math.max(this.full.w / MAX_ZOOM, v.w)), h = w / this.ar;
    const cx = Math.min(this.map.w - w / 2, Math.max(w / 2, v.cx));
    const cy = Math.min(this.map.h - h / 2, Math.max(h / 2, v.cy));
    return { cx, cy, w };
  }
  apply() {
    const { cx, cy, w } = this.cur, h = w / this.ar;
    this.svg.setAttribute('viewBox', `${(cx - w / 2).toFixed(2)} ${(cy - h / 2).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}`);
    // Dots and the pulse ring shrink in map units as you zoom, so they grow gently on screen instead of 40x.
    const k = Math.pow(this.full.w / w, 0.7);
    const r = (3.2 / k).toFixed(3);
    if (r !== this.lastR) { this.lastR = r; for (const d of this.dots) d.setAttribute('r', r); this.pulseEl.setAttribute('r', (10 / k).toFixed(3)); }
    this.el.classList.toggle('zoomed', this.zoomed);
  }
  // Snap: set the view now. Otherwise ease toward it (wheel, buttons, double-click, drill fits).
  go(v, snap = false) {
    this.goal = this.clamp(v);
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
  view(box) { this.go({ cx: box[0] + box[2] / 2, cy: box[1] + box[3] / 2, w: box[2] }, true); }
  reset() { this.home = { ...this.full }; this.go(this.full, true); }
  // Fit a set of countries (by their anchor points) with padding, keeping the map's aspect ratio.
  fit(idxs, pad = 40, minW = 160, animate = false) {
    if (!idxs.length) return this.reset();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of idxs) {
      const m = this.map.countries[this.countries[i].id];
      x0 = Math.min(x0, m.x); y0 = Math.min(y0, m.y); x1 = Math.max(x1, m.x); y1 = Math.max(y1, m.y);
    }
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
      if (!this.ptrs.delete(e.pointerId)) return;
      if (this.ptrs.size) this.startGesture(); else { this.g = null; el.classList.remove('dragging'); }
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
    svg.addEventListener('pointermove', (e) => {
      if (!this.ptrs.has(e.pointerId)) return this.hover(e);
      this.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      this.moveGesture();
    });
    svg.addEventListener('pointerleave', () => { this.tip.hidden = true; });
  }
  startGesture() {
    cancelAnimationFrame(this.raf); this.raf = 0;
    this.goal = { ...this.cur };
    const pts = [...this.ptrs.values()];
    const mid = pts.length > 1 ? [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2] : pts[0];
    const dist = pts.length > 1 ? Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) : 0;
    this.g = { v: { ...this.cur }, mid, dist, anchor: this.toMap(mid[0], mid[1]), moved: false };
    this.tip.hidden = true;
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
  hover(e) {
    const t = e.target.closest?.('.ctry');
    const i = t ? this.byId.get(t.id.slice(2)) : undefined;
    const shown = t && (t.style.fill || /\b(found|missed|target|flash)\b/.test(t.getAttribute('class')));
    if (i == null || !shown) { this.tip.hidden = true; return; }
    const r = this.el.getBoundingClientRect();
    this.tip.textContent = this.countries[i].name;
    this.tip.hidden = false;
    const x = e.clientX - r.left, y = e.clientY - r.top;
    this.tip.style.transform = `translate(${Math.min(x + 12, r.width - this.tip.offsetWidth - 6)}px, ${Math.max(6, y - 30)}px)`;
  }
}
