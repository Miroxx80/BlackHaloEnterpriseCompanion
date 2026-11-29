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
 * trennt dort also nicht; siehe LOOKALIKE_* und docs/research/mining-companion.md ("BlackHaloOCR").
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LineReader, ReadKind, ReadOptions } from './engine.js';
import type { Rgb } from './image.js';

export const BLACKHALO_NAME = 'BlackHaloOCR';
export const BLACKHALO_MODEL = 'blackhalo-ocr-v1.onnx';
const HEIGHT = 32;
const MIN_WIDTH = 8;
const MAX_WIDTH = 512;

const DIGITS = '0123456789';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/**
 * Erlaubte Zeichen je Art (wie in paddle.ts). Das Modell kennt kein kleines "m" (Milli-SCU "901.80m SCU"); bei
 * 'number' und 'scu' zählt deshalb ein "M" und wird als "m" ausgegeben.
 */
const CHARSETS: Record<ReadKind, string> = {
  number: DIGITS + '.%M',
  integer: DIGITS,
  text: LETTERS + '() ',
  scu: DIGITS + '.MSCU ',
  label: LETTERS + ':.',
  row: DIGITS + LETTERS + '.%() ',
  signature: DIGITS + LETTERS + ',.',
};
const LOWER_M: ReadonlySet<ReadKind> = new Set(['number', 'scu']);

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
  if (w < 4 || h < 4) return null;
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
 * 0/6/8/9 zweifelhaft (ReadResult.ambiguous): Das Modell ist bei Verwechslungen oft zu 100 % sicher, eine Schwelle auf
 * die Sicherheit fängt dort nichts ab. Sie bleibt trotzdem für die Fälle, in denen es selbst schwankt: Anteil unter
 * den vier Ziffern (über alle Zeitschritte des Zeichens, bester Schritt) unter LOOKALIKE_SURE oder eigene Sicherheit
 * unter LOOKALIKE_MIN_P. Gewählt an den HUD-Scans (siehe docs/research/mining-companion.md, "BlackHaloOCR"); die
 * eigentliche Absicherung gegen sichere Verwechslungen kommt aus den Prüfungen danach (Summe der Anteile, Dichte,
 * Form) und aus LOOKALIKE_ALWAYS.
 */
export const LOOKALIKE_SURE = 0.98;
export const LOOKALIKE_MIN_P = 0.995;

