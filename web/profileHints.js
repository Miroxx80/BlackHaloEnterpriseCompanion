// Kleine Helfer rund um das aktive Profil (LIVE/PTU). Ohne Importe, damit Shell, Module und Tests sie nutzen können.

/** "PTU 5.0" bzw. "LIVE 4.10"; leer, wenn es kein Profil gibt (Hub). */
export function profileLabel(profile) {
  return profile ? `${profile.label} ${profile.dataVersion}` : '';
}
