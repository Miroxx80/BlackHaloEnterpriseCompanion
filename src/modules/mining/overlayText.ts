// Text fürs Overlay über dem Spiel: je Kontakt eine Zeile, nur die wahrscheinlichste Deutung, nie Alternativen.
// Reine Regeln ohne Server und ohne Fenster, testbar (test/mining.test.mjs). Aufgerufen von overlayState() in index.ts.

/**
 * Ab diesem Anteil der besten Deutung eines bestätigten Werts gilt sie im Overlay als sicher (normale Schrift);
 * darunter schräg. 0,95 = 95 %. Jede Rohstein-Signatur, die nicht auf ,000 endet, hat genau eine Deutung (100 %);
 * die Grenze greift also vor allem bei Werten, die mehrere Deutungen haben könnten.
 */
export const OVERLAY_SURE_WEIGHT = 0.95;

/** Was overlayLabel vom aufbereiteten Kontakt braucht (present() in index.ts liefert mehr, das stört nicht). */
export interface OverlayContactInput {
  state: 'confirmed' | 'uncertain';
  kind: 'exact' | 'class' | 'uncertain';
  /** Je Alternative die kurze Deutung ("2× Beryl"; Klasse: Bezeichnung aus kiloClass, z. B. "Bodenvorkommen/Bergung"). */
  alternatives: { label?: unknown }[];
  /** Bestätigt mit genauem Wert: Deutungen nach Anteil (summarizeSignature). */
  candidates?: { short?: unknown; weight?: unknown }[];
  /** Bestätigt mit genauem Wert: keine Deutung passt zum gewählten Ort. */
  outOfPlace?: boolean;
}

/** Eine Zeile fürs Overlay: text = wahrscheinlichste Deutung; sure = normale Schrift, sonst schräg. */
export interface OverlayLabel {
  text: string;
  sure: boolean;
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : '');

/**
 * Overlay-Zeile eines Kontakts. Nur die wahrscheinlichste Deutung, ohne "?", ohne "oder …", ohne Zusätze:
 * - bestätigt mit genauem Wert: kurze Deutung der besten Deutung ("3× Beryl"),
 * - bestätigt als Klasse (Wert auf ,000): Klassen-Bezeichnung ("Bodenvorkommen/Bergung", im All "Bergung"),
 * - unsicher: die Deutung der vordersten Alternative (Wert: ihre kurze Deutung; Klasse: Klassen-Bezeichnung).
 * Sicher (normale Schrift) nur: bestätigt UND (Klasse oder beste Deutung mit Anteil ≥ OVERLAY_SURE_WEIGHT) UND passt
 * zum Ort. Sonst schräg. Nie leerer Text ("unbekannt", falls nichts da ist).
 */
export function overlayLabel(c: OverlayContactInput): OverlayLabel {
  const alts = Array.isArray(c.alternatives) ? c.alternatives : [];
  const lead = text(alts[0]?.label);
  const confirmed = c.state === 'confirmed';
  const top = confirmed && c.kind !== 'class' && Array.isArray(c.candidates) ? c.candidates[0] : undefined;
  const label = (top ? text(top.short) : '') || lead || 'unbekannt';
  const weight = typeof top?.weight === 'number' ? top.weight : 0;
  const sure = confirmed && (c.kind === 'class' || weight >= OVERLAY_SURE_WEIGHT) && !c.outOfPlace;
  return { text: label, sure };
}
