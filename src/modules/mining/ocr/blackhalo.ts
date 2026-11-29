/**
 * BlackHaloOCR: eigenes Zeilen-OCR der Black Halo für die Star-Citizen-HUD-Schrift (Version 1, gelernt 2026-11-29).
 * Zweite, wählbare Zeilenerkennung neben PaddleOCR (Einstellung "Texterkennung"); die Text-Detektion bleibt PaddleOCR.
 * Modell und Herkunft: data/ocr/blackhalo/ (HERKUNFT.md im Ordner darüber). Läuft lokal auf der CPU, keine Cloud.
 *
 * Vertrag des Modells (data/ocr/blackhalo/sc_ocr.json, Referenz referenz.py des Pakets):
 * - Eingabe 'image' [1, 3, 32, B], float32, RGB, Wert/127,5 - 1. Eine Zeile mit etwa 2 px Rand, auf Höhe 32 skaliert
 *   (Seitenverhältnis bleibt, Breite 8..512), bikubisch wie OpenCV INTER_CUBIC, Breite mit der letzten Spalte auf ein
 *   Vielfaches von 4 aufgefüllt.
 * - Ausgabe 'logits' [1, B/4, 46]: schon Log-Wahrscheinlichkeiten; Spalte 0 = CTC-Leerzeichen (blank), Spalte i =
 *   Zeichen i-1 aus charset.txt. Nur die ersten floor(Breite/4) Zeitschritte (mindestens 1) zählen.
 * - Signaturen: nur die Zahl, rechts vom Pin (mit Pin wurde nie gelernt), Schreibweise mit Komma ("17,080").
 *
 * Bekannte Schwäche laut Paket: 0, 6, 8, 9 werden verwechselt, oft mit 100 % Sicherheit. Die Sicherheit des Modells
 * trennt dort also nicht; siehe LOOKALIKE_DIGITS und docs/research/mining-companion.md ("BlackHaloOCR").
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { READ_CHARSETS, renormLogProbs, type LineReader, type ReadKind, type ReadOptions } from './engine.js';
import type { Rgb } from './image.js';

export const BLACKHALO_NAME = 'BlackHaloOCR';
export const BLACKHALO_MODEL = 'blackhalo-ocr-v1.onnx';
const HEIGHT = 32;
const MIN_WIDTH = 8;
const MAX_WIDTH = 512;

/**
 * Erlaubte Zeichen je Art (wie PaddleOCR, engine.ts READ_CHARSETS). Das Modell kennt kein kleines "m" (Milli-SCU
 * "901.80m SCU"); bei 'number' und 'scu' zählt deshalb ein "M" und wird als "m" ausgegeben.
 */
const LOWER_M: ReadonlySet<ReadKind> = new Set(['number', 'scu']);
const CHARSETS = Object.fromEntries(
  Object.entries(READ_CHARSETS).map(([k, set]) => [k, LOWER_M.has(k as ReadKind) ? set.replace('m', 'M') : set]),
) as Record<ReadKind, string>;

type Ort = typeof import('onnxruntime-node');
type Session = import('onnxruntime-node').InferenceSession;

// ---------------------------------------------------------------------------------------------------------------
// Bikubisch wie OpenCV (cv2.resize, INTER_CUBIC, 8 Bit): a = -0,75, Pixelmitten (x + 0,5) * Maßstab - 0,5, Rand
// wiederholt, erst waagrecht, dann senkrecht, beides in 32-Bit-Gleitkomma (wie OpenCV 5; gegen cv2 5.1 geprüft: an den 21
// Referenzbildern 5 von 263.520 Werten um 1 anders, mit Festkomma-Gewichten wie in älteren OpenCV-Ständen 9.075), am
// Ende gerundet. So stimmt der Tensor mit dem der Lerndaten überein (sharp/libvips rechnet anders: bis 0,08 Abweichung).
// ---------------------------------------------------------------------------------------------------------------

