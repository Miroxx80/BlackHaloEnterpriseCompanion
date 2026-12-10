/**
 * "Live lesen" des Scan-Panels: Welche Lesung kommt wann in die Felder? Reine Logik ohne Bildschirm und Server
 * (getestet in test/live-scan.test.mjs und, für Regel 7, test/live-power.test.mjs; gemessen an den 11 echten Steinen
 * aus test/fixtures/hud/witness/stones.json).
 *
 * Grundsatz wie beim Einlesen per Knopf: Ein grüner (unmarkierter) Wert darf nie falsch sein, im Zweifel gelb.
 *
 * Regeln:
 * 1. Übernommen wird nur ein stabiles Paar: zwei direkt aufeinanderfolgende Lesungen (verschiedene Bilder), beide mit
 *    Panel, derselbe Stein (sameRock aus witness.ts: gleiche Zeilen, kein sicher gelesener fester Wert verschieden,
 *    mindestens einer sicher gleich), dazu Resistenz/Instabilität und ihre Farben gleich, wo beide sie sicher lesen.
 *    Übernommen wird die neuere Lesung genau wie beim Knopf (gelb bleibt gelb); die ältere zählt als Vergleichsbild
 *    (confirmByWitnesses): Ein gelbes Feld wird nur grün, wenn die andere Lesung denselben Wert sicher gelesen hat.
 *    Warum nicht "alle Werte zweimal gleich": Gelbe Felder schwanken von Bild zu Bild (Masse 21188 als "21", "2119"),
 *    damit käme fast nie etwas an. Sicher gelesene Werte dürfen sich im Paar dagegen nie widersprechen.
 * 2. Neuer Stein: Ein stabiles Paar ersetzt die Felder ganz (auch Eingaben zum alten Stein), wenn es sich deutlich
 *    vom bisherigen Stein unterscheidet: ein fester Wert (Masse, SCU, Zusammensetzung) ist dort und jetzt sicher
 *    gelesen und verschieden (und beide Bilder des Paars lesen ihn gleich), oder mindestens zwei von Masse, SCU,
 *    Anteilen lesen beide neuen Bilder gleich und deutlich anders (gleich lang und mindestens zwei Ziffern verschieden;
 *    eine einzelne verlesene Ziffer wie 8095 -> 8895 oder eine verlorene Ziffer zählt nicht). Sonst bleibt der
 *    bisherige Stein (lieber zu lange alt als Eingaben des Nutzers zu verlieren).
 * 3. Derselbe Stein: nur Verbesserungen, nie ein Rückschritt. Ein gelbes Feld wird mit einem sicher gelesenen Wert
 *    grün, ein leeres gelbes Feld bekommt den (gelben) Wert. Ein grünes Feld ändert sich nur bei Resistenz/
 *    Instabilität (Module verändern sie am Stein), und nur wenn Wert und Farbe in beiden Bildern sicher gleich gelesen
 *    sind. Felder, die der Nutzer für diesen Stein getippt oder bestätigt hat, bleiben immer unberührt.
 *    Ein grünes Resistenz-/Instabilitätsfeld, dessen Wert oder Farbe das Paar in beiden Bildern sicher anders liest,
 *    wird gelb (auch wenn der neue Wert selbst nur gelb gelesen ist: Modul am Stein, Wert knapp gelesen).
 *    Strenger, wenn das Bild sich seit der vorigen Lesung geändert hat oder gerade bewegt (next mit moved, z. B. Werte
 *    zählen beim Einblenden hoch): Dann bildet die Lesung nur ein Paar, wenn sie jeden sicher gelesenen Wert genauso
 *    liest wie die vorige (sureAgree). Sonst könnten zwei Zwischenstände ein Paar bilden und einer davon grün werden.
 * 4. Kein Panel: nichts ändern (Werte bleiben stehen).
 * 5. Erster Stein (nach dem Start oder "Scan leeren") mit Eingaben des Nutzers: Widerspricht das Paar ihnen deutlich,
 *    ersetzt es alles (wie Regel 2); sonst bleiben sie, grün aber nur, wo das Paar denselben Wert liest (first()).
 * 6. Mit Zeiten (next mit at, so in index.ts): Ein Paar zählt erst, wenn die Werte seit PAIR_HOLD_MS gleich gelesen
 *    werden (die Lesungen seit der ersten, die so las, bilden lauter Paare; gemessen von Beginn zu Beginn der
 *    Lesungen). Bleibt beim Einblenden ein Zwischenstand eine Weile stehen (das Bild ändert sich dann zwischen zwei
 *    Lesungen nicht, moved hilft nicht), lesen zwei Lesungen kurz hintereinander denselben Zwischenstand; ohne diese
 *    Regel wurde er grün. Ein Zwischenstand, der länger als PAIR_HOLD_MS steht, ist vom Endwert nicht zu unterscheiden
 *    (wie beim alten Takt, der alle ~3,3 s las).
 *    Dazu je Feld: Grün wird ein Wert aus dem Paar nur, wenn alle Lesungen seit PAIR_HOLD_MS ihn genauso (auch gelb)
 *    gelesen haben, sonst bleibt er gelb. Die Kette allein reicht nicht: Lesen Bilder fast alles gelb, bilden auch
 *    zwei Zwischenstände ein Paar (gleiche sichere Werte gibt es dann kaum), und ein Wert der letzten Stufe, den erst
 *    die letzten beiden Lesungen (1,5 s auseinander) sicher lasen, wurde grün.
 * 7. Leistung "Power" (seit 0.3.11, Mining 0.4.0; Standard ist "Sparsam" = Regeln 1–6 wie bisher): eine Anzeige-Schicht
 *    über derselben Abstimmung (nextPower). Grün entsteht weiter nur über Regel 1–6 (decide); die Schicht macht Felder
 *    nur gelb oder ändert Werte gelber Felder:
 *    - Vorschau: Nach einer gemeldeten Änderung, die nicht sicher derselbe Stein ist (sameRockStrict) und deutlich anders
 *      als die grünen Felder liest (clearlyOther) oder eine andere Zeilenzahl hat, beim ersten Stein, oder wenn zwei
 *      Lesungen ohne Meldung ein Paar bilden und beide deutlich anders sind als die grünen Felder (der Detektor hat den
 *      Wechsel übersehen): Alle Felder ohne Eingabe zeigen die Lesung, alle gelb. Der bisherige Stein (für Regel 2)
 *      bleibt, bis die Abstimmung entscheidet. Eine gemeldete Lesung ohne sicheren Zahlenanker, die nichts deutlich
 *      anders liest, ist keine Vorschau, sondern P (Bugtest 0.3.11: sonst begann jede Meldung bei schwachen Lesungen eine
 *      Vorschau, die nach Regel 5 als "neuer Stein" endete; neue Kennung, Fehlalarm-Bremse ausgehebelt).
 *    - Zurück zum Stein: Liest während einer Vorschau eine Lesung sicher den bisherigen Stein (sameRockStrict), oder
 *      endet die Vorschau im unklar-Pfad ohne Hinweis auf einen anderen Stein, kommt der Stand von vor der Vorschau
 *      zurück (mit Kennung; Eingaben seit der Vorschau bleiben), danach P (grün bleibt nur, was die Lesung sicher gleich
 *      liest, auch Resistenz/Instabilität: sameRockStrict hält auch ähnliche Steine für denselben). Sonst blieben
 *      nach einem kurzen Blick auf Stein B dessen Zeilen gelb auf A stehen (Bugtest 0.3.11).
 *    - Y: Eingaben bleiben bei einer Vorschau stehen, werden aber vorläufig gelb (provisional). Die Abstimmung sieht sie
 *      ohne diese Markierung; bestätigt sie denselben Stein (Regel 3) oder entscheidet sie nach Regel 5, gelten deren
 *      Markierungen (die Eingabe wird wieder grün).
 *    - K: Ersetzt wird wie bisher nur mit Paar-Beleg (Regel 2). Während einer Vorschau gehören Eingaben von davor zum
 *      alten Stein (ersetzt wie in Sparsam), Eingaben seit der Vorschau zum neuen: Regel 5 behält sie dort immer (gelb,
 *      wo das Paar anders liest), auch bei deutlichem Widerspruch (der Nutzer hat sie für den gezeigten Stein getippt).
 *      Außerhalb einer Vorschau zählt mit Eingaben als Beleg nur, was der bisherige Stein sicher gelesen hatte (seine
 *      gelben Zahlen leer), oder eine andere Zeilenzahl / ein sicher anderer fester Wert in beiden Lesungen des Paars
 *      (sameRock): Gelbe Zahlen eines verlesenen Paars (Stein10: Masse "19") ließen sonst ein späteres Paar desselben
 *      Steins "deutlich anders" lesen, und die Eingabe ging verloren. Der Stein für Regel 2 kommt nur aus Lesungen, nie
 *      aus Eingaben (bis zum Bugtest 0.3.11 galt eine von Regel 5 behaltene Eingabe als sicher gelesen; das nächste Paar
 *      las dann "sicher anders" und ersetzte sie).
 *    - P: Gemeldete Änderung ohne Vorschau: Grüne Felder (Masse, SCU, Zusammensetzung), die die Lesung nicht sicher
 *      gleich liest, werden gelb (mit dem Wert der Lesung). Resistenz/Instabilität bei sicher demselben Stein nur, wenn
 *      die Lesung Wert oder Farbe sicher anders liest (Module ändern sie), ohne sicheren Zahlenanker wie die Zahlen.
 *      Ohne Anker läuft der Burst weiter (vielleicht ein ähnlicher Stein); die Bremse (livePacing.ts) begrenzt das.
 *    - Gelbe Felder ohne Eingabe zeigen den Wert der letzten Lesung (beim Hochzählen sichtbar, "Flackern"); während einer
 *      Vorschau ohne Zeilen-Eingabe auch deren Zeilen.
 *    - Während einer Vorschau entscheidet ein Paar, das nicht sicher derselbe Stein ist, nach Regel 5 (statt "unklar"),
 *      wenn es einen Hinweis auf einen anderen Stein gibt (sonst zurück zum Stein).
 *    - Kennung: index.ts gibt der Vorschau eine eigene Kennung und behält sie bei der Übernahme (Eingaben während der
 *      Vorschau gehören dazu; Eingaben zum alten Stein lehnt der Server ab).
 *    - Umschalten auf Sparsam während einer Vorschau gilt erst, wenn die Vorschau endet.
 *    Die Schicht arbeitet nur mit Zeiten (at); ohne at gilt immer Sparsam.
 */
