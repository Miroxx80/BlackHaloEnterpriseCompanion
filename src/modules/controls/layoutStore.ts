import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Logger, ProfileId } from '../../core/types.js';
import { layoutToJson, parseLayout, type Layout } from './layout.js';

export class LayoutConflictError extends Error {}

/** Vorlage des Profils; eine alte `buttons`-Liste aus der Config ersetzt sie. Fehler werden geworfen. */
export function loadTemplate(moduleDir: string, profile: ProfileId, legacyButtons: unknown): Layout {
  if (legacyButtons !== undefined) return parseLayout({ version: 1, groups: [{ id: 'main', label: 'Knöpfe', code: 'KN', buttons: legacyButtons }] });
  return parseLayout(JSON.parse(readFileSync(join(moduleDir, 'data', 'layouts', `${profile}.json`), 'utf8')));
}

interface LayoutStore {
  readonly template: Layout;
  get(): Layout;
  rev(): string;
  save(raw: unknown, baseRev: unknown): Layout;
  reset(): Layout;
}

export function createLayoutStore(opts: { file: string; template: Layout; log: Logger }): LayoutStore {
  const { file, template, log } = opts;
  let layout = template;
  try {
    layout = parseLayout(JSON.parse(readFileSync(file, 'utf8')));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn(`${file} ist ungültig (${(err as Error).message}), es gilt die Vorlage.`);
  }
  let rev = randomUUID();
  return {
    template,
    get: () => layout,
    rev: () => rev,
    save(raw, baseRev) {
      const next = parseLayout(raw);
      if (baseRev !== rev) throw new LayoutConflictError('Layout wurde auf einem anderen Gerät geändert');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(layoutToJson(next), null, 2));
      renameSync(`${file}.tmp`, file);
      layout = next;
      rev = randomUUID();
      return layout;
    },
    reset() {
      rmSync(file, { force: true });
      layout = template;
      rev = randomUUID();
      return layout;
    },
  };
}
