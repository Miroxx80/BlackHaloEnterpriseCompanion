// Erzeugt den Datensatz für das Modul "Blueprints" (Baupläne, Materialqualität, Aufträge mit Bauplan-Belohnung).
//
//   node scripts/blueprint-data.mjs            -> Stand des Mining-Datensatzes (gleicher Commit)
//   node scripts/blueprint-data.mjs <commit>   -> bestimmter Commit, vollständiger Hash (40 Zeichen)
//
// Quelle: scunpacked-data (blueprints/, contracts/, items.json). Lädt etwa 200 MB in einen Temp-Ordner.
// Was dort für 5.0.0 noch fehlt, kommt aus scripts/blueprint-extra.mjs.
// Beschreibungstexte und Bilder aus dem Spiel sind bewusst nicht enthalten, nur Werte und Namen.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHANGED_BLUEPRINTS, EXTRA_BLUEPRINTS, EXTRA_CONTRACTS, EXTRA_INFO, GONE_CONTRACTS } from './blueprint-extra.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { source } = JSON.parse(readFileSync(join(root, 'src', 'modules', 'mining', 'data', 'dataset.json'), 'utf8'));
const out = join(root, 'src', 'modules', 'blueprints', 'data', 'dataset.json');
const wanted = process.argv[2] ?? source.commit;

/** Kategorie und Bezeichnung je Gegenstandstyp. null: Bezeichnung aus dem Spiel ("Item Type", z. B. "Laser Cannon"). */
const TYPES = {
  Char_Armor_Helmet: ['armor', 'Helm'],
  Char_Armor_Torso: ['armor', 'Torso'],
  Char_Armor_Arms: ['armor', 'Arme'],
  Char_Armor_Legs: ['armor', 'Beine'],
  Char_Armor_Backpack: ['armor', 'Rucksack'],
  Char_Armor_Undersuit: ['armor', 'Undersuit'],
  Char_Clothing_Torso_0: ['armor', 'Kleidung'],
  Char_Clothing_Torso_1: ['armor', 'Kleidung'],
  Char_Clothing_Legs: ['armor', 'Kleidung'],
  Char_Clothing_Feet: ['armor', 'Kleidung'],
  WeaponPersonal: ['fps', null],
  WeaponAttachment: ['attachment', 'Magazin'],
  PowerPlant: ['component', 'Power Plant'],
  Cooler: ['component', 'Cooler'],
  Shield: ['component', 'Schildgenerator'],
  Radar: ['component', 'Radar'],
  QuantumDrive: ['component', 'Quantum Drive'],
  WeaponGun: ['gun', null],
  WeaponMining: ['industrial', 'Mining-Laser'],
  MiningModifier: ['industrial', 'Mining-Modul'],
  SalvageHead: ['industrial', 'Bergung'],
  SalvageModifier: ['industrial', 'Bergungsmodul'],
  TractorBeam: ['industrial', 'Traktorstrahl'],
  Container: ['industrial', 'Erzbehälter'],
};
/** Im Spiel ohne Namen (Teile großer Schiffe). */
const UNNAMED = {
  BP_CRAFT_RADR_RSI_S04_Polaris: ['Radar (Polaris)', 'Radar'],
  BP_CRAFT_RADR_GNRP_S03_Idris_TEMP: ['Radar (Idris)', 'Radar'],
  BP_CRAFT_COOL_AEGS_S04_Javelin_SCItem: ['Cooler (Javelin)', 'Cooler'],
  BP_CRAFT_COOL_S04_CNOU_Pioneer: ['Cooler (Pioneer)', 'Cooler'],
};
const OTHER = ['other', 'Sonstiges'];
const SHIP = new Set(['component', 'gun', 'industrial']);

