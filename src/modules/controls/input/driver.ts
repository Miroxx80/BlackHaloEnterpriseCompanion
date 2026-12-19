import type { Logger } from '../../../core/types.js';
import type { ForegroundOptions, Target } from './foreground.js';
import type { KeyCombo } from './keys.js';
import type { Timing } from './sequence.js';

/**
 * Abstraktion für das Auslösen von Tastendrücken im Spiel.
 * Neue Treiber werden nur in controls/index.ts registriert, der Rest des Moduls bleibt unverändert.
 */
export interface InputDriver {
  readonly name: string;
  /**
   * Drückt eine Kombination. holdMs: so lange halten (sonst kurzer Tastendruck).
   * onDown: einmal, wenn das Halten beginnt. Nur für die Anzeige: wird nicht abgewartet, ein Fehler darin ändert nichts.
   */
  press(combo: KeyCombo, holdMs?: number, action?: string, onDown?: () => void): Promise<void>; // Tasten-Treiber ignorieren action
  /** Aktionsname -> verfügbar; null = noch unbekannt. Nur game-action. */
  availability?(): Record<string, boolean> | null;
  onAvailability?(fn: () => void): () => void;
  /** Nimmt das Spiel keine Befehle an: was dort einzuschalten ist, sonst null. Einen Wechsel meldet onAvailability. */
  notice?(): string | null;
  stop?(): void | Promise<void>;
}

export interface DriverOptions {
  target: Target;
  timing: Timing;
  foreground: ForegroundOptions;
}

export type DriverFactory = (log: Logger, options: DriverOptions) => InputDriver | Promise<InputDriver>;
