// The login window's address bar (S16 R59): a view of its own above the page, with no preload and nothing to load, so neither it nor the site gets a door into the overlay. What is typed reaches main as a navigation that is always stopped.
import type * as Electron from 'electron';
import { mayShow, typedAddress, type LoginPlaces } from './login-places.ts';

const HEIGHT = 44;
/** Never requested: the bar's navigation to it is read and stopped. */
const ASKED = 'https://address-bar.invalid/';
/** In memory, apart from every sign-in: the bar holds no cookie and sends no request. */
const PARTITION = 'ew-login-bar';
/** The page starts below the bar. */
const BELOW = `html { margin-top: ${String(HEIGHT)}px !important; }`;

const PAGE = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Address</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; height: ${String(HEIGHT)}px; background: #1f2023; font: 14px "Segoe UI", sans-serif; }
  form { display: flex; gap: 8px; height: 100%; padding: 6px 8px; border-bottom: 1px solid #44464c; }
  input { flex: 1; min-width: 0; padding: 0 10px; color: #f1f1f1; background: #2c2e33; border: 1px solid #5a5d65; border-radius: 4px; font: inherit; }
  button { padding: 0 16px; color: #f1f1f1; background: #3d4047; border: 1px solid #5a5d65; border-radius: 4px; font: inherit; }
  input:focus-visible, button:focus-visible { outline: 2px solid #8ab4f8; outline-offset: 0; }
</style>
<form><input aria-label="Address" placeholder="Paste a link and press Enter" autocomplete="off"><button>Go</button></form>
<script>
  const input = document.querySelector('input');
  const show = (url) => { if (document.activeElement !== input) { input.value = url; } };
  input.addEventListener('focus', () => { input.select(); });
  document.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    input.blur();
    location.href = '${ASKED}?to=' + encodeURIComponent(input.value);
  });
</script>`;

/** The text typed, null for any navigation but the bar's own. */
const typedIn = (raw: string): string | null =>
  raw.startsWith(ASKED) && URL.canParse(raw) ? new URL(raw).searchParams.get('to') : null;

export type BarDeps = {
  readonly webPreferences: Electron.WebPreferences;
  readonly places: LoginPlaces;
  /** Enter or Go, before the address is judged. */
  readonly tried: () => void;
  /** An address that is one of the places. */
  readonly open: (url: string) => void;
  /** Any other. */
  readonly refused: (url: string) => void;
  readonly log: (line: string) => void;
};

/** Puts the bar on the window, over the page moved down by its height; it goes with the window. */
export const addAddressBar = (
  electron: Pick<typeof Electron, 'WebContentsView' | 'session'>,
  window: Electron.BrowserWindow,
  deps: BarDeps,
): void => {
  const view = new electron.WebContentsView({
    webPreferences: { ...deps.webPreferences, session: electron.session.fromPartition(PARTITION) },
  });
  const bar = view.webContents;
  bar.setWindowOpenHandler(() => ({ action: 'deny' }));
  bar.on('will-navigate', (event) => {
    event.preventDefault();
    const typed = typedIn(event.url);
    if (typed !== null) {
      deps.tried();
      const url = typedAddress(deps.places, typed);
      (mayShow(deps.places, url) ? deps.open : deps.refused)(url);
    }
  });
  const page = window.webContents;
  const failed = (what: string) => (): void => {
    if (!window.isDestroyed()) {
      deps.log(`login: the address bar ${what}`);
    }
  };
  const loaded = bar.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`);
  loaded.catch(failed('did not load'));
  const show = (url: string): void => {
    loaded
      .then(async () => {
        await bar.executeJavaScript(`show(${JSON.stringify(url)})`);
      })
      .catch(failed('could not show the address'));
  };
  page.on('did-navigate', (_event, url) => {
    show(url);
  });
  page.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame) {
      show(url);
    }
  });
  page.on('dom-ready', () => {
    page.insertCSS(BELOW).catch(failed('could not move the page down'));
  });
  const place = (): void => {
    view.setBounds({ x: 0, y: 0, width: window.getContentBounds().width, height: HEIGHT });
  };
  window.contentView.addChildView(view);
  place();
  window.on('resize', place);
  window.once('closed', () => {
    bar.close();
  });
};
