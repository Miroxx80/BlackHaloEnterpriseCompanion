// Icon-Sammlung (24er Raster, 2px Strich, eckige Enden). Wird einmal als SVG-Sprite in die Seite gelegt,
// danach überall per <svg class="ic"><use href="#i-name"/></svg> verwendet (siehe ui.js: icon()).
//
// Module wählen ihr Navigations-Icon im Manifest (nav.icon), Controls-Buttons per "icon" (Auswahl: BUTTON_ICONS).
// Unbekannte Namen fallen auf "module" zurück. Der Server lädt diese Datei, um Icon-Namen von Buttons zu prüfen
// (nur hasIcon, kein DOM): Nichts hier darf beim Laden auf document zugreifen.

const ICONS = {
  // Navigation
  controls: '<path d="M6 3v6M6 13v8M4 9h4v4H4zM12 3v10M12 17v4M10 13h4v4h-4zM18 3v2M18 9v12M16 5h4v4h-4z"/>',
  mining: '<path d="M4 20 16.5 7.5"/><path d="M9.5 3.5Q19 4 20.5 14.5"/>',
  pairing: '<path d="M3 8h9v13H3zM6.5 18h2"/><path d="M15 2.5a6.5 6.5 0 0 1 6.5 6.5M15 6a3 3 0 0 1 3 3"/>',
  status: '<path d="M2 12h4l3-7 6 14 3-7h4"/>',
  settings: '<path d="M3 7h10M17 7h4M3 17h4M11 17h10"/><path d="M13 4h4v6h-4zM7 14h4v6H7z"/>',
  module: '<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/>',

  // Allgemein
  reset: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 3v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  wrench: '<path d="M14.5 3.5a5 5 0 0 0-5.3 6.6L3 16.3 7.7 21l6.2-6.2a5 5 0 0 0 6.6-5.3l-3 3-3.3-.7-.7-3.3z"/>',
  check: '<path d="M3 4h18v16H3z"/><path d="M7.5 12.5l3 3 6-7"/>',
  edge: '<path d="M12 3 22 20H2z"/><path d="M12 9.5v4.5M12 17v.2"/>',
  ban: '<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7"/>',
  gadget: '<path d="M12 2.5 20.5 7.5v9L12 21.5 3.5 16.5v-9z"/><path d="M12 8.5l3 3.5-3 3.5-3-3.5z"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  info: '<path d="M3 3h18v18H3z"/><path d="M12 11v6M12 7.5v.2"/>',
  ship: '<path d="M12 2l3 7 6 3-6 3-3 7-3-7-6-3 6-3z"/>',
  unplug: '<path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5"/><path d="M3 3l18 18"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  swap: '<path d="M3 8h16M15 4l4 4-4 4M21 16H5M9 12l-4 4 4 4"/>',
  pen: '<path d="M15 4l5 5L9 20H4v-5z"/><path d="M12.5 6.5l5 5"/>',
  width: '<path d="M3 4v16M21 4v16M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3"/>',
  rotate: '<path d="M4 12a8 8 0 0 1 14-5.3"/><path d="M18 3v4h-4"/><path d="M20 12a8 8 0 0 1-14 5.3"/><path d="M6 21v-4h4"/>',
  grip: '<path d="M9 5v.2M15 5v.2M9 12v.2M15 12v.2M9 19v.2M15 19v.2"/>',
  shield: '<path d="M12 2.5 20 6v6c0 4.5-3.4 8-8 9.5C7.4 20 4 16.5 4 12V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  save: '<path d="M4 3h13l3 3v15H4z"/><path d="M8 3v6h8V3M8 21v-7h8v7"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15"/><path d="M10 10v7M14 10v7"/>',
  copy: '<path d="M8 8h13v13H8z"/><path d="M16 8V3H3v13h5"/>',
  undo: '<path d="M9 4 4 9l5 5"/><path d="M4 9h10a5 5 0 0 1 0 10h-4"/>',
  redo: '<path d="M15 4l5 5-5 5"/><path d="M20 9H10a5 5 0 0 0 0 10h4"/>',
  shape: '<path d="M4 9l7-5 6 3v6l3 3v4H9v-6H4z"/>',

  // Controls (Spielfunktionen)
  key: '<path d="M3 6h18v12H3z"/><path d="M7 10h2M11 10h2M15 10h2M8 14h8"/>',
  gear: '<path d="M12 2.5v8M8 2.5h8"/><path d="M7 16a5 5 0 1 0 10 0a5 5 0 1 0-10 0z"/><path d="M12 15.5v1"/>',
  lights: '<path d="M10 5C5.5 5 3 8 3 12s2.5 7 7 7z"/><path d="M14 7h7M14 12h7M14 17h7"/>',
  quantum: '<path d="M3 6l6 6-6 6M10 6l6 6-6 6M20 4v16"/>',
  scan: '<path d="M12 3a9 9 0 1 0 9 9"/><path d="M12 7.5a4.5 4.5 0 1 0 4.5 4.5"/><path d="M12 12l7-7"/>',
  exit: '<path d="M11 3H4v18h7"/><path d="M9 12h12M17 8l4 4-4 4"/>',
  power: '<path d="M12 2.5v9"/><path d="M6.3 6.3a8 8 0 1 0 11.4 0"/>',
  mine: '<path d="M12 2v6M12 16v6M2 12h6M16 12h6"/><path d="M9 9h6v6H9z"/>',
  missile: '<path d="M14 4h6v6L10.5 19.5l-6-6z"/><path d="M7.5 16.5 3 21M4.5 13.5l-1.5-3 4-.5M10.5 19.5l3 1.5.5-4"/>',
  shieldUp: '<path d="M12 2.5 20 6v6c0 4.5-3.4 8-8 9.5C7.4 20 4 16.5 4 12V6z"/><path d="M12 8v7M9 11l3-3 3 3"/>',
  door: '<path d="M5 3h11v18H5z"/><path d="M16 5h3v16"/><path d="M12 12v.5"/>',
  camera: '<path d="M3 7h13v10H3z"/><path d="M16 10.5 21 8v8l-5-2.5"/>',
  target: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><path d="M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0z"/>',
  tower: '<path d="M9 21l2-11h2l2 11M7 21h10M12 10V7"/><path d="M7.5 5a6.5 6.5 0 0 1 9 0M9.8 7.3a3.2 3.2 0 0 1 4.4 0"/>',
  landing: '<path d="M12 3v9M8 8l4 4 4-4"/><path d="M3 17h18M7 21h10"/>',
  vtol: '<path d="M3 12h18"/><path d="M12 3v5M9 6l3-3 3 3M12 16v5M9 18l3 3 3-3"/>',
  decouple: '<path d="M4 20 19 5M19 5h-6M19 5v6"/><path d="M4 10h8M9 7l3 3-3 3"/>',
  map: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  flare: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>',
  noise: '<path d="M12 11.9v.2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
  gimbal: '<path d="M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0z"/><path d="M12 9v6M9 12h6M2 12h2M20 12h2M12 2v2M12 20v2"/>',
  gun: '<path d="M3 8h13l5-2v6l-5-2H3z"/><path d="M6 10v8h4v-5"/>',
  battery: '<path d="M3 7h15v10H3zM18 10h3v4h-3"/><path d="M7 10v4M11 10v4"/>',
  radar: '<path d="M3 20a9 9 0 0 1 18 0M7 20a5 5 0 0 1 10 0"/><path d="M12 20 18 9"/>',
  salvage: '<path d="M4 21h16"/><path d="M6 17l6-13 6 13"/><path d="M8.8 11h6.4"/>',
  lock: '<path d="M5 11h14v10H5z"/><path d="M8 11V7a4 4 0 0 1 8 0v4M12 15v2"/>',
  unlock: '<path d="M5 11h14v10H5z"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7M12 15v2"/>',
  jettison: '<path d="M4 3h16v8H4z"/><path d="M12 14v7M8 17l4 4 4-4"/>',
  flask: '<path d="M9 3h6M10 3v6l-5 10v2h14v-2L14 9V3"/><path d="M7.5 15h9"/>',
  focus: '<path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5"/><path d="M9 12h6"/>',
};

