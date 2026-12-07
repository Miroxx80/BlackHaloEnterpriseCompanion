import type { Rgb } from './image.js';
import type { Box } from './layout.js';

/**
 * Texterkennung für eine einzelne Zeile (Ausschnitt). Austauschbar: PaddleOCR (paddle.ts) oder BlackHaloOCR
 * (blackhalo.ts), gewählt über die Einstellung "Texterkennung".
 */
export interface LineReader {
  readonly name: string;
  /**
   * kind 'number': Ziffern, Punkt, % und m (Milli-SCU). 'integer': nur Ziffern (Masse, Qualität).
   * 'text': Erznamen in Großbuchstaben. confidence: 0..1.
   */
  read(img: Rgb, kind: ReadKind, options?: ReadOptions): Promise<ReadResult | null>;
  /**
   * Optional: rohe Ausgabe der Erkennung für eine Lexikon-Lesung (Radar-Signaturen). Pro Zeitschritt die
   * Log-Wahrscheinlichkeiten von Leerzeichen (blank, Spalte 0) und den Zeichen `chars`, über diese renormalisiert.
   */
  logProbs?(img: Rgb, chars: string): Promise<CharLogProbs | null>;
  /**
   * Ausschnitt der Radar-Signatur: 'with-margin' (Standard, PaddleOCR) = Bereich vom Pin bis zum Ende der Zahl mit 3 px
   * Rand rundum (links ein Stück Pin); 'right-of-pin' (BlackHaloOCR) = nur die Zahl, beginnt rechts vom Pin.
   */
  readonly signatureCrop?: 'with-margin' | 'right-of-pin';
  /**
   * true (BlackHaloOCR): verwechselt 0/6/8/9 auch mit voller Sicherheit, die Sicherheit trennt dort nicht. Der Tracker
   * der Radar-Signaturen behandelt dann alle Strichpaare auch zwischen zwei Werten auf ,000 als Zwillinge
   * (trackerOptionsFor in tracker.ts). PaddleOCR: nicht gesetzt.
   */
  readonly confidentLookalikes?: boolean;
}

export interface CharLogProbs {
  /** Spalten 1..n entsprechen diesen Zeichen, Spalte 0 ist das CTC-Leerzeichen (blank). */
  chars: string;
  steps: number;
  /** steps x (chars.length + 1), natürlicher Logarithmus. */
  lp: Float64Array;
  /** Mittlerer Anteil aller anderen Zeichen vor dem Renormalisieren (hoch = da steht eher Text als eine Zahl). */
  other: number;
  /**
   * Zeitschritte ab der ersten Ziffer, an denen die Erkennung über alle ihre Zeichen am ehesten ein anderes als blank
   * und chars sieht (Buchstabe, Leerzeichen, Klammer). Die Einheit einer Entfernung ("7.1m") steht dort; eine Signatur
   * hat nach der ersten Ziffer nur Ziffern und Trenner. Was links davon steht (Rest des Pins), zählt nicht. Nur
   * BlackHaloOCR (kleiner Zeichensatz, liest Einheiten gern als Ziffern); PaddleOCR immer 0 (dort kostete die Prüfung
   * 6 von 223 Schildern einen Kandidaten mit der Wahrheit und verhinderte nichts).
   */
  foreign: number;
}

/**
 * Lexikon-Lesung (LineReader.logProbs) aus den Wahrscheinlichkeiten einer CTC-Erkennung: je Zeitschritt blank und die
 * Zeichen chars (Klassen ids, ids[0] = blank) über diese renormalisiert, other = mittlerer Anteil aller anderen Zeichen.
 * Gemeinsam für PaddleOCR und BlackHaloOCR. probs: steps x classes, nicht logarithmiert. countForeign: foreign zählen.
 */
export function renormLogProbs(probs: Float32Array, steps: number, classes: number, ids: number[], chars: string, countForeign = false): CharLogProbs {
  const k = ids.length;
  const lp = new Float64Array(steps * k);
  const own = new Set(ids);
  const digit = new Set(ids.filter((_, j) => j > 0 && /[0-9]/.test(chars[j - 1])));
  let other = 0;
  let foreign = 0;
  let afterDigit = false;
  for (let t = 0; t < steps; t++) {
    let s = 0;
    for (const i of ids) s += probs[t * classes + i];
    other += 1 - s;
    for (let j = 0; j < k; j++) lp[t * k + j] = Math.log(Math.max(1e-12, probs[t * classes + ids[j]] / Math.max(s, 1e-12)));
    if (!countForeign) continue;
    let top = 0;
    for (let c = 1; c < classes; c++) if (probs[t * classes + c] > probs[t * classes + top]) top = c;
    if (digit.has(top)) afterDigit = true;
    else if (afterDigit && !own.has(top)) foreign++;
  }
  return { chars, steps, lp, other: steps ? other / steps : 0, foreign };
}

