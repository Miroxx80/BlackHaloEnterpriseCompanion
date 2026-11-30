// Schnelle Bereichsaufnahme über die Bildschirm-API des Systems (per koffi, wie die Fensterabfrage in controls).
// Nur Bildschirm lesen: kein Eingriff ins Spiel, kein Lesen von Spielspeicher, keine Eingaben.
//
// Windows: GDI (GetDC(NULL) + BitBlt + GetDIBits) liest genau den Ausschnitt aus dem fertig zusammengesetzten Bild des
// Desktops (DWM), verlustfrei in BGRA. Das ist derselbe Inhalt, den der alte Screenshot liefert, aber nur ~0,2 MP statt
// des ganzen Bildschirms und ohne jedes Mal einen neuen Aufnahme-Dienst zu starten (desktopCapturer.getSources).
// Linux (X11): XGetImage auf dem Wurzelfenster. Für Entwicklung und Tests (Xvfb), die App zielt auf Windows. Grenze:
// Gelesen wird das ganze Wurzelfenster (bei mehreren Monitoren alle zusammen), der alte Weg nimmt nur den
// Hauptbildschirm. Unter Linux mit mehreren Monitoren können die beiden Wege also verschiedene Stellen sehen.
//
// Warum nicht der Video-Stream von Chromium (getUserMedia/getDisplayMedia)? Gemessen: Er liefert Bilder im Format I420
// (Farbe nur je 2x2 Pixel, eingeschränkter Wertebereich). Am Prüfsatz der Radar-Signaturen (100 Bilder + 3 Fixtures)
// fiel die Erkennung damit von 19 auf 4 richtig gelesene Schilder (Schild-Schrift, Pin-Farbe und Halbpixel-Probe
// brauchen die echten Pixel). Die GDI/X11-Aufnahme ist dagegen pixelgleich zum alten Weg.

export interface NativeScreen {
  /** Kurzname für Status und Log. */
  readonly name: string;
  /** Größe des Hauptbildschirms in echten Pixeln (bei jeder Aufnahme neu gefragt: Auflösungswechsel). */
  size(): { width: number; height: number };
  /** Rechteck in echten Pixeln lesen. Ergebnis: 4 Byte je Pixel (B,G,R,x), Zeilenlänge stride. */
  grab(x: number, y: number, width: number, height: number): { data: Buffer; stride: number };
  /** Systemobjekte freigeben (danach nicht mehr benutzen). */
  close(): void;
}

type Koffi = (typeof import('koffi'))['default'];

/** koffi laden. Die Strukturen legen bindGdi/bindX11 nur einmal pro Prozess an (Namen dürfen nicht doppelt vorkommen). */
const loadKoffi = async (): Promise<Koffi> => (await import('koffi')).default;

/** Öffnet die Bildschirmaufnahme dieses Systems. Wirft, wenn es keine gibt (z. B. macOS, Wayland ohne X11). */
export async function openNativeScreen(): Promise<NativeScreen> {
  if (process.platform === 'win32') return openGdi();
  if (process.platform === 'linux' && process.env.DISPLAY) return openX11();
  throw new Error(`schnelle Aufnahme gibt es hier nicht (${process.platform})`);
}

// ---------------------------------------------------------------- Windows (GDI)

