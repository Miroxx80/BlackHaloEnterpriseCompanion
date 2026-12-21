import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Logger } from '../../core/types.js';
import { anyToJson, isDeck, parseAnyLayout, readAnyLayout, type AnyLayout } from './deckLayout.js';
import { LayoutError, readLayout, text, type Layout } from './layout.js';

export class LayoutConflictError extends Error {}

/** Vorlage für „Standard“, für alle Profile gleich; eine alte `buttons`-Liste aus der Config ersetzt sie. Fehler werden geworfen. */
export function loadTemplate(moduleDir: string, legacyButtons: unknown): Layout {
  if (legacyButtons !== undefined) return readLayout({ version: 1, groups: [{ id: 'main', label: 'Knöpfe', code: 'KN', buttons: legacyButtons }] });
  return readLayout(JSON.parse(readFileSync(join(moduleDir, 'data', 'layouts', 'standard.json'), 'utf8')));
}

/** Name eines eigenen Layouts, ohne Leerraum am Rand. */
export function parseName(raw: unknown): string {
  try {
    return text(typeof raw === 'string' ? raw.trim() : raw, 'Name', 40);
  } catch (err) {
    throw new LayoutError((err as Error).message);
  }
}

/** name: fehlt beim Standard (die Datei bleibt ohne Namen), null = steht in der Datei. */
export function createLayoutStore(opts: { file: string; template: Layout; log: Logger; name?: string | null }) {
  const { file, template, log } = opts;
  const bak = `${file}.bak`;
  const v1 = `${file}.v1`;
  const json = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
  let name = opts.name ?? undefined;
  /** „Standard“ bleibt eine freie Fläche: Ältere Programmversionen könnten ein Deck dort nicht lesen. */
  function checkStandard(layout: AnyLayout): void {
    if (opts.name === undefined && isDeck(layout)) throw new LayoutError('„Standard“ kann kein Deck sein. Bitte ein eigenes Layout anlegen.');
  }
  const read = (f: string): { layout: AnyLayout; name?: string } => {
    const raw = json(f);
    const layout = readAnyLayout(raw);
    checkStandard(layout);
    return opts.name === undefined ? { layout } : { layout, name: parseName(raw.name) };
  };
  /** Über eine Zwischendatei: Ein Abbruch hinterlässt nie eine halbe Sicherung. */
  function copy(from: string, to: string): void {
    copyFileSync(from, `${to}.tmp`);
    renameSync(`${to}.tmp`, to);
  }

  function write(next: AnyLayout, nextName: string | undefined): void {
    const data = anyToJson(next);
    writeFileSync(`${file}.tmp`, JSON.stringify(nextName === undefined ? data : { version: next.version, name: nextName, ...data }, null, 2));
    renameSync(`${file}.tmp`, file);
  }

  /** Gespeichertes Layout; ist die Datei kaputt, gilt die Sicherung. Ohne Datei (auch nach dem Zurücksetzen) die Vorlage. */
  function load(): AnyLayout {
    if (!existsSync(file)) return template;
    for (const f of [file, bak]) {
      if (!existsSync(f)) continue;
      try {
        const found = read(f);
        if (f === bak) log.warn(`Es gilt die Sicherung ${bak}.`);
        name = found.name;
        return found.layout;
      } catch (err) {
        log.warn(`${f} ist ungültig (${(err as Error).message}).`);
      }
    }
    log.warn(opts.name === null ? `${file} bleibt liegen, das Layout fehlt in der Auswahl.` : `Statt ${file} gilt die Vorlage.`);
    return template;
  }

  /** Ist der gespeicherte Stand nutzbar? Ein unlesbarer kommt nach .kaputt. */
  function usable(): boolean {
    try {
      read(file);
      return true;
    } catch {
      if (existsSync(file)) copy(file, `${file}.kaputt`); // vielleicht nur ein Tippfehler: von Hand zu retten
      return false;
    }
  }

  /** Sichert den vorigen Stand als .bak, aber nur einen nutzbaren: Sonst ginge die gute Sicherung verloren. */
  function backup(): void {
    if (usable()) copy(file, bak);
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
    name: () => name,
    save(raw: unknown, baseRev: unknown) {
      const next = parseAnyLayout(raw);
      checkStandard(next);
      // Vor dem ersten Speichern steht hier nur die Vorlage
      if (existsSync(file) && isDeck(next) !== isDeck(layout)) throw new LayoutError('Deck und freie Fläche lassen sich nicht ineinander umwandeln. Bitte ein neues Layout anlegen.');
      if (baseRev !== rev) throw new LayoutConflictError('Layout wurde auf einem anderen Gerät geändert');
      mkdirSync(dirname(file), { recursive: true });
      keepV1();
      backup();
      write(next, name);
      layout = next;
      rev = randomUUID();
      return layout;
    },
    /** Ohne neue Revision: Wer gerade bearbeitet, kann weiter speichern. Ohne .bak: Dort bleibt das vorige Layout. */
    rename(next: string) {
      keepV1();
      usable();
      write(layout, next);
      name = next;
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
