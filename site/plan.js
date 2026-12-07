// Picks type-ins and plans a full run. Each country's precomputed options carry:
//   t: the string, k: keystrokes, b: blockers (answers that would fire on a proper prefix, so they must
//   already be guessed), c: co-credits (answers credited by the same string, e.g. CONGO -> both Congos).

//   n: natural (letters in order from the real name or an accepted alternate; misspellings get a
//   memorability penalty, model.unnaturalMs, so they win only when clearly faster).
// pins: optional { countryIdx: 'TYPEIN' } the player fixed by hand.
export function chooseOption(country, credited, model, prev = '', countries = null, pins = null) {
  let best = null, bestScore = Infinity, bestMs = 0;
  const pin = pins && pins[country.idx];
  for (const o of country.options) {
    if (o.b.some((i) => !credited[i])) continue;
    const ms = model.stringMs(o.t, prev);
    let score = ms + (o.n ? 0 : model.unnaturalMs ?? 400);
    if (pin && o.t === pin) score = -1e9;
    // A string that also credits other unguessed answers saves typing theirs (CONGO = both Congos).
    if (countries) for (const j of o.c) if (!credited[j]) score -= Math.min(...countries[j].options.filter((p) => p.b.every((x) => credited[x])).map((p) => model.stringMs(p.t)), 3000);
    if (score < bestScore) { bestScore = score; best = o; bestMs = ms; }
  }
  return best ? { opt: best, ms: bestMs } : null;
}

// order: country indexes in the intended recall order. Returns steps [{i, t, k, ms, ids}] where ids are
// all countries the step credits. A country whose every option is blocked has its blockers moved
// directly in front of it (e.g. Niger before Nigeria, Guinea before Guinea-Bissau).
export function planSequence(order, countries, model, pins = null) {
  const credited = new Uint8Array(countries.length);
  const steps = [];
  let prev = '';
  const visit = (i, depth = 0) => {
    if (credited[i]) return;
    let ch = chooseOption(countries[i], credited, model, prev, countries, pins);
    if (!ch) {
      if (depth > 5) throw new Error('blocker cycle at ' + countries[i].id);
      const o = countries[i].options.reduce((a, b) => (b.k < a.k ? b : a));
      for (const j of o.b) visit(j, depth + 1);
      ch = chooseOption(countries[i], credited, model, prev, countries, pins);
    }
    const ids = [i, ...ch.opt.c.filter((j) => !credited[j])];
    for (const j of ids) credited[j] = 1;
    steps.push({ i, t: ch.opt.t, k: ch.opt.k, ms: ch.ms, ids });
    prev = ch.opt.t[ch.opt.t.length - 1];
  };
  for (const i of order) visit(i);
  for (let i = 0; i < countries.length; i++) if (!credited[i]) visit(i);
  return {
    steps,
    keys: steps.reduce((s, x) => s + x.k, 0),
    ms: steps.reduce((s, x) => s + x.ms, 0),
  };
}

// Best type-in for a country in isolation, given which answers are already guessed.
export function bestTypein(country, credited, model, countries = null, pins = null) {
  return chooseOption(country, credited, model, '', countries, pins) ?? { opt: country.options.reduce((a, b) => (b.k < a.k ? b : a)), ms: NaN };
}
