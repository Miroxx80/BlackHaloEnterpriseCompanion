// Tasten-Treiber für Tests: sendet nichts an Windows, sondern merkt sich, was er gesendet hätte.

/**
 * factory: als Service 'controls.keysDriver' übergeben. log: 'down <Taste>' und 'up <Taste>' in der Reihenfolge, in der
 * gedrückt wurde. failWith: Fehler, mit dem jeder Druck scheitert. created/stopped: wie oft angelegt und beendet.
 */
export function createKeysMock({ failWith } = {}) {
  const mock = {
    log: [],
    created: 0,
    stopped: 0,
    factory: (_log, options) => {
      mock.created++;
      return {
        name: 'tasten-mock',
        async press(combo, holdMs, _action, onDown) {
          if (failWith) throw failWith;
          mock.log.push(`down ${combo.spec}`);
          onDown?.();
          await new Promise((r) => setTimeout(r, holdMs ?? options.timing.tapMs));
          mock.log.push(`up ${combo.spec}`);
        },
        stop() { mock.stopped++; },
      };
    },
  };
  return mock;
}
