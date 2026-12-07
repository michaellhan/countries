// A tiny regex -> NFA compiler for the subset JetPunk typeins use (^, literals, [classes], (groups|alts),
// ?, +, *), used only to ENUMERATE candidate strings. Every candidate is then verified with the real
// JavaScript RegExp, so a bug here can only lose candidates, never invent a wrong one; the tests
// cross-check minimum lengths by brute force.
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function parse(src) {
  let i = 0;
  const peek = () => src[i];
  function alt() {
    const branches = [seq()];
    while (peek() === '|') { i++; branches.push(seq()); }
    return branches.length === 1 ? branches[0] : { t: 'alt', branches };
  }
  function seq() {
    const items = [];
    while (i < src.length && peek() !== '|' && peek() !== ')') {
      let a = atom();
      while ('?+*'.includes(peek() ?? '#') && i < src.length) a = { t: src[i++], a };
      if (a) items.push(a);
    }
    return { t: 'seq', items };
  }
  function atom() {
    const c = src[i++];
    if (c === '^') return null; // anchors at the start of alternatives: enumeration is anchored anyway
    if (c === '(') { const a = alt(); if (src[i++] !== ')') throw new Error('unclosed ( in ' + src); return a; }
    if (c === '[') {
      const set = new Set();
      while (src[i] !== ']') {
        const a = src[i++];
        if (src[i] === '-' && src[i + 1] !== ']') { const b = src[i + 1]; i += 2; for (let k = a.charCodeAt(0); k <= b.charCodeAt(0); k++) set.add(String.fromCharCode(k)); }
        else set.add(a);
      }
      i++;
      return { t: 'set', chars: [...set].filter((ch) => ALPHA.includes(ch)) };
    }
    if (c === '.') return { t: 'set', chars: [...ALPHA] };
    if (c === '\\') throw new Error('escapes unsupported: ' + src);
    return { t: 'set', chars: [c] };
  }
  const tree = alt();
  if (i !== src.length) throw new Error('trailing input in ' + src);
  return tree;
}

// Thompson construction. States: { eps: [ids], edges: [[chars, to]] }.
function build(tree) {
  const S = [];
  const ns = () => (S.push({ eps: [], edges: [] }), S.length - 1);
  function frag(n) {
    if (n === null) { const s = ns(); return [s, s]; }
    switch (n.t) {
      case 'set': { const a = ns(), b = ns(); S[a].edges.push([n.chars, b]); return [a, b]; }
      case 'seq': {
        if (!n.items.length) { const s = ns(); return [s, s]; }
        const fs = n.items.map(frag);
        for (let k = 0; k < fs.length - 1; k++) S[fs[k][1]].eps.push(fs[k + 1][0]);
        return [fs[0][0], fs[fs.length - 1][1]];
      }
      case 'alt': {
        const a = ns(), b = ns();
        for (const br of n.branches) { const [x, y] = frag(br); S[a].eps.push(x); S[y].eps.push(b); }
        return [a, b];
      }
      case '?': { const [x, y] = frag(n.a); const a = ns(), b = ns(); S[a].eps.push(x, b); S[y].eps.push(b); return [a, b]; }
      case '*': { const [x, y] = frag(n.a); const a = ns(), b = ns(); S[a].eps.push(x, b); S[y].eps.push(x, b); return [a, b]; }
      case '+': { const [x, y] = frag(n.a); const a = ns(), b = ns(); S[a].eps.push(x); S[y].eps.push(x, b); return [a, b]; }
    }
    throw new Error('bad node ' + n.t);
  }
  const [start, accept] = frag(tree);
  return { S, start, accept };
}

function closure(S, set) {
  const st = [...set], seen = new Set(set);
  while (st.length) { const s = st.pop(); for (const e of S[s].eps) if (!seen.has(e)) { seen.add(e); st.push(e); } }
  return seen;
}

// Enumerate strings in the anchored language of `src`, shortest first, stopping each branch at its
// first accepting prefix (the quiz clears the box there). Returns up to `max` strings with length
// <= (shortest + slack).
// Strings that reach the same NFA state set are interchangeable from then on, so each state set keeps
// only its `beam` cheapest prefixes (by `cost`, e.g. predicted typing time); wildcards like [A-Z]+
// stay tractable and the letters kept are the fastest to type.
export function enumerate(src, { slack = 2, max = 4000, beam = 24, cost = (s) => 0 } = {}) {
  const { S, start, accept } = build(parse(src));
  let frontier = [['', closure(S, [start])]];
  const out = [];
  let minLen = Infinity;
  for (let len = 0; frontier.length && len <= minLen + slack && len < 40; len++) {
    const next = [];
    for (const [str, set] of frontier) {
      if (set.has(accept)) { out.push(str); minLen = Math.min(minLen, str.length); continue; }
      const moves = new Map();
      for (const s of set) for (const [chars, to] of S[s].edges) for (const ch of chars) {
        if (!moves.has(ch)) moves.set(ch, []);
        moves.get(ch).push(to);
      }
      for (const [ch, tos] of moves) next.push([str + ch, closure(S, tos)]);
    }
    if (out.length >= max) break;
    const groups = new Map();
    for (const item of next) {
      const key = [...item[1]].sort((a, b) => a - b).join(',');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    frontier = [];
    for (const g of groups.values()) {
      if (g.length > beam) { g.forEach((it) => (it.c = cost(it[0]))); g.sort((a, b) => a.c - b.c); g.length = beam; }
      frontier.push(...g);
    }
  }
  return out.filter((s) => s.length <= minLen + slack).slice(0, max);
}