let gdiApi: ReturnType<typeof bindGdi> | null = null;
function bindGdi(koffi: Koffi) {
  const user32 = koffi.load('user32.dll');
  const gdi32 = koffi.load('gdi32.dll');
  const BITMAPINFOHEADER = koffi.struct('BH_BITMAPINFOHEADER', {
    biSize: 'uint32',
    biWidth: 'int32',
    biHeight: 'int32',
    biPlanes: 'uint16',
    biBitCount: 'uint16',
    biCompression: 'uint32',
    biSizeImage: 'uint32',
    biXPelsPerMeter: 'int32',
    biYPelsPerMeter: 'int32',
    biClrUsed: 'uint32',
    biClrImportant: 'uint32',
  });
  let setDpi: ((ctx: number) => unknown) | null = null;
  try {
    // Ab Windows 10 1607. Ohne: Prozess ist laut Electron-Manifest ohnehin "per monitor aware".
    setDpi = user32.func('intptr_t __stdcall SetThreadDpiAwarenessContext(intptr_t ctx)') as (ctx: number) => unknown;
  } catch {
    setDpi = null;
  }
  return {
    headerSize: koffi.sizeof(BITMAPINFOHEADER),
    setDpi,
    GetDC: user32.func('intptr_t __stdcall GetDC(intptr_t hwnd)'),
    ReleaseDC: user32.func('int __stdcall ReleaseDC(intptr_t hwnd, intptr_t hdc)'),
    GetSystemMetrics: user32.func('int __stdcall GetSystemMetrics(int index)'),
    CreateCompatibleDC: gdi32.func('intptr_t __stdcall CreateCompatibleDC(intptr_t hdc)'),
    CreateCompatibleBitmap: gdi32.func('intptr_t __stdcall CreateCompatibleBitmap(intptr_t hdc, int w, int h)'),
    SelectObject: gdi32.func('intptr_t __stdcall SelectObject(intptr_t hdc, intptr_t obj)'),
    BitBlt: gdi32.func('int __stdcall BitBlt(intptr_t dst, int x, int y, int w, int h, intptr_t src, int sx, int sy, uint32 rop)'),
    GetDIBits: gdi32.func('int __stdcall GetDIBits(intptr_t hdc, intptr_t hbm, uint32 start, uint32 lines, void *bits, BH_BITMAPINFOHEADER *bmi, uint32 usage)'),
    DeleteObject: gdi32.func('bool __stdcall DeleteObject(intptr_t obj)'),
    DeleteDC: gdi32.func('bool __stdcall DeleteDC(intptr_t hdc)'),
  };
}

const SM_CXSCREEN = 0;
const SM_CYSCREEN = 1;
const SRCCOPY = 0x00cc0020;
const DIB_RGB_COLORS = 0;
const BI_RGB = 0;
/** DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2: Koordinaten in echten Pixeln, auch bei 125 %/150 % Skalierung. */
const DPI_PER_MONITOR_V2 = -4;

async function openGdi(): Promise<NativeScreen> {
  gdiApi ??= bindGdi(await loadKoffi());
  const g = gdiApi;
  // Speicher-DC und Bitmap werden zwischen den Aufnahmen weiterbenutzt (gleiche Größe), nur bei neuer Größe neu
  let mem: unknown = 0;
  let bmp: unknown = 0;
  let bw = 0;
  let bh = 0;
  const release = () => {
    if (bmp) g.DeleteObject(bmp);
    if (mem) g.DeleteDC(mem);
    mem = bmp = 0;
    bw = bh = 0;
  };
  /** fn im DPI-Kontext "echte Pixel" ausführen, danach den alten Kontext wiederherstellen. */
  const physical = <T>(fn: () => T): T => {
    const old = g.setDpi ? g.setDpi(DPI_PER_MONITOR_V2) : 0;
    try {
      return fn();
    } finally {
      if (old) g.setDpi!(Number(old));
    }
  };
  return {
    name: 'GDI',
    size: () => physical(() => ({ width: Number(g.GetSystemMetrics(SM_CXSCREEN)), height: Number(g.GetSystemMetrics(SM_CYSCREEN)) })),
    grab(x, y, width, height) {
      return physical(() => {
        const screen = g.GetDC(0);
        if (!screen) throw new Error('GetDC fehlgeschlagen');
        try {
          if (!mem || bw !== width || bh !== height) {
            release();
            mem = g.CreateCompatibleDC(screen);
            bmp = mem ? g.CreateCompatibleBitmap(screen, width, height) : 0;
            if (!mem || !bmp) {
              release();
              throw new Error('Bitmap für die Aufnahme nicht angelegt');
            }
            bw = width;
            bh = height;
          }
          const old = g.SelectObject(mem, bmp);
          // Ohne CAPTUREBLT: Das Flag lässt bei manchen Systemen den Mauszeiger flackern. Unter DWM ist der Inhalt
          // ohnehin das fertige Desktop-Bild. Fenster mit setContentProtection (unser Overlay) nimmt Windows nicht auf.
          const ok = g.BitBlt(mem, 0, 0, width, height, screen, x, y, SRCCOPY);
          g.SelectObject(mem, old); // GetDIBits verlangt, dass die Bitmap in keinem DC steckt
          if (!ok) throw new Error('BitBlt fehlgeschlagen');
          const stride = width * 4;
          const data = Buffer.alloc(stride * height);
          const header = {
            biSize: g.headerSize,
            biWidth: width,
            biHeight: -height, // negativ: Zeilen von oben nach unten
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            biSizeImage: 0,
            biXPelsPerMeter: 0,
            biYPelsPerMeter: 0,
            biClrUsed: 0,
            biClrImportant: 0,
          };
          const lines = Number(g.GetDIBits(mem, bmp, 0, height, data, header, DIB_RGB_COLORS));
          if (lines !== height) throw new Error('GetDIBits fehlgeschlagen');
          return { data, stride };
        } finally {
          g.ReleaseDC(0, screen);
        }
      });
    },
    close: release,
  };
}

