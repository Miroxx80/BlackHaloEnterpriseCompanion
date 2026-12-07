// Testflug für die Fieldmap: erzeugt Rohframes wie die gRPC-Quelle (snake_case, Enum-Namen). proto3: false/0 werden weggelassen.
// Früher die Telemetrie-Quelle "mock" (Anzeige "Test") im Produkt; jetzt nur noch Testdaten.

const FLIGHT_SECONDS = 60;

const DEPLOY = 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_';

function lerp(a, b, t0, t1, t) {
  if (t <= t0) return a;
  if (t >= t1) return b;
  return a + ((b - a) * (t - t0)) / (t1 - t0);
}

function round(v, digits) {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Rohframe zum Zeitpunkt t (Sekunden) eines 60-s-Flugs: zu Fuß, Start, Quantum-Sprung, Landung. */
export function mockFrame(t) {
  const s = ((t % FLIGHT_SECONDS) + FLIGHT_SECONDS) % FLIGHT_SECONDS;
  if (s < 3) return { actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_ON_FOOT' } } };

  let gear = 'DEPLOYED';
  if (s >= 10 && s < 12) gear = 'RETRACTING';
  else if (s >= 12 && s < 52) gear = 'RETRACTED';
  else if (s >= 52 && s < 54) gear = 'DEPLOYING';

  let speed = 0;
  let altitude = 0;
  let vertical = 0;
  let mode = 'VEHICLE_MASTER_MODE_SCM';
  let spooled = false;
  let qdrv = false;
  if (s >= 10 && s < 12) { speed = lerp(0, 40, 10, 12, s); altitude = lerp(0, 30, 10, 12, s); vertical = 15; }
  else if (s >= 12 && s < 30) { speed = lerp(40, 200, 12, 30, s); altitude = lerp(30, 2000, 12, 30, s); }
  else if (s >= 30 && s < 34) { mode = 'VEHICLE_MASTER_MODE_NAVIGATION'; speed = lerp(200, 400, 30, 34, s); altitude = 2000; spooled = s >= 32; }
  else if (s >= 34 && s < 44) { mode = 'VEHICLE_MASTER_MODE_NAVIGATION'; speed = lerp(400, 5_000_000, 34, 36, s); altitude = 2000; spooled = true; qdrv = true; }
  else if (s >= 44 && s < 52) { speed = lerp(5_000_000, 150, 44, 46, s); altitude = lerp(2000, 500, 44, 52, s); }
  else if (s >= 52 && s < 57) { speed = lerp(150, 5, 52, 57, s); altitude = lerp(500, 0, 52, 57, s); vertical = -lerp(0, 40, 52, 57, s); }
  const landed = s < 10 || s >= 57;
  if (landed) { speed = 0; altitude = 0; vertical = 0; }

  const instruments = {
    hydrogen_fuel: round(lerp(0.95, 0.9, 3, 60, s), 4),
    quantum_fuel: round(lerp(0.8, 0.6, 34, 44, s), 4),
  };
  if (speed) instruments.speed = round(speed, 2);
  if (vertical) instruments.vertical_speed_indicator = round(vertical, 2);
  if (altitude) instruments.altitude = round(altitude, 2);

  const flightState = { gear: DEPLOY + gear };
  if (landed) flightState.is_landed = true;

  const state = {
    class_name: 'AEGS_Gladius',
    name: 'Gladius',
    manufacturer: 'Aegis Dynamics',
    health: 1,
    shields: { level: 0.9 },
    flight: { state: flightState, instruments },
    master_mode: spooled ? { mode, spooled: true } : { mode },
  };
  if (s >= 10 && s < 57) state.lights_enabled = true;
  state.power = { powerplants: true };
  if (qdrv) state.annunciators = { qdrv: 'ANNUNCIATOR_STATE_MINOR_ON' };
  return { actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED' } }, vehicle: { state } };
}

/**
 * Frames für das lokale Testspiel (test/helpers/fakeGame.mjs, nur Felder der Test-Proto): Gladius mit ausgefahrenem
 * Fahrwerk, Geschwindigkeit steigt mit jedem Frame (damit es Deltas gibt).
 */
export const gameFlight = (i) => ({
  vehicle: {
    state: {
      class_name: 'AEGS_Gladius',
      name: 'Gladius',
      manufacturer: 'Aegis Dynamics',
      flight: { state: { gear: `${DEPLOY}DEPLOYED` }, instruments: { speed: 100 + i } },
    },
  },
});