import type { ScanDraft } from './scanState.js';
import type { LiveMode } from './livePacing.js';
import { confirmByWitnesses, fieldValue, sameRock, type WitnessRead } from './ocr/witness.js';

/** Eine Lesung des Scan-Panels (aus readScan): Panel gefunden?, Werte, gelbe Felder. */
export type LiveRead = WitnessRead;

/** Was der Nutzer für den aktuellen Stein selbst getan hat. */
export interface UserTouch {
  /** Felder (Pfade wie in den Markierungen), die er getippt oder gewählt hat. */
  fields: Set<string>;
  /** Zeilen hinzugefügt oder entfernt: Die Zusammensetzung gehört ihm. */
  rows: boolean;
  /** "Alles geprüft" oder ganzen Scan ersetzt: nichts mehr ändern. */
  all: boolean;
}

const noTouch = (): UserTouch => ({ fields: new Set(), rows: false, all: false });

const TOP = ['mass', 'resistance', 'resColor', 'instability', 'instColor', 'scu'] as const;
const PART_FIELDS = ['pct', 'ore', 'quality'] as const;
/** Wert und Farbe gehören zusammen (wie in witness.ts). */
const PAIRS = [
  ['resistance', 'resColor'],
  ['instability', 'instColor'],
] as const;

const partKeys = (d: ScanDraft) => d.parts.flatMap((_, i) => PART_FIELDS.map((f) => `parts.${i}.${f}`));

/** Wert eines Felds setzen (Pfade wie in den Markierungen). */
function setField(d: ScanDraft, key: string, value: string) {
  const m = /^parts\.(\d{1,2})\.(pct|ore|quality)$/.exec(key);
  if (m) {
    const p = d.parts[Number(m[1])];
    if (p) p[m[2] as (typeof PART_FIELDS)[number]] = value;
    return;
  }
  if (key === 'resColor' || key === 'instColor') d[key] = value as ScanDraft['resColor'];
  else if (key === 'mass' || key === 'resistance' || key === 'instability' || key === 'scu') d[key] = value;
}

/** Feld in beiden Lesungen sicher (unmarkiert), nicht leer und gleich gelesen? */
const sureTwice = (a: LiveRead, b: LiveRead, key: string) => {
  const v = fieldValue(b.draft, key);
  return !a.marks[key] && !b.marks[key] && v !== undefined && v !== '' && fieldValue(a.draft, key) === v;
};

/** Regel 1: Zwei aufeinanderfolgende Lesungen bilden ein stabiles Paar? */
export function stablePair(prev: LiveRead, latest: LiveRead): boolean {
  if (!sameRock(prev, latest)) return false;
  for (const k of ['resistance', 'resColor', 'instability', 'instColor']) {
    if (!prev.marks[k] && !latest.marks[k] && fieldValue(prev.draft, k) !== fieldValue(latest.draft, k)) return false;
  }
  return true;
}

/**
 * Liest b jeden Wert, den es sicher (unmarkiert, nicht leer) gelesen hat, genauso wie a (gleiche Zeilen)? Dann steht
 * jeder Wert, der aus einem Paar (a, b) grün werden kann, in beiden Bildern gleich.
 */
export function sureAgree(a: LiveRead, b: LiveRead): boolean {
  if (a.draft.parts.length !== b.draft.parts.length) return false;
  return [...TOP, ...partKeys(b.draft)].every((k) => {
    const v = fieldValue(b.draft, k);
    return !!b.marks[k] || !v || fieldValue(a.draft, k) === v;
  });
}

/** Lesung eines stabilen Paars: die neuere, ihre gelben Felder mit der älteren als Vergleichsbild bestätigt. */
function pairReading(prev: LiveRead, latest: LiveRead): LiveRead {
  return { panelFound: true, draft: structuredClone(latest.draft), marks: confirmByWitnesses(latest, [prev]).marks };
}

/**
 * Deutlich verschieden (nicht nur verlesen)? Beide mindestens zwei Zeichen lang und
 * - gleich lang mit mindestens zwei verschiedenen Stellen (eine verlesene Ziffer wie 8095 -> 8895 zählt nicht), oder
 * - verschieden lang und schon die ersten beiden Zeichen verschieden (31193 gegen 7479). Eine verlorene oder
 *   zusätzliche Ziffer ("2119" oder "21" statt "21188") zählt nicht.
 */
export function clearlyDiffer(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b || a.length < 2 || b.length < 2) return false;
  if (a.length !== b.length) return a.slice(0, 2) !== b.slice(0, 2);
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  return diff >= 2;
}

/** Zahlenfelder, die am Stein fest sind: Masse, SCU, Anteile, Qualität der Erz-Zeilen (nicht Inert). */
const numberKeys = (d: ScanDraft) => [
  'mass',
  'scu',
  ...d.parts.flatMap((p, i) => [`parts.${i}.pct`, ...(p.ore === 'inert' ? [] : [`parts.${i}.quality`])]),
];

