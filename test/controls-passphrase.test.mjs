// Telemetrie-Passphrase: eigene Eingabe vor dem Spielprofil, Lesen der attributes.xml (neueste Datei gewinnt).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePassphraseXml, resolvePassphrase, findProfileFiles } from '../dist/modules/controls/game/passphrase.js';

const FIX = fileURLToPath(new URL('./fixtures/passphrase/', import.meta.url));
const fixture = (name) => readFileSync(join(FIX, name), 'utf8');
const attrs = (rows) => `<Attributes Version="35">\n ${rows}\n</Attributes>\n`;
const row = (v) => `<Attr name="GameTelemetryPassphrase" value="${v}"/>`;

/** Kanalordner mit Profilen; files: [[client-id, xml, Alter in Sekunden, Ordnernamen?]]. */
function channel(files) {
  const root = mkdtempSync(join(tmpdir(), 'bh-pass-'));
  const now = Date.now() / 1000;
  for (const [id, xml, age, names = ['USER', 'Client', 'Profiles', 'default']] of files) {
    const dir = join(root, names[0], names[1], id, names[2], names[3]);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'attributes.xml');
    writeFileSync(file, xml);
    utimesSync(file, now - age, now - age);
  }
  return root;
}

test('Parser: gültige Datei liefert die Passphrase', () => {
  assert.equal(parsePassphraseXml(fixture('valid.xml')), 'fixture-pass-0001');
});

test('Parser: Attribut fehlt, leer oder ohne value -> undefined', () => {
  assert.equal(parsePassphraseXml(fixture('missing.xml')), undefined);
  assert.equal(parsePassphraseXml(attrs(row('   '))), undefined);
  assert.equal(parsePassphraseXml(attrs('<Attr name="GameTelemetryPassphrase"/>')), undefined);
  assert.equal(parsePassphraseXml(''), undefined);
  assert.equal(parsePassphraseXml(attrs('<Attr name="gametelemetrypassphrase" value="x"/>')), undefined, 'Name exakt');
  assert.equal(parsePassphraseXml(attrs('<Attribute name="GameTelemetryPassphrase" value="x"/>')), undefined, 'nur <Attr>');
});

test('Parser: kaputtes XML -> undefined, wirft nicht', () => {
  assert.equal(parsePassphraseXml(fixture('broken.xml')), undefined);
  for (const bad of ['<Attributes><Attr name="Game', '</Attr><<', '<Attr name="GameTelemetryPassphrase" value="ab', '<Attr name=GameTelemetryPassphrase value=x/>', '<Attr name="GameTelemetryPassphrase" name="GameTelemetryPassphrase" value="x"/>', undefined, null, 42]) {
    assert.doesNotThrow(() => parsePassphraseXml(bad));
    assert.equal(parsePassphraseXml(bad), undefined, String(bad));
  }
});

test('Parser: Entitäten aufgelöst, Rand-Leerzeichen entfernt, Reihenfolge der Attribute egal, ">" im Wert', () => {
  assert.equal(parsePassphraseXml(fixture('escaped.xml')), 'a&b<c>d"e\'f!? >g');
  assert.equal(parsePassphraseXml(attrs(`<Attr name='GameTelemetryPassphrase' value='einfach'/>`)), 'einfach');
  assert.equal(parsePassphraseXml(attrs(`<Attr name="GameTelemetryPassphrase" value="x"></Attr>`)), 'x');
});

test('Parser: ungültiger Wert (Nicht-ASCII, zu lang, unbekannte Entität) -> undefined', () => {
  assert.equal(parsePassphraseXml(attrs(row('pilot-é'))), undefined);
  assert.equal(parsePassphraseXml(attrs(row('x'.repeat(129)))), undefined);
  assert.equal(parsePassphraseXml(attrs(row('x'.repeat(128)))), 'x'.repeat(128));
  assert.equal(parsePassphraseXml(attrs(row('a&nbsp;b'))), undefined);
  assert.equal(parsePassphraseXml(attrs(row('a & b'))), undefined);
  assert.equal(parsePassphraseXml(attrs(row('&#xE9;'))), undefined);
});

