// Telemetrie-Config: Werte aus modules.controls.telemetry prüfen und mit Standardwerten auffüllen.
import { GAME_DIR_RULE, isGameDir } from '../../../core/settings.js';
import { DEFAULT_GRPC_PORT, type TelemetrySourceKind } from '../../../core/types.js';

export interface TelemetryConfig {
  source: TelemetrySourceKind;
  grpc: { host: string; port: number };
  uiHz: number;
  /**
   * Eigene Passphrase (grpc.passphrase, früher telemetry.passphrase), noch nicht mit dem Spielprofil aufgelöst.
   * Nie loggen oder in Meldungen ausgeben.
   */
  passphrase?: string;
  /** Passphrase aus dem Spielprofil lesen, wenn eine eigene fehlt oder abgelehnt wird (grpc.passphraseAuto, Standard an). */
  passphraseAuto: boolean;
  /** Kanalordner des Spiels mit USER\Client\…\attributes.xml (grpc.gameDir); fehlt er, sucht ihn das Tool selbst. */
  gameDir?: string;
}

const SOURCES: readonly string[] = ['off', 'grpc'];

function obj(raw: unknown, name: string): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`telemetry${name} muss ein Objekt sein`);
  return raw as Record<string, unknown>;
}

function range(raw: unknown, name: string, min: number, max: number, fallback: number, integer: boolean): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max || (integer && !Number.isInteger(raw))) {
    throw new Error(`telemetry.${name} muss ${integer ? 'eine ganze ' : 'eine '}Zahl zwischen ${min} und ${max} sein`);
  }
  return raw;
}

export function parseTelemetryConfig(raw: unknown): TelemetryConfig {
  const t = obj(raw, '');
  const grpc = obj(t.grpc, '.grpc');
  const source = t.source ?? 'off';
  if (typeof source !== 'string' || !SOURCES.includes(source)) {
    throw new Error('telemetry.source muss "off" oder "grpc" sein');
  }
  const host = grpc.host ?? '127.0.0.1';
  if (typeof host !== 'string' || host.trim() === '') throw new Error('telemetry.grpc.host muss ein Text sein (z. B. "127.0.0.1")');
  // Meldungen ohne den Wert: die Passphrase darf in keiner Fehlermeldung stehen
  if (grpc.passphrase !== undefined && grpc.passphrase !== null && typeof grpc.passphrase !== 'string') {
    throw new Error('telemetry.grpc.passphrase muss ein Text sein');
  }
  if (t.passphrase !== undefined && typeof t.passphrase !== 'string') throw new Error('telemetry.passphrase muss ein Text sein');
  if (grpc.passphraseAuto !== undefined && typeof grpc.passphraseAuto !== 'boolean') throw new Error('telemetry.grpc.passphraseAuto muss true oder false sein');
  if (grpc.gameDir !== undefined && grpc.gameDir !== null && typeof grpc.gameDir !== 'string') throw new Error('telemetry.grpc.gameDir muss ein Text sein');
  // Einstellungen schreiben grpc.passphrase; telemetry.passphrase (config/local.json) gilt nur, wenn dort nichts steht
  const own = typeof grpc.passphrase === 'string' ? grpc.passphrase.trim() : '';
  const passphrase = own !== '' ? own : typeof t.passphrase === 'string' ? t.passphrase.trim() : '';
  const gameDir = typeof grpc.gameDir === 'string' ? grpc.gameDir.trim() : '';
  if (gameDir !== '' && !isGameDir(gameDir)) throw new Error(`telemetry.grpc.gameDir muss ${GAME_DIR_RULE}`);
  const out: TelemetryConfig = {
    source: source as TelemetrySourceKind,
    grpc: { host, port: range(grpc.port, 'grpc.port', 1, 65535, DEFAULT_GRPC_PORT, true) },
    uiHz: range(t.uiHz, 'uiHz', 1, 20, 5, false),
    passphraseAuto: grpc.passphraseAuto !== false,
  };
  if (passphrase !== '') out.passphrase = passphrase;
  if (gameDir !== '') out.gameDir = gameDir;
  return out;
}
