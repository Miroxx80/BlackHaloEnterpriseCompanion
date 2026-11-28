// Reine Rechnungen der schnellen Bereichsaufnahme (ohne Electron und ohne Windows-API, daher testbar).
//
// Alle Koordinaten der OCR sind in einem 1920x1080-Bild angegeben. Der alte Weg (ocrCapture.captureScreen) fragt
// desktopCapturer nach einem Vorschaubild mit höchstens 1920x1080. Chromium behält dabei das Seitenverhältnis (gemessen
// unter Xvfb, Electron 45): 2560x1440 -> 1920x1080, 1920x1200 -> 1728x1080, 3440x1440 -> 1920x804, 5120x1440 -> 1920x540,
// 1366x768 -> 1920x1079, 1360x768 -> 1913x1080 (gerundet). Ist das Vorschaubild 1920 breit, schneidet der alte Weg
// direkt daraus aus (nicht gestreckt: Ultrawide wird also gleichmäßig skaliert, das Bild ist nur weniger hoch als
// 1080); sonst streckt er es auf genau 1920x1080 (16:10, 4:3: Breite und Höhe getrennt). Die schnelle Aufnahme liest
// nur den Ausschnitt in echten Bildschirmpixeln und bildet ihn genau so ab (referenceFrame): Bei 1920x1080 ist das
// eine reine Kopie (pixelgleich zum alten Weg), sonst eine Flächenmittelung wie beim Verkleinern des alten Screenshots.
// Beide Wege sehen damit dieselbe Stelle des Bildschirms, auch wenn ein Bild über den Rückfall kommt.

export { frameHash } from '../core/frameHash.js';

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Bezugsgröße aller OCR-Koordinaten. */
export const REFERENCE = { width: 1920, height: 1080 } as const;