const f = Math.fround;
/** Runden wie cvRound/lrint (bei ,5 zur geraden Zahl). */
const roundEven = (v: number) => {
  const r = Math.round(v);
  return Math.abs(v - Math.trunc(v)) === 0.5 && r % 2 !== 0 ? r - 1 : r;
};

function cubicCoeffs(x: number): [number, number, number, number] {
  const A = f(-0.75);
  const x1 = f(x + 1);
  const c0 = f(f(f(f(f(A * x1) - f(5 * A)) * x1) + f(8 * A)) * x1) - f(4 * A);
  const c1 = f(f(f(f(f(A + 2) * x) - f(A + 3)) * x) * x) + 1;
  const m = f(1 - x);
  const c2 = f(f(f(f(f(A + 2) * m) - f(A + 3)) * m) * m) + 1;
  const c3 = f(f(f(1 - f(c0)) - f(c1)) - f(c2));
  return [f(c0), f(c1), f(c2), c3];
}

/** Lage und Gewichte je Zielpixel einer Achse. */
function axis(src: number, dst: number): { ofs: Int32Array; w: Float32Array } {
  // wie OpenCV: inv_scale = dst / src (double), scale = 1 / inv_scale, fx = (float)((d + 0.5) * scale - 0.5)
  const scale = 1 / (dst / src);
  const ofs = new Int32Array(dst);
  const w = new Float32Array(dst * 4);
  for (let d = 0; d < dst; d++) {
    let fx = f((d + 0.5) * scale - 0.5);
    const s = Math.floor(fx);
    fx = f(fx - s);
    ofs[d] = s;
    w.set(cubicCoeffs(fx), d * 4);
  }
  return { ofs, w };
}

/** RGB-Bild bikubisch auf width x height (Ergebnis RGB, 3 Byte je Pixel). */
export function resizeCubic(img: Rgb, width: number, height: number): Uint8Array {
  const { width: sw, height: sh, data } = img;
  const out = new Uint8Array(width * height * 3);
  if (sw === width && sh === height) {
    out.set(data.subarray(0, sw * sh * 3));
    return out;
  }
  const xa = axis(sw, width);
  const ya = axis(sh, height);
  // Waagrecht: jede Quellzeile einmal
  const rows: (Float32Array | undefined)[] = new Array(sh);
  const hrow = (sy: number) => {
    let r = rows[sy];
    if (r) return r;
    r = new Float32Array(width * 3);
    const base = sy * sw * 3;
    for (let x = 0; x < width; x++) {
      const s = xa.ofs[x];
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let k = 0; k < 4; k++) {
          const sx = Math.min(sw - 1, Math.max(0, s - 1 + k));
          v = f(v + f(data[base + sx * 3 + c] * xa.w[x * 4 + k]));
        }
        r[x * 3 + c] = v;
      }
    }
    rows[sy] = r;
    return r;
  };
  for (let y = 0; y < height; y++) {
    const s = ya.ofs[y];
    const r0 = hrow(Math.min(sh - 1, Math.max(0, s - 1)));
    const r1 = hrow(Math.min(sh - 1, Math.max(0, s)));
    const r2 = hrow(Math.min(sh - 1, Math.max(0, s + 1)));
    const r3 = hrow(Math.min(sh - 1, Math.max(0, s + 2)));
    const [b0, b1, b2, b3] = ya.w.subarray(y * 4, y * 4 + 4);
    for (let i = 0; i < width * 3; i++) {
      const v = f(f(f(f(r0[i] * b0) + f(r1[i] * b1)) + f(r2[i] * b2)) + f(r3[i] * b3));
      out[y * width * 3 + i] = Math.max(0, Math.min(255, roundEven(v)));
    }
  }
  return out;
}

/** Ab dieser Helligkeit zählt ein Pixel in der Variante 'bright' als Schrift (wie paddle.ts). */
const BRIGHT_FROM = 220;

