// Erzeugt den Datensatz für das Modul "Mining Location" (Fundorte und Materialien).
//
//   node scripts/mining-location-data.mjs            -> Stand des Mining-Datensatzes (gleicher Commit)
//   node scripts/mining-location-data.mjs <commit>   -> bestimmter Commit, vollständiger Hash (40 Zeichen)
//
// Erst scripts/mining-data.mjs ausführen: Orte, Namen und Systeme kommen von dort, damit beide Seiten gleich heißen.
// Quelle: scunpacked-data (Spieldaten je LIVE-Build). Orte, die dort noch fehlen, stehen unten in EXTRA (abgelesen bei
// StarHead). Sobald scunpacked-data sie enthält, dort streichen.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mining = JSON.parse(readFileSync(join(root, 'src', 'modules', 'mining', 'data', 'dataset.json'), 'utf8'));
const out = join(root, 'src', 'modules', 'mining-location', 'data', 'dataset.json');
const REPO = mining.source.repo;
const wanted = process.argv[2] ?? mining.source.commit;

/** Gruppen der Spawn-Tabellen je Mining-Art. */
const GROUPS = { SpaceShip_Mineables: 'ship', FPS_Mineables: 'hand', GroundVehicle_Mineables: 'vehicle' };
const TYPES = ['ship', 'hand', 'vehicle'];

/**
 * Was sich in 5.0.0 an den Orten aus 4.10.3 geändert hat: [Ort, Mining-Art, { Brocken: Prozent }]. Abgleich am 2026-12-23
 * mit StarHead über alle 44 Orte und 362 Werte; alles andere ist gleich. Sobald scunpacked-data 5.0 hat, streichen.
 */
const NEWEST = '5.0.0';
const CHANGED = [['HPP_Stanton4c', 'vehicle', { Glacosite: 81.48, Beradom: 11.11, Feynmaline: 7.41 }]];

const EXTRA_SOURCE = { name: 'StarHead', url: 'https://star-head.de/database/mining/locations/', date: '2026-12-23' };
/** share: Anteil der Mining-Art am Ort, null = feste Vorkommen. p in Prozent. Signaturen auf Nyx I sind halb so groß. */
const EXTRA = [
  {
    id: 'Extra_Nyx1', name: 'Nyx I', system: 'Nyx', kind: 'planet',
    note: 'Die Vorkommen hängen vom Untergrund ab.',
    methods: {
      ship: { share: 45.88, ores: { Copper: [16.06, 2120], Aluminum: [15.62, 2142], Hephaestanite: [9.95, 2090], Gold: [7.78, 1782], Quartz: [7.17, 2105], Bexalite: [7.13, 1800], Agricium: [7.11, 1942], Laranite: [7.11, 1912], Titanium: [6.89, 1927], Torite: [5.22, 1950], Tin: [4.7, 2098], Aslarite: [3.65, 1920], Savrilium: [0.92, 1600], Beryl: [0.71, 1770] } },
      hand: { share: 3.31, ores: { Dolivine: [63.35], Sadaryx: [24.43], Aphorite: [12.22] } },
      vehicle: { share: 50.81, ores: { Glacosite: [50], Feynmaline: [50] } },
    },
  },
  {
    id: 'Extra_QVBreaker', name: 'QV Breaker Stations', system: 'Nyx', kind: 'station',
    note: 'Feste Vorkommen in den Stationen. Beim Hand-Mining hängt die Chance von der Stelle ab, gezeigt ist die beste.',
    methods: {
      ship: { share: null, ores: { Savrilium: [100] } },
      hand: { share: null, ores: { Aphorite: [100], Sadaryx: [100], Dolivine: [49.73], Hadanite: [32.26], Janalite: [3.23] } },
    },
  },
  {
    id: 'Extra_Hathor', name: 'Hathor-Höhlen (Align and Mine)', system: 'Stanton', kind: 'cave',
    note: 'Feste Vorkommen auf Aberdeen und Daymar.',
    methods: {
      hand: { share: null, ores: { Aphorite: [30.16], Jaclium: [19.47], Dolivine: [18.26], Saldynium: [15.79], Carinite: [11.58], Hadanite: [3.16], Janalite: [1.05], 'Carinite (Pure)': [0.53] } },
      vehicle: { share: null, ores: { Carinite: [100] } },
    },
  },
];

