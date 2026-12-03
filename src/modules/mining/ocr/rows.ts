/**
 * Zeilen der Zusammensetzung über ihre feste Lage unter "COMP." finden, statt sie aus den Kästen der Detektion
 * zusammenzusetzen. Das Panel ist starr: Die Zeilen beginnen in festem Abstand unter der Beschriftung und folgen
 * einander in festem Abstand. Vor Asteroidentrümmern (Aaron Halo) erzeugt jeder helle Brocken zusätzliche Kästen der
 * Detektion; gemessen an 20 Scans von dort: Zeilen zu viel, Splitter als Ziffer vor dem Anteil ("418.00%"),
 * verstümmelte Namen, obwohl die Zeile sauber im Bild stand. Ein Raster fragt nicht nach Kästen: Ein Splitter kann
 * keine Zeile erfinden und keinen Ausschnitt verschieben, nur noch ein Zeichen verdecken.
 *
 * Ablauf: Schrift vom Hintergrund trennen (helle, dünne Striche: Zylinderhut-Filter, hält auch vor hellem Boden),
 * dann Lage und Zeilenabstand des Rasters wählen, bei denen die Schrift am besten in den Zeilen und nicht dazwischen
 * liegt. Gezählt werden die Zeilen von oben, bis ein Platz leer ist. Alle Maße gelten für Maßstab 1 (pipeline.ts
 * rechnet ein Panel in anderer Größe vorher um) und sind an den bestätigten Scans gemessen.
 */
import type { Rgb } from './image.js';
import type { Box } from './layout.js';

/** Höhe der Schrift einer Zeile (px). */
const TEXT_H = 9;
/** Mögliche Zeilenabstände (px); gemessen 14,25 bis 15,25, mit etwas Spiel. */
const PITCHES = [14.25, 14.5, 14.75, 15, 15.25, 15.5];
/** Oberkante der ersten Zeile unter der Oberkante der Beschriftung "COMP." (px), von..bis. */
const FIRST_TOP: [number, number] = [34, 50];
/**
 * Spalten der Zeile gegenüber der linken Kante von "COMP.": Schrift insgesamt, Anteil, Name. Gemessen beginnt der
 * Anteil bei 3 bis 4 px, die Qualität endet rechtsbündig bei 170 px. Der Bereich ist bewusst knapp: Ein Splitter
 * links oder rechts neben der Zeile galt sonst als ihr Anfang oder als ihre Qualität.
 */
const ROW_X: [number, number] = [0, 173];
const PCT_X: [number, number] = [-2, 42];
const NAME_X: [number, number] = [44, 126];
/** Ab dieser Helligkeit über der Umgebung zählt ein Pixel als Schrift (wie beim Ausschneiden der Lerndaten). */
const INK = 45;
/** Fenster des Zylinderhut-Filters (px): breiter als ein Strich der Schrift, schmaler als ein Brocken. */
const HAT = 9;
/** Eine Zeile hat mindestens so viele Schrift-Pixel insgesamt, im Anteil und im Namen. */
const MIN_ROW_INK = 60;
const MIN_PART_INK = 18;
/** Die Qualität steht rechts, frühestens ab hier (px ab "COMP."), und ist höchstens so breit (vier Ziffern). */
const QUALITY_FROM = 118;
const QUALITY_MAX_W = 31;
/** Ab dieser Lücke (px) endet beim Gang von rechts die Qualität (Ziffern untereinander: 1 bis 2 px). */
const QUALITY_GAP = 3;

export interface RowBoxes {
  /** Anteil und Name (ohne Qualität, wenn sie abgeteilt werden konnte). */
  left: Box;
  /** Qualität; null: nicht sicher abzuteilen (dann teilt pipeline.ts sie über die gelesene Zeile ab). */
  quality: Box | null;
}

/** Kleinster bzw. größter Wert in einem Fenster von n (ungerade) je Achse, Rand: nur vorhandene Pixel. */
function rank(src: Uint8Array, w: number, h: number, n: number, pick: (a: number, b: number) => number): Uint8Array {
  const r = n >> 1;
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = src[y * w + x];
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) v = pick(v, src[y * w + k]);
      tmp[y * w + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = tmp[y * w + x];
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) v = pick(v, tmp[k * w + x]);
      out[y * w + x] = v;
    }
  }
  return out;
}

/**
 * Zeilen unter der Beschriftung `comp` (Kasten wie von der Detektion, Maßstab 1). max: höchstens so viele Zeilen;
 * panelRight: rechter Rand des Panels (Schrift rechts davon gehört nicht dazu). null: keine Zeile gefunden (dann
 * bleibt pipeline.ts bei den Kästen der Detektion).
 */
