import QRCode from 'qrcode';
import { lanInterfaces } from '../../core/net.js';
import type { BhModule } from '../../core/types.js';
import { createPairingCodes } from './code.js';

/**
 * Gerät verbinden: zeigt pro LAN-Adresse einen QR-Code mit URL und Token.
 * Das Tablet scannt ihn, öffnet die Seite und merkt sich das Token. Ohne Kamera (Laptop): Adresse eintippen,
 * dann fragt die Seite nach dem Zahlencode, der hier steht (code.ts).
 */
const mod: BhModule = {
  manifest: {
    id: 'pairing',
    name: 'Gerät verbinden',
    version: '0.2.0',
    roles: ['companion'],
    nav: { label: 'Verbinden', icon: 'pairing', description: 'Geräte koppeln', place: 'corner' },
    ui: true,
  },

  setup(ctx) {
    const codes = createPairingCodes({ onDrop: () => ctx.ws.broadcast('code') });

    ctx.http.get('/', async (req) => {
      const port = req.socket.localPort;
      // Ist ein Token gesetzt, kommt diese Anfrage nur mit gültigem Token durch.
      // Wir geben also genau das Token weiter, mit dem der Aufrufer schon Zugriff hat.
      const header = req.headers['x-bh-token'];
      const token = typeof header === 'string' ? header : '';
      const query = token ? `/?token=${encodeURIComponent(token)}` : '/';

      const targets = await Promise.all(
        lanInterfaces().map(async ({ name, address, virtual }) => {
          const url = `http://${address}:${port}${query}`;
          const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
          return {
            adapter: name,
            virtual,
            display: `http://${address}:${port}`,
            qr: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
          };
        }),
      );
      return { protected: !!token, targets, ...(token ? { login: codes.issue(token) } : {}) };
    });

    // Einzige Route ohne Zugangsschlüssel: Hier holt ihn sich ein neues Gerät. Wenige Versuche, dann gesperrt.
    ctx.http.post('/code', { config: { public: true }, bodyLimit: 1024 }, async (req, reply) => {
      const r = codes.redeem((req.body as { code?: unknown } | null)?.code);
      if (r.ok) {
        ctx.log.info('Neues Gerät per Code verbunden');
        return { token: r.token };
      }
      if (r.reason === 'locked') {
        ctx.log.warn('Zu viele falsche Codes, Eingabe kurz gesperrt');
        return reply.code(429).send({ error: `Zu viele falsche Versuche. Warte ${Math.ceil((r.retryMs ?? 0) / 1000)} Sekunden und nimm dann den neuen Code am PC.` });
      }
      return reply.code(403).send({ error: 'Der Code stimmt nicht oder ist abgelaufen. Am PC unter „Verbinden“ steht der aktuelle.' });
    });
  },
};

export default mod;
