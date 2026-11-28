import type { ScanDraft } from '../scanState.js';

/**
 * Vergleichsbilder: Nach "Am PC einlesen" mit gelben Feldern nimmt der Server weitere Bilder desselben Scan-Panels
 * auf und liest sie genauso. Hier steht die Regel, welche gelben Felder des ersten Bilds (primär) dadurch grün
 * werden dürfen. Reine Funktion, ohne Bildschirm und Zustand (getestet in test/witness.test.mjs, gemessen mit
 * scripts/ocr-witness-eval.mjs an 11 echten Steinen mit je 4 Bildern).
 */

/** Was von einer Lesung (readScan) gebraucht wird. */
export interface WitnessRead {
  panelFound: boolean;
  draft: ScanDraft;
  marks: Record<string, 'check'>;
}

export interface WitnessOutcome {
  /** Markierungen des primären Bilds, die bleiben. */
  marks: Record<string, 'check'>;
  /** Felder, deren Markierung durch die Vergleichsbilder entfällt. */
  cleared: string[];
  /** Wie viele Vergleichsbilder gezählt haben (Panel gefunden, derselbe Stein). */
  counted: number;
}

const TOP_FIELDS = ['mass', 'resistance', 'resColor', 'instability', 'instColor', 'scu', 'gadget'] as const;
const PART_FIELD = /^parts\.(\d{1,2})\.(pct|ore|quality)$/;

/**
 * Wert eines Felds im Entwurf (Pfade wie in den Markierungen). undefined: Feld gibt es nicht (Zeile fehlt oder
 * unbekannter Pfad).
 */
export function fieldValue(draft: ScanDraft, key: string): string | undefined {
  if ((TOP_FIELDS as readonly string[]).includes(key)) {
    const v = draft[key as (typeof TOP_FIELDS)[number]];
    return typeof v === 'string' ? v : undefined;
  }
  const m = PART_FIELD.exec(key);
  if (!m) return undefined;
  const part = draft.parts[Number(m[1])];
  const v = part?.[m[2] as 'pct' | 'ore' | 'quality'];
  return typeof v === 'string' ? v : undefined;
}

/** Felder, die sich zwischen zwei Bildern desselben Steins nicht ändern (Resistenz/Instabilität schon: Module). */
const stableKeys = (d: ScanDraft) => ['mass', 'scu', ...d.parts.flatMap((_, i) => [`parts.${i}.pct`, `parts.${i}.ore`, `parts.${i}.quality`])];

/**
 * Derselbe Stein? Beide mit Panel, gleich viele Zeilen in der Zusammensetzung, in jeder Zeile dieselben Erze, wo
 * beide eins gelesen haben (ein verwackeltes Bild verliert sonst Zeilen, und alles darunter rutscht eine Zeile nach
 * oben), und
 * - kein unveränderliches Feld (Masse, SCU, jede Zeile mit Anteil/Erz/Qualität), das beide unmarkiert lesen, ist
 *   verschieden;
 * - mindestens eins davon lesen beide unmarkiert, nicht leer und gleich.
 * Sonst könnte ein anderer Stein mit ungelesenen Erzen und derselben Zeilenzahl zählen (der Nutzer zielt während
 * der Vergleichsbilder schon auf den nächsten Stein). Gemessen: Vergleichsbilder von jeweils einem anderen der 11
 * Steine bestätigten vorher 8 falsche Farben, so keine. Nur Masse/SCU/Anteile als Anker (Qualität und Erze sind in
 * einer Gegend oft gleich) wäre noch strenger, kostet aber fast drei Viertel der Bestätigungen.
 */
export function sameRock(a: WitnessRead, b: WitnessRead): boolean {
  if (!a.panelFound || !b.panelFound) return false;
  const pa = a.draft.parts;
  const pb = b.draft.parts;
  if (pa.length !== pb.length) return false;
  if (!pa.every((p, i) => !p.ore || !pb[i].ore || p.ore === pb[i].ore)) return false;
  let anchored = false;
  for (const k of stableKeys(a.draft)) {
    if (a.marks[k] || b.marks[k]) continue;
    const va = fieldValue(a.draft, k);
    const vb = fieldValue(b.draft, k);
    if (va !== vb) return false;
    if (va) anchored = true;
  }
  return anchored;
}

/** Wert und Farbe gehören zusammen: Grün heißt, die Ausrüstung hat den Wert schon geändert. */
const PARTNER: Record<string, string> = { resistance: 'resColor', resColor: 'resistance', instability: 'instColor', instColor: 'instability' };

/**
 * Gelbe Felder des primären Bilds mit Vergleichsbildern bestätigen. Eine Markierung auf Feld k entfällt nur, wenn
 * - mindestens ein gezähltes Vergleichsbild (derselbe Stein, siehe sameRock) k hat und NICHT markiert,
 * - ALLE gezählten Vergleichsbilder, die k unmarkiert haben, genau denselben Wert v lesen,
 * - das primäre Bild selbst ebenfalls v gelesen hat,
 * - v nicht leer ist,
 * - bei Resistenz/Instabilität und ihren Farben: diese Vergleichsbilder lesen auch das Partnerfeld (Wert bzw. Farbe)
 *   genau wie das primäre Bild.
 *
 * Warum das sicher ist: Eine unmarkierte Lesung im Vergleichsbild ist genauso verlässlich wie heute ein grüner Wert
 * aus einem einzigen Bild, und der primäre Wert muss mit ihr übereinstimmen. Die Regel vertraut also nie mehr als
 * einem normalen grünen Feld. Eine einfache Mehrheit wäre unsicher: Stein 1 hatte die Masse 8095 in zwei
 * verschiedenen Bildern als 8895 gelesen (beide Male gelb). Ohne den Vergleich mit dem eigenen Wert hat ein
 * Vergleichsbild mit verrutschten Zeilen (Zeilen im verwackelten Bild verloren) 3 falsche Erze bestätigt; die
 * Prüfung auf denselben Stein und auf den eigenen Wert verhindert das.
 *
 * Resistenz und Instabilität dürfen sich zwischen den Bildern ändern (Module: Stein 9 ging von 22 % weiß auf 16 %
 * grün). Dann unterscheiden sich die Werte und nichts wird bestätigt. Die Farbe allein reicht dabei nicht: Ist sie
 * im primären Bild unklar, steht dort die Vorgabe "weiß" (kein gelesener Wert), und ein Vergleichsbild nach dem
 * Abschalten des Moduls (22 % weiß) würde "16 % weiß" bestätigen. Deshalb muss auch der Partner gleich sein.
 * Werte werden nie aus Vergleichsbildern übernommen, es entfallen nur Markierungen. Unbekannte Felder bleiben immer
 * markiert.
 */
export function confirmByWitnesses(primary: WitnessRead, witnesses: WitnessRead[]): WitnessOutcome {
  const marks = { ...primary.marks };
  const counting = witnesses.filter((w) => sameRock(primary, w));
  const cleared: string[] = [];
  for (const key of Object.keys(primary.marks)) {
    const own = fieldValue(primary.draft, key);
    if (own === undefined || own === '') continue; // unbekanntes Feld oder nichts gelesen
    const clean = counting.filter((w) => !w.marks[key] && fieldValue(w.draft, key) !== undefined);
    if (clean.length === 0) continue;
    if (!clean.every((w) => fieldValue(w.draft, key) === own)) continue;
    const partner = PARTNER[key];
    if (partner && !clean.every((w) => fieldValue(w.draft, partner) === fieldValue(primary.draft, partner))) continue;
    delete marks[key];
    cleared.push(key);
  }
  return { marks, cleared, counted: counting.length };
}
