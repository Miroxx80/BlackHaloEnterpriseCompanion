// Telemetrie-Config: Werte aus modules.controls.telemetry prüfen und mit Standardwerten auffüllen.
import type { TelemetrySourceKind } from '../../../core/types.js';

export interface TelemetryConfig {
  source: TelemetrySourceKind;
  grpc: { host: string; port: number };
  uiHz: number;
  mock: { speed: number };
}

const SOURCES: readonly string[] = ['off', 'grpc', 'mock'];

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
  const mock = obj(t.mock, '.mock');
  const source = t.source ?? 'off';
  if (typeof source !== 'string' || !SOURCES.includes(source)) {
    throw new Error('telemetry.source muss "off", "grpc" oder "mock" sein');
  }
  const host = grpc.host ?? '127.0.0.1';
  if (typeof host !== 'string' || host.trim() === '') throw new Error('telemetry.grpc.host muss ein Text sein (z. B. "127.0.0.1")');
  return {
    source: source as TelemetrySourceKind,
    grpc: { host, port: range(grpc.port, 'grpc.port', 1, 65535, 2942, true) },
    uiHz: range(t.uiHz, 'uiHz', 1, 20, 5, false),
    mock: { speed: range(mock.speed, 'mock.speed', 1, 100, 1, false) },
  };
}
