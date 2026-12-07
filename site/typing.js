// Typing-time model. Predicts milliseconds for a key-to-key transition from (1) a QWERTY finger
// heuristic, scaled to the player's overall speed, blended with (2) the player's own measured
// latency for that exact bigram once there are samples. Used to pick the fastest type-in among
// equally short (or slightly longer) valid ones, and to estimate theoretical run times.

const FINGER = {};
const ROW = {};
[['QWERTYUIOP', 0], ['ASDFGHJKL', 1], ['ZXCVBNM', 2]].forEach(([keys, r]) => { for (const k of keys) ROW[k] = r; });
for (const [keys, f] of [['QAZ', 0], ['WSX', 1], ['EDC', 2], ['RFVTGB', 3], ['YHNUJM', 6], ['IK', 7], ['OL', 8], ['P', 9]]) for (const k of keys) FINGER[k] = f;
for (let d = 0; d <= 9; d++) { FINGER[String(d)] = d < 5 ? Math.min(d, 3) : Math.max(d + 1, 6) % 10; ROW[String(d)] = -1; }

export function heuristicMs(a, b) {
  if (!a) return 150;
  const fa = FINGER[a], fb = FINGER[b];
  if (fa === undefined || fb === undefined) return 160;
  if (a === b) return 165;
  const rd = Math.abs(ROW[a] - ROW[b]);
  if (fa === fb) return 205 + 25 * rd;
  if ((fa < 5) === (fb < 5)) return 140 + 15 * rd + (Math.abs(fa - fb) === 1 ? 10 : 0);
  return 112;
}

const K = 4; // prior weight (samples) of the heuristic when blending with measurements

export class TypingModel {
  // bigrams: { 'AB': [n, meanMs] }
  constructor(bigrams = {}) {
    this.bigrams = bigrams;
    this.scale = 1;
    this.recomputeScale();
  }
  recomputeScale() {
    const ratios = [];
    for (const [bg, [n, m]] of Object.entries(this.bigrams)) {
      if (n >= 2 && bg.length === 2) ratios.push([m / heuristicMs(bg[0], bg[1]), n]);
    }
    if (ratios.length < 8) { this.scale = 1; return; }
    ratios.sort((x, y) => x[0] - y[0]);
    const total = ratios.reduce((s, r) => s + r[1], 0);
    let acc = 0;
    for (const [r, n] of ratios) { acc += n; if (acc >= total / 2) { this.scale = Math.max(0.3, Math.min(3, r)); break; } }
  }
  ms(a, b) {
    const h = heuristicMs(a, b) * this.scale;
    const m = a && this.bigrams[a + b];
    if (!m) return h;
    return (m[0] * m[1] + K * h) / (m[0] + K);
  }
  // Time to type `s` right after the previous answer ended in `prev` (cross-answer bigram counts too:
  // the box clears itself, so the next key follows immediately).
  stringMs(s, prev = '') {
    let t = 0, p = prev;
    for (const ch of s) { t += this.ms(p, ch); p = ch; }
    return t + s.length * 6; // small per-key error-risk premium: fewer keys wins near-ties
  }
  // Fold one observed transition into the model (EWMA so the model tracks improvement).
  observe(a, b, dt) {
    if (!a || dt < 15 || dt > 1500) return; // <15ms is key rollover or synthetic input
    const k = a + b, cur = this.bigrams[k];
    if (!cur) this.bigrams[k] = [1, dt];
    else { const n = Math.min(cur[0] + 1, 50); cur[1] += (dt - cur[1]) / n; cur[0] = cur[0] + 1; }
  }
}
