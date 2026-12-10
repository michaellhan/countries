// Daily challenge: the same 20 countries for everyone on a UTC day, picked by a PRNG seeded with the
// date. Shared by the page and the Worker (which checks a submitted run used today's set).
export const DAILY_N = 20;
export const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
function seed(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return (h ^= h >>> 16) >>> 0; };
}
// Indexes into the 196-country roster, in play order.
export function dailySet(day, total = 196, n = DAILY_N) {
  const next = seed('countries-daily:' + day);
  let a = next();
  const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const idx = Array.from({ length: total }, (_, i) => i);
  for (let i = 0; i < n; i++) { const j = i + Math.floor(rnd() * (total - i)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  return idx.slice(0, n);
}