export function findRows(img: Rgb, comp: Box, max: number, panelRight: number): RowBoxes[] | null {
  const rx0 = Math.max(0, Math.round(comp[0] + ROW_X[0]) - 4);
  const rx1 = Math.min(img.width, Math.round(Math.min(panelRight, comp[0] + ROW_X[1])) + 1);
  const ry0 = Math.max(0, Math.round(comp[1] + FIRST_TOP[0]) - 8);
  const ry1 = Math.min(img.height, Math.round(comp[1] + FIRST_TOP[1] + PITCHES[PITCHES.length - 1] * max) + 8);
  const w = rx1 - rx0;
  const h = ry1 - ry0;
  if (w < 120 || h < TEXT_H + 6) return null;
  // Helligkeit (größter Kanal: die Schrift ist gelb, weiß, rot oder grün) und Zylinderhut: Bild minus Öffnung
  const g = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = ((ry0 + y) * img.width + rx0 + x) * 3;
      g[y * w + x] = Math.max(img.data[o], img.data[o + 1], img.data[o + 2]);
    }
  }
  const opened = rank(rank(g, w, h, HAT, Math.min), w, h, HAT, Math.max);
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) ink[i] = g[i] - opened[i] > INK ? 1 : 0;

  const col = (dx: number) => Math.max(0, Math.min(w, Math.round(comp[0] + dx) - rx0));
  /** Schrift-Pixel je Bildzeile in einem Spaltenbereich (px ab "COMP."). */
  const profile = ([a, b]: [number, number]) => {
    const p = new Float32Array(h);
    const [x0, x1] = [col(a), col(b)];
    for (let y = 0; y < h; y++) {
      let n = 0;
      for (let x = x0; x < x1; x++) n += ink[y * w + x];
      p[y] = n;
    }
    return p;
  };
  const all = profile(ROW_X);
  const pct = profile(PCT_X);
  const name = profile(NAME_X);
  const sum = (p: Float32Array, y0: number, y1: number) => {
    let s = 0;
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) s += p[y];
    return s;
  };

  // Raster wählen: Schrift in den Zeilen, möglichst keine direkt darüber und darunter; gezählt von oben bis zum
  // ersten leeren Platz
  let best: { score: number; tops: number[] } | null = null;
  for (const pitch of PITCHES) {
    for (let dy = FIRST_TOP[0]; dy <= FIRST_TOP[1]; dy++) {
      const tops: number[] = [];
      let score = 0;
      for (let k = 0; k < max; k++) {
        const t = Math.round(comp[1] + dy + pitch * k) - ry0;
        if (t < 2 || t + TEXT_H + 2 > h) break;
        const inRow = sum(all, t, t + TEXT_H);
        if (inRow < MIN_ROW_INK || sum(pct, t, t + TEXT_H) < MIN_PART_INK || sum(name, t, t + TEXT_H) < MIN_PART_INK) break;
        score += inRow - sum(all, t - 2, t) - sum(all, t + TEXT_H, t + TEXT_H + 2);
        tops.push(t);
      }
      if (tops.length && (!best || score > best.score)) best = { score, tops };
    }
  }
  if (!best) return null;

  const rows: RowBoxes[] = [];
  const [cx0, cx1] = [col(ROW_X[0]), col(ROW_X[1])];
  for (const t of best.tops) {
    // Spalten mit Schrift in dieser Zeile
    const has = (x: number) => {
      for (let y = t; y < t + TEXT_H; y++) if (ink[y * w + x]) return true;
      return false;
    };
    let first = cx0;
    let last = cx1 - 1;
    while (first < cx1 && !has(first)) first++;
    while (last >= cx0 && !has(last)) last--;
    if (last - first < 20) continue;
    const box = (a: number, b: number): Box => [rx0 + a - 1, ry0 + t - 1, b - a + 3, TEXT_H + 2];
    // Qualität: von rechts, bis eine Lücke kommt
    let qStart = last;
    let gap = 0;
    let nameEnd = -1;
    for (let x = last; x >= first; x--) {
      if (has(x)) {
        if (gap >= QUALITY_GAP) {
          nameEnd = x;
          break;
        }
        qStart = x;
        gap = 0;
      } else gap++;
    }
    const qualityOk = nameEnd >= 0 && last - qStart + 1 <= QUALITY_MAX_W && qStart >= col(QUALITY_FROM);
    rows.push(qualityOk ? { left: box(first, nameEnd), quality: box(qStart, last) } : { left: box(first, last), quality: null });
  }
  return rows.length ? rows : null;
}