/** Felder, die beide Lesungen des Paars gleich (nicht leer) gelesen haben und die deutlich anders sind als bei rock. */
function clearDifferences(rock: LiveRead, prev: LiveRead, latest: LiveRead): number {
  // Andere Zeilenzahl: Anteile und Qualitäten lassen sich nicht zeilenweise vergleichen, nur Masse und SCU
  const keys = rock.draft.parts.length === latest.draft.parts.length ? numberKeys(latest.draft) : ['mass', 'scu'];
  return keys.filter((k) => fieldValue(latest.draft, k) === fieldValue(prev.draft, k) && clearlyDiffer(fieldValue(latest.draft, k), fieldValue(rock.draft, k))).length;
}

/**
 * Regel 2: Zeigt das stabile Paar (prev, latest) sicher einen anderen Stein als rock (bisheriger Stein, wie gelesen)?
 * Nur Masse, SCU und Zusammensetzung (fest am Stein); Resistenz und Instabilität ändern Module.
 */
export function rockChanged(rock: LiveRead, prev: LiveRead, latest: LiveRead): boolean {
  const rowsSame = rock.draft.parts.length === latest.draft.parts.length;
  const fixed = ['mass', 'scu', ...(rowsSame ? partKeys(latest.draft) : [])];
  for (const k of fixed) {
    const a = fieldValue(rock.draft, k);
    const b = fieldValue(latest.draft, k);
    // Beide Bilder des Paars lesen den neuen Wert gleich: Sonst könnte das Paar aus der letzten Lesung des alten und
    // der ersten des neuen Steins bestehen (fast alles gelb, sameRock), und ein Zwischenstand beim Einblenden würde grün.
    if (!rock.marks[k] && !latest.marks[k] && a && b && a !== b && fieldValue(prev.draft, k) === b) return true;
  }
  return clearDifferences(rock, prev, latest) >= 2;
}

/**
 * Sicher derselbe Stein (Voraussetzung, um Felder zu verbessern)? Strenger als sameRock: Der gemeinsame sichere Anker
 * muss eine Zahl sein (Masse, SCU, Anteil, Qualität einer Erz-Zeile; "Inert" in der letzten Zeile haben fast alle
 * Steine), und keine Zahl des Paars ist deutlich anders. Gemessen: Mit sameRock allein galt an den echten Steinen ein
 * anderer Stein (gleiche Zeilenzahl, Erze dort ungelesen, gemeinsam nur "Inert") als derselbe, und eine Qualität des
 * neuen Steins wurde beim alten grün.
 */
export function sameRockStrict(rock: LiveRead, prev: LiveRead, latest: LiveRead): boolean {
  if (!sameRock(rock, latest)) return false;
  const anchored = numberKeys(latest.draft).some((k) => {
    const v = fieldValue(latest.draft, k);
    return !rock.marks[k] && !latest.marks[k] && !!v && fieldValue(rock.draft, k) === v;
  });
  return anchored && clearDifferences(rock, prev, latest) === 0;
}

/**
 * Eine einzelne Lesung deutlich ein anderer Stein als rock (wie Regel 2, aber ohne Paar)? Ein fester Wert (Masse, SCU,
 * Zusammensetzung) in beiden sicher gelesen und verschieden, oder zwei Zahlen deutlich anders. Nur für die Anzeige in
 * Power (Vorschau), nie für Grün oder Ersetzen.
 */
function clearlyOther(rock: LiveRead, read: LiveRead): boolean {
  const rowsSame = rock.draft.parts.length === read.draft.parts.length;
  const fixed = ['mass', 'scu', ...(rowsSame ? partKeys(read.draft) : [])];
  for (const k of fixed) {
    const a = fieldValue(rock.draft, k);
    const b = fieldValue(read.draft, k);
    if (!rock.marks[k] && !read.marks[k] && a && b && a !== b) return true;
  }
  return clearDifferences(rock, read, read) >= 2;
}

/** So viele stabile Paare hintereinander, die nicht sicher zum bisherigen Stein gehören, ersetzen ihn (nur ohne Eingaben). */
export const UNCLEAR_REPLACE = 2;

/**
 * So lange (ms, Beginn zu Beginn) müssen die Lesungen einer Kette dieselben Werte lesen, bevor ein Paar zählt (Regel 6).
 * Wie der Abstand der Lesungen bis Mining 0.3.0 (~3,3 s), knapp darunter: Zwischenstände bis ~3 s werden nie grün.
 */
export const PAIR_HOLD_MS = 3000;

/** Ergebnis einer Lesung für die Felder. */
export type LiveStep =
  /** Nichts ändern. why: kein Panel, wartet (noch kein stabiles Paar), unklar (nicht sicher derselbe Stein), gleich. */
  | { kind: 'none'; why: 'kein Panel' | 'wartet' | 'unklar' | 'gleich' }
  /**
   * Neuer Stein: scan übernehmen (neue Kennung). Meist die Lesung des Paars; gab es noch keinen Stein und hat der
   * Nutzer schon etwas eingetragen, bleibt das erhalten.
   */
  | { kind: 'new'; read: LiveRead; scan: ScanDraft }
  /** Derselbe Stein: diese Felder verbessert (scan: neuer Stand der Felder). */
  | { kind: 'update'; scan: ScanDraft; changed: string[] }
  /**
   * Power (Regel 7): nur Anzeige (gelbe Werte, vorläufig gelbe Eingaben, P), keine neue Kennung. fresh: Vorschau eines
   * vermutlich neuen Steins (alle Felder ohne Eingabe gelb). why: was die Abstimmung zu dieser Lesung sagte.
   */
  | { kind: 'preview'; scan: ScanDraft; changed: string[]; fresh: boolean; why: 'wartet' | 'unklar' | 'gleich' | 'kein Panel' };

/** Power: Kennzahlen der letzten Lesung für Takt und Log (Sparsam: immer leer). */
export interface PowerInfo {
  /** Ein Feld ohne Eingabe ist noch gelb (weiterlesen lohnt). */
  more: boolean;
  /** So viele Felder ohne Eingabe wurden mit dieser Lesung grün (vorher gelb, leer oder ein anderer Wert). */
  greened: number;
  /** Die Abstimmung kam bis zum Paar (Grün war möglich), also nicht "wartet". */
  greenable: boolean;
  /** Ergebnis war eine Vorschau (nur Anzeige). */
  shown: boolean;
  /** ... eines vermutlich neuen Steins. */
  fresh: boolean;
  /**
   * Ein neuer Stein wurde übernommen, und zwar nach Regel 2 oder als erster Stein (nicht nach Regel 5 im unklar-Pfad
   * einer Vorschau). Nur das löst die Fehlalarm-Bremse des Bursts (livePacing.ts burstMisses).
   */
  newRock: boolean;
  /** Ein Feld ohne Eingabe ist grün (der Stein hat schon Grün). */
  anyGreen: boolean;
}

const noPower = (): PowerInfo => ({ more: false, greened: 0, greenable: false, shown: false, fresh: false, newRock: false, anyGreen: false });

const keysOf = (d: ScanDraft) => [...TOP, ...partKeys(d)];
const COLOR_KEYS = new Set(['resColor', 'instColor']);

/**
 * Zustand des Live-Lesens: letzte Lesung (für das Paar), bisheriger Stein (wie gelesen, für Regel 2), was zuletzt in
 * die Felder geschrieben wurde (um Änderungen des Nutzers zu erkennen) und was der Nutzer selbst getan hat.
 */
