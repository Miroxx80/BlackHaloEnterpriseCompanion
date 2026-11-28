// Fingerabdruck von Bildern (Bereichsaufnahme der Desktop-App und Live-Lesen im Mining-Modul).

/**
 * Fingerabdruck eines Bilds (FNV-1a über alle Bytes plus Länge), um bitgleiche Bilder zu erkennen: Ein laufendes Spiel
 * liefert im Suchband praktisch nie zweimal genau dieselben Pixel. Kostet für das Band (684 KB) etwa 1 ms. Gleicher
 * Fingerabdruck heißt fast sicher gleiches Bild (Zufallstreffer 1 zu 4 Milliarden).
 */
export function frameHash(data: Uint8Array): number {
  let h = (0x811c9dc5 ^ data.length) >>> 0;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 0x01000193);
  return h >>> 0;
}
