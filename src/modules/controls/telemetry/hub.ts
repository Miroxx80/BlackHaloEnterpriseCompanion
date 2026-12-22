// Telemetrie-Hub: verbindet Quelle, Status, Normalisierung und Drossel. Sendet nur, wenn Clients da sind.
import type { Logger, ShipInfo, TelemetryMessage, TelemetryPlace, TelemetrySnapshot, TelemetrySourceKind } from '../../../core/types.js';
import { createContractMemory, DEFAULT_THRESHOLDS, diff, normalize, PERSONAL_FIELDS, type FieldMap, type ShipState } from './model.js';
import { createStatusTracker, type TelemetrySource } from './source.js';
import { createThrottle } from './throttle.js';

/** Spätestens so oft ein voller Stand an die Clients (für Clients, die ein Delta verpasst haben). */
const FULL_EVERY_MS = 5000;

interface TelemetryHub {
  start(): void;
  stop(): Promise<void>;
  snapshot(): TelemetrySnapshot;
  /** Standort nur für andere Module, siehe ControlsTelemetryService. Steht nie in snapshot() oder Nachrichten. */
  location(): readonly TelemetryPlace[] | null;
  /** Hinweis zusätzlich zum Status (z. B. Befehle im Spiel aus), null = keiner. Geht sofort an die Clients. */
  setNotice(text: string | null): void;
  /** wantsPersonal() kann sich geändert haben. Ein Entzug wirkt sofort, eine Freigabe mit dem nächsten Bild. */
  personalChanged(): void;
  onChange(fn: (s: TelemetrySnapshot) => void): () => void;
}