/** Grundwert eines Gegenstands je Eigenschaft (nur, wo er eindeutig in den Daten steht). */
const BASE = {
  health_maxhealth: (i) => i.Durability?.Health,
  armor_temperaturemin: (i) => i.TemperatureResistance?.Minimum,
  armor_temperaturemax: (i) => i.TemperatureResistance?.Maximum,
  armor_radiationdissipation: (i) => i.RadiationResistance?.RadiationDissipationRate,
  shield_maxhealth: (i) => i.Shield?.MaxShieldHealth,
  // Echte Feuerrate; der Beschreibungstext ist oft veraltet. Nur bei reinen Auflade-Waffen (und ohne Modus) gilt der Text.
  weapon_firerate: (i) => {
    const text = parseFloat(i.DescriptionData?.['Rate Of Fire']?.replace(/,/g, ''));
    const modes = i.Weapon?.Modes ?? [];
    return modes.some((m) => m.Name !== 'Charge') ? i.Weapon.RateOfFire : text || i.Weapon?.RateOfFire;
  },
  weapon_damage: (i) => (i.MiningLaser ? undefined : Object.values(i.Ammunition?.ImpactDamage ?? {}).reduce((s, n) => s + n, 0)),
  radar_minaimassistdistance: (i) => i.Radar?.AimAssist?.DistanceMinAssignment,
  radar_maxaimassistdistance: (i) => i.Radar?.AimAssist?.DistanceMaxAssignment,
  itemresource_coolantgeneration: (i) => i.ResourceNetwork?.Generation?.Coolant,
  itemresource_powergeneration: (i) => i.ResourceNetwork?.Generation?.Power,
  quantum_speed: (i) => i.QuantumDrive?.StandardJump?.DriveSpeed / 1e6,
  weapon_tractor_fullstrengthdist: (i) => i.TractorBeam?.FullStrengthDistance,
  weapon_tractor_maxdist: (i) => i.TractorBeam?.MaxDistance,
};
const UNITS = {
  armor_temperaturemin: '°C', armor_temperaturemax: '°C', armor_radiationdissipation: 'mRem/s', weapon_firerate: 'RPM', weapon_damage: 'Schaden',
  radar_minaimassistdistance: 'm', radar_maxaimassistdistance: 'm', quantum_speed: 'Mm/s', weapon_tractor_fullstrengthdist: 'm', weapon_tractor_maxdist: 'm',
};

