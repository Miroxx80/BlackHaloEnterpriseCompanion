/**
 * "Live lesen" des Scan-Panels: Welche Lesung kommt wann in die Felder? Reine Logik ohne Bildschirm und Server
 * (getestet in test/live-scan.test.mjs, gemessen an den 11 echten Steinen aus test/fixtures/hud/witness/stones.json).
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
 */
import type { ScanDraft } from './scanState.js';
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
  | { kind: 'update'; scan: ScanDraft; changed: string[] };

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
  }

  /**
   * Befehle eines Geräts (schon geprüft und angewendet, siehe scanState.apply) merken: getippte Felder, Zeilen,
   * "Alles geprüft", Ersetzen; "Scan leeren" beginnt von vorn. sample: Kennung des Scans vor den Befehlen.
   */
  userOps(ops: unknown[], sample?: string) {
    let open = sample;
    for (const raw of ops) {
      const op = (raw ?? {}) as Record<string, unknown>;
      if (op.op === 'set' && typeof op.field === 'string') this.touched.fields.add(op.field);
      else if (op.op === 'part' && typeof op.field === 'string') this.touched.fields.add(`parts.${String(op.index)}.${op.field}`);
      else if (op.op === 'addPart' || op.op === 'removePart') this.touched.rows = true;
      else if (op.op === 'replace') this.touched.all = true;
      else if (op.op === 'reset') {
        this.clearRock();
        open = undefined;
      } else if (op.op === 'unmark') {
        // Wie scanState: Bestätigung für einen anderen Scan ändert nichts
        const s = op.sample === '' ? undefined : op.sample;
        if ('sample' in op && s !== open) continue;
        this.touched.all = true;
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
   * 'update' den neuen Stand übernehmen.
   */
  next(read: LiveRead, current: ScanDraft, moved = false, at?: number): LiveStep {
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
    if (!this.rock || !this.written) return this.first(current, pair, prev, read);
    if (rockChanged(this.rock, prev, read)) return this.replace(pair);
    if (sameRockStrict(this.rock, prev, read)) {
      this.unclear = 0;
      return this.merge(current, pair, prev, read);
    }
    // Weder sicher derselbe noch sicher ein anderer Stein. Ohne Eingaben des Nutzers ersetzt eine wiederholt so
    // gelesene Lesung die alte (es geht nichts verloren, die neue ist so gültig wie ein Knopfdruck); mit Eingaben
    // bleibt der Stein, bis Regel 2 sicher greift.
    // Nur bei einem Hinweis auf einen anderen Stein (eine Zahl deutlich anders, Zeilen oder Erze passen nicht), nicht
    // bloß weil gerade kein sicherer Zahlenanker gelesen wurde (sonst ersetzte eine schwächere Lesung desselben Steins).
    const hint = clearDifferences(this.rock, prev, read) > 0 || !sameRock(this.rock, read);
    if (!hint) this.unclear = 0;
    if (!hint || ++this.unclear < UNCLEAR_REPLACE || this.userWorked(current)) return { kind: 'none', why: 'unklar' };
    // Liest das Paar dieselben Werte wie die Felder, bringt Ersetzen nichts (nur eine neue Kennung)
    const w = this.written;
    const same = w.parts.length === pair.draft.parts.length && [...TOP, ...partKeys(w)].every((k) => fieldValue(w, k) === fieldValue(pair.draft, k));
    return same ? { kind: 'none', why: 'gleich' } : this.replace(pair);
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
   */
  private first(current: ScanDraft, pair: LiveRead, prev: LiveRead, latest: LiveRead): LiveStep {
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
    if (contradicts) return this.replace(pair);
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
