// Benannte Layouts: Auswahl je Gerät, Namen und der Ablauf des Dialogs „Layouts“. Gezeigt und gespeichert wird in index.js.
import { AUTO_MIN } from './geometry.js';
import { isDeck } from './deck/model.js';
import { confirmDialog, layoutsDialog, nameDialog, newLayoutDialog } from './dialogs.js';

/** Dieses Layout gibt es immer. */
export const STANDARD = 'standard';
export const layoutUrl = (id) => `/api/controls/layout?preset=${encodeURIComponent(id)}`;
export const LAYOUTS_URL = '/api/controls/layouts';
const NAME_MAX = 40; // wie parseName in layoutStore.ts

/** Zielbreiten: Fläche der Controls-Seite auf einem üblichen Gerät. */
const SCREENS = [
  { label: 'Handy hoch', width: 355 }, { label: 'Handy quer', width: 710 },
  { label: 'Tablet hoch', width: 685 }, { label: 'Tablet quer', width: 865 },
];

// ---- Auswahl, nur für dieses Gerät ----
const storeKey = (profile) => `bh-controls-preset-${profile}`;

export function readChoice(profile) {
  try {
    return localStorage.getItem(storeKey(profile)) ?? STANDARD;
  } catch {
    return STANDARD; // Speicher nicht verfügbar
  }
}

export function storeChoice(profile, id) {
  try {
    localStorage.setItem(storeKey(profile), id);
  } catch { /* Speicher nicht verfügbar: gilt bis zum Neuladen */ }
}

// ---- Reihenfolge ----
/**
 * Was der Server zu jedem Layout zuletzt geschickt hat. Eine Meldung kann eine Antwort überholen, die vor ihr entstanden
 * ist; dann gilt die Meldung. Von zwei Antworten gilt die auf die spätere Anfrage, egal welche zuerst ankommt. Gezählt wird
 * je Layout: Meldungen zu einem anderen machen keine Antwort ungültig.
 */
export function createArrivals() {
  const layouts = new Map(); // ID -> { at, rev, layout, available }
  const availability = new Map(); // ID -> { at, available }
  let count = 0;
  return {
    /** Vor einer Anfrage merken, für merge(). */
    now: () => ++count,
    /** Meldung „layout“. */
    layout: ({ preset, rev, layout, available }) => layouts.set(preset, { at: ++count, rev, layout, available }),
    /** Meldung „availability“. */
    availability: ({ preset, available }) => availability.set(preset, { at: ++count, available }),
    /** Antwort data auf eine Anfrage vom Zeitpunkt since, mit allem, was seitdem Neueres zu diesem Layout kam. */
    merge(data, since) {
      const seen = layouts.get(data.preset);
      const newer = seen?.at > since ? seen : data;
      const states = availability.get(data.preset);
      const changed = states?.at > Math.max(since, seen?.at ?? 0) ? states.available : {};
      const merged = { ...data, rev: newer.rev, layout: newer.layout, available: { ...newer.available, ...changed } };
      // Alter der Anfrage, nicht der Ankunft: Sonst verlöre eine spätere Anfrage gegen diese Antwort
      layouts.set(data.preset, { at: Math.max(since, seen?.at ?? 0), rev: merged.rev, layout: merged.layout, available: merged.available });
      return merged;
    },
  };
}

// ---- Namen ----
/** Freier Name: wanted, sonst „wanted 2“, „wanted 3“ ... Der Server vergleicht ohne Groß- und Kleinschreibung. */
export function freeName(wanted, presets) {
  const key = (s) => s.normalize('NFC').toLowerCase();
  const used = new Set(presets.map((p) => key(p.name)));
  let name = wanted;
  for (let n = 2; used.has(key(name)); n++) name = `${wanted.slice(0, NAME_MAX - ` ${n}`.length).trimEnd()} ${n}`;
  return name;
}