const git = (cwd, ...args) => execFileSync('git', ['-c', 'gc.auto=0', ...args], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const round = (n, d) => +n.toFixed(d);
const list = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
/** Materialien, die beim Zerlegen nicht zurückkommen. Gilt ohne Ausnahme für alle Baupläne aus 4.10.3, wird unten geprüft. */
const LOST = new Set(['Quantainium', 'Stileron', 'Savrilium', 'Lindinium', 'Riccite', 'Ouratite', 'Saldynium (Ore)']);
/** Rückgabe beim Zerlegen: die Hälfte, ganze Stücke abgerundet. */
const returnsOf = (slots) => slots.filter((s) => !LOST.has(s.material))
  .map((s) => [s.material, s.unit === 'Stk' ? Math.floor(s.amount / 2) : round(s.amount / 2, 6), s.unit]).filter(([, n]) => n > 0);
const known = (s) => (s && !/PLACEHOLDER|UNINITIALIZED|^@|^Unknown/.test(s) ? s : null);

const dir = mkdtempSync(join(tmpdir(), 'bh-blueprints-'));
try {
  console.log('Lade Spieldaten ...');
  git(dir, 'init', '-q');
  git(dir, 'remote', 'add', 'origin', source.repo);
  git(dir, 'sparse-checkout', 'set', '--no-cone', '/blueprints/', '/contracts/', '/items.json');
  git(dir, 'fetch', '-q', '--filter=blob:none', '--depth', '1', 'origin', wanted);
  git(dir, '-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD');
  const commit = git(dir, 'rev-parse', 'HEAD').trim();
  const build = git(dir, 'log', '-1', '--format=%s').trim();
  const readDir = (name) => readdirSync(join(dir, name)).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(dir, name, f), 'utf8')));

  const items = new Map(JSON.parse(readFileSync(join(dir, 'items.json'), 'utf8')).map((i) => [i.reference, i.stdItem]));
  const stats = {};
  const blueprints = new Map(); // UUID -> Bauplan

  for (const { Raw, Blueprint: b } of readDir('blueprints')) {
    const [fallback, fallbackType] = UNNAMED[b.Key] ?? [];
    const name = known(b.Output?.Name) ?? fallback;
    if (!name) throw new Error(`${b.Key}: ohne Namen, bitte in UNNAMED eintragen`);
    const item = items.get(b.Output.UUID) ?? {};
    const outputType = b.Output.Type ?? fallbackType;
    if (b.Tiers.length !== 1) throw new Error(`${b.Key}: ${b.Tiers.length} Stufen, erwartet 1`);
    const tier = b.Tiers[0];
    const raw = rawRanges(Raw);
    let groups = tier.Requirements.Children;
    let choose;
    if (groups.length === 1 && groups[0].Children[0].Kind === 'group') {
      // "2 von 3": Eine Gruppe mit weniger Pflichtteilen als Möglichkeiten
      if (groups[0].RequiredCount < groups[0].Children.length) choose = groups[0].RequiredCount;
      groups = groups[0].Children;
    }
    const slots = groups.map((g) => {
      if (g.Children.length !== 1 || g.RequiredCount !== 1) throw new Error(`${b.Key} ${g.Key}: unerwarteter Aufbau`);
      const m = g.Children[0];
      const isItem = m.Kind === 'item';
      return {
        name: known(g.Name) ?? g.Key,
        material: m.Name,
        amount: isItem ? m.Quantity : m.QuantityScu,
        unit: isItem ? 'Stk' : 'SCU',
        ...(m.MinQuality > 1 ? { minQuality: m.MinQuality } : {}),
        mods: [...new Map([...(m.Modifiers ?? []), ...(g.Modifiers ?? [])].map((mod) => [mod.UUID, mod])).values()].flatMap((mod) => {
          // Ohne Kurve (viele Rüstungsteile) hat die Qualität im Spiel keinen Einfluss
          const curve = ranges(raw.get(`${g.Key}|${mod.UUID}`), `${b.Key} ${g.Key} ${mod.Key}`);
          if (!curve) return [];
          stats[mod.Key] ??= { name: mod.Name, ...(UNITS[mod.Key] ? { unit: UNITS[mod.Key] } : {}) };
          return { stat: mod.Key, ...curve, ...(mod.Name !== stats[mod.Key].name ? { name: mod.Name } : {}) };
        }),
      };
    });

    const d = item.DescriptionData ?? {};
    const [cat, label] = TYPES[outputType] ?? OTHER;
    const weight = cat === 'armor' ? /\b(Light|Medium|Heavy)\b/.exec(`${d['Item Type'] ?? ''} ${b.Output.Subtype}`)?.[1] : null;
    const base = {};
    for (const { stat } of slots.flatMap((s) => s.mods)) {
      const v = BASE[stat]?.(item);
      if (Number.isFinite(v) && v !== 0) base[stat] = round(v, 2);
    }
    const bp = {
      id: b.Output.Class ?? b.Key.replace(/^BP_CRAFT_/, '').toLowerCase(),
      name,
      cat,
      type: label ?? d['Item Type'] ?? 'Sonstige',
      ...(weight ? { weight } : {}),
      ...(SHIP.has(cat) ? { size: item.Size ?? Number(/_S0?(\d)_/i.exec(b.Key)?.[1]) } : {}),
      ...(cat === 'component' && (d.Grade ?? item.Grade) ? { grade: d.Grade ?? 'ABCD'[item.Grade - 1] } : {}),
      ...(d.Class ? { class: d.Class } : {}),
      ...(known(d.Manufacturer ?? item.Manufacturer?.Name) ? { maker: known(d.Manufacturer ?? item.Manufacturer?.Name).replace(/\.$/, '') } : {}),
      time: tier.CraftTimeSeconds,
      ...(b.Availability.Default ? { known: true } : {}),
      ...(choose ? { choose } : {}),
      slots,
      // Beim Zerlegen zurück: [Material, Menge, Einheit]; manche Materialien fehlen im Spiel ganz
      returns: b.Dismantle.Returns.map((r) => [r.Name, r.Quantity ?? r.QuantityScu, r.Kind === 'item' ? 'Stk' : 'SCU']),
      base,
    };
    blueprints.set(b.UUID, bp);
  }

  const sameReturns = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  for (const b of blueprints.values()) if (!sameReturns(returnsOf(b.slots), b.returns.map(([m, n, u]) => [m, round(n, 6), u]))) throw new Error(`${b.id}: Rückgabe beim Zerlegen folgt nicht der Regel`);

  // ---------- Ergänzungen und Änderungen aus 5.0.0 ----------
  const materials = new Set([...blueprints.values()].flatMap((b) => b.slots.map((s) => s.material)));
  if (build.startsWith('4.')) {
    for (const [id, change] of Object.entries(CHANGED_BLUEPRINTS)) {
      const b = [...blueprints.values()].find((x) => x.id === id);
      if (!b) throw new Error(`${id}: Bauplan für die Änderung fehlt`);
      Object.assign(b, change, { returns: returnsOf(change.slots) });
    }
  }
  const have = new Set([...blueprints.values()].map((b) => b.id));
  const obsolete = EXTRA_BLUEPRINTS.filter((b) => have.has(b.id));
  if (obsolete.length) console.log(`Jetzt in den Spieldaten, kann aus blueprint-extra.mjs raus: ${obsolete.map((b) => b.id).join(', ')}`);
  const extra = EXTRA_BLUEPRINTS.filter((b) => !have.has(b.id));
  for (const b of extra) for (const m of b.slots.flatMap((s) => s.mods)) if (!stats[m.stat]) throw new Error(`${b.id}: unbekannter Wert ${m.stat}`);

  // Bei Materialien, die es in 4.10.3 noch nicht gab, ist die Rückgabe unbekannt
  const returned = (b) => (b.slots.every((s) => materials.has(s.material)) ? returnsOf(b.slots) : []);
  const sorted = [...blueprints.values(), ...extra.map((b) => ({ ...b, returns: returned(b), extra: true }))].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id));
  if (new Set(sorted.map((b) => b.id)).size !== sorted.length) throw new Error('IDs nicht eindeutig');
  const index = new Map(sorted.map((b, i) => [b, i]));

  // ---------- Aufträge ----------
  const pools = [];
  const poolIndex = new Map();
  const contracts = new Map();
  for (const c of readDir('contracts')) {
    if (!c.Blueprints?.length || c.NotForRelease || c.WorkInProgress) continue;
    const title = titleOf(c);
    if (!title) continue;
    const rewards = [];
    for (const p of c.Blueprints) {
      // Auch Baupläne ohne eigenen Eintrag zählen für die Chance mit
      const ids = p.PoolContents.map((x) => index.get(blueprints.get(x.BlueprintUUID)) ?? -1).sort((a, b) => a - b);
      const key = ids.join();
      if (!poolIndex.has(key)) poolIndex.set(key, pools.push(ids) - 1);
      rewards.push([poolIndex.get(key), p.Chance]);
    }
    const contract = {
      title,
      ...(known(c.MissionGiver) ? { giver: c.MissionGiver } : {}),
      ...(c.MissionType?.Name ? { type: c.MissionType.Name } : {}),
      systems: systemsOf(c),
      ...(known(c.MinStanding?.Name) && c.MinStanding.Name !== 'Neutral' ? { rank: c.MinStanding.Name } : {}),
      rep: Math.max(0, ...(c.ReputationGained ?? []).map((r) => r.Amount)),
      ...(c.Illegal ? { illegal: true } : {}),
      ...(c.OnceOnly ? { once: true } : {}),
      pools: rewards,
    };
    contracts.set(JSON.stringify(contract), contract); // gleiche Aufträge an verschiedenen Orten nur einmal
  }

  const byId = new Map(sorted.map((b, i) => [b.id, i]));
  if (extra.length) {
    for (const [key, c] of contracts) if (GONE_CONTRACTS.has(c.title)) contracts.delete(key);
    for (const { items, ...c } of EXTRA_CONTRACTS) {
      // items: eine Liste, oder mehrere als [Chance, Liste]
      const rewards = (Array.isArray(items[0]) ? items : [[1, items]]).map(([chance, ids]) => {
        const list = ids.map((id) => {
          if (!byId.has(id)) throw new Error(`${c.title}: Bauplan ${id} unbekannt`);
          return byId.get(id);
        }).sort((a, b) => a - b);
        const key = list.join();
        if (!poolIndex.has(key)) poolIndex.set(key, pools.push(list) - 1);
        return [poolIndex.get(key), chance];
      });
      const contract = { ...c, pools: rewards };
      contracts.set(JSON.stringify(contract), contract);
    }
  }

  mkdirSync(dirname(out), { recursive: true });
  const lines = (arr) => `[\n${arr.map((x) => JSON.stringify(x)).join(',\n')}\n]`;
  const sortedContracts = [...contracts.values()].sort((a, b) => a.title.localeCompare(b.title, 'en'));
  writeFileSync(out, `{
"_comment": "Generiert von scripts/blueprint-data.mjs aus scunpacked-data. Nicht von Hand ändern.",
"build": ${JSON.stringify(build)},
"source": ${JSON.stringify({ repo: source.repo, commit })},
"extra": ${JSON.stringify(extra.length ? { ...EXTRA_INFO, count: extra.length } : null)},
"stats": ${JSON.stringify(stats)},
"blueprints": ${lines(sorted)},
"pools": ${lines(pools)},
"contracts": ${lines(sortedContracts)}
}\n`);
  console.log(`${build}: ${sorted.length} Baupläne (${extra.length} ergänzt), ${sortedContracts.length} Aufträge, ${pools.length} Belohnungslisten -> ${out}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------

/**
 * Titel eines Auftrags. ~mission(...) setzt das Spiel erst beim Annehmen ein: Gibt es dafür nur einen Text, steht er gleich da,
 * besteht der ganze Titel aus einem Platzhalter, stehen alle Möglichkeiten da. Sonst bleibt ‹Location› usw.
 */
function titleOf(c) {
  const title = known(c.Title);
  // Kopfgelder in Nyx haben in den Spieldaten keinen Titel, im Spiel heißen sie so
  if (!title) return /^BountyHuntersGuild_Bounty_Nyx_/.test(c.DebugName) ? 'Verified Bounty: ‹TargetName›' : null;
  const whole = /^~mission\([^)]*\)$/.test(title.trim());
  return title.replace(/~mission\(([^)]*)\)/g, (_, key) => {
    const texts = (c.MissionTokens?.[key] ?? []).filter((t) => t && !/[~[\]]/.test(t));
    if (texts.length && (whole || (texts.length === 1 && /^(ReputationRank|CargoGradeToken)$/.test(key)))) return texts.join(' / ');
    return `‹${/Location/.test(key.split('|')[0]) ? 'Location' : key.split('|')[0]}›`;
  }).replace(/\s+/g, ' ').trim();
}

/** Kurven aus dem Raw-Block, "<Slot>|<Eigenschaft>" -> valueRanges. Der aufbereitete Block lässt sie teils leer. */
function rawRanges(raw) {
  const found = new Map();
  const walk = (node, slot) => {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, slot));
    if (!node || typeof node !== 'object') return;
    const here = node.nameInfo?.debugName ?? slot;
    // Manche Zutaten wiederholen die Eigenschaft ohne Werte (Parallax), das darf die echten nicht überschreiben
    if (node.gameplayPropertyRecord && node.valueRanges) found.set(`${here}|${node.gameplayPropertyRecord}`, node.valueRanges);
    for (const v of Object.values(node)) walk(v, here);
  };
  walk(raw, null);
  return found;
}

/** Ohne Werte null, sonst { curve: [[von, bis, Wert am Anfang, Wert am Ende], ...], add?: true }. Ohne add ist der Wert ein Faktor. */
function ranges(value, where) {
  const segs = list(value?.CraftingGameplayPropertyModifierValueRange_Linear ?? value);
  if (!segs.length) return null;
  const add = segs[0].additiveModifierAtStart !== undefined;
  const curve = segs.map((s) => [s.startQuality, s.endQuality, ...(add ? [s.additiveModifierAtStart, s.additiveModifierAtEnd] : [s.modifierAtStart, s.modifierAtEnd])]);
  for (const c of curve) {
    if (c.some((n) => !Number.isFinite(n))) throw new Error(`${where}: Kurve unlesbar ${JSON.stringify(c)}`);
    // Tippfehler in den Spieldaten: 9 statt 0.9 (alle anderen Faktoren liegen zwischen 0.6 und 1.4)
    if (!add && c[2] === 9) c[2] = 0.9;
    if (!add && (c[2] < 0.5 || c[2] > 1.5 || c[3] < 0.5 || c[3] > 1.5)) throw new Error(`${where}: Faktor ${JSON.stringify(c)} unplausibel`);
  }
  return { curve, ...(add ? { add: true } : {}) };
}

/** Systeme aus den Orten, sonst aus den internen Namen des Auftrags. */
function systemsOf(c) {
  const find = (text) => ['Stanton', 'Pyro', 'Nyx'].filter((s) => text.includes(s));
  const internal = find(`${c.DebugName} ${c.GeneratorClass}`);
  if (internal.length) return internal;
  const places = [...(c.RequiredLocations ?? []), ...(c.AvailabilityLocations ?? []).flatMap((a) => [a, ...(a.ResolvedLocations ?? [])])];
  return find(places.map((p) => p.Name ?? '').join(' '));
}
