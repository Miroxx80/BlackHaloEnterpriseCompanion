// Filtern und Rechnen für "Mining Location". Ohne DOM, in Node testbar (test/mining-location.test.mjs).

export const TYPES = { ship: 'Schiff-Mining', hand: 'Hand-Mining', vehicle: 'Fahrzeug-Mining' };

const norm = (s) => String(s ?? '').toLowerCase();

/** Höchster Gehalt eines Materials im Brocken in % (Anteile desselben Materials addiert, höchstens 100). */
export const maxContent = (rock, material) =>
  Math.min(100, rock.parts.reduce((s, p) => s + (p.material === material ? p.max : 0), 0));

/** Alle Materialien, alphabetisch. */
export const materialsOf = (data) =>
  [...new Set(Object.values(data.rocks).flatMap((r) => r.parts.map((p) => p.material)))].sort((a, b) => a.localeCompare(b, 'de'));

/**
 * Orte mit ihren passenden Brocken. filter: { system, type, material, search }, leer = egal. Die Suche trifft den Namen
 * des Orts (dann alle Brocken) oder ein Material.
 */
export function filterLocations(data, { system = '', type = '', material = '', search = '' } = {}) {
  const q = norm(search).trim();
  const out = [];
  for (const loc of data.locations) {
    if (system && loc.system !== system) continue;
    const byName = !q || [loc.name, loc.alias].some((n) => norm(n).includes(q));
    const methods = loc.methods
      .filter((m) => !type || m.type === type)
      .map((m) => ({
        ...m,
        ores: m.ores.filter(({ rock }) => {
          const { parts } = data.rocks[rock];
          return (!material || parts.some((p) => p.material === material)) && (byName || parts.some((p) => norm(p.material).includes(q)));
        }),
      }))
      .filter((m) => m.ores.length);
    if (methods.length) out.push({ ...loc, methods });
  }
  return out;
}

/**
 * Fundorte je Material, beste zuerst. Je Ort und Mining-Art eine Zeile mit dem ergiebigsten Brocken.
 * perFind: höchster Anteil an allem, was man dort mit dieser Mining-Art abbaut (Häufigkeit des Brockens x Gehalt).
 * perPlace: zusätzlich mal Anteil der Mining-Art am Ort; null bei festen Vorkommen.
 */
export function byMaterial(data, { system = '', type = '', material = '', search = '' } = {}) {
  const q = norm(search).trim();
  const out = [];
  for (const name of materialsOf(data)) {
    if (material && name !== material) continue;
    const hit = norm(name).includes(q);
    const rows = [];
    for (const loc of data.locations) {
      if (system && loc.system !== system) continue;
      if (!hit && ![loc.name, loc.alias].some((n) => norm(n).includes(q))) continue;
      for (const m of loc.methods) {
        if (type && m.type !== type) continue;
        let best = null;
        for (const ore of m.ores) {
          const rock = data.rocks[ore.rock];
          const perFind = (ore.p * maxContent(rock, name)) / 100;
          if (perFind > 0 && (!best || perFind > best.perFind)) {
            best = { loc, type: m.type, rock, p: ore.p, signature: ore.signature ?? rock.signature, perFind, perPlace: m.share === null ? null : (perFind * m.share) / 100 };
          }
        }
        if (best) rows.push(best);
      }
    }
    if (rows.length) out.push({ material: name, rows: rows.sort((a, b) => b.perFind - a.perFind || a.loc.name.localeCompare(b.loc.name, 'de')) });
  }
  return out;
}