/**
 * Ausschnitt -> Eingabetensor. steps: gültige Zeitschritte (floor(nw / 4), mindestens 1). Variante 'bright': jeder
 * Kanal (v - 220) / 35 auf 0..255 gestreckt (nur übersteuerte Pixel bleiben hell), dann wie normal.
 */
export function blackHaloTensor(img: Rgb, variant: ReadOptions['variant'] = 'normal'): { data: Float32Array; width: number; nw: number; steps: number } {
  const nw = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round((img.width * HEIGHT) / img.height)));
  let src = img;
  if (variant === 'bright') {
    const d = Buffer.alloc(img.data.length);
    for (let i = 0; i < d.length; i++) d[i] = Math.round(Math.max(0, Math.min(1, (img.data[i] - BRIGHT_FROM) / (255 - BRIGHT_FROM))) * 255);
    src = { width: img.width, height: img.height, data: d };
  }
  const px = resizeCubic(src, nw, HEIGHT);
  const width = Math.ceil(nw / 4) * 4;
  const data = new Float32Array(3 * HEIGHT * width);
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < width; x++) data[c * HEIGHT * width + y * width + x] = px[(y * nw + Math.min(x, nw - 1)) * 3 + c] / 127.5 - 1;
    }
  }
  return { data, width, nw, steps: Math.max(1, Math.floor(nw / 4)) };
}

// ---------------------------------------------------------------------------------------------------------------
// Rand: Das Modell hat Zeilen mit etwa 2 px Rand gelernt. Die Ausschnitte der App sind weiter (Kästen der Detektion
// sind vergrößert, "unclip", dazu 3 px Rand). Deshalb wird jeder Ausschnitt auf die Schrift plus FIT_MARGIN zugeschnitten
// (nur verkleinert, nie erweitert). Lage der Zeichen wird auf den übergebenen Ausschnitt zurückgerechnet.
// ---------------------------------------------------------------------------------------------------------------

export const FIT_MARGIN = 2;

/** Ganzzahlige, positive Größe, zu der die Daten passen (sonst liest die Erkennung nichts, statt abzustürzen). */
const validSize = (img: Rgb) => Number.isInteger(img.width) && Number.isInteger(img.height) && img.width > 0 && img.height > 0 && img.data.length >= img.width * img.height * 3;

/**
 * Bereich der Schrift im Ausschnitt: Helligkeit (größter Kanal; die HUD-Schrift ist auch grün oder rot) über einer
 * Schwelle zwischen Hintergrund (30-%-Quantil) und Schrift (98-%-Quantil), mindestens 80. Zeilen mit hellen Pixeln
 * bilden Blöcke (Lücken bis 1 Zeile). Genommen wird der Block, der die mittlere Zeile des Ausschnitts enthält (sonst der
 * ihr nächste): Ein Kasten der Detektion steht mittig auf seiner Zeile, ein Stück der Nachbarzeile ragt oft oben oder
 * unten hinein (gemessen: sonst las die Erkennung in einem 30 px hohen Kasten die Nachbarzeile, und eine Qualität
 * landete still in der falschen Zeile). Spalten nur über den Zeilen dieses Blocks. null = keine Schrift oder zu klein
 * (dann bleibt der Ausschnitt, wie er ist).
 */
