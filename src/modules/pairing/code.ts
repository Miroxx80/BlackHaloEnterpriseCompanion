import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

/** So lange gilt ein Code. */
export const CODE_MS = 10 * 60_000;
/** Ist weniger übrig, gibt es beim Anzeigen gleich einen neuen: Niemand soll einen Code abtippen, der dabei abläuft. */
export const CODE_RENEW_MS = 2 * 60_000;
/** Nach so vielen falschen Eingaben (alle Geräte zusammen) verfällt der Code, und Eingaben sind eine Minute gesperrt. */
export const MAX_TRIES = 5;
export const LOCK_MS = 60_000;

export type RedeemResult = { ok: true; token: string } | { ok: false; reason: 'wrong' | 'locked'; retryMs?: number };

export interface PairingCodes {
  /** Aktueller Code für den Zugangsschlüssel des Aufrufers; renewInMs: dann gibt es einen neuen. */
  issue(token: string): { code: string; renewInMs: number };
  redeem(input: unknown): RedeemResult;
}

const same = (a: string, b: string) => {
  const h = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(h(a), h(b));
};

/**
 * Kurzer Zahlencode zum Verbinden ohne Kamera (Laptop): Wer ihn eingibt, bekommt den Zugangsschlüssel. Er steht nur im
 * Arbeitsspeicher und gibt es erst, wenn ihn jemand anzeigt. onDrop: Der angezeigte Code ist durch Fehlversuche verfallen.
 */
export function createPairingCodes({ now = Date.now, onDrop = () => {} }: { now?: () => number; onDrop?: () => void } = {}): PairingCodes {
  let current: { code: string; token: string; expires: number } | null = null;
  let tries = 0;
  let lockedUntil = 0;
  return {
    issue(token) {
      if (!current || current.token !== token || current.expires - now() < CODE_RENEW_MS) {
        current = { code: String(randomInt(1_000_000)).padStart(6, '0'), token, expires: now() + CODE_MS };
      }
      return { code: current.code, renewInMs: current.expires - now() - CODE_RENEW_MS + 1 };
    },
    redeem(input) {
      if (now() < lockedUntil) return { ok: false, reason: 'locked', retryMs: lockedUntil - now() };
      const given = typeof input === 'string' ? input.replace(/[\s-]/g, '') : '';
      if (current && now() < current.expires && same(given, current.code)) {
        tries = 0;
        return { ok: true, token: current.token };
      }
      if (++tries < MAX_TRIES) return { ok: false, reason: 'wrong' };
      tries = 0;
      lockedUntil = now() + LOCK_MS;
      const shown = current !== null;
      current = null;
      if (shown) onDrop();
      return { ok: false, reason: 'locked', retryMs: LOCK_MS };
    },
  };
}
