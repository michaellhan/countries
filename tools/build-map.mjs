// Builds site/data/map.json (projected SVG paths) and data/geo.json (centroids) from Natural Earth 1:50m
// (public domain, via the world-atlas package). Run: node tools/build-map.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { feature, merge } from 'topojson-client';
import { presimplify, simplify } from 'topojson-simplify';
import { geoPath, geoCentroid, geoArea, geoDistance } from 'd3-geo';
import { geoMiller } from 'd3-geo-projection';

const require = createRequire(import.meta.url);
// Simplify (Visvalingam, planar area in square degrees) to keep the page light; tiny islands survive.
const world = simplify(presimplify(require('world-atlas/countries-50m.json')), 0.01);
const src = JSON.parse(readFileSync(new URL('../data/jetpunk-source.json', import.meta.url)));

// JetPunk path code -> Natural Earth names (when the display name differs, or extra pieces merge in).
const NE = {
  ag: ['Antigua and Barb.'], ba: ['Bosnia and Herz.'], cv: ['Cabo Verde'], cf: ['Central African Rep.'],
  cg: ['Congo'], cd: ['Dem. Rep. Congo'], ci: ["Côte d'Ivoire"], cz: ['Czechia'], do: ['Dominican Rep.'],
  gq: ['Eq. Guinea'], fm: ['Micronesia'], mk: ['Macedonia'], mh: ['Marshall Is.'], sb: ['Solomon Is.'],
  ss: ['S. Sudan'], kn: ['St. Kitts and Nevis'], vc: ['St. Vin. and Gren.'], st: ['São Tomé and Principe'],
  sz: ['eSwatini'], tl: ['Timor-Leste'], us: ['United States of America'], va: ['Vatican'],
  cy: ['Cyprus', 'N. Cyprus'], so: ['Somalia', 'Somaliland'], fi: ['Finland', 'Åland'], tv: [],
};
// Not in Natural Earth 1:50m: drawn as a dot only. [lon, lat] of Funafuti.
const DOT_ONLY = { tv: [179.19, -8.52] };
// Kiribati's largest atoll (Kiritimati) is 3,300 km east of its capital; mark it at Tarawa instead.
const ANCHOR = { ki: [173.0, 1.45], ru: [37.62, 55.75] }; // Russia: Moscow, so Europe's route and zoom stay in Europe

// JetPunk's France and Netherlands are the European parts: overseas pieces (French Guiana, Réunion,
// Caribbean islands…) more than ~2,500 km from the mainland are drawn as unnameable land instead.
const MAINLAND_ONLY = new Set(['fr', 'nl']);
const overseas = [];
const W = 1000;
const geoms = world.objects.countries.geometries;
const byName = new Map(geoms.map((g) => [g.properties.name, g]));
const used = new Set();
const cleanName = (s) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

// Project everything north of -57 degrees (drop Antarctica and the far south).
const land = feature(world, world.objects.countries);
land.features = land.features.filter((f) => f.properties.name !== 'Antarctica' && f.properties.name !== 'Fr. S. Antarctic Lands' && f.properties.name !== 'Heard I. and McDonald Is.' && f.properties.name !== 'S. Geo. and the Is.');
const proj = geoMiller().fitExtent([[0, 0], [W, 2000]], { type: "Sphere" }); // x spans exactly 0..W, so copies W apart tile seamlessly
// Crop: latitude 84N .. 57S.
const yTop = proj([0, 84])[1], yBot = proj([0, -57])[1];
proj.translate([proj.translate()[0], proj.translate()[1] - yTop + 4]);
const H = Math.round(yBot - yTop + 8);
const path = geoPath(proj).digits(1);

const out = { w: W, h: H, countries: {}, other: '' };
const geo = {};
for (const [name, code] of src.answers) {
  const names = NE[code] ?? [cleanName(name)];
  const parts = names.map((n) => {
    const g = byName.get(n);
    if (!g) throw new Error(`No Natural Earth feature for ${code} (${n})`);
    used.add(n);
    return g;
  });
  let d = '', cx, cy, lon, lat, area = 0;
  if (parts.length) {
    const merged = parts.length > 1 ? merge(world, parts) : feature(world, parts[0]).geometry;
    if (MAINLAND_ONLY.has(code) && merged.type === 'MultiPolygon') {
      const polys = merged.coordinates.map((c) => ({ type: 'Polygon', coordinates: c }));
      const main = polys.reduce((b, p) => (geoArea(p) > geoArea(b) ? p : b));
      const c0 = geoCentroid(main);
      const near = (p) => geoDistance(geoCentroid(p), c0) < 0.4; // radians, ~2,500 km
      overseas.push(...polys.filter((p) => !near(p)).map((g) => ({ type: 'Feature', properties: {}, geometry: g })));
      merged.coordinates = polys.filter(near).map((p) => p.coordinates);
    }
    d = path(merged);
    // Centroid of the largest polygon (so France isn't pulled toward French Guiana, US toward Alaska).
    const polys = merged.type === 'MultiPolygon' ? merged.coordinates.map((c) => ({ type: 'Polygon', coordinates: c })) : [merged];
    let best = polys[0], bestA = -1;
    for (const p of polys) { const a = geoArea(p); if (a > bestA) { bestA = a; best = p; } }
    [lon, lat] = ANCHOR[code] ?? geoCentroid(best);
    area = path.area(merged);
  } else {
    [lon, lat] = DOT_ONLY[code];
  }
  [cx, cy] = proj([lon, lat]);
  out.countries[code] = { d, x: +cx.toFixed(1), y: +cy.toFixed(1), dot: area < 12 ? 1 : 0, a: +area.toFixed(1) };
  geo[code] = { lat: +lat.toFixed(3), lon: +lon.toFixed(3) };
}
const others = land.features.filter((f) => !used.has(f.properties.name));
out.other = path({ type: 'FeatureCollection', features: [...others, ...overseas] });
writeFileSync(new URL('../site/data/map.json', import.meta.url), JSON.stringify(out));
writeFileSync(new URL('../data/geo.json', import.meta.url), JSON.stringify(geo, null, 0));
const size = JSON.stringify(out).length;
console.log(`map.json ${(size / 1024).toFixed(0)} KB, ${W}x${H}, dots: ${Object.entries(out.countries).filter(([, c]) => c.dot).map(([k]) => k).join(' ')}`);
