// Filtern und Rechnen für "Blueprints". Ohne DOM, in Node testbar (test/blueprints.test.mjs).

export const CATEGORIES = {
  armor: 'Rüstung',
  fps: 'Handwaffen',
  attachment: 'Waffenzubehör',
  component: 'Schiffskomponenten',
  gun: 'Schiffswaffen',
  industrial: 'Bergbau & Bergung',
  other: 'Sonstiges',
};
/** Filter, die je nach Kategorie erscheinen (nur mit mindestens zwei Werten). */
export const FACETS = { type: 'Art', weight: 'Gewicht', size: 'Größe', grade: 'Güte', class: 'Klasse', maker: 'Hersteller' };
export const MAX_QUALITY = 1000;

const norm = (s) => String(s ?? '').toLowerCase();
const byText = (a, b) => String(a).localeCompare(String(b), 'de', { numeric: true });
const uniq = (list) => [...new Set(list)].sort(byText);

export const materialsOf = (blueprints) => uniq(blueprints.flatMap((b) => b.costs.map(([m]) => m)));

/** Werte je Filter in einer Kategorie: { type: ['Arme', ...], ... }. Ohne Kategorie leer. */
export function facetsOf(blueprints, cat) {
  const out = {};
  if (!cat) return out;
  const here = blueprints.filter((b) => b.cat === cat);
  for (const key of Object.keys(FACETS)) {
    const values = uniq(here.map((b) => b[key]).filter((v) => v !== undefined));
    if (values.length > 1) out[key] = values;
  }
  return out;
}

const SORTS = {
  name: () => 0,
  materials: (a, b) => a.costs.length - b.costs.length,
  contracts: (a, b) => b.contracts - a.contracts,
  time: (a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || 0, // unbekannte Bauzeit ans Ende
};

/** Jedes Wort der Suche muss in Name, Art, Hersteller, Klasse oder Material vorkommen. */
export function filterBlueprints(blueprints, { cat = '', facets = {}, material = '', search = '', rewardOnly = false, sort = 'name' } = {}) {
  const words = norm(search).split(/\s+/).filter(Boolean);
  return blueprints
    .filter((b) => {
      if (cat && b.cat !== cat) return false;
      if (rewardOnly && !b.contracts) return false;
      if (material && !b.costs.some(([m]) => m === material)) return false;
      for (const [key, v] of Object.entries(facets)) if (v && String(b[key]) !== v) return false;
      if (!words.length) return true;
      const text = norm([b.name, b.type, b.maker, b.class, ...b.costs.map(([m]) => m)].join(' '));
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => (SORTS[sort] ?? SORTS.name)(a, b) || byText(a.name, b.name));
}

/** Wert einer Kurve bei einer Qualität; außerhalb gilt der nächste Rand. */
export function curveAt(curve, quality) {
  const seg = curve.find(([, to]) => quality <= to) ?? curve[curve.length - 1];
  const [from, to, start, end] = seg;
  const t = to === from ? 1 : (Math.min(to, Math.max(from, quality)) - from) / (to - from);
  return start + (end - start) * t;
}

/** Wirkt mehr Qualität hier erhöhend (1) oder senkend (-1)? Rückstoß und Verbrauch sinken. */
const direction = (curve) => Math.sign(curve[curve.length - 1][3] - curve[0][2]);

/** Wirkung eines Werts: { add, value } mit value = Faktor oder Zuschlag, better: 1 besser, 0 gleich, -1 schlechter. */
export function effect(mod, quality) {
  const value = curveAt(mod.curve, quality);
  const diff = value - (mod.add ? 0 : 1);
  return { add: !!mod.add, value, better: Math.abs(diff) < 1e-9 ? 0 : Math.sign(diff) * direction(mod.curve) };
}

/**
 * Ergebnis über alle gewählten Teile. qualities und active je Slot (gleiche Reihenfolge). Mehrere Teile mit demselben Wert:
 * Faktoren multipliziert, Zuschläge addiert. result nur mit bekanntem Grundwert.
 */
export function craftResult(bp, qualities, active = bp.slots.map(() => true)) {
  const out = new Map();
  bp.slots.forEach((slot, i) => {
    if (!active[i]) return;
    for (const mod of slot.mods) {
      const { value } = effect(mod, qualities[i]);
      const cur = out.get(mod.stat) ?? { stat: mod.stat, name: mod.name ?? bp.stats?.[mod.stat]?.name ?? mod.stat, unit: bp.stats?.[mod.stat]?.unit, add: !!mod.add, value: mod.add ? 0 : 1, dir: direction(mod.curve) };
      cur.value = mod.add ? cur.value + value : cur.value * value;
      out.set(mod.stat, cur);
    }
  });
  return [...out.values()].map(({ dir, ...r }) => {
    const base = bp.base?.[r.stat];
    const diff = r.value - (r.add ? 0 : 1);
    return { ...r, better: Math.abs(diff) < 1e-9 ? 0 : Math.sign(diff) * dir, ...(base === undefined ? {} : { base, result: r.add ? base + r.value : base * r.value }) };
  });
}

/** Material für count Stück, gleiche Materialien zusammengefasst: [[Material, Menge, Einheit], ...]. */
export function totalCosts(bp, count, active = bp.slots.map(() => true)) {
  const out = new Map();
  bp.slots.forEach((s, i) => {
    if (active[i]) out.set(s.material, [s.material, (out.get(s.material)?.[1] ?? 0) + s.amount * count, s.unit]);
  });
  return [...out.values()].map(([m, n, u]) => [m, +n.toFixed(4), u]);
}

/** Teil an- oder abwählen, wenn nur einige nötig sind (bp.choose): es bleiben immer genau so viele gewählt. */
export function toggleSlot(order, index, choose) {
  if (order.includes(index)) return order;
  return [...order, index].slice(-choose);
}