// ---------------------------------------------------------------- Linux (X11)

let x11Api: ReturnType<typeof bindX11> | null = null;
function bindX11(koffi: Koffi) {
  const lib = koffi.load('libX11.so.6');
  // Anfang von struct XImage (Xlib.h); die Funktionszeiger am Ende werden nicht gebraucht
  const XImageHead = koffi.struct('BH_XImageHead', {
    width: 'int',
    height: 'int',
    xoffset: 'int',
    format: 'int',
    data: 'void *',
    byte_order: 'int',
    bitmap_unit: 'int',
    bitmap_bit_order: 'int',
    bitmap_pad: 'int',
    depth: 'int',
    bytes_per_line: 'int',
    bits_per_pixel: 'int',
    red_mask: 'unsigned long',
    green_mask: 'unsigned long',
    blue_mask: 'unsigned long',
  });
  // XErrorEvent (Xlib.h) und der Typ des Fehler-Handlers
  const XErrorEventHead = koffi.struct('BH_XErrorEvent', {
    type: 'int',
    display: 'void *',
    resourceid: 'unsigned long',
    serial: 'unsigned long',
    error_code: 'uint8_t',
    request_code: 'uint8_t',
    minor_code: 'uint8_t',
  });
  const XErrorHandler = koffi.proto('int BH_XErrorHandler(void *dpy, BH_XErrorEvent *ev)');
  return {
    koffi,
    XImageHead,
    XOpenDisplay: lib.func('void *XOpenDisplay(const char *name)'),
    XDefaultScreen: lib.func('int XDefaultScreen(void *dpy)'),
    XRootWindow: lib.func('unsigned long XRootWindow(void *dpy, int screen)'),
    XGetGeometry: lib.func(
      'int XGetGeometry(void *dpy, unsigned long d, _Out_ unsigned long *root, _Out_ int *x, _Out_ int *y, _Out_ unsigned int *w, _Out_ unsigned int *h, _Out_ unsigned int *border, _Out_ unsigned int *depth)',
    ),
    XSetErrorHandler: lib.func('BH_XErrorHandler *XSetErrorHandler(BH_XErrorHandler *handler)'),
    /** Fehler-Handler für Xlib: merkt sich den Fehler, statt (wie der Standard-Handler) den Prozess zu beenden. */
    onError: koffi.register((_dpy: unknown, ev: unknown) => {
      const e = koffi.decode(ev, XErrorEventHead) as { error_code: number; request_code: number };
      x11Error = `X11-Fehler ${e.error_code} (Anfrage ${e.request_code})`;
      return 0;
    }, koffi.pointer(XErrorHandler)),
    XGetImage: lib.func('void *XGetImage(void *dpy, unsigned long d, int x, int y, unsigned int w, unsigned int h, unsigned long mask, int format)'),
    XFree: lib.func('int XFree(void *p)'),
    XCloseDisplay: lib.func('int XCloseDisplay(void *dpy)'),
  };
}

