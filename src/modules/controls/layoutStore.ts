import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Logger, ProfileId } from '../../core/types.js';
import { layoutToJson, parseLayout, readLayout, type Layout } from './layout.js';

export class LayoutConflictError extends Error {}

/** Vorlage des Profils; eine alte `buttons`-Liste aus der Config ersetzt sie. Fehler werden geworfen. */
export function loadTemplate(moduleDir: string, profile: ProfileId, legacyButtons: unknown): Layout {
  if (legacyButtons !== undefined) return readLayout({ version: 1, groups: [{ id: 'main', label: 'Knöpfe', code: 'KN', buttons: legacyButtons }] });
  return readLayout(JSON.parse(readFileSync(join(moduleDir, 'data', 'layouts', `${profile}.json`), 'utf8')));
}

export function createLayoutStore(opts: { file: string; template: Layout; log: Logger }) {
  const { file, template, log } = opts;
  const bak = `${file}.bak`;
  const v1 = `${file}.v1`;
  const json = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
  const read = (f: string) => readLayout(json(f));
  /** Über eine Zwischendatei: Ein Abbruch hinterlässt nie eine halbe Sicherung. */
  function copy(from: string, to: string): void {
    copyFileSync(from, `${to}.tmp`);
    renameSync(`${to}.tmp`, to);
  }

  /** Gespeichertes Layout; ist die Datei kaputt, gilt die Sicherung. Ohne Datei (auch nach dem Zurücksetzen) die Vorlage. */
  function load(): Layout {
    if (!existsSync(file)) return template;
    for (const f of [file, bak]) {
      if (!existsSync(f)) continue;
      try {
        const found = read(f);
        if (f === bak) log.warn(`Es gilt die Sicherung ${bak}.`);
        return found;
      } catch (err) {
        log.warn(`${f} ist ungültig (${(err as Error).message}).`);
      }
    }
    log.warn(`Statt ${file} gilt die Vorlage.`);
    return template;
  }

  /** Sichert den vorigen Stand als .bak, aber nur einen nutzbaren: Sonst ginge die gute Sicherung verloren. Ein unlesbarer kommt nach .kaputt. */
  function backup(): void {
    try {
      read(file);
    } catch {
      if (existsSync(file)) copy(file, `${file}.kaputt`); // vielleicht nur ein Tippfehler: von Hand zu retten
      return; // Sicherung bleibt
    }
    copy(file, bak);
  }

  /** Legt das letzte Layout in Version 1 einmalig als .v1 ab. Die .bak reicht nicht: Sie ist beim übernächsten Speichern überschrieben. */
  function keepV1(): void {
    if (existsSync(v1)) return;
    const found = [file, bak].find((f) => {
      try {
        const raw = json(f);
        return raw?.version === 1 && !!readLayout(raw);
      } catch {
        return false; // fehlt oder kaputt
      }
    });
    if (found) copy(found, v1);
  }

  let layout = load();
  let rev = randomUUID();
  return {
    template,
    get: () => layout,
    rev: () => rev,
    save(raw: unknown, baseRev: unknown) {
      const next = parseLayout(raw);
      if (baseRev !== rev) throw new LayoutConflictError('Layout wurde auf einem anderen Gerät geändert');
      mkdirSync(dirname(file), { recursive: true });
      keepV1();
      backup();
      writeFileSync(`${file}.tmp`, JSON.stringify(layoutToJson(next), null, 2));
      renameSync(`${file}.tmp`, file);
      layout = next;
      rev = randomUUID();
      return layout;
    },
    reset() {
      keepV1();
      backup();
      rmSync(file, { force: true });
      layout = template;
      rev = randomUUID();
      return layout;
    },
  };
}