export interface BlackHaloOptions {
  /** Ausschnitt auf die Schrift zuschneiden (Standard: ja, FIT_MARGIN). Nur für Messungen abschaltbar. */
  fit?: boolean;
  /**
   * Jede 0/6/8/9 gilt als zweifelhaft, egal wie sicher (Standard: ja). Gemessen: Das Modell verwechselt 0/6/8/9 an den
   * HUD-Scans auch mit Sicherheit 1,0; ohne diese Regel gäbe es dort still falsche Werte.
   */
  lookalikeAlways?: boolean;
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
   * Zweite Erkennung für 0/6/8/9 (in der App PaddleOCR): Weil jede 0/6/8/9 zweifelhaft ist (lookalikeAlways), wäre
   * sonst fast jedes Feld gelb. Liest confirm im selben Ausschnitt genau denselben Text, entscheidet für jede 0/6/8/9
   * deren eigene Regel (paddle.ts: LOOKALIKE_SURE/MIN_P), und ihre Sicherheit gilt für die Ziffer mit. Eine Ziffer wird
   * so nur eindeutig, wenn beide Erkennungen sie lesen und PaddleOCR sie auch allein nicht markiert hätte. Kostet eine
   * Lesung mehr je Feld mit 0/6/8/9.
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

/** Lädt Modell und Zeichensatz beim ersten Gebrauch, danach wenige ms pro Zeile (Messung in der Forschungsnotiz). */
export function createBlackHaloReader(modelDir: string, { fit = true, lookalikeAlways = true, debug = false, fallback, confirm, atShift = AT_SHIFT }: BlackHaloOptions = {}): LineReader {
  let ready: Promise<{ ort: Ort; session: Session; chars: string[]; lookalike: number[]; allow: Record<ReadKind, number[]> }> | null = null;
  const init = () =>
    (ready ??= (async () => {
      const ort = (await import('onnxruntime-node')) as unknown as Ort;
      const session = await ort.InferenceSession.create(join(modelDir, BLACKHALO_MODEL), {
        intraOpNumThreads: 1,
        graphOptimizationLevel: 'all',
      });
      // Zeichensatz: eine Zeile, enthält ein Leerzeichen; ein angehängter Zeilenumbruch (Editor) zählt nicht
      const charset = readFileSync(join(modelDir, 'charset.txt'), 'utf8').replace(/\r?\n$/, '');
      const chars = ['<blank>', ...charset];
      const indices = (set: string) => chars.map((c, i) => (i > 0 && set.includes(c) ? i : -1)).filter((i) => i > 0);
      const lookalike = ['0', '6', '8', '9'].map((c) => chars.indexOf(c));
      const allow = Object.fromEntries(Object.entries(CHARSETS).map(([k, set]) => [k, indices(set)])) as Record<ReadKind, number[]>;
      return { ort, session, chars, lookalike, allow };
    })());

  /** Ausschnitt lesen: Wahrscheinlichkeiten (nicht logarithmiert) je gültigem Zeitschritt. */
  const run = async (img: Rgb, variant?: ReadOptions['variant']) => {
    const m = await init();
    const fitted = fit ? fitToInk(img) : { image: img, left: 0 };
    const { data, width, nw, steps } = blackHaloTensor(fitted.image, variant);
    const result = await m.session.run({ [m.session.inputNames[0]]: new m.ort.Tensor('float32', data, [1, 3, HEIGHT, width]) });
    const out = result[m.session.outputNames[0]];
    const classes = (out.dims as number[])[2];
    if (classes !== m.chars.length) throw new Error(`BlackHaloOCR: Modell hat ${classes} Klassen, charset.txt ${m.chars.length - 1} Zeichen + blank`);
    const lp = out.data as Float32Array;
    const probs = new Float32Array(steps * classes);
    for (let i = 0; i < probs.length; i++) probs[i] = Math.exp(lp[i]);
    return { m, probs, steps, classes, nw, fitted };
  };

  return {
    name: BLACKHALO_NAME,
    signatureCrop: 'right-of-pin',
    // Vorläufig: Sicherheit des Modells bei 0/6/8/9 unzuverlässig (LIESMICH), Einmessung läuft; bis dahin nur Mehrbild-Bestätigung
    singleFrameSure: false,
    async read(img, kind, options) {
      if (fallback && UNTRAINED.has(kind)) return fallback.read(img, kind, options);
      const { m, probs, steps, classes, nw, fitted } = await run(img, options?.variant);
      const allowed = m.allow[kind];
      const checkLookalike = kind !== 'text' && kind !== 'label';
      let text = '';
      let conf = 1;
      let ambiguous = false;
      let prev = 0;
      const pos: { c: string; at: number; p: number; amb?: boolean; lk?: number; frames?: number[][] }[] = [];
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
          pos.push({ c, at: t, p: bestP });
        } else if (best !== 0 && pos.length) {
          // Wiederholung desselben Zeichens: bester Schritt zählt (wie greedy() der Referenz)
          const last = pos[pos.length - 1];
          if (bestP > last.p) last.p = bestP;
        }
        if (best !== 0 && pos.length && m.lookalike.includes(best)) {
          const total = m.lookalike.reduce((s, i) => s + probs[t * classes + i], 0);
          const last = pos[pos.length - 1];
          last.lk = Math.max(last.lk ?? 0, bestP / Math.max(total, 1e-12));
        }
        if (debug && best !== 0 && pos.length) (pos[pos.length - 1].frames ??= []).push([t, bestP, probs[t * classes], ...m.lookalike.map((i) => probs[t * classes + i])]);
        prev = best;
      }
      for (const p of pos) {
        conf = Math.min(conf, p.p);
        if (checkLookalike && p.lk !== undefined) {
          const amb = lookalikeAlways || p.lk < LOOKALIKE_SURE || p.p < LOOKALIKE_MIN_P;
          if (amb) {
            p.amb = true;
            ambiguous = true;
          }
        }
        // Zeitschritt -> Lage im übergebenen Ausschnitt (0..1); 4 px je Schritt im auf nw skalierten Bild
        const xFit = (((p.at + 0.5 + atShift) * 4) / nw) * fitted.image.width;
        p.at = Math.min(1, (fitted.left + xFit) / img.width);
        delete p.lk;
      }
      // Zweite Meinung für 0/6/8/9 (confirm, in der App PaddleOCR): Liest sie im selben Ausschnitt genau denselben Text,
      // gilt eine 0/6/8/9 nur dann als eindeutig, wenn sie es auch nach den Regeln der zweiten Erkennung ist (deren
      // Zweifel, deren Sicherheit für die strengere Schwelle der Pipeline). Sonst bleibt jede 0/6/8/9 zweifelhaft.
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
      const { m, probs, steps, classes } = await run(img);
      const ids = [0, ...[...chars].map((c) => m.chars.indexOf(c))];
      if (ids.some((i) => i < 0)) return null;
      const k = ids.length;
      const lp = new Float64Array(steps * k);
      let other = 0;
      for (let t = 0; t < steps; t++) {
        let s = 0;
        for (const i of ids) s += probs[t * classes + i];
        other += 1 - s;
        for (let j = 0; j < k; j++) lp[t * k + j] = Math.log(Math.max(1e-12, probs[t * classes + ids[j]] / Math.max(s, 1e-12)));
      }
      return { chars, steps, lp, other: steps ? other / steps : 0 };
    },
  };
}