test('resolvePassphrase: eigene Eingabe geht vor (auch ohne autoRead)', async () => {
  const root = channel([['0', fixture('valid.xml'), 0]]);
  assert.equal(await resolvePassphrase({ configured: 'eigene-pass', autoRead: true, profileDir: root }), 'eigene-pass');
  assert.equal(await resolvePassphrase({ configured: 'eigene-pass', autoRead: false, profileDir: root }), 'eigene-pass');
});

test('resolvePassphrase: autoRead aus -> undefined; an -> aus dem Spielprofil', async () => {
  const root = channel([['0', fixture('valid.xml'), 0]]);
  assert.equal(await resolvePassphrase({ autoRead: false, profileDir: root }), undefined);
  assert.equal(await resolvePassphrase({ autoRead: true, profileDir: root }), 'fixture-pass-0001');
});

test('resolvePassphrase: neueste Datei gewinnt; fehlt dort die Passphrase, gilt die nächstältere', async () => {
  const root = channel([
    ['0', attrs(row('alte-pass')), 600],
    ['1', attrs(row('neue-pass')), 10],
    ['2', attrs(row('mittlere-pass')), 300],
  ]);
  assert.equal(await resolvePassphrase({ autoRead: true, profileDir: root }), 'neue-pass');
  const files = await findProfileFiles(root);
  assert.deepEqual(files.map((f) => f.split(/[\\/]/).at(-4)), ['1', '2', '0']);

  const fallback = channel([
    ['0', attrs(row('alte-pass')), 600],
    ['1', fixture('missing.xml'), 10],
    ['2', fixture('broken.xml'), 5],
  ]);
  assert.equal(await resolvePassphrase({ autoRead: true, profileDir: fallback }), 'alte-pass');
});

test('resolvePassphrase: Ordnernamen ohne Rücksicht auf Groß-/Kleinschreibung, andere Profile zählen nicht', async () => {
  const root = channel([
    ['0', attrs(row('klein-pass')), 10, ['user', 'client', 'profiles', 'Default']],
  ]);
  assert.equal(await resolvePassphrase({ autoRead: true, profileDir: root }), 'klein-pass');
  const other = channel([['0', attrs(row('anderes-profil')), 0, ['USER', 'Client', 'Profiles', 'other']]]);
  assert.equal(await resolvePassphrase({ autoRead: true, profileDir: other }), undefined);
});

test('resolvePassphrase: fehlende oder kaputte Dateien -> undefined, keine Exception', async () => {
  const missingDir = join(tmpdir(), 'bh-pass-gibtsnicht-' + process.pid);
  assert.equal(await resolvePassphrase({ autoRead: true, profileDir: missingDir }), undefined);
  assert.equal(await resolvePassphrase({ autoRead: true, profileDir: channel([]) }), undefined);
  assert.equal(await resolvePassphrase({ autoRead: true, profileDir: channel([['0', fixture('broken.xml'), 0]]) }), undefined);
  assert.equal(await resolvePassphrase({ autoRead: true, profileDir: channel([['0', fixture('missing.xml'), 0]]) }), undefined);
  // attributes.xml ist ein Ordner
  const root = mkdtempSync(join(tmpdir(), 'bh-pass-'));
  mkdirSync(join(root, 'USER', 'Client', '0', 'Profiles', 'default', 'attributes.xml'), { recursive: true });
  assert.equal(await resolvePassphrase({ autoRead: true, profileDir: root }), undefined);
  // ungültige eigene Eingabe zählt nicht: dann das Spielprofil
  assert.equal(await resolvePassphrase({ configured: ' rand ', autoRead: true, profileDir: channel([['0', fixture('valid.xml'), 0]]) }), 'fixture-pass-0001');
});