export class LiveScanVoter {
  private prev: LiveRead | null = null;
  /** Bisheriger Stein, wie gelesen (sicher gelesene Werte sammeln sich an). null: noch keiner. */
  private rock: LiveRead | null = null;
  /** Stand der Felder, wie zuletzt hier geschrieben (mit Markierungen). */
  private written: ScanDraft | null = null;
  /** Stabile Paare hintereinander, die nicht sicher zum bisherigen Stein gehören. */
  private unclear = 0;
  /** Beginn der ersten Lesung der Kette (Lesungen, die je mit der vorigen ein Paar bilden), Regel 6; null: keine. */
  private since: number | null = null;
  /** Je Feld: Wert und Beginn der ersten Lesung, seit der jede Lesung ihn genauso las (Regel 6). */
  private seen = new Map<string, { v: string; at: number }>();
  touched: UserTouch = noTouch();
  /** Leistung (Standard sparsam: Regeln 1–6 wie bis 0.3.10). */
  private mode: LiveMode = 'sparsam';
  /** Power: Die Felder zeigen eine Vorschau (neuer Stein vermutet, von der Abstimmung noch nicht entschieden). */
  private previewing = false;
  /** Power (Y): Eingaben, die eine Vorschau vorläufig gelb gemacht hat (Wert unverändert). */
  private provisional = new Set<string>();
  /** Power (K): was der Nutzer seit Beginn der Vorschau getan hat (gehört zum neuen Stein). */
  private touchedPreview: UserTouch = noTouch();
  /** decide ging bis zu first oder merge (Stein entschieden, auch wenn sich nichts ändert). */
  private resolved = false;
  /** decide endete in first (Regel 5) im unklar-Pfad einer Vorschau (kein Beleg nach Regel 2). */
  private viaUnclear = false;
  /** Power: decide sagt "zurück zum bisherigen Stein" (Vorschau endet ohne neuen Stein). */
  private backToRock = false;
  /** Power: Stand der Felder vor der Vorschau (für "zurück zum Stein"). */
  private saved: ScanDraft | null = null;
  /** Umschalten auf Sparsam während einer Vorschau: gilt, sobald sie endet. */
  private pendingMode: LiveMode | null = null;
  /** Power: Kennzahlen der letzten Lesung (Takt, Zeitleiste). */
  power: PowerInfo = noPower();

  /**
   * Leistung umschalten (zur Laufzeit). Das Paar beginnt neu. Läuft eine Vorschau (Power), gilt Sparsam erst, wenn sie
   * endet (Übernahme, zurück zum Stein, Felder geleert): Sparsam kennt weder vorläufig gelbe Eingaben noch Eingaben
   * seit der Vorschau, beides blieb sonst falsch stehen (Eingabe dauerhaft gelb, B-Zeilen auf A, Eingabe zu B ersetzt).
   */
  setMode(mode: LiveMode) {
    if (this.previewing && mode !== 'power') {
      this.pendingMode = mode;
      return;
    }
    this.pendingMode = null;
    if (mode === this.mode) return;
    this.mode = mode;
    this.forgetPair();
    this.endPreview();
    this.power = noPower();
  }

  get liveMode(): LiveMode {
    return this.mode;
  }

  /** Power: Die Felder zeigen gerade eine Vorschau (index.ts: vorläufige Kennung). */
  get inPreview(): boolean {
    return this.previewing;
  }

  /** Vorschau abgeschlossen (Abstimmung entschieden, Stein übernommen oder Felder geleert). */
  private endPreview() {
    this.previewing = false;
    this.provisional.clear();
    this.touchedPreview = noTouch();
    this.saved = null;
    if (this.pendingMode) {
      this.mode = this.pendingMode;
      this.pendingMode = null;
    }
  }

  /** Lässt sich der Stand von vor der Vorschau wiederherstellen (Eingaben seit der Vorschau passen hinein)? */
  private canRestore(current: ScanDraft): boolean {
    const tp = this.touchedPreview;
    const s = this.saved;
    if (!s || tp.all || tp.rows) return false;
    return [...tp.fields].every((k) => fieldValue(current, k) === undefined || fieldValue(s, k) !== undefined);
  }

  /** Zurück zum Stand von vor der Vorschau (Eingaben seit der Vorschau bleiben, mit ihren Markierungen). Beendet sie. */
  private restore(current: ScanDraft): ScanDraft {
    const out: ScanDraft = { ...structuredClone(this.saved!), marks: { ...(this.saved!.marks ?? {}) } };
    for (const k of this.touchedPreview.fields) {
      const v = fieldValue(current, k);
      if (v === undefined || fieldValue(out, k) === undefined) continue;
      setField(out, k, v);
      if (current.marks?.[k]) out.marks![k] = 'check';
      else delete out.marks![k];
    }
    this.endPreview();
    return out;
  }

  /** Paar vergessen (Live aus/an, andere Texterkennung: Lesungen zweier Erkennungen nicht mischen). */
  forgetPair() {
    this.prev = null;
    this.unclear = 0;
    this.since = null;
    this.seen.clear();
  }

  /** Ab dann (Beginn einer Lesung) kann ein Paar zählen (Regel 6); null: unbekannt (keine Kette mit Zeit). */
  get pairFrom(): number | null {
    return this.since === null ? null : this.since + PAIR_HOLD_MS;
  }

  /** Felder geleert: Der nächste stabile Stein wird wieder ganz übernommen. */
  clearRock() {
    this.rock = null;
    this.written = null;
    this.unclear = 0;
    this.touched = noTouch();
    this.endPreview();
  }

  /**
   * Lesung, die gerade in die Felder kam (per Knopf eingelesen oder hier als neuer Stein): ab jetzt der aktuelle
   * Stein. keepTouched: Eingaben des Nutzers gelten weiter für diesen Stein (erster Stein nach dem Leeren).
   */
  adopt(read: LiveRead, written: ScanDraft, keepTouched = false) {
    this.rock = structuredClone(read);
    this.written = structuredClone(written);
    this.unclear = 0;
    if (!keepTouched) this.touched = noTouch();
    this.endPreview();
  }

  /**
   * Befehle eines Geräts (schon geprüft und angewendet, siehe scanState.apply) merken: getippte Felder, Zeilen,
   * "Alles geprüft", Ersetzen; "Scan leeren" beginnt von vorn. sample: Kennung des Scans vor den Befehlen.
   */
  userOps(ops: unknown[], sample?: string) {
    let open = sample;
    for (const raw of ops) {
      const op = (raw ?? {}) as Record<string, unknown>;
      // Power: Während einer Vorschau gehört alles, was der Nutzer tut, auch zum (vermutlich) neuen Stein (K)
      const touch = this.previewing ? [this.touched, this.touchedPreview] : [this.touched];
      if (op.op === 'set' && typeof op.field === 'string') {
        for (const t of touch) t.fields.add(op.field);
        this.provisional.delete(op.field);
      } else if (op.op === 'part' && typeof op.field === 'string') {
        const k = `parts.${String(op.index)}.${op.field}`;
        for (const t of touch) t.fields.add(k);
        this.provisional.delete(k);
      } else if (op.op === 'addPart' || op.op === 'removePart') for (const t of touch) t.rows = true;
      else if (op.op === 'replace') {
        for (const t of touch) t.all = true;
        this.provisional.clear();
      } else if (op.op === 'reset') {
        this.clearRock();
        open = undefined;
      } else if (op.op === 'unmark') {
        // Wie scanState: Bestätigung für einen anderen Scan ändert nichts
        const s = op.sample === '' ? undefined : op.sample;
        if ('sample' in op && s !== open) continue;
        for (const t of touch) t.all = true;
        this.provisional.clear();
        open = undefined;
      }
    }
  }