/** Auswahl für Controls-Buttons (Symbol-Auswahl im Button-Dialog). Gültig ist jedes Icon aus ICONS. */
export const BUTTON_ICONS = Object.freeze([
  'key', 'gear', 'landing', 'tower', 'vtol', 'lights', 'power', 'bolt', 'battery', 'quantum', 'map', 'decouple', 'scan', 'radar',
  'target', 'unlock', 'gimbal', 'gun', 'missile', 'flare', 'noise', 'shieldUp', 'shield', 'mine', 'flask', 'jettison', 'salvage',
  'focus', 'lock', 'door', 'exit', 'camera', 'ship', 'wrench', 'reset', 'info',
]);

/** Legt das Sprite einmal in die Seite. */
export function installIcons(doc = document) {
  if (doc.getElementById('bh-icon-sprite')) return;
  const symbols = Object.entries(ICONS)
    .map(([name, body]) => `<symbol id="i-${name}" viewBox="0 0 24 24">${body}</symbol>`)
    .join('');
  const holder = doc.createElement('div');
  holder.innerHTML = `<svg id="bh-icon-sprite" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${symbols}</defs></svg>`;
  doc.body.prepend(holder.firstElementChild);
}

export const hasIcon = (name) => Object.prototype.hasOwnProperty.call(ICONS, name);