/** Vorschlag für den Namen eines Layouts für diesen Bildschirm. width: Breite der Fläche. */
export function screenName(width) {
  if (!matchMedia('(pointer: coarse)').matches) return width < AUTO_MIN ? 'PC schmal' : 'PC';
  const { innerWidth: w, innerHeight: h } = window;
  return `${Math.min(w, h) < 600 ? 'Handy' : 'Tablet'} ${w > h ? 'quer' : 'hoch'}`;
}

/**
 * Dialog „Layouts“ und alles, was man dort tun kann. state() liefert { presets, preset, width, deck } (deck: gezeigt wird ein Deck), null nach dem Verlassen der Seite.
 * setPresets(liste) übernimmt die Antwort des Servers, switchTo(id) wechselt und liefert, ob es geklappt hat.
 * create({ name, content, width }) legt an und wechselt, content: 'current', 'standard' oder ein Layout, width null: dieser Bildschirm.
 * autoSwitch(): Einstellung „Automatisch wechseln“ öffnen; fehlt es, gibt es den Knopf dazu nicht (ohne Telemetrie).
 */
export async function manageLayouts({ api, state, setPresets, switchTo, create, showError, autoSwitch }) {
  async function addNew() {
    const { presets, width, deck } = state();
    const templates = await api.get(`${LAYOUTS_URL}/templates`).then((d) => d.templates, () => []); // ohne Vorlagen geht es auch
    return newLayoutDialog({
      screens: [{ label: 'Dieser Bildschirm', width: null, name: screenName(width) }, ...SCREENS.map((s) => ({ ...s, name: s.label }))],
      suggest: (name) => freeName(name, presets),
      templates,
      sized: (content) => (content === 'current' ? !deck : !isDeck(templates[content]?.layout)),
      submit: ({ name, width: target, content }) => create({ name, width: target, content: templates[content]?.layout ?? content }),
    });
  }

  const rename = ({ id, name }) => nameDialog({
    title: 'Layout umbenennen', name, okLabel: 'Umbenennen',
    submit: async (next) => setPresets((await api.patch(`${LAYOUTS_URL}/${id}`, { name: next })).presets),
  });

  const duplicate = ({ id, name }) => nameDialog({
    title: 'Layout duplizieren', okLabel: 'Duplizieren', name: freeName(`${name.slice(0, NAME_MAX - 8)} (Kopie)`, state().presets),
    async submit(next) {
      const source = await api.get(layoutUrl(id));
      if (source.preset !== id) throw new Error('Dieses Layout gibt es nicht mehr');
      setPresets((await api.post(LAYOUTS_URL, { name: next, layout: source.layout })).presets);
    },
  });

  /** Liefert false, wenn es nicht ging: Die Meldung läge sonst hinter dem nächsten Dialog. */
  async function remove({ id, name }) {
    if (!(await confirmDialog(`Layout „${name}“ löschen? Es verschwindet auf allen Geräten.`, 'Löschen')) || !state()) return true;
    // Zuerst wechseln: So zeigt die Seite nie Knöpfe eines gelöschten Layouts
    if (id === state().preset && !(await switchTo(STANDARD))) return false;
    try {
      setPresets((await api.del(`${LAYOUTS_URL}/${id}`)).presets);
      return true;
    } catch (err) {
      showError(err, 'Nicht gelöscht');
      return false;
    }
  }

  while (state()) {
    const { presets, preset } = state();
    const choice = await layoutsDialog({ presets, current: preset, fixed: STANDARD, auto: Boolean(autoSwitch) });
    if (!choice) return;
    if (choice.action === 'switch') return void switchTo(choice.preset.id);
    if (choice.action === 'new' && (await addNew())) return;
    if (choice.action === 'auto') return void (await autoSwitch()); // danach zurück zur Seite: Solange ein Dialog offen ist, wird nicht gewechselt
    if (choice.action === 'rename') await rename(choice.preset);
    if (choice.action === 'duplicate') await duplicate(choice.preset);
    if (choice.action === 'remove' && !(await remove(choice.preset))) return;
  }
}
