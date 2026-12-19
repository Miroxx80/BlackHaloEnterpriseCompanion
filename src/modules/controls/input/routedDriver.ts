import type { InputDriver } from './driver.js';

/**
 * Treiber game-action mit Tastenknöpfen: Ein Knopf mit Spiel-Aktion geht an die Schnittstelle des Spiels, einer ohne
 * als Taste. Das steht allein durch das gespeicherte Layout fest, bevor etwas gesendet wird. Kein Ausweichen: Scheitert
 * der Spielweg, bleibt es beim Fehler; es folgt nie eine Taste.
 * makeKeys: erst beim ersten Tastenknopf aufgerufen, damit Spielknöpfe auch ohne Tasten-Treiber gehen (z. B. unter Linux).
 */
export function createRoutedDriver(game: InputDriver, makeKeys: () => InputDriver | Promise<InputDriver>): InputDriver {
  let keys: Promise<InputDriver> | null = null;

  function keysDriver(): Promise<InputDriver> {
    if (!keys) {
      const loading = (async () => makeKeys())();
      loading.catch(() => (keys = null)); // der nächste Druck versucht es erneut
      keys = loading;
    }
    return keys;
  }

  return {
    name: game.name,
    async press(combo, holdMs, action, onDown) {
      if (action) return game.press(combo, holdMs, action, onDown);
      return (await keysDriver()).press(combo, holdMs, undefined, onDown);
    },
    availability: () => game.availability?.() ?? null,
    notice: () => game.notice?.() ?? null,
    onAvailability: (fn) => game.onAvailability?.(fn) ?? (() => {}),
    async stop() {
      try {
        await game.stop?.();
      } finally {
        await (await keys?.catch(() => null))?.stop?.();
      }
    },
  };
}
