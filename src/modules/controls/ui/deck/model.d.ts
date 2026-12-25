// Typen zu model.js für den Server (deckLayout.ts). Alles entspricht der gespeicherten Form (JSON).
import type { AnnunciatorLamp } from '../../telemetry/model.js';
import type { Style } from '../style.js';

export type GridId = 'xl' | 'compact';
export type GaugeView = 'number' | 'bar' | 'side' | 'tank' | 'cells' | 'ring' | 'segments' | 'line' | 'monitor';

interface Sends {
  /** Aktionsname des Spiels. Fehlt er, gilt die Taste. */
  action?: string;
  /** Taste, z. B. "lalt+n". Beim Treiber "Tasten" zählt nur sie. */
  key?: string;
  /** Feste Haltezeit in ms. Ohne: kurzer Druck. */
  hold?: number;
}
interface Pictured { icon?: string; tint?: string }

/** Eigenes Aussehen (Rand, Leuchten, Hintergrund), wie bei Ordnern der freien Fläche. Ohne Angabe sieht die Kachel aus wie immer. */
export type DeckTile = { label: string; style?: Omit<Style, 'charge'> } & (
  | ({ type: 'toggle'; field: string; invert?: true } & Sends)
  /** press "held": so lange halten wie der Finger. Der Client misst und schickt ms beim Loslassen. */
  /** danger: nicht umkehrbar, die Oberfläche löst erst nach einer Sekunde Drücken aus (DANGER_MS in view.js). */
  | ({ type: 'action'; press?: 'held'; danger?: true } & Pictured & Sends)
  | ({ type: 'locked' } & Pictured)
  | { type: 'page'; page: string; arrow?: true }
  | { type: 'folder'; page: string; icon?: string; back?: true }
  | { type: 'lamp'; lamp: AnnunciatorLamp }
  | ({ type: 'gauge'; field: string; view?: GaugeView } & Sends)
  /** action gilt außerhalb von NAV, actionNav im Modus NAV. */
  | ({ type: 'master'; actionNav?: string } & Sends)
  | ({ type: 'operator' } & Sends)
  | ({ type: 'quantum' } & Sends)
  | { type: 'boost' }
  | { type: 'mission' }
  | { type: 'status' }
);
export type DeckTileType = DeckTile['type'];
export type Placement = [tile: string, col: number, row: number];

export interface DeckPage {
  id: string;
  label: string;
  /** Hauptseite, deren Kachel mitleuchtet; beim Ordner die Seite, zu der er gehört. */
  parent?: string;
  /** Ordner: kein eigener Reiter, erreichbar nur über seine Kachel. */
  folder?: true;
  xl: Placement[];
  /** Eigene Auswahl fürs Handy. Fehlt sie, zeigt das Handy die Kacheln des großen Rasters. */
  compact?: Placement[];
}

export interface DeckLayout {
  version: 3;
  kind: 'deck';
  tiles: Record<string, DeckTile>;
  pages: DeckPage[];
}

export const GRIDS: Record<GridId, { cols: number; rows: number }>;
export const NAV_SUFFIX: ':nav';
export function isDeck(layout: unknown): layout is DeckLayout;
export function pageOf(deck: DeckLayout, id: string): DeckPage | undefined;
export function pageTiles(deck: DeckLayout, pageId: string, grid: GridId): { grid: GridId; tiles: { id: string; col: number; row: number; tile: DeckTile }[] };
export function pageLit(deck: DeckLayout, current: string, target: string): boolean;
export function pressId(id: string, tile: DeckTile, masterMode: unknown): string;