export function inkBounds(img: Rgb): { x0: number; y0: number; x1: number; y1: number } | null {
  const { width: w, height: h, data } = img;
  if (!validSize(img) || w < 4 || h < 4) return null;
  const m = new Uint8Array(w * h);
  for (let i = 0, k = 0; k < w * h; i += 3, k++) m[k] = Math.max(data[i], data[i + 1], data[i + 2]);
  const sorted = Uint8Array.from(m).sort();
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const lo = q(0.3);
  const hi = q(0.98);
  if (hi - lo < 40) return null;
  const th = Math.max(80, lo + 0.45 * (hi - lo));
  const rowN = new Array<number>(h).fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x] >= th) rowN[y]++;
  // Blöcke von Zeilen mit Schrift (eine leere Zeile dazwischen erlaubt)
  const blocks: { y0: number; y1: number }[] = [];
  for (let y = 0; y < h; y++) {
    if (!rowN[y]) continue;
    const last = blocks[blocks.length - 1];
    if (last && y - last.y1 <= 2) last.y1 = y;
    else blocks.push({ y0: y, y1: y });
  }
  if (!blocks.length) return null;
  const mid = (h - 1) / 2;
  const dist = (b: { y0: number; y1: number }) => (mid >= b.y0 && mid <= b.y1 ? 0 : Math.min(Math.abs(b.y0 - mid), Math.abs(b.y1 - mid)));
  const { y0, y1 } = blocks.reduce((a, b) => (dist(b) < dist(a) || (dist(b) === dist(a) && b.y1 - b.y0 > a.y1 - a.y0) ? b : a));
  const colN = new Array<number>(w).fill(0);
  for (let y = y0; y <= y1; y++) for (let x = 0; x < w; x++) if (m[y * w + x] >= th) colN[x]++;
  let x0 = 0;
  let x1 = w - 1;
  while (x0 < w && !colN[x0]) x0++;
  while (x1 >= 0 && !colN[x1]) x1--;
  if (x1 < x0 || y1 - y0 + 1 < 4) return null;
  return { x0, y0, x1, y1 };
}

