// Farben und Maße der Deck-Kacheln. Reine Daten, kein DOM.
// Dieselben Farben stehen als --deck-* in web/deck.css (accentText -> --deck-accent-text, TINT.radar -> --deck-tint-radar).
// Der Test controls-deck-foundation vergleicht beide Dateien: Farbe immer an beiden Stellen ändern.

export const COLORS = {
  // Rollen
  label: '#8fb3d9', value: '#eaf4ff', accent: '#3d9df2', mode: '#9b7cf2', danger: '#ff4136', caution: '#d9a441',
  active: '#ffd01c', ready: '#4cd96a', charge: '#2fc4a8', gold: '#eec65a', lock: '#f0a020',
  // Flächen
  ground: '#0e1522', face: '#0a1220', track: '#16263a', plate: '#111c2d', well: '#05080f',
  capTop: '#3a4a5e', capBottom: '#141d2a', capShadow: '#070b12',
  // Fehlt, gesperrt
  absent: '#4f6378', absentText: '#7f93a8', action: '#ecf0f6', actionLocked: '#8d99a8', navSub: '#16324f',
  // Warnlampen
  lampOff: '#8c9baa', lampOffText: '#74829a', lampNominal: '#00d4aa', lampNominalText: '#00eeb8',
  lampMinor: '#e0a526', lampMinorText: '#ffd27a', lampMinorLit: '#ffe0a0', lampMajor: '#da3633', lampMajorText: '#ffb3b0', lampMajorLit: '#ffd9d7',
  // Nachlauf und Gesundheit
  trailShield: '#5555ff', trailHealth: '#5d0000', health: '#aa0000', healthTrack: '#550000', black: '#000000', white: '#ffffff',
  // CrimeStat
  crimeClean: '#3dd87a', crimeLow: '#f2d33a', crimeMid: '#ff8f2e', crimeHigh: '#ff4533',
  // Schleier
  veilBand: '#121822', veilLine: '#3a4452', veilText: '#a3aeb9', deadTint: '#b93740', deadShade: '#3a0508', deadRim: '#9c1a20',
  inop: '#4a0c10', inopText: '#ffd6d2', passphrase: '#1c1404', passphraseText: '#ffe2b0',
};

/** Grund der Aktions-Kacheln je Kategorie (Feld "tint"). */
export const TINT = {
  power: '#0e1a2a', movement: '#0c2224', general: '#1a1e26', docking: '#14162e', quantum: '#082434', radar: '#0e2018',
  target_hailing: '#20142a', weapons: '#2a1414', mining: '#281c0c', salvage: '#1e200e', scanning: '#0c1e2c', lights: '#261e0e',
  lights_controller: '#261e0e', seat_general: '#281a10', player: '#101828', player_emotes: '#241420', player_choice: '#101e24',
  optical_tracking: '#18162c', vehicle_general: '#161e1e',
};

/** Lücke zwischen Kacheln als Anteil der Kachel. */
export const GAP = 0.065;
/** Größte Kachel in px. */
export const MAX_TILE = 200;
/** Unter dieser Kachelgröße (px) entfallen Nebentexte: Sie wären kleiner als 11 px. */
export const COMPACT_BELOW = 96;
