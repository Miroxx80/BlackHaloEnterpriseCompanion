/**
 * Experimentelle Funktionen: ein allgemeiner Schalter (Einstellungen -> Allgemein, `general.experimental.enabled`,
 * Standard aus). Ist er an, sind alle hier eingetragenen Funktionen frei. So lassen sich neue Funktionen in einer
 * normalen Version mitliefern und von mehr Leuten testen, ohne eigenen Release. Was hier steht, kann sich ändern oder
 * wieder verschwinden.
 *
 * Neue Funktion: Eintrag in EXPERIMENTAL_FEATURES; Server fragt `core.experimental` (isOn/onChange), die Oberfläche
 * `api.experimental(id)` bzw. `api.onExperimental(fn)` aus der Shell.
 */
export const EXPERIMENTAL_FEATURES = [
  {
    id: 'controls.shapeEditor',
    label: 'Formen-Editor für Controls-Buttons',
    description: 'Eigene Button-Formen auf der Controls-Seite zeichnen und bearbeiten, Symbol, Text und Taste darin frei platzieren.',
  },
  {
    id: 'controls.groups',
    label: 'Gruppenrahmen für die Controls-Seite',
    description:
      'Rahmen mit Titel um Buttons, Panels, Überschriften und Linien legen (Stile: durchgezogen, gestrichelt, Warnstreifen) und im normalen Modus einklappen, vor allem am Handy. Ist der Schalter aus, bleiben vorhandene Rahmen sichtbar, lassen sich einklappen, verschieben, in der Größe ändern und löschen.',
  },
  {
    id: 'controls.buttonStyle',
    label: 'Button-Gestaltung (Farben und Ränder)',
    description:
      'Fläche, Rand, Symbol und Text eines Buttons einfärben sowie Randstärke, Randstil und Leuchten wählen. Ist der Schalter aus, bleiben gestaltete Buttons so sichtbar, lassen sich aber nicht umgestalten.',
  },
] as const satisfies readonly ExperimentalFeature[];

export interface ExperimentalFeature {
  /** "<modul>.<name>", fest; Code fragt danach. */
  id: string;
  /** Kurzer Name für die Liste unter Einstellungen -> Allgemein. */
  label: string;
  description: string;
}
export type ExperimentalFeatureId = (typeof EXPERIMENTAL_FEATURES)[number]['id'];

/** Stand für Oberfläche und Module. enabledSource "local": in local.json festgelegt (Schalter gesperrt). */
export interface ExperimentalView {
  enabled: boolean;
  enabledSource: 'settings' | 'local';
  features: ExperimentalFeature[];
}

/** Service "core.experimental": für Module auf dem Server. Im Hub immer aus. */
export interface ExperimentalService {
  /** Ist der Schalter (wie er gilt, local.json vor settings.json) an? */
  enabled(): boolean;
  /** Ist diese Funktion frei? Unbekannte IDs sind nie frei. */
  isOn(id: ExperimentalFeatureId): boolean;
  view(): ExperimentalView;
  /** Aufruf, wenn sich der geltende Wert ändert (ohne Neustart). Gibt eine Abmelde-Funktion zurück. */
  onChange(fn: (v: ExperimentalView) => void): () => void;
}
export const EXPERIMENTAL_SERVICE = 'core.experimental';

export const isExperimentalFeature = (id: string): id is ExperimentalFeatureId => EXPERIMENTAL_FEATURES.some((f) => f.id === id);

export function experimentalView(enabled: boolean, enabledSource: ExperimentalView['enabledSource']): ExperimentalView {
  return { enabled, enabledSource, features: EXPERIMENTAL_FEATURES.map((f) => ({ ...f })) };
}
