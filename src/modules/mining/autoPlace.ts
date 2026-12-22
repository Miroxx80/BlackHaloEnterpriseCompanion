// Ort im Mining automatisch aus dem Standort der Telemetrie (Controls, rein lesend). Reine Regeln, ohne Timer.
// Gesetzt wird nur bei eindeutigem Treffer, sonst gilt die Wahl von Hand. Welche Namen das Spiel wirklich sendet, ist
// noch nicht am Spiel belegt: Deshalb zählen nur exakte Namen, unbekannte ergeben nie einen Ort.
import type { TelemetryPlace, TelemetrySnapshot } from '../../core/types.js';
import type { SignatureLocation } from './types.js';

/**
 * Planeten und Monde gelten nur bis zu dieser Höhe (m über Normal). Der Name allein reicht nicht: Im Yela-Gürtel und an
 * Lagrange-Punkten kann das Spiel nur "Yela" oder "Hurston" melden, dort gibt es aber andere Erze.
 */
export const SURFACE_MAX_ALTITUDE = 15_000;
/** So viele gleiche Messungen (im Sekundentakt) hintereinander, bevor der Ort wechselt oder wegfällt. */
export const PLACE_SETTLE = 3;

/** Warum es keinen Ort gibt: Controls/Telemetrie aus, keine Daten vom Spiel, Ort nicht eindeutig. */
export type AutoPlaceGap = 'controls' | 'connection' | 'unclear';

const norm = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, ' ');

/** Bezeichnungen, unter denen ein Ort gefunden wird. Der Yela-Gürtel und die freien Pyro-Asteroiden haben keine. */
function namesOf(loc: SignatureLocation): string[] {
  if (loc.surface) return [norm(loc.name)];
  if (/^HPP_(Lagrange_|Pyro_(Warm|Cool))/.test(loc.id)) return loc.name.match(/\b(HUR|CRU|ARC|MIC) L[1-5]\b|\bPYR[1-6]\b/g)?.map(norm) ?? [];
  return /[/(]/.test(loc.name) ? [] : [norm(loc.name)];
}

/** Lagrange-Punkt am Anfang des Namens: "HUR-L1 Green Glade Station" -> "hur l1", "PYR2 L4" -> "pyr2". */
function lagrange(name: string): string | null {
  const m = /^(?:((?:hur|cru|arc|mic) l[1-5])|(pyr[1-6]) l[1-5])(?![\w])/.exec(norm(name));
  return m ? (m[1] ?? m[2]) : null;
}

/** Innerster bekannter Ort der Kette, null = keiner oder mehrere. */
export function findPlace(chain: readonly TelemetryPlace[], locations: readonly SignatureLocation[]): SignatureLocation | null {
  if (chain.length < 2) return null;
  const system = norm(chain[0].name).replace(/ system$/, '');
  const here = locations.filter((l) => norm(l.system) === system).map((loc) => ({ loc, names: namesOf(loc) }));
  for (let i = chain.length - 1; i > 0; i--) {
    const point = lagrange(chain[i].name);
    const name = point ?? norm(chain[i].name);
    const hits = here.filter((h) => h.names.includes(name));
    if (hits.length) return hits.length === 1 ? hits[0].loc : null;
    // Lagrange-Punkt, den die Spieldaten nicht kennen: nicht auf den Planeten darüber ausweichen
    if (point) return null;
  }
  return null;
}

export class AutoPlace {
  /** ID des erkannten Orts oder null. */
  place: string | null = null;
  gap: AutoPlaceGap | null = 'controls';
  private pending: string | null = null;
  private count = 0;

  constructor(private readonly locations: readonly SignatureLocation[]) {}

  /** Eine Messung. true: place oder gap hat sich geändert. */
  sample(snapshot: TelemetrySnapshot | undefined, chain: readonly TelemetryPlace[] | null): boolean {
    const before = `${this.place}|${this.gap}`;
    const status = snapshot?.status ?? 'off';
    // Kurze Lücken (Laden, eingefroren): letzten Ort behalten
    if (status === 'idle' || status === 'stale') return false;
    const connected = status === 'connected';
    const next = connected ? this.decide(snapshot!.state, chain) : null;
    if (next === this.place) {
      this.count = 0;
    } else {
      this.count = this.count > 0 && next === this.pending ? this.count + 1 : 1;
      this.pending = next;
      // Ohne Verbindung gibt es nichts abzuwarten
      if (this.count >= PLACE_SETTLE || !connected) {
        this.place = next;
        this.count = 0;
      }
    }
    this.gap = this.place ? null : status === 'off' ? 'controls' : !connected || chain === null ? 'connection' : 'unclear';
    return before !== `${this.place}|${this.gap}`;
  }

  private decide(state: Record<string, unknown>, chain: readonly TelemetryPlace[] | null): string | null {
    const hit = chain && findPlace(chain, this.locations);
    if (!hit) return null;
    if (!hit.surface) return hit.id;
    const altitude = state['vehicle.altitude'];
    if (typeof altitude === 'number') return altitude <= SURFACE_MAX_ALTITUDE ? hit.id : null;
    // Zu Fuß gibt es keine Höhe: nur behalten, was im Fahrzeug schon belegt war. Im Schiff heißt keine Höhe "im All".
    const onFoot = state['actor.locomotion'] === 'onFoot';
    return onFoot && this.place === hit.id ? hit.id : null;
  }
}
