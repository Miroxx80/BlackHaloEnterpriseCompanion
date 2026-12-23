import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BhModule } from '../../core/types.js';

/**
 * Mining Location: Welches Material gibt es an welchem Ort? Nur Anzeige, gefiltert wird in der Oberfläche.
 * Daten: data/dataset.json (scripts/mining-location-data.mjs).
 */
const mod: BhModule = {
  manifest: {
    id: 'mining-location',
    name: 'Mining Location',
    version: '0.1.0',
    roles: ['companion'],
    nav: { label: 'Mining Location', icon: 'location', description: 'Fundorte und Materialien' },
    ui: true,
  },

  setup(ctx) {
    const file = join(ctx.dir, 'data', 'dataset.json');
    if (!existsSync(file)) throw new Error(`Datensatz fehlt: ${file} (npm run build kopiert ihn nach dist)`);
    const { build, version, extraSource, rocks, locations } = JSON.parse(readFileSync(file, 'utf8'));
    const view = { build, version, extraSource, rocks, locations };
    ctx.http.get('/data', async () => view);
  },
};

export default mod;