export function createTelemetryHub(opts: {
  kind: TelemetrySourceKind;
  source: TelemetrySource | null;
  fieldmap: FieldMap;
  uiHz: number;
  resolveShip?: (s: ShipState) => ShipInfo | null;
  send(msg: TelemetryMessage): void;
  clientCount(): number;
  /**
   * Zeigt gerade ein Client persönliche Werte (PERSONAL_FIELDS: Kontostand, CrimeStat, Auftrag)? Ohne diese Angabe nie:
   * Dann stehen sie weder im Stand noch in Nachrichten.
   */
  wantsPersonal?(): boolean;
  log: Logger;
  now?: () => number;
}): TelemetryHub {
  const { kind, source, fieldmap, log } = opts;
  const now = opts.now ?? Date.now;
  const off = kind === 'off' || source === null;
  const tracker = createStatusTracker();
  const throttle = createThrottle({ fullEveryMs: FULL_EVERY_MS, thresholds: DEFAULT_THRESHOLDS });
  const contract = createContractMemory();
  const listeners = new Set<(s: TelemetrySnapshot) => void>();
  let state: ShipState = {};
  let place: TelemetryPlace[] | null = null;
  let ship: ShipInfo | null = null;
  let shipSent: ShipInfo | null = null;
  let seq = 0;
  let frames: number[] = [];
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  let notice: string | null = null;
  /** Sind persönliche Werte freigegeben? undefined: ja, aber nach einem Abbruch kam noch kein neues Bild. */
  let personal: boolean | undefined = false;

  function hz(t: number): number {
    frames = frames.filter((f) => t - f < 1000);
    return frames.length;
  }

  function snapshot(): TelemetrySnapshot {
    const t = now();
    if (off) return { source: 'off', status: 'off', state: {}, ageMs: null, hz: 0, seq, ship: null };
    const info = tracker.current();
    const snap: TelemetrySnapshot = {
      source: kind,
      status: info.status,
      state: { ...state },
      ageMs: info.lastFrameAt === null ? null : Math.max(0, t - info.lastFrameAt),
      hz: hz(t),
      seq,
      ship,
    };
    if (info.reason !== undefined) snap.reason = info.reason;
    if (notice !== null) snap.notice = notice;
    if (personal !== undefined) snap.personalAvailable = personal;
    return snap;
  }

  function emitChange(): void {
    if (listeners.size === 0) return;
    const snap = snapshot();
    for (const fn of [...listeners]) {
      try { fn(snap); } catch (err) { log.error('Telemetrie-Listener fehlgeschlagen:', err); }
    }
  }

  function safeSend(msg: TelemetryMessage): void {
    try { opts.send(msg); } catch (err) { log.error('Telemetrie senden fehlgeschlagen:', err); }
  }

  /** Eine Drossel-Runde: sendet, falls es etwas zu senden gibt. */
  function flush(): void {
    if (opts.clientCount() === 0) { throttle.reset(); return; }
    const out = throttle.tick(now());
    if (!out) return;
    seq++;
    if (out.kind === 'full') {
      safeSend({ kind: 'full', ...snapshot(), state: { ...out.state } });
    } else {
      const msg: TelemetryMessage = { kind: 'delta', seq, changed: { ...out.changed }, removed: [...out.removed], ageMs: snapshot().ageMs };
      if (JSON.stringify(ship) !== JSON.stringify(shipSent)) msg.ship = ship;
      safeSend(msg);
    }
    shipSent = ship;
  }

  function setState(next: ShipState, nextPlace = place): void {
    const moved = JSON.stringify(place) !== JSON.stringify(nextPlace);
    place = nextPlace;
    const { changed, removed } = diff(state, next);
    if (Object.keys(changed).length === 0 && removed.length === 0) {
      if (moved) emitChange();
      return;
    }
    state = next;
    ship = opts.resolveShip ? opts.resolveShip(next) : null;
    throttle.update(next);
    emitChange();
  }

  function withoutPersonal(from: ShipState): ShipState {
    const out = { ...from };
    for (const field of PERSONAL_FIELDS) delete out[field];
    return out;
  }

  /** Nach jedem Statuswechsel: bei searching/error Stand leeren (idle/stale behalten ihn), dann sofort voller Stand. */
  function statusChanged(): void {
    const { status } = tracker.current();
    if (status === 'searching' || status === 'error') {
      contract.clear();
      if (personal) personal = undefined; // sonst hieße der leere Stand „kein Auftrag“
      setState({}, null);
    }
    throttle.reset();
    flush();
  }

  function onFrame(raw: unknown): void {
    if (stopped) return;
    const t = now();
    const all = normalize(raw, fieldmap, { personal: true });
    // Auch merken, wenn gerade niemand den Auftrag zeigt: Das Spiel schickt die Details nicht noch einmal
    contract.apply(all);
    const allowed = opts.wantsPersonal?.() === true;
    const next = allowed ? all : withoutPersonal(all);
    if (allowed !== personal) {
      personal = allowed;
      throttle.reset(); // die Freigabe steht nur im vollen Stand
    }
    // Bildnummer nur für die Erkennung "eingefroren"; nicht in den Stand (sonst wäre jedes Bild eine Änderung)
    const sequence = next['frame.sequence'];
    delete next['frame.sequence'];
    // Der Standort geht nie an die Geräte: nur über location()
    const nextPlace = (next['actor.location'] as TelemetryPlace[] | undefined) ?? null;
    delete next['actor.location'];
    const inPlay = next['game.state'] === 'inGame' && next['game.menuOpen'] !== true;
    const changed = tracker.frame(t, { sequence: typeof sequence === 'number' ? sequence : undefined, inPlay });
    frames.push(t);
    while (frames.length > 0 && t - frames[0] >= 1000) frames.shift();
    setState(next, nextPlace);
    if (changed) statusChanged();
  }

  function onStatus(s: { status: 'searching' | 'connected' | 'error'; reason?: string }): void {
    if (stopped) return;
    if (tracker.source(s, now())) statusChanged();
  }

  function tick(): void {
    if (stopped) return;
    if (tracker.check(now())) { statusChanged(); return; }
    flush();
  }

  return {
    start() {
      if (off || timer || stopped) return;
      timer = setInterval(tick, Math.max(1, Math.round(1000 / opts.uiHz)));
      timer.unref();
      try {
        source!.start(onFrame, onStatus);
      } catch (err) {
        log.error('Telemetrie-Quelle konnte nicht starten:', err);
        onStatus({ status: 'error', reason: `Telemetrie-Quelle konnte nicht starten: ${(err as Error).message}` });
      }
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      listeners.clear();
      try { await source?.stop(); } catch (err) { log.warn('Telemetrie-Quelle beenden fehlgeschlagen:', err); }
    },
    snapshot,
    location: () => place,
    setNotice(text) {
      if (off || stopped || text === notice) return;
      notice = text;
      throttle.reset();
      flush();
    },
    personalChanged() {
      if (off || stopped || personal === false || opts.wantsPersonal?.() === true) return;
      personal = false;
      setState(withoutPersonal(state));
      throttle.reset();
      flush();
    },
    onChange(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}