  /**
   * Liest read dasselbe wie die letzte Lesung? Beide ohne Panel, oder: gleiche Zeilen, jeder sicher gelesene Wert in
   * beiden gleich, mindestens eine Zahl sicher gelesen und keine Zahl deutlich anders (clearlyDiffer, auch gelbe: ein
   * ähnlicher Stein unterscheidet sich oft nur in gelb gelesenen Zahlen und braucht dann den unklar-Pfad). Nur für den
   * Takt: Eine Lesung wegen einer Änderung, die dasselbe liest, war ein Fehlalarm des Detektors. Vor next aufrufen.
   */
  repeats(read: LiveRead): boolean {
    const prev = this.prev;
    if (!prev || prev.panelFound !== read.panelFound) return false;
    if (!read.panelFound) return true;
    const keys = numberKeys(read.draft);
    const anchored = keys.some((k) => !read.marks[k] && !!fieldValue(read.draft, k));
    return anchored && sureAgree(prev, read) && sureAgree(read, prev) && !keys.some((k) => clearlyDiffer(fieldValue(prev.draft, k), fieldValue(read.draft, k)));
  }

  /** Gehört die Lesung zum aktuellen Stein? (nur für die Anzeige "übernommen") */
  isCurrentRock(read: LiveRead): boolean {
    return this.rock !== null && sameRock(this.rock, read);
  }

  /** Hat der Nutzer am aktuellen Stein etwas getippt, gewählt oder bestätigt? */
  private userWorked(current: ScanDraft): boolean {
    const t = this.touched;
    if (t.all || t.rows || t.fields.size) return true;
    const w = this.written;
    if (!w) return false;
    if (w.parts.length !== current.parts.length) return true;
    return [...TOP, ...partKeys(current)].some((k) => fieldValue(current, k) !== fieldValue(w, k) || (w.marks?.[k] && !current.marks?.[k]));
  }

  /**
   * Neue Lesung. current: Felder, wie sie jetzt auf dem Server stehen (mit Eingaben der Geräte). moved: Das Bild hat
   * sich seit der vorigen Lesung geändert oder stand nicht still (oder das ist unbekannt); dann gilt für das Paar
   * zusätzlich sureAgree (Regel 1). at: Beginn der Lesung (ms, monotone Uhr); damit gilt Regel 6 (ohne: nicht, nur für
   * Tests der übrigen Regeln). Bei 'new' muss der Aufrufer die Lesung übernehmen und danach adopt aufrufen; bei
   * 'update' den neuen Stand übernehmen; bei 'preview' (nur Power) den Stand anzeigen (ohne neue Kennung).
   * reported: Der Änderungsdetektor meldete vor dieser Lesung eine Änderung (nur Power: Vorschau, P).
   */
  next(read: LiveRead, current: ScanDraft, moved = false, at?: number, reported = false): LiveStep {
    if (this.mode !== 'power' || at === undefined) {
      this.power = noPower();
      return this.decide(read, current, moved, at, false);
    }
    return this.nextPower(read, current, moved, at, reported);
  }

  /**
   * Abstimmung (Regeln 1–6). power: Änderungen in Power (Regel 7): Regel 2 während einer Vorschau mit den Eingaben seit
   * der Vorschau (K), unklar während einer Vorschau nach Regel 5, "gleich" im unklar-Pfad auch mit gleichen
   * Markierungen. Mit power = false genau die Abstimmung bis 0.3.10.
   */
  private decide(read: LiveRead, current: ScanDraft, moved: boolean, at: number | undefined, power: boolean): LiveStep {
    this.resolved = false;
    this.viaUnclear = false;
    this.backToRock = false;
    const prev = this.prev;
    this.prev = read;
    if (!read.panelFound) {
      this.since = null;
      this.seen.clear();
      return { kind: 'none', why: 'kein Panel' };
    }
    if (at !== undefined) this.see(read, at);
    if (!prev || !stablePair(prev, read) || (moved && !sureAgree(prev, read))) {
      // Neue Kette ab dieser Lesung
      this.since = at ?? null;
      return { kind: 'none', why: 'wartet' };
    }
    // Regel 6: Werte noch nicht lange genug gleich (z. B. ein stehender Zwischenstand beim Einblenden)
    if (at !== undefined) {
      this.since ??= at;
      if (at - this.since < PAIR_HOLD_MS) return { kind: 'none', why: 'wartet' };
    }
    const pair = pairReading(prev, read);
    if (at !== undefined) this.holdYoung(pair, at);
    if (!this.rock || !this.written) {
      this.resolved = true;
      return this.first(current, pair, prev, read);
    }
    if (rockChanged(this.rock, prev, read)) {
      // Power mit Eingaben: Regel 2 ersetzt sie nur über sicher gelesene Werte des bisherigen Steins. Gelbe Zahlen des
      // übernommenen Paars können verlesen sein (Stein10: Masse "19", Qualitäten eine Zeile verrutscht); dagegen las ein
      // späteres Paar desselben Steins "deutlich anders", und die Eingabe ging verloren (Simulation: 1–5/220 je Lage).
      // Andere Zeilenzahl oder ein sicher gelesener fester Wert anders (sameRock, in beiden Lesungen des Paars) zählt
      // ebenfalls als sicherer Beleg (Bild A/B der App-Tests: 3 gegen 4 Zeilen, Masse von B nur gelb gelesen).
      if (power && this.previewing) {
        // K: Eingaben von vor der Vorschau gehören zum alten Stein (ersetzt wie in Sparsam: Regel 2 mit dem ganzen
        // Stein), die seit der Vorschau zum neuen (Regel 5 behält sie). Bis zum Bugtest 0.3.11 galt hier der Schutz unten
        // auch für Eingaben von davor: Eine Eingabe zum alten Stein wanderte so auf einen deutlich anderen Stein.
        this.touched = this.touchedPreview;
        this.resolved = true;
        return this.first(current, pair, prev, read, true);
      }
      const sureRock = power ? this.sureRock(this.rock) : this.rock;
      const sure = !power || !this.userWorked(current) || rockChanged(sureRock, prev, read) || (!sameRock(sureRock, prev) && !sameRock(sureRock, read));
      if (sure) return this.replace(pair);
    }
    if (sameRockStrict(this.rock, prev, read)) {
      this.unclear = 0;
      this.resolved = true;
      return this.merge(current, pair, prev, read);
    }
    // Weder sicher derselbe noch sicher ein anderer Stein. Ohne Eingaben des Nutzers ersetzt eine wiederholt so
    // gelesene Lesung die alte (es geht nichts verloren, die neue ist so gültig wie ein Knopfdruck); mit Eingaben
    // bleibt der Stein, bis Regel 2 sicher greift.
    // Nur bei einem Hinweis auf einen anderen Stein (eine Zahl deutlich anders, Zeilen oder Erze passen nicht), nicht
    // bloß weil gerade kein sicherer Zahlenanker gelesen wurde (sonst ersetzte eine schwächere Lesung desselben Steins).
    const hint = clearDifferences(this.rock, prev, read) > 0 || !sameRock(this.rock, read);
    if (!hint) this.unclear = 0;
    if (!hint || ++this.unclear < UNCLEAR_REPLACE || this.userWorked(current)) {
      // Power: Die Vorschau zeigt schon die Werte der Lesung (gelb); "unklar" ließe sie dauerhaft gelb stehen. Mit einem
      // Hinweis auf einen anderen Stein: Regel 5 (Eingaben bleiben, gelb wo das Paar anders liest). Ohne Hinweis zurück
      // zum bisherigen Stein (nextPower, danach P): Bis zum Bugtest 0.3.11 endete hier auch eine Meldung auf demselben
      // Stein (schwache Lesung, kein Zahlenanker) als neuer Stein mit neuer Kennung.
      if (power && this.previewing) {
        if (!hint && this.canRestore(current)) {
          this.backToRock = true;
          return { kind: 'none', why: 'unklar' };
        }
        this.resolved = true;
        this.viaUnclear = true;
        return this.first(current, pair, prev, read, true);
      }
      return { kind: 'none', why: 'unklar' };
    }
    // Liest das Paar dieselben Werte wie die Felder, bringt Ersetzen nichts (nur eine neue Kennung). Power: Gelbe Felder
    // zeigen dort die Werte der letzten Lesung, also auch die Markierungen vergleichen
    const w = this.written;
    const same =
      w.parts.length === pair.draft.parts.length &&
      [...TOP, ...partKeys(w)].every((k) => fieldValue(w, k) === fieldValue(pair.draft, k) && (!power || !w.marks?.[k] === !pair.marks[k]));
    return same ? { kind: 'none', why: 'gleich' } : this.replace(pair);
  }

