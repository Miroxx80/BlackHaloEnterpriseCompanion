import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Logger, ProfileId } from '../../core/types.js';
import { anyToJson, isDeck, parseAnyLayout } from './deckLayout.js';
import { layoutToJson, type Layout } from './layout.js';
import { createLayoutStore, parseName } from './layoutStore.js';

/** ID des Layouts in layout-<profil>.json. Es ist immer da. */
export const STANDARD = 'standard';
const STANDARD_NAME = 'Standard';
const MAX_PRESETS = 12;
const FILE = /^[0-9a-f]{8}\.json$/;

type LayoutStore = ReturnType<typeof createLayoutStore>;

export class PresetError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Alle Layouts eines Profils: Standard und eigene in presets-<profil>/<id>.json. IDs von außen sind nur Schlüssel der Map, nie ein Pfad. */
export function createPresetStore(opts: { dataDir: string; profile: ProfileId; template: Layout; log: Logger }) {
  const { dataDir, profile, template, log } = opts;
  const dir = join(dataDir, `presets-${profile}`);
  const fileOf = (id: string) => join(dir, `${id}.json`);
  const files = () => (existsSync(dir) ? readdirSync(dir) : []);
  const standard = createLayoutStore({ file: join(dataDir, `layout-${profile}.json`), template, log });
  const stores = new Map<string, LayoutStore>([[STANDARD, standard]]);

  try {
    for (const f of files().filter((f) => FILE.test(f))) {
      const store = createLayoutStore({ file: join(dir, f), template, log, name: null });
      if (store.name() !== undefined) stores.set(basename(f, '.json'), store); // sonst ist auch die Sicherung unlesbar
    }
  } catch (err) {
    log.warn(`${dir} ist nicht lesbar (${(err as Error).message}), es gibt nur das Layout „${STANDARD_NAME}“.`);
  }

  const nameOf = (store: LayoutStore) => store.name() ?? STANDARD_NAME;

  /** Geprüfter Name, den kein anderes Layout hat. */
  function freeName(raw: unknown, self?: LayoutStore): string {
    const name = parseName(raw);
    const key = (s: string) => s.normalize('NFC').toLowerCase();
    if ([...stores.values()].some((s) => s !== self && key(nameOf(s)) === key(name))) throw new PresetError(`Ein Layout „${name}“ gibt es schon`, 409);
    return name;
  }

  function own(id: string): LayoutStore {
    if (id === STANDARD) throw new PresetError(`Das Layout „${STANDARD_NAME}“ lässt sich weder umbenennen noch löschen`, 400);
    const store = stores.get(id);
    if (!store) throw new PresetError('Unbekanntes Layout', 404);
    return store;
  }

  return {
    standard,
    get: (id: unknown) => stores.get(id as string),
    all: () => [...stores],
    /** kind steht nur bei einem Deck. */
    list(): { id: string; name: string; kind?: 'deck' }[] {
      const [first, ...rest] = [...stores].map(([id, store]) => ({ id, name: nameOf(store), ...(isDeck(store.get()) ? { kind: 'deck' as const } : {}) }));
      return [first, ...rest.sort((a, b) => a.name.localeCompare(b.name, 'de'))];
    },
    /** Legt ein Layout an, ohne raw aus der Vorlage für „Standard“, und gibt die neue ID zurück. */
    create(rawName: unknown, raw: unknown = layoutToJson(template)): string {
      const name = freeName(rawName);
      if (stores.size > MAX_PRESETS) throw new PresetError(`Höchstens ${MAX_PRESETS} eigene Layouts erlaubt`, 409);
      const taken = files(); // auch unlesbare Dateien, die nicht in der Auswahl stehen
      let id: string;
      do id = randomBytes(4).toString('hex'); while (taken.some((f) => f.startsWith(id)));
      const store = createLayoutStore({ file: fileOf(id), template, log, name });
      store.save(raw, store.rev());
      stores.set(id, store);
      return id;
    },
    rename(id: string, rawName: unknown): void {
      const store = own(id);
      store.rename(freeName(rawName, store));
    },
    remove(id: string): void {
      own(id);
      rmSync(fileOf(id), { force: true }); // zuerst: Ohne sie taucht das Layout nicht wieder auf
      stores.delete(id);
      try {
        for (const f of files().filter((f) => f.startsWith(`${id}.json.`))) rmSync(join(dir, f), { force: true });
      } catch (err) {
        log.warn(`Reste des gelöschten Layouts ${fileOf(id)} bleiben liegen (${(err as Error).message}).`);
      }
    },
  };
}

/** Mitgelieferte Vorlagen für neue Layouts (data/templates/<id>.json), für alle Profile gleich. Ungültige werden übersprungen. */
export function loadTemplates(moduleDir: string, log: Logger): { id: string; name: string; layout: unknown }[] {
  const dir = join(moduleDir, 'data', 'templates');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().flatMap((f) => {
    try {
      const raw = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      return [{ id: basename(f, '.json'), layout: anyToJson(parseAnyLayout(raw)), name: parseName(raw.name) }];
    } catch (err) {
      log.warn(`Vorlage ${join(dir, f)} ist ungültig (${(err as Error).message}).`);
      return [];
    }
  });
}