const git = (cwd, ...args) => execFileSync('git', ['-c', 'gc.auto=0', ...args], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const round = (n, d = 2) => +n.toFixed(d);
/** Raw_Ice -> Ice, Ore_Gold -> Gold, RawSilicon -> Silicon (wie im Mining-Modul). */
const materialOf = (key) => key.replace(/^(Ore|Raw)_?/, '').replace(/_/g, ' ');

const dir = mkdtempSync(join(tmpdir(), 'bh-minloc-'));
try {
  git(dir, 'init', '-q');
  git(dir, 'remote', 'add', 'origin', REPO);
  git(dir, 'fetch', '-q', '--filter=blob:none', '--depth', '1', 'origin', wanted);
  const commit = git(dir, 'rev-parse', 'FETCH_HEAD').trim();
  const build = git(dir, 'log', '-1', '--format=%s', 'FETCH_HEAD').trim();
  const read = (path) => JSON.parse(git(dir, 'show', `FETCH_HEAD:${path}`));
  const byUuid = new Map(read('resources/resources.json').map((r) => [r.UUID, r]));
  const tables = new Map(read('resources/locations.json').map((t) => [t.Provider.Name, t]));

  const rocks = {}; // Brocken je "<Art>:<Material>"; Asteroid und Boden sind gleich aufgebaut (wird geprüft)
  const addRock = (type, deposit) => {
    const r = byUuid.get(deposit.ResourceUUID);
    const parts = (r?.Composition?.Parts ?? []).map((p) => ({
      material: materialOf(p.Key),
      min: p.MinPercentage,
      max: p.MaxPercentage,
      quality: [p.QualityRange.EffectiveMin, p.QualityRange.EffectiveMax],
    }));
    if (!parts.length) throw new Error(`${r?.Key ?? deposit.ResourceUUID}: keine Zusammensetzung`);
    const main = parts.reduce((a, b) => (b.max > a.max ? b : a)).material;
    const c = deposit.Clustering;
    const rarity = /^MineableRock_(?:Asteroid|Surface)(Legendary|Epic|Rare|Uncommon|Common)_/.exec(r.Key)?.[1].toLowerCase();
    const rock = {
      name: main,
      type,
      ...(rarity ? { rarity } : {}),
      signature: r.Signature,
      ...(c ? { cluster: { p: round(c.ProbabilityOfClustering * 100), min: c.MinSize, max: c.MaxSize } } : {}),
      parts,
    };
    const id = `${type}:${main}`;
    if (rocks[id] && JSON.stringify(rocks[id]) !== JSON.stringify(rock)) {
      throw new Error(`${id}: Brocken je Ort verschieden\n${JSON.stringify(rocks[id])}\n${JSON.stringify(rock)}`);
    }
    rocks[id] = rock;
    return id;
  };

  const locations = [];
  for (const { id, name, system } of mining.signatures.locations) {
    const t = tables.get(id);
    if (!t) throw new Error(`${id}: Ort fehlt in den Spieldaten`);
    const total = t.Groups.reduce((s, g) => s + g.GroupProbability, 0);
    const methods = [];
    for (const g of t.Groups) {
      const type = GROUPS[g.GroupName];
      const sum = g.Deposits.reduce((s, d) => s + d.RelativeProbability, 0);
      if (!type || !sum) continue;
      const ores = new Map();
      for (const d of g.Deposits) {
        const rock = addRock(type, d);
        ores.set(rock, (ores.get(rock) ?? 0) + (d.RelativeProbability / sum) * 100);
      }
      methods.push({ type, share: round((g.GroupProbability / total) * 100), ores: [...ores].map(([rock, p]) => ({ rock, p: round(p) })).filter((o) => o.p > 0) });
    }
    if (!methods.length) throw new Error(`${id}: keine Vorkommen`);
    const kind = id === 'HPP_Stanton2c_Belt' || id === 'HPP_AaronHalo' ? 'belt' : t.Locations[0].Type;
    const alias = /^HPP_Pyro(\d)([a-f])?$/.exec(id);
    locations.push({ id, name, ...(alias ? { alias: `Pyro ${alias[1]}${alias[2] ?? ''}` } : {}), system, kind, methods });
  }

  if (build.startsWith('4.')) {
    for (const [id, type, ores] of CHANGED) {
      const method = locations.find((l) => l.id === id)?.methods.find((m) => m.type === type);
      if (!method) throw new Error(`${id} ${type}: Ort für die Änderung fehlt`);
      method.ores = Object.entries(ores).map(([name, p]) => {
        if (!rocks[`${type}:${name}`]) throw new Error(`${id}: unbekannter Brocken ${name}`);
        return { rock: `${type}:${name}`, p };
      });
    }
  }

  for (const { methods, ...loc } of EXTRA) {
    locations.push({
      ...loc,
      extra: true,
      methods: Object.entries(methods).map(([type, m]) => ({
        type,
        share: m.share,
        ores: Object.entries(m.ores).map(([name, [p, signature]]) => {
          const id = `${type}:${name}`;
          // Nur Schiffs-Brocken sind gemischt; fehlt einer, ist der Name falsch
          if (type === 'ship' && !rocks[id]) throw new Error(`${loc.id}: unbekannter Brocken ${id}`);
          rocks[id] ??= { name, type, signature: type === 'hand' ? 3000 : 4000, parts: [{ material: name, min: 50, max: 100, quality: [type === 'hand' ? 201 : 1, 1000] }] };
          return { rock: id, p, ...(signature ? { signature } : {}) };
        }),
      })),
    });
  }
  for (const l of locations) {
    l.methods.sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type));
    for (const m of l.methods) m.ores.sort((a, b) => b.p - a.p || a.rock.localeCompare(b.rock));
  }
  locations.sort((a, b) => a.name.localeCompare(b.name, 'de'));

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({
    _comment: 'Generiert von scripts/mining-location-data.mjs aus scunpacked-data, Orte mit "extra" von StarHead. Nicht von Hand ändern.',
    build, version: build.startsWith('4.') ? NEWEST : build.split('-')[0], source: { repo: REPO, commit }, extraSource: EXTRA_SOURCE,
    rocks: Object.fromEntries(Object.entries(rocks).sort(([a], [b]) => a.localeCompare(b))),
    locations,
  }, null, 1) + '\n');
  console.log(`${build}: ${locations.length} Orte, ${Object.keys(rocks).length} Brocken -> ${out}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
