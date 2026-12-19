// Kleine Helfer rund um das aktive Profil (LIVE/PTU). Ohne Importe, damit Shell, Module und Tests sie nutzen können.

/** "PTU 5.0" bzw. "LIVE 5.0"; leer, wenn es kein Profil gibt (Hub). dataVersion: Spielversion des Kanals, nicht der Stand der Spieldaten. */
export function profileLabel(profile) {
  return profile ? `${profile.label} ${profile.dataVersion}` : '';
}

/**
 * Hinweise, wenn Profil und Spieldaten bzw. Sprachpaket nicht zusammenpassen. Nur Information, sperrt nichts.
 * dataBuild: Stand der Spieldaten, z. B. "4.10.3-LIVE.13165946", verglichen mit der Spielversion des Profils (dataVersion); ocr: die Seite liest Text vom Bildschirm.
 */
export function profileHints(profile, { dataBuild, ocr = false } = {}) {
  if (!profile) return [];
  const hints = [];
  const ver = /^(\d+\.\d+)/.exec(dataBuild ?? '')?.[1];
  if (ver && ver !== profile.dataVersion) {
    hints.push(`Spieldaten ${ver}, Profil ${profile.label} ${profile.dataVersion}: Werte können abweichen`);
  }
  if (ocr && profile.languagePack !== 'standard') {
    hints.push('Texterkennung ist auf das Standard-Sprachpaket gelernt');
  }
  return hints;
}
