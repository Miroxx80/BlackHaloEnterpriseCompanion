// Drossel: erst voller Stand, dann Deltas gegen die Basis, die der Client zuletzt bekommen hat.
import { diff, type ShipState, type StateField } from './model.js';

export type ThrottleOut =
  | { kind: 'full'; state: ShipState }
  | { kind: 'delta'; changed: ShipState; removed: StateField[] }
  | null;

export function createThrottle(opts: { fullEveryMs: number; thresholds?: Partial<Record<StateField, number>> }) {
  let latest: ShipState = {};
  let base: ShipState = {};
  let lastFull: number | null = null;
  return {
    update(state: ShipState): void { latest = state; },
    tick(now: number): ThrottleOut {
      if (lastFull === null || now - lastFull >= opts.fullEveryMs) {
        base = { ...latest };
        lastFull = now;
        return { kind: 'full', state: { ...base } };
      }
      const { changed, removed } = diff(base, latest, opts.thresholds);
      if (Object.keys(changed).length === 0 && removed.length === 0) return null;
      base = { ...base, ...changed };
      for (const f of removed) delete base[f];
      return { kind: 'delta', changed, removed };
    },
    reset(): void { lastFull = null; },
  };
}
