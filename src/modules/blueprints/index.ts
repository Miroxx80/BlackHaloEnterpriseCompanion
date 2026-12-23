import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BhModule } from '../../core/types.js';

interface Slot {
  name: string;
  material: string;
  amount: number;
  unit: 'SCU' | 'Stk';
  minQuality?: number;
  mods: unknown[];
}

interface Blueprint {
  id: string;
  name: string;
  slots: Slot[];
  [key: string]: unknown;
}

interface Contract {
  title: string;
  /** [Index in pools, Chance auf die Liste 0..1] */
  pools: [number, number][];
  [key: string]: unknown;
}

interface Dataset {
  build: string;
  /** Ergänzungen aus einer neueren Spielversion (scripts/blueprint-extra.mjs), sonst null. */
  extra: { build: string; date: string; count: number; sources: { name: string; url: string }[] } | null;
  stats: Record<string, { name: string; unit?: string }>;
  blueprints: Blueprint[];
  /** Belohnungslisten: Index in blueprints, -1 = Bauplan ohne Eintrag (zählt nur für die Chance). */
  pools: number[][];
  contracts: Contract[];
}

/**
 * Blueprints: Baupläne mit Materialien, Kalkulator für die Materialqualität und Aufträge, die den Bauplan bringen.
 * Nur Anzeige. Gerechnet wird in ui/model.js. Daten: data/dataset.json (scripts/blueprint-data.mjs).
 */
const mod: BhModule = {
  manifest: {
    id: 'blueprints',
    name: 'Blueprints',
    version: '0.1.0',
    roles: ['companion'],
    nav: { label: 'Blueprints', icon: 'blueprint', description: 'Baupläne und Kalkulator', order: 10 },
    ui: true,
  },

  setup(ctx) {
    const file = join(ctx.dir, 'data', 'dataset.json');
    if (!existsSync(file)) throw new Error(`Datensatz fehlt: ${file} (npm run build kopiert ihn nach dist)`);
    const data = JSON.parse(readFileSync(file, 'utf8')) as Dataset;

    /** Aufträge je Bauplan. chance in %: Chance auf die Liste, gleich verteilt auf ihre Baupläne. */
    const rewards = data.blueprints.map(() => [] as { contract: Contract; chance: number }[]);
    for (const contract of data.contracts) {
      const miss = new Map<number, number>();
      for (const [pool, p] of contract.pools) {
        const list = data.pools[pool];
        for (const i of list) if (i >= 0) miss.set(i, (miss.get(i) ?? 1) * (1 - p / list.length));
      }
      for (const [i, m] of miss) rewards[i].push({ contract, chance: Math.round((1 - m) * 1000) / 10 });
    }
    /** Gleiche Zeilen (derselbe Auftrag an anderen Orten) nur einmal. */
    const rewardView = (i: number) => {
      const rows = rewards[i].map(({ contract: { pools: _pools, ...c }, chance }) => ({ ...c, chance }));
      return [...new Map(rows.map((r) => [JSON.stringify(r), r])).values()];
    };

    // Liste ohne Kurven und Aufträge, die kommen erst mit dem einzelnen Bauplan
    const list = data.blueprints.map(({ slots, base: _base, returns: _returns, choose: _choose, ...b }, i) => ({
      ...b,
      costs: slots.map((s) => [s.material, s.amount, s.unit]),
      contracts: rewardView(i).length,
    }));
    const byId = new Map(data.blueprints.map((b, i) => [b.id, i]));

    ctx.http.get('/data', async () => ({ build: data.build, extra: data.extra, blueprints: list }));
    ctx.http.get('/item', async (req, reply) => {
      const { id } = req.query as { id?: unknown };
      const i = typeof id === 'string' ? byId.get(id) : undefined;
      if (i === undefined) return reply.code(404).send({ error: 'Unbekannter Bauplan' });
      const bp = data.blueprints[i];
      return { ...bp, stats: data.stats, rewards: rewardView(i) };
    });
  },
};

export default mod;
