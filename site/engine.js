// Answer matching, replicating JetPunk's text-game engine:
//  - input is normalized (uppercase, accents folded, punctuation and whitespace removed);
//  - each answer's typeins are joined into ONE RegExp: s -> ^VAL (prefix), c -> VAL (contains),
//    e -> VAL$ (suffix), r -> the regex as written;
//  - on every input event, every UNGUESSED answer whose RegExp tests true is credited at once
//    and the box is cleared. So "NIGER" is credited the moment those five letters are typed,
//    "CONGO" credits both Congos, and "DR" is the Dominican Republic.

// Foreign letters JetPunk folds (replaceForeign); combining accents are stripped by NFD below.
const FOREIGN = { 'ß': 'SS', 'Æ': 'AE', 'Œ': 'OE', 'Ø': 'O', 'Ł': 'L', 'Đ': 'D', 'Ð': 'D', 'Þ': 'TH', 'ı': 'I', 'ẞ': 'SS' };
const FOREIGN_RE = /[ßÆŒØŁĐÐÞıẞ]/g;

export function normalize(raw) {
  if (!raw) return '';
  let s = raw.toUpperCase();
  if (/[^\x00-\x7f]/.test(s)) s = s.replace(FOREIGN_RE, (c) => FOREIGN[c] || c).normalize('NFD').replace(/[̀-ͯ]/g, '');
  // JetPunk strips punctuation and whitespace; letters and digits survive.
  return s.replace(/[^A-Z0-9]/g, '');
}

export function typeinSource(t) {
  switch (t.mode) {
    case 's': return '^' + t.val;
    case 'e': return t.val + '$';
    case 'c': return t.val;
    case 'r': return t.val;
    default: return null;
  }
}

export function compile(typeins) {
  return new RegExp(typeins.map(typeinSource).filter(Boolean).join('|'));
}

// Matcher over a set of answers. `active` limits which answers can be credited (drills); answers
// outside it still "fire" (as JetPunk would) and are reported as collisions so practice stays honest.
export class Matcher {
  constructor(countries) {
    this.countries = countries;
    this.re = countries.map((c) => compile(c.typeins));
    this.guessed = new Uint8Array(countries.length);
  }
  reset(preGuessed) {
    this.guessed.fill(0);
    if (preGuessed) for (const i of preGuessed) this.guessed[i] = 1;
  }
  // Returns indexes of unguessed answers the normalized input matches (does not mark them).
  test(norm) {
    const out = [];
    if (!norm) return out;
    for (let i = 0; i < this.re.length; i++) if (!this.guessed[i] && this.re[i].test(norm)) out.push(i);
    return out;
  }
  // Like JetPunk's Enter key: which already-guessed answers does this input match?
  testGuessed(norm) {
    const out = [];
    if (!norm) return out;
    for (let i = 0; i < this.re.length; i++) if (this.guessed[i] && this.re[i].test(norm)) out.push(i);
    return out;
  }
  mark(list) { for (const i of list) this.guessed[i] = 1; }
}