/** Ausschnitt auf die Schrift plus margin zuschneiden (nur verkleinern). left/width: Lage im Original (px). */
export function fitToInk(img: Rgb, margin = FIT_MARGIN): { image: Rgb; left: number } {
  const b = inkBounds(img);
  if (!b) return { image: img, left: 0 };
  const x0 = Math.max(0, b.x0 - margin);
  const y0 = Math.max(0, b.y0 - margin);
  const x1 = Math.min(img.width, b.x1 + 1 + margin);
  const y1 = Math.min(img.height, b.y1 + 1 + margin);
  if (x0 === 0 && y0 === 0 && x1 === img.width && y1 === img.height) return { image: img, left: 0 };
  const w = x1 - x0;
  const out = Buffer.alloc(w * (y1 - y0) * 3);
  for (let y = y0; y < y1; y++) img.data.copy(out, (y - y0) * w * 3, (y * img.width + x0) * 3, (y * img.width + x1) * 3);
  return { image: { width: w, height: y1 - y0, data: out }, left: x0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Dekodieren
// ---------------------------------------------------------------------------------------------------------------

/**
 * Ziffern, die BlackHaloOCR immer als zweifelhaft meldet (ReadResult.ambiguous, chars[].amb), egal wie sicher: Das
 * Modell verwechselt 0/6/8/9 laut Paket und an den HUD-Scans auch mit Sicherheit 1,0, eine Schwelle auf die Sicherheit
 * fängt dort nichts ab. Die 5 kam dazu, nachdem ein verkleinerter, stärker komprimierter Scan (Maßstab 0,9, JPEG 60)
 * eine Qualität 652 still als 552 las (PaddleOCR markierte sie); die 3 (3/8 ist ein bekanntes Strichpaar) vorsorglich,
 * gemessen kostet sie an den 122 HUD-Scans 6 gelbe Felder mehr (960 -> 966) und fing dort nichts zusätzlich. Eindeutig wird eine solche Ziffer nur über confirm
 * (PaddleOCR liest im selben Ausschnitt genau denselben Text ohne eigenen Zweifel) oder die eigene Ziffernerkennung
 * (glyphs.ts, nur 0/6/8/9) und die übrigen Prüfungen der Pipeline. Messung: docs/research/mining-companion.md.
 */
export const LOOKALIKE_DIGITS = '035689';

/** Modell, Zeichensatz oder Vertrag passen nicht: BlackHaloOCR kann nicht lesen (die App liest dann mit PaddleOCR). */
export class BlackHaloLoadError extends Error {
  constructor(message: string, readonly detail?: string) {
    super(message);
    this.name = 'BlackHaloLoadError';
  }
}

export interface BlackHaloOptions {
  /** Ausschnitt auf die Schrift zuschneiden (Standard: ja, FIT_MARGIN). Nur für Messungen abschaltbar. */
  fit?: boolean;
  /** Fehlersuche: Wahrscheinlichkeiten je Zeitschritt mitliefern. */
  debug?: boolean;
  /**
   * Leser für die Beschriftungen des Panels ('label': "MASS:", "RESISTANCE:", ...), die das Modell nie gelernt hat (es
   * kennt nur Werte, Erznamen, Zeilen und Signaturen). Gemessen: Mit BlackHaloOCR auch für die Beschriftungen fand die
   * Auswertung das Panel oft im falschen Maßstab (43,5 % richtige Felder, viele still falsch); mit PaddleOCR für die
   * Beschriftungen siehe Forschungsnotiz. Ohne fallback liest das Modell auch sie.
   */
  fallback?: LineReader;
  /**
   * Zweite Erkennung für die Ziffern aus LOOKALIKE_DIGITS (in der App PaddleOCR): Weil jede dieser Ziffern zweifelhaft
   * ist, wäre sonst fast jedes Feld gelb. Liest confirm im selben Ausschnitt genau denselben Text, entscheidet für jede
   * dieser Ziffern deren eigene Regel (paddle.ts: 0/6/8/9 über LOOKALIKE_SURE/MIN_P, 3 und 5 markiert PaddleOCR nie), und
   * ihre Sicherheit gilt für die Ziffer mit. Eine Ziffer wird so nur eindeutig, wenn beide Erkennungen sie lesen und
   * PaddleOCR sie auch allein nicht markiert hätte. Kostet eine Lesung mehr je Feld mit einer solchen Ziffer.
   */
  confirm?: LineReader;
  /** Nur für Messungen: statt AT_SHIFT. */
  atShift?: number;
}

/**
 * Lage eines Zeichens (ReadResult.chars[].at): Zeitschritt, an dem das Modell es ausgibt, plus AT_SHIFT Schritte. Das
 * Modell gibt Ziffern etwa 1,8 px weiter links aus als PaddleOCR (Median an 330 gleich gelesenen Ziffern, mit AT_SHIFT
 * 0,1 px; Widersprüche der eigenen Ziffernerkennung an diesen Ziffern 52 -> 10, PaddleOCR 16); die eigene
 * Ziffernerkennung (glyphs.ts) und das Teilen einer Zeile (pipeline.ts, splitPercent) erwarten die Lage wie bei
 * PaddleOCR. Gewählt an den HUD-Scans (docs/research/mining-companion.md, "BlackHaloOCR").
 */
export const AT_SHIFT = 1;

/** Arten, die das Modell nicht gelernt hat: gehen an BlackHaloOptions.fallback, wenn gesetzt. */
const UNTRAINED: ReadonlySet<ReadKind> = new Set(['label']);

/** LineReader plus load(): Modell jetzt laden und prüfen (wirft BlackHaloLoadError). */
export interface BlackHaloReader extends LineReader {
  load(): Promise<void>;
}

type Loaded = { ort: Ort; session: Session; chars: string[]; lookalike: number[]; allow: Record<ReadKind, number[]> };

/**
 * Modell laden und den Vertrag prüfen: charset.txt vorhanden, Sitzung lädt, eine Probe-Lesung (32 x 8) liefert
 * [1, 2, Zeichen + 1]. Jeder Fehler -> BlackHaloLoadError (Meldung deutsch, ohne Pfad; Einzelheiten in detail).
 */
async function loadModel(modelDir: string): Promise<Loaded> {
  const charsetFile = join(modelDir, 'charset.txt');
  if (!existsSync(join(modelDir, BLACKHALO_MODEL))) throw new BlackHaloLoadError('BlackHaloOCR ist nicht installiert (Modell fehlt).');
  if (!existsSync(charsetFile)) throw new BlackHaloLoadError('BlackHaloOCR kann nicht laden: charset.txt fehlt.');
  // Zeichensatz: eine Zeile, enthält ein Leerzeichen; ein angehängter Zeilenumbruch (Editor) zählt nicht
  const charset = readFileSync(charsetFile, 'utf8').replace(/\r?\n$/, '');
  if (!charset.length) throw new BlackHaloLoadError('BlackHaloOCR kann nicht laden: charset.txt ist leer.');
  const ort = (await import('onnxruntime-node')) as unknown as Ort;
  let session: Session;
  try {
    session = await ort.InferenceSession.create(join(modelDir, BLACKHALO_MODEL), { intraOpNumThreads: 1, graphOptimizationLevel: 'all' });
  } catch (err) {
    throw new BlackHaloLoadError('BlackHaloOCR kann nicht laden: Die Modelldatei ist beschädigt oder unvollständig.', (err as Error).message);
  }
  const chars = ['<blank>', ...charset];
  let dims: readonly number[];
  try {
    const probe = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', new Float32Array(3 * HEIGHT * MIN_WIDTH), [1, 3, HEIGHT, MIN_WIDTH]) });
    dims = probe[session.outputNames[0]].dims;
  } catch (err) {
    throw new BlackHaloLoadError('BlackHaloOCR kann nicht laden: Das Modell passt nicht zum erwarteten Eingang [1, 3, 32, Breite].', (err as Error).message);
  }
  if (dims.length !== 3 || dims[2] !== chars.length) {
    throw new BlackHaloLoadError(
      `BlackHaloOCR kann nicht laden: Modell und charset.txt passen nicht zusammen (${dims[2] ?? '?'} Klassen, ${charset.length} Zeichen + blank).`,
    );
  }
  const indices = (set: string) => chars.map((c, i) => (i > 0 && set.includes(c) ? i : -1)).filter((i) => i > 0);
  const lookalike = [...LOOKALIKE_DIGITS].map((c) => chars.indexOf(c)).filter((i) => i > 0);
  const allow = Object.fromEntries(Object.entries(CHARSETS).map(([k, set]) => [k, indices(set)])) as Record<ReadKind, number[]>;
  return { ort, session, chars, lookalike, allow };
}

/**
 * Lädt Modell und Zeichensatz beim ersten Gebrauch (oder mit load()), danach wenige ms pro Zeile (Messung in der
 * Forschungsnotiz). Scheitert das Laden, wirft jede Lesung BlackHaloLoadError, und der nächste Versuch lädt neu (eine
 * ersetzte Modelldatei hilft also ohne Neustart).
 */
export function createBlackHaloReader(modelDir: string, { fit = true, debug = false, fallback, confirm, atShift = AT_SHIFT }: BlackHaloOptions = {}): BlackHaloReader {
  let ready: Promise<Loaded> | null = null;
  const init = () => {
    if (!ready) {
      ready = loadModel(modelDir);
      ready.catch(() => {
        ready = null;
      });
    }
    return ready;
  };

  /** Ausschnitt lesen: Wahrscheinlichkeiten (nicht logarithmiert) je gültigem Zeitschritt; null = kein lesbarer Ausschnitt. */
  const run = async (img: Rgb, variant?: ReadOptions['variant']) => {
    const m = await init();
    if (!validSize(img)) return null;
    const fitted = fit ? fitToInk(img) : { image: img, left: 0 };
    const { data, width, nw, steps } = blackHaloTensor(fitted.image, variant);
    const result = await m.session.run({ [m.session.inputNames[0]]: new m.ort.Tensor('float32', data, [1, 3, HEIGHT, width]) });
    const out = result[m.session.outputNames[0]];
    const classes = (out.dims as number[])[2];
    const lp = out.data as Float32Array;
    const probs = new Float32Array(steps * classes);
    for (let i = 0; i < probs.length; i++) probs[i] = Math.exp(lp[i]);
    return { m, probs, steps, classes, nw, fitted };
  };

  return {
    name: BLACKHALO_NAME,
    signatureCrop: 'right-of-pin',
    confidentLookalikes: true,
    async load() {
      await init();
    },
    async read(img, kind, options) {
      if (fallback && UNTRAINED.has(kind)) return fallback.read(img, kind, options);
      const r = await run(img, options?.variant);
      if (!r) return null;
      const { m, probs, steps, classes, nw, fitted } = r;
      const allowed = m.allow[kind];
      const checkLookalike = kind !== 'text' && kind !== 'label';
      let text = '';
      let conf = 1;
      let ambiguous = false;
      let prev = 0;
      const pos: { c: string; at: number; p: number; amb?: boolean; frames?: number[][] }[] = [];
      for (let t = 0; t < steps; t++) {
        let best = 0;
        let bestP = probs[t * classes];
        for (const i of allowed) {
          const p = probs[t * classes + i];
          if (p > bestP) {
            bestP = p;
            best = i;
          }
        }
        if (best !== 0 && best !== prev) {
          const c = LOWER_M.has(kind) && m.chars[best] === 'M' ? 'm' : m.chars[best];
          text += c;
          pos.push({ c, at: t, p: bestP, ...(checkLookalike && m.lookalike.includes(best) ? { amb: true } : {}) });
        } else if (best !== 0 && pos.length) {
          // Wiederholung desselben Zeichens: bester Schritt zählt (wie greedy() der Referenz)
          const last = pos[pos.length - 1];
          if (bestP > last.p) last.p = bestP;
        }
        if (debug && best !== 0 && pos.length) (pos[pos.length - 1].frames ??= []).push([t, bestP, probs[t * classes], ...m.lookalike.map((i) => probs[t * classes + i])]);
        prev = best;
      }
      for (const p of pos) {
        conf = Math.min(conf, p.p);
        if (p.amb) ambiguous = true;
        // Zeitschritt -> Lage im übergebenen Ausschnitt (0..1); 4 px je Schritt im auf nw skalierten Bild
        const xFit = (((p.at + 0.5 + atShift) * 4) / nw) * fitted.image.width;
        p.at = Math.min(1, (fitted.left + xFit) / img.width);
      }
      // Zweite Meinung (confirm, in der App PaddleOCR): Liest sie im selben Ausschnitt genau denselben Text, gilt eine
      // zweifelhafte Ziffer nur dann als eindeutig, wenn sie es auch nach den Regeln der zweiten Erkennung ist (deren
      // Zweifel, deren Sicherheit für die strengere Schwelle der Pipeline). Sonst bleibt jede solche Ziffer zweifelhaft.
      if (confirm && checkLookalike && ambiguous && kind !== 'signature' && options?.variant !== 'bright') {
        const other = await confirm.read(img, kind, options);
        const same = other?.chars && other.text.replace(/\s/g, '') === text.replace(/\s/g, '');
        if (same) {
          const oc = other.chars!.filter((c) => c.c !== ' ');
          const mine = pos.filter((c) => c.c !== ' ');
          if (oc.length === mine.length) {
            ambiguous = false;
            mine.forEach((c, i) => {
              if (!c.amb) return;
              c.p = Math.min(c.p, oc[i].p);
              if (oc[i].amb) ambiguous = true;
              else delete c.amb;
            });
            conf = Math.min(...pos.map((c) => c.p));
          }
        }
      }
      return { text, confidence: text ? conf : 0, ambiguous, chars: pos };
    },
    async logProbs(img, chars) {
      const r = await run(img);
      if (!r) return null;
      const { m, probs, steps, classes } = r;
      const ids = [0, ...[...chars].map((c) => m.chars.indexOf(c))];
      if (ids.some((i) => i < 0)) return null;
      return renormLogProbs(probs, steps, classes, ids, chars);
    },
  };
}