/** Bereich in echten Bildschirmpixeln: ganzzahlig zu lesen (grab) plus die genaue Lage darin (für die Skalierung). */
export interface SourceRect {
  /** Ganzzahliges Rechteck, das gelesen wird (liegt immer ganz auf dem Bildschirm). */
  grab: Region;
  /** Genaue (gebrochene) Lage des Bereichs relativ zu grab.x / grab.y. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Prüft einen Bereich in 1920x1080-Koordinaten (ganzzahlig, nicht leer, ganz im Bild). */
export function validRegion(r: Region): boolean {
  return (
    [r.x, r.y, r.width, r.height].every(Number.isInteger) &&
    r.width > 0 &&
    r.height > 0 &&
    r.x >= 0 &&
    r.y >= 0 &&
    r.x + r.width <= REFERENCE.width &&
    r.y + r.height <= REFERENCE.height
  );
}

/**
 * Bezugsbild des alten Wegs auf einem Bildschirm mit screenW x screenH echten Pixeln: wie groß es ist (width x height,
 * höchstens 1920x1080) und wie viele echte Pixel ein Pixel darin ist (sx, sy). Nachbildung von Chromiums Vorschaubild
 * (Seitenverhältnis behalten, gerundet) plus dem Strecken in captureScreen, wenn es nicht 1920 breit ist.
 */
export function referenceFrame(screenW: number, screenH: number): { width: number; height: number; sx: number; sy: number } {
  const s = Math.min(REFERENCE.width / screenW, REFERENCE.height / screenH);
  const thumbW = Math.round(screenW * s);
  const thumbH = Math.round(screenH * s);
  // 1920 breit: alter Weg schneidet ohne Strecken aus dem 1920 x thumbH großen Vorschaubild aus
  if (thumbW === REFERENCE.width) return { width: REFERENCE.width, height: thumbH, sx: screenW / REFERENCE.width, sy: screenH / thumbH };
  return { width: REFERENCE.width, height: REFERENCE.height, sx: screenW / REFERENCE.width, sy: screenH / REFERENCE.height };
}

/** Ergebnis von mapRegion: was gelesen wird und wie groß das Ergebnis wird. */
export interface MappedRegion extends SourceRect {
  /**
   * Größe des Ergebnisbilds. Meist die des Bereichs; ragt er über ein niedrigeres Bezugsbild hinaus (Ultrawide, z. B.
   * 5120x1440: nur 540 hoch), wird er unten abgeschnitten wie beim alten Weg (Electrons crop schneidet ebenso ab).
   */
  outWidth: number;
  outHeight: number;
}

/**
 * Bereich in 1920x1080 -> Bereich auf einem Bildschirm mit screenW x screenH echten Pixeln (gleiche Abbildung wie der
 * alte Screenshot, siehe referenceFrame). null: Der Bereich liegt ganz außerhalb des Bezugsbilds.
 */
export function mapRegion(r: Region, screenW: number, screenH: number): MappedRegion | null {
  const ref = referenceFrame(screenW, screenH);
  const outWidth = Math.min(r.width, ref.width - r.x);
  const outHeight = Math.min(r.height, ref.height - r.y);
  if (outWidth <= 0 || outHeight <= 0) return null;
  const { sx, sy } = ref;
  const x0 = r.x * sx;
  const y0 = r.y * sy;
  const x1 = (r.x + outWidth) * sx;
  const y1 = (r.y + outHeight) * sy;
  // Kleine Rechenfehler (z. B. 306.00000001) nicht zu einem ganzen Pixel mehr aufblähen
  const fl = (v: number) => Math.floor(v + 1e-6);
  const ce = (v: number) => Math.ceil(v - 1e-6);
  const gx = Math.min(screenW - 1, Math.max(0, fl(x0)));
  const gy = Math.min(screenH - 1, Math.max(0, fl(y0)));
  const gw = Math.min(screenW, Math.max(gx + 1, ce(x1))) - gx;
  const gh = Math.min(screenH, Math.max(gy + 1, ce(y1))) - gy;
  return { grab: { x: gx, y: gy, width: gw, height: gh }, x: x0 - gx, y: y0 - gy, width: x1 - x0, height: y1 - y0, outWidth, outHeight };
}

/** Gewichte einer Achse: Zielpixel i mittelt die Quellpixel, die seine Fläche überdeckt (anteilig). */
function axisWeights(srcLen: number, start: number, len: number, dstLen: number): { idx: Int32Array; w: Float32Array; off: Int32Array } {
  const scale = len / dstLen;
  const off = new Int32Array(dstLen + 1);
  const idx: number[] = [];
  const w: number[] = [];
  for (let i = 0; i < dstLen; i++) {
    off[i] = idx.length;
    let a = start + i * scale;
    let b = start + (i + 1) * scale;
    a = Math.max(0, Math.min(srcLen, a));
    b = Math.max(a, Math.min(srcLen, b));
    if (b - a < 1e-9) {
      // Bereich ragt über den Rand: nächstes Pixel nehmen
      idx.push(Math.min(srcLen - 1, Math.max(0, Math.floor(a))));
      w.push(1);
      continue;
    }
    let sum = 0;
    for (let p = Math.floor(a); p < b - 1e-9 && p < srcLen; p++) {
      const cover = Math.min(b, p + 1) - Math.max(a, p);
      if (cover <= 1e-9) continue;
      idx.push(p);
      w.push(cover);
      sum += cover;
    }
    for (let k = off[i]; k < idx.length; k++) w[k] /= sum;
  }
  off[dstLen] = idx.length;
  return { idx: Int32Array.from(idx), w: Float32Array.from(w), off };
}

/**
 * Pixel (4 Byte je Pixel, Reihenfolge B,G,R,x wie unter Windows/X11 üblich) -> RGB (3 Byte je Pixel) in Zielgröße.
 * rect: genaue Lage des Bereichs im gelesenen Bild (aus mapRegion). Ist der Bereich ganzzahlig und gleich groß wie das
 * Ziel, wird nur kopiert (keine Rundung, pixelgleich).
 */
export function toRgb(
  src: { data: Uint8Array; width: number; height: number; stride: number },
  rect: { x: number; y: number; width: number; height: number },
  dstW: number,
  dstH: number,
): Buffer {
  const out = Buffer.allocUnsafe(dstW * dstH * 3);
  const exact =
    rect.width === dstW && rect.height === dstH && Number.isInteger(rect.x) && Number.isInteger(rect.y) && rect.x + dstW <= src.width && rect.y + dstH <= src.height;
  const { data, stride } = src;
  if (exact) {
    let o = 0;
    for (let y = 0; y < dstH; y++) {
      let i = (rect.y + y) * stride + rect.x * 4;
      for (let x = 0; x < dstW; x++, i += 4) {
        out[o++] = data[i + 2];
        out[o++] = data[i + 1];
        out[o++] = data[i];
      }
    }
    return out;
  }
  // Flächenmittelung, getrennt nach Achsen: erst waagerecht jede gebrauchte Quellzeile (Float), dann senkrecht
  const cx = axisWeights(src.width, rect.x, rect.width, dstW);
  const cy = axisWeights(src.height, rect.y, rect.height, dstH);
  const y0 = cy.idx.length ? Math.min(...cy.idx) : 0;
  const y1 = cy.idx.length ? Math.max(...cy.idx) : 0;
  const rowLen = dstW * 3;
  const rows = new Float32Array((y1 - y0 + 1) * rowLen);
  for (let sy = y0; sy <= y1; sy++) {
    const base = sy * stride;
    let o = (sy - y0) * rowLen;
    for (let x = 0; x < dstW; x++, o += 3) {
      let rr = 0;
      let gg = 0;
      let bb = 0;
      for (let k = cx.off[x], end = cx.off[x + 1]; k < end; k++) {
        const i = base + cx.idx[k] * 4;
        const wt = cx.w[k];
        bb += data[i] * wt;
        gg += data[i + 1] * wt;
        rr += data[i + 2] * wt;
      }
      rows[o] = rr;
      rows[o + 1] = gg;
      rows[o + 2] = bb;
    }
  }
  const acc = new Float32Array(rowLen);
  let o = 0;
  for (let y = 0; y < dstH; y++) {
    acc.fill(0);
    for (let k = cy.off[y], end = cy.off[y + 1]; k < end; k++) {
      const r = (cy.idx[k] - y0) * rowLen;
      const wt = cy.w[k];
      for (let i = 0; i < rowLen; i++) acc[i] += rows[r + i] * wt;
    }
    for (let i = 0; i < rowLen; i++) {
      const v = Math.round(acc[i]);
      out[o++] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return out;
}

/**
 * Schwarzes Bild? (Alle Kanäle höchstens maxLevel.) So sieht eine fehlgeschlagene Aufnahme aus, z. B. Spiel im
 * exklusiven Vollbild oder gesperrter Bildschirm. Ein echtes Spielbild im Suchband hat immer HUD-Elemente.
 */
export function isBlack(rgb: Uint8Array, maxLevel = 4): boolean {
  for (let i = 0; i < rgb.length; i++) if (rgb[i] > maxLevel) return false;
  return true;
}

/** Mittlerer Unterschied zweier gleich großer Bilder je Kanalwert (0..255); verschieden groß: Infinity. */
export function meanDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length || a.length === 0) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}