  /** Stein nur mit sicher gelesenen Zahlen (gelbe leer): Regel 2 kann dann nur über sichere Werte greifen. */
  private sureRock(rock: LiveRead): LiveRead {
    const r = structuredClone(rock);
    for (const k of numberKeys(r.draft)) if (r.marks[k]) setField(r.draft, k, '');
    return r;
  }

  /** Anzeige als Lesung: nur grüne, nicht leere Felder zählen als sicher (gelbe leer und markiert). */
  private shownView(w: ScanDraft): LiveRead {
    const draft = structuredClone(w);
    const marks: Record<string, 'check'> = {};
    for (const k of keysOf(draft)) {
      if (!w.marks?.[k] && fieldValue(draft, k)) continue;
      marks[k] = 'check';
      if (!COLOR_KEYS.has(k)) setField(draft, k, '');
    }
    return { panelFound: true, draft, marks };
  }

  /** Power (Regel 7): Anzeige-Schicht vor und nach der Abstimmung (decide). Siehe Kopf der Datei. */
  private nextPower(read: LiveRead, current: ScanDraft, moved: boolean, at: number, reported: boolean): LiveStep {
    const prevRead = this.prev;
    if (!read.panelFound) {
      const step = this.decide(read, current, moved, at, true);
      this.power = noPower();
      return step;
    }
    const t = this.touched;
    const w = this.written;
    // Eingaben auf einem Weg, den userOps nicht kennt (Feld weicht vom zuletzt Geschriebenen ab): ab jetzt wie getippt
    if (w) {
      if (w.parts.length !== current.parts.length) {
        t.rows = true;
        if (this.previewing) this.touchedPreview.rows = true;
      } else {
        for (const k of keysOf(current)) {
          if (fieldValue(current, k) === fieldValue(w, k) && !(w.marks?.[k] && !current.marks?.[k])) continue;
          t.fields.add(k);
          if (this.previewing) this.touchedPreview.fields.add(k);
          this.provisional.delete(k);
        }
      }
    }
    const isUser = (k: string) => this.touched.all || this.touched.fields.has(k) || (this.touched.rows && k.startsWith('parts.')) || this.provisional.has(k);
    const rows = read.draft.parts.length;
    // Liest die Lesung sicher den bisherigen Stein (sicherer Zahlenanker, nichts deutlich anders)?
    const anchored = this.rock !== null && sameRockStrict(this.rock, read, read);
    // (0) Zurück zum Stein: Vorschau läuft, die Lesung ist sicher der bisherige Stein (kurzer Blick auf einen anderen)
    let restored = false;
    let base = current;
    if (this.previewing && anchored && this.canRestore(current)) {
      base = this.restore(current);
      restored = true;
    }
    const view: ScanDraft = { ...structuredClone(base), marks: { ...(base.marks ?? {}) } };
    const marks = view.marks!;
    // (1) Vorschau neu? Gemeldet: nicht sicher derselbe Stein und (schon in einer Vorschau, andere Zeilenzahl oder
    // deutlich anders als die grünen Felder). Ohne Anker und ohne deutlichen Unterschied: P statt Vorschau.
    const fresh =
      !restored &&
      ((this.rock === null && (!this.previewing || reported)) ||
        (this.rock !== null && reported && !anchored && (this.previewing || !w || w.parts.length !== rows || clearlyOther(this.shownView(w), read))) ||
        (!reported && !!w && !!prevRead?.panelFound && stablePair(prevRead, read) && clearlyOther(this.shownView(w), prevRead) && clearlyOther(this.shownView(w), read)));
    if (fresh) {
      const userParts = partKeys(current).filter(isUser);
      const keepRows = t.all || t.rows || (current.parts.length !== rows && userParts.length > 0);
      if (!keepRows) {
        view.parts = structuredClone(read.draft.parts);
        for (const k of Object.keys(marks)) if (k.startsWith('parts.')) delete marks[k];
        for (const k of userParts) {
          const v = fieldValue(current, k);
          if (v !== undefined && fieldValue(view, k) !== undefined) {
            setField(view, k, v);
            if (current.marks?.[k]) marks[k] = 'check';
          }
        }
      }
      for (const k of keysOf(view)) {
        if (isUser(k)) {
          // Y: Eingabe bleibt, aber vorläufig gelb
          if (!marks[k]) {
            marks[k] = 'check';
            this.provisional.add(k);
          }
          continue;
        }
        const v = fieldValue(read.draft, k);
        if (v !== undefined && (!keepRows || !k.startsWith('parts.'))) setField(view, k, v);
        marks[k] = 'check';
      }
      if (!this.previewing) {
        // Stand vor der Vorschau merken (zurück zum Stein)
        this.touchedPreview = noTouch();
        this.saved = structuredClone(current);
      }
      this.previewing = true;
    } else if ((reported || restored) && this.rock && view.parts.length === rows) {
      // (2) P: gemeldete Änderung ohne Vorschau. Zurück zum Stein: P auch für Resistenz/Instabilität wie ohne Anker (grün
      // bleibt nur, was die Lesung sicher gleich liest): sameRockStrict hielt in der Prüfung (P29, Stein2 -> Stein3, gleiche
      // Erze und Qualitäten) auch eine Lesung des ähnlichen Steins für A, und dessen Instabilität kam grün zurück
      this.applyP(view, read, isUser, anchored && !restored);
    }
    // (3) Gelbe Felder ohne Eingabe zeigen die letzte Lesung; während einer Vorschau ohne Zeilen-Eingabe auch deren Zeilen
    if (this.previewing && !this.touched.all && !this.touched.rows && view.parts.length !== rows && !partKeys(view).some(isUser)) {
      view.parts = structuredClone(read.draft.parts);
      for (const k of Object.keys(marks)) if (k.startsWith('parts.')) delete marks[k];
      for (const k of partKeys(view)) marks[k] = 'check';
    }
    if (!this.touched.all && view.parts.length === rows) this.showRead(view, read, isUser);
    // (4) Abstimmung auf dem Stand ohne die vorläufigen Markierungen (Eingaben mit den Markierungen des Nutzers)
    const viewC: ScanDraft = { ...structuredClone(view), marks: { ...marks } };
    for (const k of this.provisional) delete viewC.marks![k];
    this.written = structuredClone(view);
    const step = this.decide(read, viewC, moved, at, true);
    // (5) Ergebnis
    const differs = (a: ScanDraft, b: ScanDraft) =>
      a.parts.length !== b.parts.length
        ? keysOf(a)
        : keysOf(a).filter((k) => fieldValue(a, k) !== fieldValue(b, k) || !a.marks?.[k] !== !b.marks?.[k] || a.ocrSample !== b.ocrSample);
    let out: LiveStep;
    const newRock = step.kind === 'new' && !this.viaUnclear;
    if (step.kind === 'new' || step.kind === 'update') {
      out = step;
      this.endPreview();
    } else if (this.backToRock) {
      // Vorschau endet ohne neuen Stein (unklar-Pfad ohne Hinweis, siehe decide; gleiche Zeilen, sameRock): Stand von vor
      // der Vorschau, dann P (grün bleibt nur, was das Paar sicher gleich liest, auch Resistenz/Instabilität)
      const back = this.restore(current);
      if (back.parts.length === rows) {
        this.applyP(back, read, isUser, false);
        if (!this.touched.all) this.showRead(back, read, isUser);
      } else for (const k of keysOf(back)) if (!isUser(k)) back.marks![k] = 'check';
      this.written = structuredClone(back);
      const changed = differs(back, current);
      out = changed.length ? { kind: 'update', scan: back, changed } : { kind: 'none', why: 'unklar' };
    } else if (restored) {
      // Zurück zum Stein (Lesung mit Anker): Vorschau ist zu Ende, der Stand von davor gilt wieder (mit Kennung)
      const changed = differs(view, current);
      out = changed.length ? { kind: 'update', scan: view, changed } : step;
    } else if (this.resolved && step.kind === 'none' && step.why === 'gleich') {
      // Derselbe Stein bestätigt (oder Regel 5 ohne Änderung): vorläufige Markierungen fallen weg
      const had = this.provisional.size > 0;
      this.endPreview();
      const changed = differs(viewC, current);
      this.written = structuredClone(viewC);
      if (had) out = { kind: 'update', scan: viewC, changed };
      else out = changed.length ? { kind: 'preview', scan: viewC, changed, fresh: false, why: step.why } : step;
    } else {
      const changed = differs(view, current);
      out = changed.length && step.kind === 'none' ? { kind: 'preview', scan: view, changed, fresh, why: step.why } : step;
    }
    const final = out.kind === 'none' ? current : out.scan;
    const free = keysOf(final).filter((k) => !isUser(k));
    this.power = {
      more: free.some((k) => !!final.marks?.[k]),
      greened: free.filter((k) => !final.marks?.[k] && !!fieldValue(final, k) && (!!current.marks?.[k] || fieldValue(current, k) !== fieldValue(final, k))).length,
      greenable: step.kind !== 'none' || step.why !== 'wartet',
      shown: out.kind === 'preview',
      // Für den Takt: nur "sicher derselbe Stein" beendet den Burst nach der ersten Lesung ("gleicher Stein")
      fresh: fresh || (reported && !anchored),
      newRock,
      anyGreen: free.some((k) => !final.marks?.[k] && !!fieldValue(final, k)),
    };
    return out;
  }

