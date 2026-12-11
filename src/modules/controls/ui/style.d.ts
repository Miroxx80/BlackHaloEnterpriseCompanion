// Typen zu style.js für den Server (layout.ts).

type Border = 'solid' | 'dashed' | 'striped';
type Width = 'thin' | 'medium' | 'thick';

/** Normalform: Standardwerte fehlen, Farben sind klein geschrieben (#rrggbb). */
export interface Style {
  border?: Exclude<Border, 'solid'>;
  width?: Exclude<Width, 'thin'>;
  /** Randfarbe. */
  edge?: string;
  glow?: true;
  /** Hintergrund. */
  face?: string;
}

export const BORDERS: Border[];
export const WIDTHS: Width[];
export const THICKNESS: Record<Border, Record<Width, number>>;
export const PALETTE: { name: string; hex: string }[];
/** Wirft einen Error mit deutscher Meldung; undefined, wenn alles Standard ist. */
export function parseStyle(raw: unknown): Style | undefined;
export function inkOn(hex: string): '#ffffff' | '#000000';
export function lookOf(style?: Style): { classes: string[]; vars: Record<string, string> };
