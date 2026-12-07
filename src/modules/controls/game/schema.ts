// Schema-Lader: liest die .proto-Dateien des Spiels aus dem Datenordner (wird nicht mitgeliefert).
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

export const SERVICE_NAME = 'sc.game.telemetry.v1.GameTelemetryService';

export class SchemaError extends Error {}

function walk(root: string, rel: string, out: string[]): void {
  let entries;
  try { entries = readdirSync(join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(root, r, out);
    else if (e.isFile() && e.name.toLowerCase().endsWith('.proto')) out.push(r);
  }
}

/** Alle *.proto relativ zu protoDir (rekursiv, sortiert). Fehlender Ordner -> []. */
export function findProtoFiles(protoDir: string): string[] {
  const out: string[] = [];
  walk(protoDir, '', out);
  return out.sort();
}

export function loadGameService(protoDir: string): grpc.ServiceClientConstructor {
  const files = findProtoFiles(protoDir);
  if (files.length === 0) {
    throw new SchemaError(`Keine Schema-Datei gefunden: ${protoDir}\\*.proto ablegen (siehe Anleitung, Telemetrie)`);
  }
  let pkg: grpc.GrpcObject;
  try {
    const def = protoLoader.loadSync(files, {
      keepCase: true, enums: String, longs: Number, defaults: false, oneofs: false, includeDirs: [protoDir],
    });
    pkg = grpc.loadPackageDefinition(def);
  } catch (e) {
    throw new SchemaError(`Schema-Datei nicht lesbar: ${e instanceof Error ? e.message : String(e)}`);
  }
  let node: unknown = pkg;
  for (const part of SERVICE_NAME.split('.')) {
    node = node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined;
  }
  if (typeof node !== 'function') throw new SchemaError(`Schema passt nicht: Dienst ${SERVICE_NAME} fehlt`);
  return node as grpc.ServiceClientConstructor;
}