const DIGITS = '0123456789';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** Erlaubte Zeichen je ReadKind (PaddleOCR; BlackHaloOCR liest "m" als "M", siehe blackhalo.ts). */
export const READ_CHARSETS: Readonly<Record<ReadKind, string>> = {
  number: DIGITS + '.%m',
  integer: DIGITS,
  text: LETTERS + '() ',
  scu: DIGITS + '.mSCU ',
  label: LETTERS + ':.',
  row: DIGITS + LETTERS + '.%() ',
  // Radar-Signatur "16,960" (Komma als Tausendertrenner; Buchstaben, damit "UNKNOWN" nicht als Zahl gelesen wird)
  signature: DIGITS + LETTERS + ',.',
};

/**
 * 'scu': Zahl gefolgt von "SCU" (Buchstaben erlaubt, damit sie nicht als Ziffern gelesen werden).
 * 'label': Beschriftungen wie "MASS:" (zum Finden des Panels). 'row': ganze Zeile der Zusammensetzung.
 */
export type ReadKind = 'number' | 'integer' | 'text' | 'scu' | 'label' | 'row' | 'signature';

export interface ReadOptions {
  /**
   * 'normal': Helligkeit wie im Bild. 'bright': nur fast weiße Pixel zählen (die HUD-Schrift ist übersteuert,
   * heller Planetenboden meist nicht). Zwei Varianten, die übereinstimmen, gelten als sicherer.
   */
  variant?: 'normal' | 'bright';
}

/** Ab dieser Helligkeit zählt ein Pixel in der Variante 'bright' als Schrift (PaddleOCR und BlackHaloOCR). */
export const BRIGHT_FROM = 220;

/**
 * Erlaubte Klassen je ReadKind: Indizes in chars (Ausgabe des Modells, Index 0 = blank) der Zeichen aus charsets[kind].
 * Für PaddleOCR (paddle.ts) und BlackHaloOCR (blackhalo.ts).
 */
export function charsetIndices(chars: readonly string[], charsets: Readonly<Record<ReadKind, string>>): Record<ReadKind, number[]> {
  const indices = (set: string) => chars.map((c, i) => (i > 0 && set.includes(c) ? i : -1)).filter((i) => i > 0);
  return Object.fromEntries(Object.entries(charsets).map(([k, set]) => [k, indices(set)])) as Record<ReadKind, number[]>;
}

export interface ReadResult {
  text: string;
  confidence: number;
  /**
   * true, wenn eine Ziffer nicht eindeutig ist (PaddleOCR: 0/6/8/9 über ihre Sicherheit, BlackHaloOCR: jede Ziffer aus
   * LOOKALIKE_DIGITS; durchgestrichene Null der HUD-Schrift). Gemessen: Selbst bei 93 % Sicherheit für "0" stand im Spiel eine 8. Solche Werte immer prüfen lassen.
   */
  ambiguous?: boolean;
  /**
   * Lage jedes Zeichens im Ausschnitt (0..1 der Breite), z. B. um eine Zeile in Spalten zu teilen. amb: diese Ziffer
   * ist zweifelhaft (siehe ambiguous).
   */
  chars?: { c: string; at: number; p: number; amb?: boolean }[];
}

/** Platzhalter: liest nichts. Farben, Plausibilität und Beispielbilder funktionieren trotzdem. */
export const noReader: LineReader = {
  name: 'keine',
  async read() {
    return null;
  },
};

/** Findet Textzeilen in einem Bildbereich (Kästen in Bildschirm-Koordinaten). */
export interface TextDetector {
  readonly name: string;
  detect(img: Rgb, region: Box): Promise<Box[]>;
}

/** Ohne Detektion: Das Panel wird an der Standard-Stelle gelesen (feste Suchfenster). */
export const noDetector: TextDetector = {
  name: 'keine',
  async detect() {
    return [];
  },
};
