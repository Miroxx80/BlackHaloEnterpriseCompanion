// Gemeinsame Hilfe für Tests, die startApp ohne eigenen Datenordner aufrufen:
// frischer Datenordner und eine (nicht vorhandene) local.json, damit nie die Dateien des Entwicklers gelesen werden.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function tmpPaths(prefix = 'bh-test-') {
  const dataRoot = mkdtempSync(join(tmpdir(), prefix));
  return { dataRoot, localConfigPath: join(dataRoot, 'local.json') };
}