/** Letzter X11-Fehler aus onError (wird vor jedem Aufruf geleert). */
let x11Error = '';

const ZPIXMAP = 2;
const ALL_PLANES = 0xffffffffn;

async function openX11(): Promise<NativeScreen> {
  x11Api ??= bindX11(await loadKoffi());
  const x = x11Api;
  let dpy: unknown = x.XOpenDisplay(null);
  if (!dpy) throw new Error('X11-Anzeige nicht erreichbar');
  const scr = Number(x.XDefaultScreen(dpy));
  const root = x.XRootWindow(dpy, scr);
  const alive = () => {
    if (!dpy) throw new Error('Aufnahme geschlossen');
    return dpy;
  };
  /**
   * fn mit eigenem Fehler-Handler ausführen: Der Standard-Handler von Xlib beendet bei jedem Fehler (z. B. BadMatch,
   * wenn der Bereich nach einem Auflösungswechsel über den Rand ragt) den ganzen Prozess, ohne dass try/catch greift.
   * Danach wieder den vorherigen Handler setzen (in Electron gehört er sonst Chromium).
   */
  const guarded = <T>(what: string, fn: () => T): T => {
    x11Error = '';
    const prev = x.XSetErrorHandler(x.onError);
    try {
      const out = fn();
      if (x11Error) throw new Error(`${what}: ${x11Error}`);
      return out;
    } finally {
      x.XSetErrorHandler(prev);
    }
  };
  /** Aktuelle Größe des Wurzelfensters (Rundreise zum X-Server, also auch nach einem Auflösungswechsel richtig). */
  const size = () =>
    guarded('XGetGeometry', () => {
      const w = [0];
      const h = [0];
      const ok = x.XGetGeometry(alive(), root, [0], [0], [0], w, h, [0], [0]);
      if (!ok) throw new Error('XGetGeometry fehlgeschlagen');
      return { width: Number(w[0]), height: Number(h[0]) };
    });
  return {
    name: 'X11',
    size,
    grab(left, top, width, height) {
      const cur = size();
      if (left < 0 || top < 0 || left + width > cur.width || top + height > cur.height) throw new Error('Bereich außerhalb des Bildschirms');
      const img = guarded('XGetImage', () => x.XGetImage(alive(), root, left, top, width, height, ALL_PLANES, ZPIXMAP));
      if (!img) throw new Error('XGetImage fehlgeschlagen');
      const h = x.koffi.decode(img, x.XImageHead) as { data: unknown; bytes_per_line: number; bits_per_pixel: number; byte_order: number; width: number; height: number };
      try {
        // Nur das übliche Format (32 Bit je Pixel, B,G,R,x im Speicher). Andere Tiefen: lieber alter Weg.
        if (h.bits_per_pixel !== 32 || h.byte_order !== 0 || h.width !== width || h.height !== height) {
          throw new Error(`X11-Bildformat nicht unterstützt (${h.bits_per_pixel} Bit)`);
        }
        // Kopie anlegen: der Speicher gehört Xlib und wird gleich freigegeben. (koffi.view geht in Electron nicht:
        // Buffer außerhalb des V8-Speicherkäfigs sind dort verboten und beenden den Prozess.)
        const bytes = x.koffi.decode(h.data, x.koffi.array('uint8_t', h.bytes_per_line * height, 'Typed')) as Uint8Array;
        const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        return { data, stride: h.bytes_per_line };
      } finally {
        if (h.data) x.XFree(h.data);
        x.XFree(img);
      }
    },
    close() {
      if (dpy) x.XCloseDisplay(dpy);
      dpy = null;
    },
  };
}
