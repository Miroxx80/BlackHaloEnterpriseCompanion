// UI-Vertrag: export function mount(root, api) -> optional Cleanup-Funktion
import { el, icon, pageHead, notice, panel } from '/ui.js';

export async function mount(root, api) {
  const list = el('div', { class: 'pairs', id: 'pairing-list' });
  const manual = el('div', { id: 'pairing-manual' });
  const note = el('div', { id: 'pairing-note' });
  let timer = null;
  let gone = false;

  /** Adresse und Zahlencode für Geräte ohne Kamera. Läuft der Code ab oder verfällt er, holt die Seite einen neuen. */
  function showManual(data) {
    clearTimeout(timer);
    const real = data.targets.filter((t) => !t.virtual);
    const urls = (real.length ? real : data.targets).map((t) => el('code', { class: 'pair-url' }, t.display));
    const code = data.login?.code;
    manual.replaceChildren(
      panel(
        { title: 'Laptop oder PC ohne Kamera' },
        el(
          'div',
          { class: 'panel-body pair-manual' },
          el(
            'div',
            {},
            el('span', { class: 'field-label' }, '1. Im Browser eintippen'),
            urls,
            el('span', { class: 'sub' }, urls.length > 1 ? 'Eine davon passt, meist „WLAN“ oder „Ethernet“. Mit http:// und der Zahl am Ende.' : 'Mit http:// und der Zahl am Ende.'),
          ),
          code
            ? el(
                'div',
                {},
                el('span', { class: 'field-label' }, '2. Diesen Code eingeben'),
                el('strong', { class: 'pair-code', id: 'pairing-code', 'aria-label': `Code ${code.split('').join(' ')}` }, `${code.slice(0, 3)} ${code.slice(3)}`),
                el('span', { class: 'sub' }, 'Wechselt alle paar Minuten. Das Gerät bleibt danach verbunden.'),
              )
            : null,
        ),
      ),
    );
    if (data.login) timer = setTimeout(renew, data.login.renewInMs);
  }
  async function renew() {
    try {
      const data = await api.get('/api/pairing');
      if (!gone) showManual(data);
    } catch {
      if (!gone) timer = setTimeout(renew, 5000); // PC kurz nicht erreichbar
    }
  }
  api.on('code', renew);
  const cleanup = () => {
    gone = true;
    clearTimeout(timer);
  };

  root.replaceChildren(
    pageHead(api, { title: 'Verbinden' }),
    el(
      'p',
      { class: 'lead' },
      'QR-Code mit dem Tablet oder Handy scannen. Das Gerät muss im selben Netzwerk sein. ' +
        'Bei mehreren Codes meist den mit „WLAN“ oder „Ethernet“ nehmen.',
    ),
    list,
    manual,
    note,
  );

  try {
    const data = await api.get('/api/pairing');
    if (gone) return cleanup;
    if (data.targets.length === 0) {
      list.remove();
      note.replaceChildren(notice('note', 'Keine Netzwerkadresse gefunden. Ist der PC mit einem Netzwerk verbunden?'));
      return cleanup;
    }
    for (const t of data.targets) {
      const card = el(
        'div',
        { class: `panel pair${t.virtual ? ' virtual' : ''}` },
        el('h3', {}, t.adapter),
        el(
          'div',
          { class: 'qr' },
          el('img', { src: t.qr, alt: `QR-Code für ${t.display}` }),
        ),
        el('code', {}, t.display),
        t.virtual ? el('span', { class: 'badge' }, 'Virtueller Adapter, meist nicht der richtige') : null,
      );
      list.append(card);
    }
    showManual(data);
    note.style.marginTop = '20px';
    note.replaceChildren(
      data.protected
        ? el(
            'div',
            { class: 'advice' },
            icon('shield'),
            el(
              'p',
              {},
              el('strong', {}, 'Nur für deine Geräte'),
              el('span', { class: 'sub' }, 'QR-Code und Zahlencode geben Zugriff auf das Tool. Nicht öffentlich zeigen (z. B. im Stream).'),
            ),
          )
        : notice('alert', 'Kein Zugangsschlüssel gesetzt. Jedes Gerät im WLAN kann das Tool bedienen.', { title: 'Achtung:' }),
    );
  } catch (err) {
    list.remove();
    note.replaceChildren(notice('alert', String(err.message || err), { title: 'Fehler:' }));
  }
  return cleanup;
}
