import {
  CORE_SETTINGS_SERVICE,
  type BhModule,
  type CoreSettingsService,
  type GeneralPatch,
  type ProfilePatch,
} from '../../core/types.js';
import { isObject } from '../../core/json.js';
import { SettingsError } from '../../core/settings.js';

/**
 * Seite "Einstellungen": Profil (LIVE/PTU), allgemeine Optionen und Optionen je Profil. Die Werte hält der
 * Core-Dienst "core.settings"; dieses Modul macht daraus REST und einen WS-Broadcast. Schreibt nie in local.json.
 */
let off: (() => void) | undefined;

const mod: BhModule = {
  manifest: {
    id: 'settings',
    name: 'Einstellungen',
    version: '0.3.0',
    roles: ['companion'],
    nav: { label: 'Einstellungen', icon: 'settings', description: 'Status, Profil und Optionen', order: 90, place: 'corner' },
    ui: true,
  },

  setup(ctx) {
    const service = ctx.services.require<CoreSettingsService>(CORE_SETTINGS_SERVICE);
    const run = (reply: { code(n: number): { send(b: unknown): unknown } }, fn: () => { restart: boolean }) => {
      try {
        const { restart } = fn();
        return { ...service.profiles(), restart };
      } catch (err) {
        if (err instanceof SettingsError) return reply.code(400).send({ error: err.message });
        return reply.code(500).send({ error: `Einstellungen nicht gespeichert: ${(err as Error).message}` });
      }
    };

    ctx.http.get('/', async () => service.profiles());

    ctx.http.patch('/profiles/:id', async (req, reply) => {
      const body = req.body;
      if (!isObject(body)) return reply.code(400).send({ error: 'Erwartet ein Objekt mit Einstellungen' });
      const { id } = req.params as { id: string };
      return run(reply, () => service.update(id, body as ProfilePatch));
    });

    ctx.http.patch('/general', async (req, reply) => {
      const body = req.body;
      if (!isObject(body)) return reply.code(400).send({ error: 'Erwartet ein Objekt mit Einstellungen' });
      return run(reply, () => service.updateGeneral(body as GeneralPatch));
    });

    ctx.http.post('/active', async (req, reply) => {
      const body = req.body;
      if (!isObject(body) || typeof body.profile !== 'string') return reply.code(400).send({ error: 'Erwartet { profile: "live" | "ptu" }' });
      const profile = body.profile;
      return run(reply, () => service.switchProfile(profile));
    });

    off = service.onChange(() => ctx.ws.broadcast('changed', service.profiles()));
  },

  stop() {
    off?.();
    off = undefined;
  },
};

export default mod;
