// Gedächtnis der Deck-Anzeigen: Verlauf, Nachlauf, Beschleunigung, Sprungstrecke. Kein DOM, keine eigene Uhr, kein Senden.
// Alle update()-Aufrufe bekommen die Zeit in ms (performance.now()) und den Status der Telemetrie (snapshot.status):
//   'connected'  der Wert zählt
//   'stale'      Bild eingefroren: nichts ändert sich
//   sonst        Verbindung weg: alles vergessen, damit kein alter Wert neben einem neuen steht
// Telemetrie kommt nur bei Änderungen. update() deshalb aus einem Zeitgeber aufrufen (alle 75 bis 250 ms), nicht nur bei neuen Werten.
import { clamp01, isNum } from './draw.js';

/** Verlauf für gauge({ view: 'line' }). update() liefert höchstens size Werte von 0 bis 1, null ist eine Lücke. range: [min, max], sonst passend zu den Werten. */
export function createHistory({ size = 48, every = 250, range = null } = {}) {
  let samples = [];
  let last = null;
  const longest = 2000;

  function levels() {
    const known = samples.filter(isNum);
    if (!known.length) return samples.map(() => null);
    let [low, high] = range ?? [Math.min(...known), Math.max(...known)];
    if (!range) {
      // Mindestspanne, damit Rauschen nicht wie ein Ausschlag aussieht
      const span = Math.max(high - low, Math.max(Math.abs(high), 1) * 0.02);
      low -= span * 0.08;
      high += span * 0.08;
    }
    return samples.map((v) => (isNum(v) ? clamp01((v - low) / (high - low || 1)) : null));
  }
  function update(value, now, status) {
    if (status === 'stale') {
      last = null;
      return levels();
    }
    if (status !== 'connected') {
      samples = [];
      last = null;
      return [];
    }
    const sample = isNum(value) ? value : null;
    const due = last === null ? 1 : Math.floor((now - last) / every);
    if (due < 1) {
      // Zwischen zwei Takten zählt der jüngste Wert
      if (samples.length) samples[samples.length - 1] = sample;
      return levels();
    }
    // Ausgelassene Takte (Zeitgeber im Hintergrund gedrosselt): kurz gilt der letzte Wert weiter, sonst bleibt eine Lücke
    const filler = last !== null && now - last <= longest ? samples.at(-1) ?? null : null;
    for (let i = 1; i < Math.min(due, size); i++) samples.push(filler);
    samples.push(sample);
    samples = samples.slice(-size);
    last = last === null ? now : last + due * every;
    return levels();
  }
  return { update };
}

/** Nachlauf (Schilde, Gesundheit): Fällt der Wert, bleibt die alte Höhe kurz stehen und läuft dann nach. Liefert trail für gauge() oder null. */
export function createTrail() {
  const step = 75;
  const hold = 6;
  let ratio = null;
  let lead = 0;
  let held = 0;
  let last = 0;
  return {
    update(value, now, status) {
      if (status === 'stale' && ratio !== null) {
        last = now;
        return lead;
      }
      if (status !== 'connected' || !isNum(value)) {
        ratio = null;
        return null;
      }
      const next = clamp01(value);
      if (ratio === null) {
        lead = next;
        last = now;
        held = 0;
      } else if (next < ratio) {
        held = hold;
        last = now;
      }
      ratio = next;
      const steps = Math.max(0, Math.floor((now - last) / step));
      last += steps * step;
      for (let i = 0; i < Math.min(steps, 100) && lead > ratio; i++) {
        if (held > 0) held--;
        else lead -= Math.max((lead - ratio) * 0.2, 0.008);
      }
      lead = Math.max(lead, ratio);
      return lead;
    },
  };
}

/** Änderung je Sekunde über die letzte Sekunde (Beschleunigung aus dem Tempo). null, solange weniger als 0,4 s bekannt sind. */
export function createTrend() {
  const span = 1000;
  let samples = [];
  let shown = null;
  return {
    update(value, now, status) {
      if (status === 'stale') {
        samples = [];
        return shown;
      }
      if (status !== 'connected' || !isNum(value)) {
        samples = [];
        shown = null;
        return null;
      }
      // Nach einer langen Pause fängt die Messung neu an
      if (samples.length && now - samples.at(-1)[0] > 2 * span) samples = [];
      samples.push([now, value]);
      while (samples.length > 2 && now - samples[1][0] >= span) samples.shift();
      const [since, before] = samples[0];
      shown = now - since >= 400 ? ((value - before) * 1000) / (now - since) : null;
      return shown;
    },
  };
}

/** Merkt sich den Quantum-Sprung für quantumPhase(): Strecke zu Beginn und ob es schon eine Ankunftszeit gab. */
export function createTrip() {
  const fresh = () => ({ start: null, etaSeen: false });
  let trip = fresh();
  return {
    update({ quantum, eta, distance }, status) {
      if (status === 'stale') return { ...trip };
      if (status !== 'connected' || quantum !== 'traveling') trip = fresh();
      else {
        if (trip.start === null && isNum(distance) && distance > 0) trip.start = distance;
        if (isNum(eta)) trip.etaSeen = true;
      }
      return { ...trip };
    },
  };
}