  /** Gelbe Felder ohne Eingabe zeigen den Wert der Lesung (gleiche Zeilen). */
  private showRead(view: ScanDraft, read: LiveRead, isUser: (k: string) => boolean) {
    for (const k of keysOf(view)) {
      const got = fieldValue(read.draft, k);
      if (!isUser(k) && view.marks?.[k] && got) setField(view, k, got);
    }
  }

  /**
   * P (Regel 7) auf view (ändert view und seine Markierungen): grüne Felder (Masse, SCU, Zusammensetzung), die read nicht
   * sicher gleich liest, werden gelb mit dem Wert der Lesung. Resistenz/Instabilität mit Farbe: ist read sicher derselbe
   * Stein (anchored), nur wenn read Wert oder Farbe sicher anders liest (Module ändern sie); sonst wie die Zahlen, wenn
   * read Wert und Farbe nicht beide sicher gleich liest (Bugtest 0.3.11: ohne Anker keine Vorschau mehr, P übernimmt
   * deren Schutz, sonst blieb z. B. die Instabilität eines ähnlichen Steins grün).
   */
  private applyP(view: ScanDraft, read: LiveRead, isUser: (k: string) => boolean, anchored: boolean) {
    const marks = (view.marks ??= {});
    for (const k of ['mass', 'scu', ...partKeys(view)]) {
      const now = fieldValue(view, k);
      if (isUser(k) || marks[k] || !now) continue;
      const got = fieldValue(read.draft, k) ?? '';
      if (read.marks[k] || got === '' || got !== now) {
        marks[k] = 'check';
        if (got) setField(view, k, got);
      }
    }
    const sureOther = (k: string) => {
      const got = fieldValue(read.draft, k);
      return !read.marks[k] && !!got && got !== fieldValue(view, k);
    };
    const sureSame = (k: string) => !read.marks[k] && !!fieldValue(read.draft, k) && fieldValue(read.draft, k) === fieldValue(view, k);
    for (const [value, color] of PAIRS) {
      if (isUser(value) || isUser(color) || (marks[value] && marks[color])) continue;
      if (anchored ? !sureOther(value) && !sureOther(color) : sureSame(value) && sureSame(color)) continue;
      for (const k of [value, color]) {
        marks[k] = 'check';
        const got = fieldValue(read.draft, k);
        if (got) setField(view, k, got);
      }
    }
  }

  /** Regel 6 je Feld: Seit wann liest jede Lesung den Wert so (leer zählt als anders: dazwischen ungesehen)? */
  private see(read: LiveRead, at: number) {
    const keys = [...TOP, ...partKeys(read.draft)];
    for (const k of [...this.seen.keys()]) if (!keys.includes(k as never)) this.seen.delete(k);
    for (const k of keys) {
      const v = fieldValue(read.draft, k) ?? '';
      const old = this.seen.get(k);
      if (!old || old.v !== v || !v) this.seen.set(k, { v, at });
    }
  }

  /** Regel 6 je Feld: Werte des Paars, die noch nicht PAIR_HOLD_MS so gelesen werden, bleiben gelb. */
  private holdYoung(pair: LiveRead, at: number) {
    for (const k of [...TOP, ...partKeys(pair.draft)]) {
      const v = fieldValue(pair.draft, k);
      const s = this.seen.get(k);
      if (!pair.marks[k] && v && (!s || s.v !== v || at - s.at < PAIR_HOLD_MS)) pair.marks[k] = 'check';
    }
  }

  /** Anderer Stein: Lesung ganz übernehmen, Eingaben zum alten Stein gelten nicht mehr. */
  private replace(pair: LiveRead): LiveStep {
    const scan = { ...structuredClone(pair.draft), marks: { ...pair.marks } };
    this.adopt(pair, scan);
    return { kind: 'new', read: pair, scan };
  }

  /**
   * Eingaben des Nutzers vor dem ersten Stein als "Stein, wie eingetragen": eingetragene Felder gelten als sicher,
   * alle anderen als gelb. Nach "Alles geprüft" oder Ersetzen zählt alles.
   */
  private typedRock(current: ScanDraft): LiveRead {
    const t = this.touched;
    const marks: Record<string, 'check'> = {};
    if (!t.all) {
      for (const k of [...TOP, ...partKeys(current)]) {
        if (!t.fields.has(k) && !(t.rows && k.startsWith('parts.'))) marks[k] = 'check';
      }
    }
    return { panelFound: true, draft: current, marks };
  }

