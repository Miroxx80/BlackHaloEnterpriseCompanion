// Telemetrie-Passphrase für die gRPC-Verbindung zum Spiel: eigene Eingabe aus den Einstellungen, sonst aus dem
// Spielprofil gelesen. Das Spiel legt sie in USER\Client\<id>\Profiles\default\attributes.xml ab, als
// <Attr name="GameTelemetryPassphrase" value="..."/> (wie das offizielle StarDeck-Plugin sie findet).
// Die Passphrase ist geheim: Diese Datei loggt nichts und wirft nie.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_PTU_GAME_DIR } from '../../../core/types.js';
import { isValidPassphrase } from '../../../core/settings.js';

const PASSPHRASE_ATTRIBUTE = 'GameTelemetryPassphrase';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** XML-Entitäten eines Attributwerts auflösen; unbekannte Entität oder rohes "<" -> undefined (kaputt). */
function unescapeXml(raw: string): string | undefined {
  if (raw.includes('<')) return undefined;
  let bad = false;
  const out = raw.replace(/&([^;&\s]*);?/g, (m, name: string) => {
    if (!m.endsWith(';')) {
      bad = true;
      return '';
    }
    const num = /^#x([0-9a-f]+)$/i.exec(name) ?? /^#([0-9]+)$/.exec(name);
    if (num) {
      const code = parseInt(num[1], name[1] === 'x' || name[1] === 'X' ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) {
        bad = true;
        return '';
      }
      return String.fromCodePoint(code);
    }
    if (name in ENTITIES) return ENTITIES[name];
    bad = true;
    return '';
  });
  // XML normalisiert Leerraum in Attributwerten zu Leerzeichen
  return bad ? undefined : out.replace(/[\t\n\r]/g, ' ');
}

/** Attribute eines Start-Tags (Inhalt zwischen "<Attr" und ">"); doppelt oder kaputt -> null. */
function tagAttributes(inner: string): Map<string, string> | null {
  const attrs = new Map<string, string>();
  const re = /\s*([A-Za-z_:][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  let pos = 0;
  const rest = inner.replace(/\/\s*$/, '');
  while (pos < rest.length) {
    if (/^\s*$/.test(rest.slice(pos))) break;
    re.lastIndex = pos;
    const m = re.exec(rest);
    if (!m) return null;
    if (attrs.has(m[1])) return null;
    attrs.set(m[1], m[2] ?? m[3]);
    pos = re.lastIndex;
  }
  return attrs;
}

/**
 * Liest die Passphrase aus dem Inhalt einer attributes.xml. Ergebnis: gültige Passphrase (Leerzeichen am Rand entfernt)
 * oder undefined (Attribut fehlt, ist leer, ungültig oder die Datei ist bis dahin kaputt). Wirft nie.
 */
export function parsePassphraseXml(xml: string): string | undefined {
  if (typeof xml !== 'string') return undefined;
  // ">" darf in Attributwerten unmaskiert stehen: Werte in Anführungszeichen als Ganzes überspringen
  const tags = /<Attr(?=[\s/>])((?:[^<>"']|"[^"<]*"|'[^'<]*')*)>/g;
  for (let m = tags.exec(xml); m; m = tags.exec(xml)) {
    const attrs = tagAttributes(m[1]);
    // Ein kaputter Tag beendet das Lesen (wie ein XML-Parser, der an dieser Stelle abbricht)
    if (!attrs) return undefined;
    if (attrs.get('name') !== PASSPHRASE_ATTRIBUTE) continue;
    const raw = attrs.get('value');
    if (raw === undefined) return undefined;
    const value = unescapeXml(raw)?.trim();
    return value && isValidPassphrase(value) ? value : undefined;
  }
  return undefined;
}

/** Eintrag eines Ordners ohne Rücksicht auf Groß-/Kleinschreibung (Windows; der Kanal kann "user" statt "USER" heißen). */
async function child(dir: string, name: string): Promise<string | undefined> {
  try {
    const entries = await readdir(dir);
    const hit = entries.find((e) => e.toLowerCase() === name.toLowerCase());
    return hit === undefined ? undefined : join(dir, hit);
  } catch {
    return undefined;
  }
}

/** Alle Profil-Dateien USER\Client\*\Profiles\default\attributes.xml im Kanalordner, zuletzt geänderte zuerst. */
export async function findProfileFiles(profileDir: string): Promise<string[]> {
  const user = await child(profileDir, 'USER');
  const clients = user && (await child(user, 'Client'));
  if (!clients) return [];
  let ids: string[];
  try {
    ids = await readdir(clients);
  } catch {
    return [];
  }
  const found: { file: string; mtime: number }[] = [];
  for (const id of ids) {
    const profiles = await child(join(clients, id), 'Profiles');
    const def = profiles && (await child(profiles, 'default'));
    const file = def && (await child(def, 'attributes.xml'));
    if (!file) continue;
    try {
      const st = await stat(file);
      if (st.isFile()) found.push({ file, mtime: st.mtimeMs });
    } catch {
      /* nicht lesbar: überspringen */
    }
  }
  found.sort((a, b) => b.mtime - a.mtime || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return found.map((f) => f.file);
}

/**
 * Passphrase, mit der Controls sich beim Spiel anmeldet:
 * - eigene Eingabe (configured) geht immer vor;
 * - sonst, wenn autoRead an ist, aus dem Spielprofil unter profileDir (Standard: PTU-Standardinstallation). Die zuletzt
 *   geänderte attributes.xml gewinnt; fehlt dort die Passphrase, gilt die nächstältere.
 * Nichts gefunden oder Dateien fehlen/kaputt -> undefined. Wirft nie und loggt nichts.
 */
export async function resolvePassphrase(opts: { configured?: string; autoRead: boolean; profileDir?: string }): Promise<string | undefined> {
  try {
    if (opts.configured !== undefined && isValidPassphrase(opts.configured)) return opts.configured;
    if (!opts.autoRead) return undefined;
    for (const file of await findProfileFiles(opts.profileDir ?? DEFAULT_PTU_GAME_DIR)) {
      let xml: string;
      try {
        xml = await readFile(file, 'utf8');
      } catch {
        continue;
      }
      const found = parsePassphraseXml(xml);
      if (found !== undefined) return found;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
