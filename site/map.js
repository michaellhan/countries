// World map (Natural Earth 1:50m, public domain), drawn once as inline SVG. Countries are toggled by
// class only, so crediting an answer costs one classList change.
const NS = 'http://www.w3.org/2000/svg';

export class WorldMap {
  constructor(container, map, countries) {
    this.map = map;
    this.countries = countries;
    this.full = [0, 0, map.w, map.h];
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', this.full.join(' '));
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
    container.replaceChildren(svg);
    this.svg = svg;
    this.els = countries.map((c) => [svg.getElementById('m-' + c.id), svg.getElementById('d-' + c.id)].filter(Boolean));
    this.pulseEl = svg.querySelector('.pulse');
    this.zoomed = false;
    svg.addEventListener('click', (e) => this.clickZoom(e));
  }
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
  view(box) { this.svg.setAttribute('viewBox', box.map((v) => v.toFixed(1)).join(' ')); }
  reset() { this.zoomed = false; this.view(this.full); }
  // Fit a set of countries (by their anchor points) with padding, keeping the map's aspect ratio.
  fit(idxs, pad = 40, minW = 160) {
    if (!idxs.length) return this.reset();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of idxs) {
      const m = this.map.countries[this.countries[i].id];
      x0 = Math.min(x0, m.x); y0 = Math.min(y0, m.y); x1 = Math.max(x1, m.x); y1 = Math.max(y1, m.y);
    }
    let w = Math.max(x1 - x0 + 2 * pad, minW), h = Math.max(y1 - y0 + 2 * pad, minW * 0.5);
    const ar = this.map.w / this.map.h;
    if (w / h > ar) h = w / ar; else w = h * ar;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    this.zoomed = true;
    this.view([cx - w / 2, cy - h / 2, w, h]);
  }
  clickZoom(e) {
    if (this.zoomed) return this.reset();
    const r = this.svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * this.map.w, y = ((e.clientY - r.top) / r.height) * this.map.h;
    const w = this.map.w / 3, h = this.map.h / 3;
    this.zoomed = true;
    this.view([x - w / 2, y - h / 2, w, h]);
  }
}