  /**
   * Erster Stein (nach dem Start oder nach "Scan leeren"). Was der Nutzer bis dahin selbst eingetragen hat, gehört
   * vermutlich zu diesem Stein, kann aber auch noch vom vorigen Stein stammen (ohne "Scan leeren" weitergemacht):
   * - Widerspricht das Paar den Eingaben deutlich (ein fester Wert sicher gelesen und deutlich anders, oder zwei feste
   *   Werte in beiden Bildern gleich und deutlich anders): anderer Stein, die Lesung ersetzt alles (wie Regel 2).
   * - Sonst bleiben die Eingaben: getippte Felder, bei geänderten Zeilen die ganze Zusammensetzung. Grün bleibt davon
   *   nur, was das Paar genauso liest; alles andere wird gelb (ein grüner Wert darf nie falsch sein).
   * - Nach "Alles geprüft" oder Ersetzen bleibt alles stehen; nur Felder, die das Paar sicher anders liest, werden gelb.
   * keepTyped (Power, Vorschau): Eingaben nie ersetzen, auch bei deutlichem Widerspruch.
   */
  private first(current: ScanDraft, pair: LiveRead, prev: LiveRead, latest: LiveRead, keepTyped = false): LiveStep {
    const t = this.touched;
    const typed = this.typedRock(current);
    const sureOther = (k: string) => {
      const v = fieldValue(current, k);
      const got = fieldValue(latest.draft, k);
      return !typed.marks[k] && !pair.marks[k] && !latest.marks[k] && !!v && !!got && v !== got;
    };
    const rowsSame = current.parts.length === latest.draft.parts.length;
    const fixed = ['mass', 'scu', ...(rowsSame ? partKeys(latest.draft) : [])];
    // Nur eingetragene Felder zählen (Reste eines älteren Scans im Feld sind keine Aussage des Nutzers)
    const clear = (k: string) => !typed.marks[k] && clearlyDiffer(fieldValue(current, k), fieldValue(latest.draft, k));
    const agreed = (k: string) => fieldValue(latest.draft, k) === fieldValue(prev.draft, k);
    const contradicts =
      fixed.some((k) => sureOther(k) && (k.endsWith('.ore') || clear(k))) || fixed.filter((k) => !k.endsWith('.ore') && agreed(k) && clear(k)).length >= 2;
    // Power, Eingaben seit der Vorschau (keepTyped): Der Nutzer hat sie für den gezeigten Stein getippt, sie bleiben (gelb,
    // wo das Paar anders liest). Bis zum Bugtest 0.3.11 ersetzte ein deutlicher Widerspruch sie still durch die OCR (grün).
    if (contradicts && !keepTyped) return this.replace(pair);
    if (t.all) {
      const scan = structuredClone(current);
      const marks = { ...(current.marks ?? {}) };
      const changed = [...TOP, ...(rowsSame ? partKeys(current) : [])].filter((k) => sureOther(k) && !marks[k]);
      for (const k of changed) marks[k] = 'check';
      scan.marks = marks;
      this.adopt(pair, scan, true);
      return changed.length ? { kind: 'update', scan, changed } : { kind: 'none', why: 'gleich' };
    }
    const scan = { ...structuredClone(pair.draft), marks: { ...pair.marks } };
    // Übernommener Wert: grün nur, wenn das Paar ihn genauso liest
    const carry = (k: string) => {
      if (fieldValue(pair.draft, k) === fieldValue(scan, k) && fieldValue(scan, k) !== '') delete scan.marks[k];
      else scan.marks[k] = 'check';
    };
    if (t.rows) {
      scan.parts = structuredClone(current.parts);
      for (const k of Object.keys(scan.marks)) if (k.startsWith('parts.')) delete scan.marks[k];
      for (const k of partKeys(scan)) if (fieldValue(scan, k) !== '' || current.marks?.[k]) carry(k);
    }
    for (const k of t.fields) {
      const v = fieldValue(current, k);
      if (v === undefined || (k.startsWith('parts.') && t.rows)) continue;
      if (fieldValue(scan, k) === undefined) continue; // Zeile gibt es in der Lesung nicht
      setField(scan, k, v);
      carry(k);
    }
    this.adopt(pair, scan, true);
    return { kind: 'new', read: pair, scan };
  }

  /** Regel 3 (derselbe Stein, sameRockStrict). */
  private merge(current: ScanDraft, pair: LiveRead, prev: LiveRead, latest: LiveRead): LiveStep {
    const rock = this.rock!;
    const written = this.written!;
    const touched = this.touched;
    const next = structuredClone(current);
    const marks = { ...(current.marks ?? {}) };
    const changed: string[] = [];
    // Vom Nutzer geändert? (getippt, gewählt oder bestätigt, auch auf einem Weg, den touched nicht kennt)
    const edited = (k: string) => {
      if (touched.all || touched.fields.has(k)) return true;
      if (fieldValue(current, k) !== fieldValue(written, k) || (written.marks?.[k] && !current.marks?.[k])) {
        touched.fields.add(k);
        return true;
      }
      return false;
    };
    const set = (k: string, v: string, sure: boolean) => {
      setField(next, k, v);
      if (sure) delete marks[k];
      changed.push(k);
    };
    const rowsOk = !touched.rows && current.parts.length === pair.draft.parts.length && written.parts.length === pair.draft.parts.length;
    const paired = new Set<string>(PAIRS.flat());
    for (const k of [...TOP, ...(rowsOk ? partKeys(pair.draft) : [])]) {
      if (paired.has(k) || !marks[k] || edited(k)) continue; // grüne Felder bleiben (derselbe Stein)
      const now = fieldValue(current, k);
      const got = fieldValue(pair.draft, k);
      if (got === undefined || now === undefined || got === '') continue;
      if (got === now && !pair.marks[k]) set(k, got, true); // wie ein Vergleichsbild: nur die Markierung fällt weg
      else if (got !== now && sureTwice(prev, latest, k)) set(k, got, true); // anderer Wert: nur zweimal sicher gelesen
      else if (now === '') set(k, got, false); // leeres gelbes Feld: Vorschlag, bleibt gelb
    }
    // Resistenz/Instabilität mit Farbe: nur gemeinsam und beide in beiden Bildern sicher gleich (sonst z. B. "16 %
    // weiß" statt grün). Hier darf sich auch ein grüner Wert ändern (Module am Stein).
    // In beiden Bildern sicher gelesen und anders als das Feld (nicht leer)?
    const sureOther = (k: string) =>
      [prev, latest].every((r) => {
        const v = fieldValue(r.draft, k);
        return !r.marks[k] && v !== undefined && v !== '' && v !== fieldValue(current, k);
      });
    for (const [value, color] of PAIRS) {
      if (edited(value) || edited(color)) continue;
      if (sureTwice(prev, latest, value) && sureTwice(prev, latest, color)) {
        for (const k of [value, color]) {
          const got = fieldValue(latest.draft, k)!;
          if (fieldValue(current, k) !== got || marks[k]) set(k, got, true);
        }
      } else if (marks[value] && fieldValue(current, value) === '' && fieldValue(pair.draft, value)) {
        set(value, fieldValue(pair.draft, value)!, false);
      } else if (fieldValue(current, value) !== '' && (sureOther(value) || sureOther(color)) && !(marks[value] && marks[color])) {
        // Das Panel zeigt sicher etwas anderes (z. B. "16 %" grün statt "22 %" weiß, der Wert nur gelb gelesen): Das
        // grüne Feld stimmt nicht mehr, also gelb (Wert bleibt, bis ein Paar ihn sicher liest)
        for (const k of [value, color]) {
          if (!marks[k]) {
            marks[k] = 'check';
            changed.push(k);
          }
        }
      }
    }
    // Sicher Gelesenes für Regel 2 merken (mehr sichere Anker)
    for (const k of [...TOP, ...(rock.draft.parts.length === pair.draft.parts.length ? partKeys(pair.draft) : [])]) {
      const v = fieldValue(pair.draft, k);
      if (!pair.marks[k] && rock.marks[k] && v) {
        setField(rock.draft, k, v);
        delete rock.marks[k];
      }
    }
    if (!changed.length) return { kind: 'none', why: 'gleich' };
    next.marks = marks;
    this.written = structuredClone(next);
    return { kind: 'update', scan: next, changed };
  }
}
